import { describe, expect, it } from 'vitest';
import {
  RECORDING_STATES,
  abortUncommitted,
  adminStatus,
  applyRecordingEvent,
  applyRecordingEvents,
  canAccess,
  canReportDestroyed,
  canWriteSegments,
  createRecording,
  isAbortPath,
  type Recording,
  type RecordingEvent,
  type RecordingEventType,
  type RecordingState,
} from '../src/index.js';
import { loadVector } from './helpers.js';

type VEvent = {
  type: RecordingEventType;
  recordingId?: string;
  epoch?: number;
  expect: { state: RecordingState; accepted: boolean; changed: boolean; reason?: string };
};
type VCase = {
  name: string;
  recording: { recordingId: string; epoch: number };
  events: VEvent[];
  final: { canAccess: boolean; canWriteSegments: boolean; canReportDestroyed: boolean; adminStatus: string };
};

describe('recording lifecycle — test vectors', () => {
  const vec = loadVector<{ cases: VCase[] }>('recording/lifecycle.json');
  for (const c of vec.cases) {
    it(c.name, () => {
      let r = createRecording(c.recording.recordingId, c.recording.epoch);
      c.events.forEach((e, i) => {
        const ev: RecordingEvent = {
          type: e.type,
          recordingId: e.recordingId ?? r.recordingId,
          epoch: e.epoch ?? r.epoch,
        };
        const res = applyRecordingEvent(r, ev);
        r = res.recording;
        const got = { state: r.state, accepted: res.accepted, changed: res.changed, reason: res.reason };
        expect(got, `${c.name} #${i} ${e.type}`).toEqual({ ...e.expect, reason: e.expect.reason });
      });
      expect({
        canAccess: canAccess(r.state),
        canWriteSegments: canWriteSegments(r.state),
        canReportDestroyed: canReportDestroyed(r.state),
        adminStatus: adminStatus(r),
      }).toEqual(c.final);
    });
  }
});

// ───── 競爭測試：所有事件交錯順序 ─────

function permutations<T>(xs: readonly T[]): T[][] {
  if (xs.length <= 1) return [xs.slice()];
  return xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));
}

const RACE_EVENTS: RecordingEventType[] = [
  'STOP_REQUESTED',
  'STOP_CONFIRMED',
  'FAULT',
  'LEASE_EXPIRED',
  'DISCONNECTED',
  'DESTROY_FAILED',
  'DESTROY_SUCCEEDED',
];
const ABORTS = new Set<RecordingEventType>(['FAULT', 'LEASE_EXPIRED', 'DISCONNECTED', 'ABORT']);

