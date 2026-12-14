/**
 * 錄影生命週期純狀態機（architecture-v0.2 §5.1、§5.2、§11.3b）。
 *
 *   RECORDING ──STOP_REQUESTED──▶ FINALIZING ──STOP_CONFIRMED──▶ COMMITTED
 *       │                            │
 *       └──FAULT/LEASE_EXPIRED/DISCONNECTED/ABORT──┴──▶ ABORTING ──DESTROY_SUCCEEDED──▶ DESTROYED
 *                                                          │  ▲
 *                                          DESTROY_FAILED  ▼  │ DESTROY_SUCCEEDED
 *                                                   DESTRUCTION_PENDING（DESTROY_FAILED 保持）
 *
 * 規則：
 * - 只有明確正常停止且經服務端確認（STOP_CONFIRMED）才能 COMMITTED。
 * - 提交前發生故障／租約逾期／斷線 → ABORTING，之後永遠不得提交。
 * - STOP 未確認就斷線視為異常（DISCONNECTED → ABORTING），不猜測使用者已正常停止。
 * - ABORT 及各種故障事件在中止路徑上冪等。
 * - COMMITTED 是獨立完成物：之後的故障不影響它。
 * - 事件須帶相同 recordingId 與 epoch，否則視為過期事件而忽略。
 * - 未驗證銷毀完成前不得回報「已銷毀」：只有 DESTROYED 可回報。
 * 同一 recording 的事件以序列化（原子）方式套用：先到者勝；本模組是純函式 reducer，呼叫端負責單一寫入者／CAS。
 */

export const RECORDING_STATES = [
  'RECORDING',
  'FINALIZING',
  'COMMITTED',
  'ABORTING',
  'DESTRUCTION_PENDING',
  'DESTROYED',
] as const;
export type RecordingState = (typeof RECORDING_STATES)[number];

export type AbortCause = 'FAULT' | 'LEASE_EXPIRED' | 'DISCONNECTED' | 'ABORT';

export type RecordingEventType =
  | 'STOP_REQUESTED'
  | 'STOP_CONFIRMED'
  | AbortCause
  | 'DESTROY_SUCCEEDED'
  | 'DESTROY_FAILED';

export type RecordingEvent = { type: RecordingEventType; recordingId: string; epoch: number };

export type Recording = Readonly<{
  recordingId: string;
  epoch: number;
  state: RecordingState;
  /** 每次狀態實際改變時 +1，供呼叫端做 compare-and-set。 */
  version: number;
  abortCause?: AbortCause;
  destroyAttempts: number;
}>;

export type ApplyResult = {
  recording: Recording;
  /** 事件被接受（含冪等的 no-op）。 */
  accepted: boolean;
  /** 狀態是否實際改變。 */
  changed: boolean;
  reason?:
    | 'WRONG_RECORDING'
    | 'STALE_EPOCH'
    | 'ABORTED_CANNOT_COMMIT'
    | 'ALREADY_COMMITTED'
    | 'NOT_FINALIZING'
    | 'NOT_ABORTING'
    | 'IDEMPOTENT';
};

export function createRecording(recordingId: string, epoch: number): Recording {
  return { recordingId, epoch, state: 'RECORDING', version: 0, destroyAttempts: 0 };
}

const ABORT_PATH: readonly RecordingState[] = ['ABORTING', 'DESTRUCTION_PENDING', 'DESTROYED'];
const ABORT_CAUSES: readonly RecordingEventType[] = ['FAULT', 'LEASE_EXPIRED', 'DISCONNECTED', 'ABORT'];

export function isAbortPath(s: RecordingState): boolean {
  return ABORT_PATH.includes(s);
}

function to(r: Recording, state: RecordingState, extra: Partial<Recording> = {}): ApplyResult {
  return { recording: { ...r, ...extra, state, version: r.version + 1 }, accepted: true, changed: true };
}
const noop = (r: Recording, reason: ApplyResult['reason'] = 'IDEMPOTENT'): ApplyResult => ({
  recording: r,
  accepted: true,
  changed: false,
  reason,
});
const refuse = (r: Recording, reason: NonNullable<ApplyResult['reason']>): ApplyResult => ({
  recording: r,
  accepted: false,
  changed: false,
  reason,
});

