import type { Frame, RejectReason } from './frameMachine.js';
import { isTerminal, markReleased, reject } from './frameMachine.js';

/** 預設放行期限：擷取後 1500ms 內必須完成並放行。 */
export const DEFAULT_DEADLINE_MS = 1500;
/**
 * 預設連續拒絕門檻（約 30fps 下 1 秒）。暫定值，需原型量測後校準並凍結。
 */
export const DEFAULT_CONSECUTIVE_REJECT_THRESHOLD = 30;

export type ReleaseGateConfig = {
  deadlineMs: number;
};

export type ReleaseContext = {
  /** 目前的幾何／來源版本；提供時，影格版本不符即拒絕。 */
  currentGeometryVersion?: number;
};

export type GateDecision =
  | { decision: 'RELEASED'; frame: Frame }
  | { decision: 'REJECTED'; frame: Frame; reason: RejectReason };

export class AlreadyReleasedError extends Error {
  constructor(readonly frameId: string) {
    super(`frame ${frameId} was already released`);
    this.name = 'AlreadyReleasedError';
  }
}

export function resolveGateConfig(partial: Partial<ReleaseGateConfig> = {}): ReleaseGateConfig {
  const deadlineMs = partial.deadlineMs ?? DEFAULT_DEADLINE_MS;
  if (!Number.isFinite(deadlineMs) || deadlineMs <= 0) throw new RangeError(`deadlineMs must be > 0, got ${deadlineMs}`);
  return { deadlineMs };
}

/** 影格擷取後經過時間是否已超過期限（等於期限仍算未逾期）。 */
export function isOverdue(frame: Frame, nowMs: number, cfg: ReleaseGateConfig): boolean {
  return nowMs - frame.capturedAtMs > cfg.deadlineMs;
}

/** COMPLETE = 已走完整條管線並產生隔離的遮蔽輸出（SANITIZED）。 */
export function isComplete(frame: Frame): boolean {
  return frame.state === 'SANITIZED';
}

/**
 * Release gate：只有 COMPLETE 且未逾期（且版本一致）的影格可以放行。其他情況一律 REJECTED。
 * 檢查順序：時鐘異常 → 逾期 → 版本 → 完整性。已 REJECTED 的影格回傳原拒絕理由；已 RELEASED 丟錯（避免重複送出）。
 */
export function releaseGate(
  frame: Frame,
  nowMs: number,
  config: Partial<ReleaseGateConfig> = {},
  ctx: ReleaseContext = {},
): GateDecision {
  const cfg = resolveGateConfig(config);
  if (frame.state === 'RELEASED') throw new AlreadyReleasedError(frame.frameId);
  if (frame.state === 'REJECTED') return { decision: 'REJECTED', frame, reason: frame.rejectReason ?? 'PIPELINE_FAULT' };

  let reason: RejectReason | null = null;
  if (!Number.isFinite(nowMs) || nowMs < frame.capturedAtMs) reason = 'CLOCK_ANOMALY';
  else if (isOverdue(frame, nowMs, cfg)) reason = 'DEADLINE_EXCEEDED';
  else if (ctx.currentGeometryVersion !== undefined && ctx.currentGeometryVersion !== frame.geometryVersion)
    reason = 'STALE_VERSION';
  else if (!isComplete(frame)) reason = 'INCOMPLETE';

  if (reason) return { decision: 'REJECTED', frame: reject(frame, reason), reason };
  return { decision: 'RELEASED', frame: markReleased(frame) };
}

/** 把所有已逾期的非終態影格標為 REJECTED（DEADLINE_EXCEEDED）。不改變其他影格。 */
export function sweepOverdue(frames: readonly Frame[], nowMs: number, config: Partial<ReleaseGateConfig> = {}): Frame[] {
  const cfg = resolveGateConfig(config);
  return frames.map((f) => (!isTerminal(f.state) && isOverdue(f, nowMs, cfg) ? reject(f, 'DEADLINE_EXCEEDED') : f));
}

// ───────────── 連續拒絕 → 終止分享 ─────────────

export type TerminationConfig = {
  /** 連續拒絕達此數量即終止（>= 1）。 */
  consecutiveRejectThreshold: number;
};

export type TerminationState = Readonly<{
  consecutiveRejects: number;
  terminated: boolean;
  terminationCause?: 'CONSECUTIVE_REJECTS' | 'FATAL_FAULT';
}>;

export const INITIAL_TERMINATION_STATE: TerminationState = { consecutiveRejects: 0, terminated: false };

export type FrameOutcome = { decision: 'RELEASED' } | { decision: 'REJECTED'; fatal?: boolean };

export function resolveTerminationConfig(partial: Partial<TerminationConfig> = {}): TerminationConfig {
  const t = partial.consecutiveRejectThreshold ?? DEFAULT_CONSECUTIVE_REJECT_THRESHOLD;
  if (!Number.isInteger(t) || t < 1) throw new RangeError(`consecutiveRejectThreshold must be an integer >= 1, got ${t}`);
  return { consecutiveRejectThreshold: t };
}

/**
 * 記錄一幀的結果，回傳新狀態。
 * - RELEASED 歸零連續拒絕數。
 * - REJECTED 累加；達門檻 → terminated。fatal（GPU 崩潰、權限撤回等重大故障）立即 terminated。
 * - terminated 為黏著狀態：一旦終止就不會因後續放行而恢復，必須重新自檢、開新分享。
 */
export function recordFrameOutcome(
  state: TerminationState,
  outcome: FrameOutcome,
  config: Partial<TerminationConfig> = {},
): TerminationState {
  const cfg = resolveTerminationConfig(config);
  if (state.terminated) return state;
  if (outcome.decision === 'RELEASED') return { consecutiveRejects: 0, terminated: false };
  const consecutiveRejects = state.consecutiveRejects + 1;
  if (outcome.fatal) return { consecutiveRejects, terminated: true, terminationCause: 'FATAL_FAULT' };
  if (consecutiveRejects >= cfg.consecutiveRejectThreshold)
    return { consecutiveRejects, terminated: true, terminationCause: 'CONSECUTIVE_REJECTS' };
  return { consecutiveRejects, terminated: false };
}

/** 是否應觸發終止分享（不送黑畫面或凍結畫面）。 */
export function shouldTerminate(state: TerminationState): boolean {
  return state.terminated;
}
