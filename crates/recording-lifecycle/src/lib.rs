//! 錄影生命週期純狀態機（移植自 `packages/privacy-core/src/recording/lifecycle.ts`，
//! 規格見 architecture-v0.2 §5.1、§5.2、§11.3b；行為以 test-vectors 為準）。
//!
//!   RECORDING ─STOP_REQUESTED→ FINALIZING ─STOP_CONFIRMED→ COMMITTED
//!   RECORDING／FINALIZING ─FAULT|LEASE_EXPIRED|DISCONNECTED|ABORT→ ABORTING
//!   ABORTING ─DESTROY_SUCCEEDED→ DESTROYED；ABORTING ─DESTROY_FAILED→ DESTRUCTION_PENDING（重試）
//!
//! 同一錄影的事件必須序列化套用（先到者勝）；呼叫端以 `version` 做 compare-and-set。

#![forbid(unsafe_code)]

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum RecordingState {
    Recording,
    Finalizing,
    Committed,
    Aborting,
    DestructionPending,
    Destroyed,
}

pub const RECORDING_STATES: [RecordingState; 6] = [
    RecordingState::Recording,
    RecordingState::Finalizing,
    RecordingState::Committed,
    RecordingState::Aborting,
    RecordingState::DestructionPending,
    RecordingState::Destroyed,
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum AbortCause {
    Fault,
    LeaseExpired,
    Disconnected,
    Abort,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum RecordingEventType {
    StopRequested,
    StopConfirmed,
    Fault,
    LeaseExpired,
    Disconnected,
    Abort,
    DestroySucceeded,
    DestroyFailed,
}

impl RecordingEventType {
    pub fn abort_cause(self) -> Option<AbortCause> {
        match self {
            Self::Fault => Some(AbortCause::Fault),
            Self::LeaseExpired => Some(AbortCause::LeaseExpired),
            Self::Disconnected => Some(AbortCause::Disconnected),
            Self::Abort => Some(AbortCause::Abort),
            _ => None,
        }
    }
}

impl From<AbortCause> for RecordingEventType {
    fn from(c: AbortCause) -> Self {
        match c {
            AbortCause::Fault => Self::Fault,
            AbortCause::LeaseExpired => Self::LeaseExpired,
            AbortCause::Disconnected => Self::Disconnected,
            AbortCause::Abort => Self::Abort,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingEvent {
    #[serde(rename = "type")]
    pub kind: RecordingEventType,
    pub recording_id: String,
    pub epoch: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ApplyReason {
    WrongRecording,
    StaleEpoch,
    AbortedCannotCommit,
    AlreadyCommitted,
    NotFinalizing,
    NotAborting,
    Idempotent,
}

/// 單次錄影。欄位私有：狀態只能經 [`Recording::apply`] 改變。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Recording {
    recording_id: String,
    epoch: u64,
    state: RecordingState,
    version: u64,
    abort_cause: Option<AbortCause>,
    destroy_attempts: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApplyResult {
    pub recording: Recording,
    /// 事件被接受（含冪等的 no-op）。
    pub accepted: bool,
    /// 狀態是否實際改變。
    pub changed: bool,
    pub reason: Option<ApplyReason>,
}

impl Recording {
    pub fn new(recording_id: impl Into<String>, epoch: u64) -> Self {
        Self {
            recording_id: recording_id.into(),
            epoch,
            state: RecordingState::Recording,
            version: 0,
            abort_cause: None,
            destroy_attempts: 0,
        }
    }
    pub fn recording_id(&self) -> &str {
        &self.recording_id
    }
    pub fn epoch(&self) -> u64 {
        self.epoch
    }
    pub fn state(&self) -> RecordingState {
        self.state
    }
    /// 每次狀態實際改變時 +1，供 compare-and-set。
    pub fn version(&self) -> u64 {
        self.version
    }
    pub fn abort_cause(&self) -> Option<AbortCause> {
        self.abort_cause
    }
    pub fn destroy_attempts(&self) -> u32 {
        self.destroy_attempts
    }

    /// 產生帶有本錄影 id／epoch 的事件。
    pub fn event(&self, kind: RecordingEventType) -> RecordingEvent {
        RecordingEvent { kind, recording_id: self.recording_id.clone(), epoch: self.epoch }
    }

    fn to(&self, state: RecordingState, f: impl FnOnce(&mut Recording)) -> ApplyResult {
        let mut r = self.clone();
        r.state = state;
        r.version += 1;
        f(&mut r);
        ApplyResult { recording: r, accepted: true, changed: true, reason: None }
    }
    fn noop(&self) -> ApplyResult {
        ApplyResult { recording: self.clone(), accepted: true, changed: false, reason: Some(ApplyReason::Idempotent) }
    }
    fn refuse(&self, reason: ApplyReason) -> ApplyResult {
        ApplyResult { recording: self.clone(), accepted: false, changed: false, reason: Some(reason) }
    }

    /// 純函式套用一個事件，回傳新錄影與結果。
    pub fn apply(&self, ev: &RecordingEvent) -> ApplyResult {
        use RecordingEventType as E;
        use RecordingState as S;

        if ev.recording_id != self.recording_id {
            return self.refuse(ApplyReason::WrongRecording);
        }
        if ev.epoch != self.epoch {
            return self.refuse(ApplyReason::StaleEpoch);
        }
        let s = self.state;

        if let Some(cause) = ev.kind.abort_cause() {
            return match s {
                S::Recording | S::Finalizing => self.to(S::Aborting, |r| r.abort_cause = Some(cause)),
                S::Committed => self.refuse(ApplyReason::AlreadyCommitted),
                S::Aborting | S::DestructionPending | S::Destroyed => self.noop(),
            };
        }

        match ev.kind {
            E::StopRequested => match s {
                S::Recording => self.to(S::Finalizing, |_| {}),
                S::Finalizing | S::Committed => self.noop(),
                _ => self.refuse(ApplyReason::AbortedCannotCommit),
            },
            E::StopConfirmed => match s {
                S::Finalizing => self.to(S::Committed, |_| {}),
                S::Committed => self.noop(),
                S::Recording => self.refuse(ApplyReason::NotFinalizing),
                _ => self.refuse(ApplyReason::AbortedCannotCommit),
            },
            E::DestroySucceeded => match s {
                S::Aborting | S::DestructionPending => self.to(S::Destroyed, |r| r.destroy_attempts += 1),
                S::Destroyed => self.noop(),
                _ => self.refuse(ApplyReason::NotAborting),
            },
            E::DestroyFailed => match s {
                S::Aborting => self.to(S::DestructionPending, |r| r.destroy_attempts += 1),
                S::DestructionPending => {
                    let mut r = self.clone();
                    r.destroy_attempts += 1;
                    ApplyResult { recording: r, accepted: true, changed: false, reason: None }
                }
                S::Destroyed => self.noop(),
                _ => self.refuse(ApplyReason::NotAborting),
            },
            // abort 類事件已在上方處理。
            E::Fault | E::LeaseExpired | E::Disconnected | E::Abort => self.refuse(ApplyReason::NotAborting),
        }
    }

    /// 依序套用一串事件，回傳最終錄影。
    pub fn apply_all<'a>(&self, events: impl IntoIterator<Item = &'a RecordingEvent>) -> Recording {
        events.into_iter().fold(self.clone(), |acc, ev| acc.apply(ev).recording)
    }
}

pub fn is_abort_path(s: RecordingState) -> bool {
    matches!(s, RecordingState::Aborting | RecordingState::DestructionPending | RecordingState::Destroyed)
}

/// 分享層級的重大故障：所有尚未 COMMITTED 的錄影一律中止；已 COMMITTED 的不受影響。
pub fn abort_uncommitted(recordings: &[Recording], cause: AbortCause) -> Vec<Recording> {
    recordings.iter().map(|r| r.apply(&r.event(cause.into())).recording).collect()
}

/// 可寫入新片段：只有 RECORDING。
pub fn can_write_segments(s: RecordingState) -> bool {
    s == RecordingState::Recording
}
/// 可下載／播放：只有 COMMITTED。
pub fn can_access(s: RecordingState) -> bool {
    s == RecordingState::Committed
}
/// 可回報「已銷毀」：只有 DESTROYED。
pub fn can_report_destroyed(s: RecordingState) -> bool {
    s == RecordingState::Destroyed
}
/// 終態。DESTRUCTION_PENDING 不是終態，需持續重試。
pub fn is_final_recording_state(s: RecordingState) -> bool {
    matches!(s, RecordingState::Committed | RecordingState::Destroyed)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AdminRecordingStatus {
    Recording,
    Finalizing,
    Saved,
    Destroying,
    Destroyed,
    NotEnabled,
}

/// 管理者介面狀態（§5.3）。錄影未啟用時傳 `None`，顯示 not_enabled，不假稱曾銷毀。
pub fn admin_status(r: Option<&Recording>) -> AdminRecordingStatus {
    match r.map(Recording::state) {
        None => AdminRecordingStatus::NotEnabled,
        Some(RecordingState::Recording) => AdminRecordingStatus::Recording,
        Some(RecordingState::Finalizing) => AdminRecordingStatus::Finalizing,
        Some(RecordingState::Committed) => AdminRecordingStatus::Saved,
        Some(RecordingState::Aborting | RecordingState::DestructionPending) => AdminRecordingStatus::Destroying,
        Some(RecordingState::Destroyed) => AdminRecordingStatus::Destroyed,
    }
}