export function applyRecordingEvent(r: Recording, ev: RecordingEvent): ApplyResult {
  if (ev.recordingId !== r.recordingId) return refuse(r, 'WRONG_RECORDING');
  if (ev.epoch !== r.epoch) return refuse(r, 'STALE_EPOCH');

  const s = r.state;

  if (ABORT_CAUSES.includes(ev.type)) {
    if (s === 'RECORDING' || s === 'FINALIZING') return to(r, 'ABORTING', { abortCause: ev.type as AbortCause });
    if (s === 'COMMITTED') return refuse(r, 'ALREADY_COMMITTED');
    return noop(r); // 已在中止路徑上：冪等
  }

  switch (ev.type) {
    case 'STOP_REQUESTED':
      if (s === 'RECORDING') return to(r, 'FINALIZING');
      if (s === 'FINALIZING' || s === 'COMMITTED') return noop(r);
      return refuse(r, 'ABORTED_CANNOT_COMMIT');
    case 'STOP_CONFIRMED':
      if (s === 'FINALIZING') return to(r, 'COMMITTED');
      if (s === 'COMMITTED') return noop(r);
      if (s === 'RECORDING') return refuse(r, 'NOT_FINALIZING');
      return refuse(r, 'ABORTED_CANNOT_COMMIT');
    case 'DESTROY_SUCCEEDED':
      if (s === 'ABORTING' || s === 'DESTRUCTION_PENDING')
        return to(r, 'DESTROYED', { destroyAttempts: r.destroyAttempts + 1 });
      if (s === 'DESTROYED') return noop(r);
      return refuse(r, 'NOT_ABORTING');
    case 'DESTROY_FAILED':
      if (s === 'ABORTING') return to(r, 'DESTRUCTION_PENDING', { destroyAttempts: r.destroyAttempts + 1 });
      if (s === 'DESTRUCTION_PENDING')
        return { recording: { ...r, destroyAttempts: r.destroyAttempts + 1 }, accepted: true, changed: false };
      if (s === 'DESTROYED') return noop(r);
      return refuse(r, 'NOT_ABORTING');
    default:
      return refuse(r, 'NOT_ABORTING');
  }
}

/** 依序套用一串事件，回傳最終錄影。 */
export function applyRecordingEvents(r: Recording, events: readonly RecordingEvent[]): Recording {
  return events.reduce((acc, ev) => applyRecordingEvent(acc, ev).recording, r);
}

/**
 * 分享層級的重大故障：所有尚未 COMMITTED 的錄影一律中止；已 COMMITTED 的不受影響。
 */
export function abortUncommitted(recordings: readonly Recording[], cause: AbortCause = 'FAULT'): Recording[] {
  return recordings.map(
    (r) => applyRecordingEvent(r, { type: cause, recordingId: r.recordingId, epoch: r.epoch }).recording,
  );
}

// ───────────── 衍生權限 ─────────────

/** 可寫入新片段：只有 RECORDING。 */
export const canWriteSegments = (s: RecordingState): boolean => s === 'RECORDING';
/** 可下載／播放／產生正常索引：只有 COMMITTED。其他狀態一律封鎖存取。 */
export const canAccess = (s: RecordingState): boolean => s === 'COMMITTED';
/** 可對外回報「已銷毀」：只有 DESTROYED（密鑰銷毀與所有位置清理都已驗證）。 */
export const canReportDestroyed = (s: RecordingState): boolean => s === 'DESTROYED';
/** 終態（不會再因事件改變）。DESTRUCTION_PENDING 不是終態，需持續重試。 */
export const isFinalRecordingState = (s: RecordingState): boolean => s === 'COMMITTED' || s === 'DESTROYED';

/** 管理者介面狀態（§5.3）。錄影未開啟時由呼叫端顯示 'not_enabled'。 */
export type AdminRecordingStatus = 'recording' | 'finalizing' | 'saved' | 'destroying' | 'destroyed' | 'not_enabled';

export function adminStatus(r: Recording | null): AdminRecordingStatus {
  if (!r) return 'not_enabled';
  switch (r.state) {
    case 'RECORDING':
      return 'recording';
    case 'FINALIZING':
      return 'finalizing';
    case 'COMMITTED':
      return 'saved';
    case 'ABORTING':
    case 'DESTRUCTION_PENDING':
      return 'destroying';
    case 'DESTROYED':
      return 'destroyed';
  }
}
