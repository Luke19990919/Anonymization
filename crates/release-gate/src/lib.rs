//! 逐幀狀態機與 release gate（移植自 `packages/privacy-core/src/gate/`，行為以 test-vectors 為準）。
//!
//!   CAPTURED → TRIAGED → (CACHE_VALID | SAFE | FULL_ANALYSIS) → MASK_READY → SANITIZED → RELEASED
//!   任何非終態 → REJECTED。RELEASED／REJECTED 為終態。
//!
//! `RELEASED` 只能經 [`release_gate`] 或 [`release`] 產生（沒有公開的 mark_released）。
//! [`release`] 另外把 [`SanitizedFrame`] 包成 [`ReleasedFrame`]：媒體出口只收 `ReleasedFrame`，
//! 外部無法建構，所以未經 gate 的影格在型別上就送不出去。
//!
//! ```compile_fail
//! use release_gate::ReleasedFrame;
//! fn forge(s: frame_contracts::SanitizedFrame) -> ReleasedFrame { ReleasedFrame { sanitized: s } }
//! ```

#![forbid(unsafe_code)]

use std::fmt;

use frame_contracts::{FrameState, SanitizedFrame};
use serde::{Deserialize, Serialize};

// ───────────── 狀態轉移表 ─────────────

pub fn allowed_next(from: FrameState) -> &'static [FrameState] {
    use FrameState::*;
    match from {
        Captured => &[Triaged, Rejected],
        Triaged => &[CacheValid, Safe, FullAnalysis, Rejected],
        CacheValid | Safe | FullAnalysis => &[MaskReady, Rejected],
        MaskReady => &[Sanitized, Rejected],
        Sanitized => &[Released, Rejected],
        Released | Rejected => &[],
    }
}

pub fn can_transition(from: FrameState, to: FrameState) -> bool {
    allowed_next(from).contains(&to)
}

pub fn is_terminal(s: FrameState) -> bool {
    matches!(s, FrameState::Released | FrameState::Rejected)
}

/// 分流結果（risk-router）。UNKNOWN 與 RISK 一律走完整分析。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum TriageOutcome {
    CacheValid,
    Safe,
    Risk,
    Unknown,
}

pub fn route_triage(outcome: TriageOutcome) -> FrameState {
    match outcome {
        TriageOutcome::CacheValid => FrameState::CacheValid,
        TriageOutcome::Safe => FrameState::Safe,
        TriageOutcome::Risk | TriageOutcome::Unknown => FrameState::FullAnalysis,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum RejectReason {
    DeadlineExceeded,
    Incomplete,
    StaleVersion,
    ClockAnomaly,
    SourceError,
    AnalysisFailed,
    Unlocatable,
    PipelineFault,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GateError {
    InvalidTransition { from: FrameState, to: FrameState },
    AlreadyReleased { frame_id: String },
}

impl GateError {
    /// 與 test-vectors 使用的錯誤代碼相同。
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidTransition { .. } => "INVALID_TRANSITION",
            Self::AlreadyReleased { .. } => "ALREADY_RELEASED",
        }
    }
}

impl fmt::Display for GateError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidTransition { from, to } => write!(f, "invalid frame transition {from:?} → {to:?}"),
            Self::AlreadyReleased { frame_id } => write!(f, "frame {frame_id} was already released"),
        }
    }
}
impl std::error::Error for GateError {}

// ───────────── Frame 紀錄 ─────────────

/// 單一影格的處理狀態紀錄（不含畫面內容）。欄位私有：狀態只能經本模組的函式推進。
#[derive(Debug, PartialEq)]
pub struct Frame {
    frame_id: String,
    captured_at_ms: f64,
    geometry_version: u64,
    state: FrameState,
    path: Vec<FrameState>,
    reject_reason: Option<RejectReason>,
}

impl Frame {
    pub fn new(frame_id: impl Into<String>, captured_at_ms: f64, geometry_version: u64) -> Self {
        Self {
            frame_id: frame_id.into(),
            captured_at_ms,
            geometry_version,
            state: FrameState::Captured,
            path: vec![FrameState::Captured],
            reject_reason: None,
        }
    }
    pub fn frame_id(&self) -> &str {
        &self.frame_id
    }
    pub fn captured_at_ms(&self) -> f64 {
        self.captured_at_ms
    }
    pub fn geometry_version(&self) -> u64 {
        self.geometry_version
    }
    pub fn state(&self) -> FrameState {
        self.state
    }
    /// 經過的狀態（含目前），供稽核。
    pub fn path(&self) -> &[FrameState] {
        &self.path
    }
    pub fn reject_reason(&self) -> Option<RejectReason> {
        self.reject_reason
    }

