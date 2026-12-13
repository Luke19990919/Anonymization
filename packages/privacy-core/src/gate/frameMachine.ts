import type { FrameState } from '../types.js';

/**
 * 逐幀狀態機（architecture-v0.2 §4）：
 *   CAPTURED → TRIAGED → (CACHE_VALID | SAFE | FULL_ANALYSIS) → MASK_READY → SANITIZED → RELEASED
 *   任何非終態 → REJECTED。RELEASED／REJECTED 為終態。
 * SANITIZED → RELEASED 只能經 releaseGate()（見 releaseGate.ts）決定，不可直接 transition。
 */

export const TERMINAL_STATES: readonly FrameState[] = ['RELEASED', 'REJECTED'];

const ALLOWED: Readonly<Record<FrameState, readonly FrameState[]>> = {
  CAPTURED: ['TRIAGED', 'REJECTED'],
  TRIAGED: ['CACHE_VALID', 'SAFE', 'FULL_ANALYSIS', 'REJECTED'],
  CACHE_VALID: ['MASK_READY', 'REJECTED'],
  SAFE: ['MASK_READY', 'REJECTED'],
  FULL_ANALYSIS: ['MASK_READY', 'REJECTED'],
  MASK_READY: ['SANITIZED', 'REJECTED'],
  SANITIZED: ['RELEASED', 'REJECTED'],
  RELEASED: [],
  REJECTED: [],
};

export function allowedNext(from: FrameState): readonly FrameState[] {
  return ALLOWED[from];
}

export function canTransition(from: FrameState, to: FrameState): boolean {
  return ALLOWED[from].includes(to);
}

export function isTerminal(s: FrameState): boolean {
  return TERMINAL_STATES.includes(s);
}

/** 分流結果（risk-router）。UNKNOWN 與 RISK 一律走完整分析。 */
export type TriageOutcome = 'CACHE_VALID' | 'SAFE' | 'RISK' | 'UNKNOWN';

export function routeTriage(outcome: TriageOutcome): 'CACHE_VALID' | 'SAFE' | 'FULL_ANALYSIS' {
  switch (outcome) {
    case 'CACHE_VALID':
      return 'CACHE_VALID';
    case 'SAFE':
      return 'SAFE';
    case 'RISK':
    case 'UNKNOWN':
      return 'FULL_ANALYSIS';
  }
}

export type RejectReason =
  | 'DEADLINE_EXCEEDED'
  | 'INCOMPLETE'
  | 'STALE_VERSION'
  | 'CLOCK_ANOMALY'
  | 'SOURCE_ERROR'
  | 'ANALYSIS_FAILED'
  | 'UNLOCATABLE'
  | 'PIPELINE_FAULT';

export type Frame = Readonly<{
  frameId: string;
  /** 擷取時的單調時間（ms）。 */
  capturedAtMs: number;
  /** 幾何／來源版本（視窗、DPI、裁切等）。release 時與目前版本核對。 */
  geometryVersion: number;
  state: FrameState;
  /** 經過的狀態（含目前），供稽核；不含任何畫面內容。 */
  path: readonly FrameState[];
  rejectReason?: RejectReason;
}>;

export class InvalidFrameTransitionError extends Error {
  constructor(
    readonly from: FrameState,
    readonly to: FrameState,
  ) {
    super(`invalid frame transition ${from} → ${to}`);
    this.name = 'InvalidFrameTransitionError';
  }
}

export function createFrame(frameId: string, capturedAtMs: number, geometryVersion: number): Frame {
  return { frameId, capturedAtMs, geometryVersion, state: 'CAPTURED', path: ['CAPTURED'] };
}

/** 純函式推進狀態；非法轉移丟出 InvalidFrameTransitionError。RELEASED 請用 releaseGate()。 */
export function transition(frame: Frame, to: Exclude<FrameState, 'RELEASED' | 'REJECTED'>): Frame {
  if (!canTransition(frame.state, to)) throw new InvalidFrameTransitionError(frame.state, to);
  return { ...frame, state: to, path: [...frame.path, to] };
}

/** 任何非終態都可拒絕；已是 REJECTED 時冪等回傳原影格；RELEASED 不可再拒絕（丟錯）。 */
export function reject(frame: Frame, reason: RejectReason): Frame {
  if (frame.state === 'REJECTED') return frame;
  if (!canTransition(frame.state, 'REJECTED')) throw new InvalidFrameTransitionError(frame.state, 'REJECTED');
  return { ...frame, state: 'REJECTED', path: [...frame.path, 'REJECTED'], rejectReason: reason };
}

/** 內部用：只由 releaseGate 呼叫。 */
export function markReleased(frame: Frame): Frame {
  if (!canTransition(frame.state, 'RELEASED')) throw new InvalidFrameTransitionError(frame.state, 'RELEASED');
  return { ...frame, state: 'RELEASED', path: [...frame.path, 'RELEASED'] };
}
