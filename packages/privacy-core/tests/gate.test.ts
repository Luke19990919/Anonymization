import { describe, expect, it } from 'vitest';
import {
  AlreadyReleasedError,
  DEFAULT_CONSECUTIVE_REJECT_THRESHOLD,
  DEFAULT_DEADLINE_MS,
  FRAME_STATES,
  INITIAL_TERMINATION_STATE,
  InvalidFrameTransitionError,
  allowedNext,
  canTransition,
  createFrame,
  recordFrameOutcome,
  reject,
  releaseGate,
  routeTriage,
  shouldTerminate,
  sweepOverdue,
  transition,
  type Frame,
  type FrameOutcome,
  type FrameState,
  type RejectReason,
  type TerminationState,
  type TriageOutcome,
} from '../src/index.js';
import * as gateModule from '../src/gate/index.js';
import { loadVector } from './helpers.js';

type Step =
  | { op: 'transition'; to: FrameState; expect: Expect }
  | { op: 'reject'; reason: RejectReason; expect: Expect }
  | { op: 'release'; nowMs: number; currentGeometryVersion?: number; expect: Expect };
type Expect = { state: FrameState; decision?: string; reason?: string; error?: string };

function errCode(e: unknown): string {
  if (e instanceof InvalidFrameTransitionError) return 'INVALID_TRANSITION';
  if (e instanceof AlreadyReleasedError) return 'ALREADY_RELEASED';
  throw e;
}

describe('release gate — test vectors', () => {
  const vec = loadVector<{
    triageRouting: Record<TriageOutcome, FrameState>;
    cases: { name: string; frame: { capturedAtMs: number; geometryVersion: number }; config: { deadlineMs?: number }; steps: Step[] }[];
  }>('gate/release-gate.json');

  it('triage routing (UNKNOWN／RISK → FULL_ANALYSIS)', () => {
    for (const [k, v] of Object.entries(vec.triageRouting)) expect(routeTriage(k as TriageOutcome)).toBe(v);
  });

  for (const c of vec.cases) {
    it(c.name, () => {
      let f: Frame = createFrame(c.name, c.frame.capturedAtMs, c.frame.geometryVersion);
      for (const [i, s] of c.steps.entries()) {
        const where = `${c.name} step ${i}`;
        try {
          if (s.op === 'transition') f = transition(f, s.to as Exclude<FrameState, 'RELEASED' | 'REJECTED'>);
          else if (s.op === 'reject') f = reject(f, s.reason);
          else {
            const ctx = s.currentGeometryVersion === undefined ? {} : { currentGeometryVersion: s.currentGeometryVersion };
            const d = releaseGate(f, s.nowMs, c.config, ctx);
            f = d.frame;
            expect(d.decision, where).toBe(s.expect.decision);
            expect(d.decision === 'REJECTED' ? d.reason : undefined, where).toBe(s.expect.reason);
          }
          expect(s.expect.error, where).toBeUndefined();
        } catch (e) {
          if (!s.expect.error) throw e;
          expect(errCode(e), where).toBe(s.expect.error);
        }
        expect(f.state, where).toBe(s.expect.state);
      }
    });
  }
});

describe('frame state machine', () => {
  it('RELEASED 只能由 SANITIZED 進入，且 transition() 不能產生 RELEASED／REJECTED', () => {
    for (const s of FRAME_STATES) expect(canTransition(s, 'RELEASED')).toBe(s === 'SANITIZED');
    const f = createFrame('x', 0, 1);
    expect(() => transition(f, 'RELEASED' as never)).toThrow(InvalidFrameTransitionError);
  });

  it('非終態都可進入 REJECTED；終態沒有出路', () => {
    for (const s of FRAME_STATES) {
      if (s === 'RELEASED' || s === 'REJECTED') expect(allowedNext(s)).toEqual([]);
      else expect(canTransition(s, 'REJECTED')).toBe(true);
    }
  });

  it('套件不匯出 markReleased（不能繞過 gate 放行）', () => {
    expect('markReleased' in gateModule).toBe(false);
  });

  it('path 記錄經過的狀態', () => {
    let f = createFrame('x', 0, 1);
    f = transition(f, 'TRIAGED');
    f = transition(f, routeTriage('UNKNOWN'));
    f = transition(f, 'MASK_READY');
    f = transition(f, 'SANITIZED');
    const d = releaseGate(f, 10);
    expect(d.frame.path).toEqual(['CAPTURED', 'TRIAGED', 'FULL_ANALYSIS', 'MASK_READY', 'SANITIZED', 'RELEASED']);
  });

  it('預設期限 1500ms，且可設定；非法期限丟錯', () => {
    expect(DEFAULT_DEADLINE_MS).toBe(1500);
    const f = createFrame('x', 0, 1);
    expect(() => releaseGate(f, 1, { deadlineMs: 0 })).toThrow(RangeError);
    expect(() => releaseGate(f, 1, { deadlineMs: Number.NaN })).toThrow(RangeError);
  });

  it('sweepOverdue 只拒絕逾期的非終態影格', () => {
    const fresh = createFrame('fresh', 1000, 1);
    const old = transition(createFrame('old', 0, 1), 'TRIAGED');
    const done = releaseGate(
      transition(transition(transition(transition(createFrame('done', 0, 1), 'TRIAGED'), 'SAFE'), 'MASK_READY'), 'SANITIZED'),
      100,
    ).frame;
    const out = sweepOverdue([fresh, old, done], 1600);
    expect(out.map((f) => f.state)).toEqual(['CAPTURED', 'REJECTED', 'RELEASED']);
    expect(out[1]!.rejectReason).toBe('DEADLINE_EXCEEDED');
  });
});

describe('termination tracker — test vectors', () => {
  const vec = loadVector<{
    cases: { name: string; threshold: number; outcomes: string; expect: [number, boolean][]; cause: string | null }[];
  }>('gate/termination.json');
  const toOutcome = (ch: string): FrameOutcome =>
    ch === 'R' ? { decision: 'RELEASED' } : { decision: 'REJECTED', fatal: ch === 'F' };

  for (const c of vec.cases) {
    it(c.name, () => {
      let s: TerminationState = INITIAL_TERMINATION_STATE;
      [...c.outcomes].forEach((ch, i) => {
        s = recordFrameOutcome(s, toOutcome(ch), { consecutiveRejectThreshold: c.threshold });
        expect([s.consecutiveRejects, s.terminated], `${c.name} #${i}`).toEqual(c.expect[i]);
      });
      expect(s.terminationCause ?? null).toBe(c.cause);
    });
  }

  it(`預設門檻 ${DEFAULT_CONSECUTIVE_REJECT_THRESHOLD}`, () => {
    let s: TerminationState = INITIAL_TERMINATION_STATE;
    for (let i = 1; i < DEFAULT_CONSECUTIVE_REJECT_THRESHOLD; i++) s = recordFrameOutcome(s, { decision: 'REJECTED' });
    expect(shouldTerminate(s)).toBe(false);
    s = recordFrameOutcome(s, { decision: 'REJECTED' });
    expect(shouldTerminate(s)).toBe(true);
  });

  it('非法門檻丟錯', () => {
    expect(() => recordFrameOutcome(INITIAL_TERMINATION_STATE, { decision: 'RELEASED' }, { consecutiveRejectThreshold: 0 })).toThrow(
      RangeError,
    );
  });
});