    fn set(&mut self, to: FrameState) {
        self.state = to;
        self.path.push(to);
    }

    /// 推進狀態。不能用來進入 RELEASED／REJECTED（分別用 gate 與 [`Frame::reject`]）。失敗時影格不變。
    pub fn transition(&mut self, to: FrameState) -> Result<(), GateError> {
        if is_terminal(to) || !can_transition(self.state, to) {
            return Err(GateError::InvalidTransition { from: self.state, to });
        }
        self.set(to);
        Ok(())
    }

    /// 任何非終態都可拒絕；已 REJECTED 時冪等；RELEASED 不可再拒絕。
    pub fn reject(&mut self, reason: RejectReason) -> Result<(), GateError> {
        if self.state == FrameState::Rejected {
            return Ok(());
        }
        if !can_transition(self.state, FrameState::Rejected) {
            return Err(GateError::InvalidTransition { from: self.state, to: FrameState::Rejected });
        }
        self.set(FrameState::Rejected);
        self.reject_reason = Some(reason);
        Ok(())
    }

    fn mark_released(&mut self) {
        debug_assert!(can_transition(self.state, FrameState::Released));
        self.set(FrameState::Released);
    }
}

// ───────────── Release gate ─────────────

pub const DEFAULT_DEADLINE_MS: f64 = 1500.0;
/// 暫定值（約 30fps 下 1 秒），需原型量測後校準並凍結。
pub const DEFAULT_CONSECUTIVE_REJECT_THRESHOLD: u32 = 30;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ReleaseGateConfig {
    deadline_ms: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct InvalidConfig;

impl fmt::Display for InvalidConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("invalid gate configuration")
    }
}
impl std::error::Error for InvalidConfig {}

impl ReleaseGateConfig {
    pub fn new(deadline_ms: f64) -> Result<Self, InvalidConfig> {
        if deadline_ms.is_finite() && deadline_ms > 0.0 { Ok(Self { deadline_ms }) } else { Err(InvalidConfig) }
    }
    pub fn deadline_ms(&self) -> f64 {
        self.deadline_ms
    }
}