describe('recording lifecycle — 正常停止／故障競爭（全排列 7! = 5040）', () => {
  const perms = permutations(RACE_EVENTS);

  it('不變量在每一種交錯下都成立', () => {
    expect(perms.length).toBe(5040);
    for (const order of perms) {
      let r: Recording = createRecording('rec', 1);
      const seen: RecordingState[] = [r.state];
      let lastVersion = r.version;
      for (const t of order) {
        const res = applyRecordingEvent(r, { type: t, recordingId: 'rec', epoch: 1 });
        // 版本只在狀態改變時遞增
        expect(res.recording.version).toBe(res.changed ? lastVersion + 1 : lastVersion);
        if (res.changed) expect(res.recording.state).not.toBe(r.state);
        r = res.recording;
        lastVersion = r.version;
        seen.push(r.state);
      }
      const idx = (t: RecordingEventType) => order.indexOf(t);
      const firstAbort = Math.min(...order.filter((t) => ABORTS.has(t)).map(idx));
      const shouldCommit = idx('STOP_REQUESTED') < idx('STOP_CONFIRMED') && idx('STOP_CONFIRMED') < firstAbort;
      const label = order.join(',');

      // 1. 只有「先停止、再確認、且確認早於任何故障」才會 COMMITTED
      expect(r.state === 'COMMITTED', label).toBe(shouldCommit);
      // 2. 一旦進入中止路徑，永遠不會離開（不可能再提交）
      const firstAbortPos = seen.findIndex(isAbortPath);
      if (firstAbortPos >= 0) for (const s of seen.slice(firstAbortPos)) expect(isAbortPath(s), label).toBe(true);
      // 3. COMMITTED 之後永不變動
      const commitPos = seen.indexOf('COMMITTED');
      if (commitPos >= 0) for (const s of seen.slice(commitPos)) expect(s, label).toBe('COMMITTED');
      // 4. 只有中止後收到 DESTROY_SUCCEEDED 才 DESTROYED；中止後先失敗、未成功前停在 DESTRUCTION_PENDING
      if (!shouldCommit) {
        const destroyedAfterAbort = idx('DESTROY_SUCCEEDED') > firstAbort;
        const failedAfterAbort = idx('DESTROY_FAILED') > firstAbort;
        const expected: RecordingState = destroyedAfterAbort
          ? 'DESTROYED'
          : failedAfterAbort
            ? 'DESTRUCTION_PENDING'
            : 'ABORTING';
        expect(r.state, label).toBe(expected);
      }
      // 5. 存取只在 COMMITTED；回報已銷毀只在 DESTROYED
      expect(canAccess(r.state)).toBe(r.state === 'COMMITTED');
      expect(canReportDestroyed(r.state)).toBe(r.state === 'DESTROYED');
    }
  });

  it('序列化套用：同時到達的 STOP_CONFIRMED 與 FAULT，先套用者勝，且結果互斥', () => {
    const fin = applyRecordingEvent(createRecording('rec', 1), { type: 'STOP_REQUESTED', recordingId: 'rec', epoch: 1 }).recording;
    const a = applyRecordingEvents(fin, [
      { type: 'STOP_CONFIRMED', recordingId: 'rec', epoch: 1 },
      { type: 'FAULT', recordingId: 'rec', epoch: 1 },
    ]);
    const b = applyRecordingEvents(fin, [
      { type: 'FAULT', recordingId: 'rec', epoch: 1 },
      { type: 'STOP_CONFIRMED', recordingId: 'rec', epoch: 1 },
    ]);
    expect(a.state).toBe('COMMITTED');
    expect(b.state).toBe('ABORTING');
  });

  it('CAS：以過期 version 為基準的寫入可被呼叫端偵測', () => {
    const base = createRecording('rec', 1);
    const w1 = applyRecordingEvent(base, { type: 'FAULT', recordingId: 'rec', epoch: 1 });
    const w2 = applyRecordingEvent(base, { type: 'STOP_REQUESTED', recordingId: 'rec', epoch: 1 });
    // 兩個寫入者都以 version 0 為基準；store 只接受第一個 (version 0→1)，第二個 CAS 失敗後須以新狀態重套：
    expect(w1.recording.version).toBe(1);
    expect(w2.recording.version).toBe(1);
    const retried = applyRecordingEvent(w1.recording, { type: 'STOP_REQUESTED', recordingId: 'rec', epoch: 1 });
    expect(retried.accepted).toBe(false);
    expect(retried.recording.state).toBe('ABORTING');
  });
});

describe('分享層級故障', () => {
  it('abortUncommitted 中止所有未提交錄影，已提交的獨立錄影不受影響', () => {
    const ev = (r: Recording, type: RecordingEventType) => ({ type, recordingId: r.recordingId, epoch: r.epoch });
    let committed = createRecording('rec-old', 1);
    committed = applyRecordingEvents(committed, [ev(committed, 'STOP_REQUESTED'), ev(committed, 'STOP_CONFIRMED')]);
    const active = createRecording('rec-new', 2);
    let finalizing = createRecording('rec-fin', 3);
    finalizing = applyRecordingEvent(finalizing, ev(finalizing, 'STOP_REQUESTED')).recording;

    const out = abortUncommitted([committed, active, finalizing]);
    expect(out.map((r) => r.state)).toEqual(['COMMITTED', 'ABORTING', 'ABORTING']);
    expect(out[1]!.abortCause).toBe('FAULT');
    // 重複呼叫冪等
    expect(abortUncommitted(out).map((r) => r.state)).toEqual(['COMMITTED', 'ABORTING', 'ABORTING']);
  });

  it('錄影未啟用時管理者介面顯示 not_enabled，不假稱已銷毀', () => {
    expect(adminStatus(null)).toBe('not_enabled');
  });

  it('所有狀態都有 adminStatus', () => {
    for (const s of RECORDING_STATES) {
      const r: Recording = { ...createRecording('x', 1), state: s };
      expect(adminStatus(r)).toBeTypeOf('string');
    }
  });
});