impl Default for ReleaseGateConfig {
    fn default() -> Self {
        Self { deadline_ms: DEFAULT_DEADLINE_MS }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct ReleaseContext {
    /// 目前的幾何／來源版本；提供時，影格版本不符即拒絕。
    pub current_geometry_version: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GateDecision {
    Released,
    Rejected(RejectReason),
}

/// 擷取後經過時間是否超過期限（等於期限仍算未逾期）。
pub fn is_overdue(frame: &Frame, now_ms: f64, cfg: &ReleaseGateConfig) -> bool {
    now_ms - frame.captured_at_ms > cfg.deadline_ms
}

/// COMPLETE = 已走完管線並產生隔離的遮蔽輸出（SANITIZED）。
pub fn is_complete(frame: &Frame) -> bool {
    frame.state == FrameState::Sanitized
}

/// 只有 COMPLETE 且未逾期（且版本一致）的影格可以放行，其他一律 REJECTED。
/// 檢查順序：時鐘異常 → 逾期 → 版本 → 完整性。已 REJECTED 回傳原理由；已 RELEASED 回傳錯誤。
pub fn release_gate(
    frame: &mut Frame,
    now_ms: f64,
    cfg: &ReleaseGateConfig,
    ctx: &ReleaseContext,
) -> Result<GateDecision, GateError> {
    match frame.state {
        FrameState::Released => return Err(GateError::AlreadyReleased { frame_id: frame.frame_id.clone() }),
        FrameState::Rejected => {
            return Ok(GateDecision::Rejected(frame.reject_reason.unwrap_or(RejectReason::PipelineFault)));
        }
        _ => {}
    }
    let reason = if !now_ms.is_finite() || now_ms < frame.captured_at_ms {
        Some(RejectReason::ClockAnomaly)
    } else if is_overdue(frame, now_ms, cfg) {
        Some(RejectReason::DeadlineExceeded)
    } else if ctx.current_geometry_version.is_some_and(|v| v != frame.geometry_version) {
        Some(RejectReason::StaleVersion)
    } else if !is_complete(frame) {
        Some(RejectReason::Incomplete)
    } else {
        None
    };
    match reason {
        Some(r) => {
            frame.reject(r)?;
            Ok(GateDecision::Rejected(r))
        }
        None => {
            frame.mark_released();
            Ok(GateDecision::Released)
        }
    }
}

/// 通過 gate 的遮蔽後影格。只能由 [`release`] 產生；媒體出口／錄影只接受此型別。
#[derive(Debug)]
pub struct ReleasedFrame {
    sanitized: SanitizedFrame,
}

impl ReleasedFrame {
    pub fn frame(&self) -> &SanitizedFrame {
        &self.sanitized
    }
}

/// 拒絕放行。被拒的 `SanitizedFrame` 已被丟棄（清零），不會回到呼叫端。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReleaseRefused {
    Rejected(RejectReason),
    Gate(GateError),
}

/// 對影格紀錄執行 gate，並在放行時把對應的 `SanitizedFrame` 包成 `ReleasedFrame`。
/// 遮蔽輸出的 frame_id／幾何版本必須與紀錄一致，否則以 SOURCE_ERROR 拒絕。
pub fn release(
    frame: &mut Frame,
    sanitized: SanitizedFrame,
    now_ms: f64,
    cfg: &ReleaseGateConfig,
    ctx: &ReleaseContext,
) -> Result<ReleasedFrame, ReleaseRefused> {
    let meta = sanitized.meta();
    if meta.frame_id != frame.frame_id || meta.geometry_version != frame.geometry_version {
        if frame.state == FrameState::Released {
            return Err(ReleaseRefused::Gate(GateError::AlreadyReleased { frame_id: frame.frame_id.clone() }));
        }
        frame.reject(RejectReason::SourceError).map_err(ReleaseRefused::Gate)?;
        return Err(ReleaseRefused::Rejected(frame.reject_reason.unwrap_or(RejectReason::SourceError)));
    }
    match release_gate(frame, now_ms, cfg, ctx).map_err(ReleaseRefused::Gate)? {
        GateDecision::Released => Ok(ReleasedFrame { sanitized }),
        GateDecision::Rejected(r) => Err(ReleaseRefused::Rejected(r)),
    }
}

/// 把所有已逾期的非終態影格標為 REJECTED（DEADLINE_EXCEEDED）。
pub fn sweep_overdue(frames: &mut [Frame], now_ms: f64, cfg: &ReleaseGateConfig) {
    for f in frames.iter_mut() {
        if !is_terminal(f.state) && is_overdue(f, now_ms, cfg) {
            // 非終態一定可以拒絕。
            let _ = f.reject(RejectReason::DeadlineExceeded);
        }
    }
}

// ───────────── 連續拒絕 → 終止分享 ─────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TerminationConfig {
    threshold: u32,
}

impl TerminationConfig {
    pub fn new(consecutive_reject_threshold: u32) -> Result<Self, InvalidConfig> {
        if consecutive_reject_threshold >= 1 {
            Ok(Self { threshold: consecutive_reject_threshold })
        } else {
            Err(InvalidConfig)
        }
    }
    pub fn threshold(&self) -> u32 {
        self.threshold
    }
}

impl Default for TerminationConfig {
    fn default() -> Self {
        Self { threshold: DEFAULT_CONSECUTIVE_REJECT_THRESHOLD }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum TerminationCause {
    ConsecutiveRejects,
    FatalFault,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct TerminationState {
    pub consecutive_rejects: u32,
    pub terminated: bool,
    pub cause: Option<TerminationCause>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FrameOutcome {
    Released,
    Rejected { fatal: bool },
}

/// RELEASED 歸零；REJECTED 累加，達門檻即終止；fatal 立即終止。終止為黏著狀態。
pub fn record_frame_outcome(
    state: TerminationState,
    outcome: FrameOutcome,
    cfg: &TerminationConfig,
) -> TerminationState {
    if state.terminated {
        return state;
    }
    match outcome {
        FrameOutcome::Released => TerminationState::default(),
        FrameOutcome::Rejected { fatal } => {
            let n = state.consecutive_rejects.saturating_add(1);
            if fatal {
                TerminationState { consecutive_rejects: n, terminated: true, cause: Some(TerminationCause::FatalFault) }
            } else if n >= cfg.threshold {
                TerminationState {
                    consecutive_rejects: n,
                    terminated: true,
                    cause: Some(TerminationCause::ConsecutiveRejects),
                }
            } else {
                TerminationState { consecutive_rejects: n, terminated: false, cause: None }
            }
        }
    }
}

/// 是否應觸發終止分享（不送黑畫面或凍結畫面）。
pub fn should_terminate(state: &TerminationState) -> bool {
    state.terminated
}
