//! egress 端驗證。[`EgressFrame`] 只能由 [`EgressVerifier::verify`] 產生，外部無法建構，也不可 Clone。
//!
//! 檢查順序（任一失敗即拒絕）：
//! 1. 結構：長度、magic、版本、保留欄位（[`ReleaseCertificate::decode`]）。
//! 2. Ed25519 `verify_strict`（拒絕可延展簽章與弱公鑰）。
//! 3. 尚未終止；session_id 一致；termination_epoch 等於目前 epoch。
//! 4. frame_id 嚴格大於最後一個「簽章有效且屬於本 session／epoch」的 frame_id（重放與亂序一律拒絕）。
//! 5. slot：索引在範圍內、目前未被持有、generation 等於預期值；尺寸與格式一致。
//! 6. 必要檢查位元齊全。
//! 7. 時間：captured ≤ released ≤ now；now − released ≤ 交接預算；now − captured ≤ deadline。
//! 8. 持有 controller 發的放行租約。
//!
//! 第 5 步通過後才失敗（6–8）時，slot 已合法交給 egress，但影格不可送出：
//! 回傳的 [`VerifyRejection::reclaim`] 必須送回 core（`SLOT_RETURN`），避免 slot 卡死。
//!
//! ```compile_fail
//! use egress_contracts::EgressFrame;
//! // 欄位私有：不能繞過 verify() 建構
//! fn forge(c: egress_contracts::ReleaseCertificate) -> EgressFrame { EgressFrame { cert: c } }
//! ```
//!
//! ```compile_fail
//! use egress_contracts::EgressFrame;
//! // 不可 Clone：同一張憑證不能被送出兩次
//! fn dup(f: &EgressFrame) -> EgressFrame { f.clone() }
//! ```

use std::fmt;

use ed25519_dalek::{Signature, VerifyingKey};

use crate::cert::{BODY_LEN, DecodeError, ReleaseCertificate, SIGNATURE_LEN, WIRE_LEN, checks};
use crate::sign::signing_message;

/// 預設交接預算：放行後 100ms 內必須被 egress 驗證（暫定值，原型校準後凍結；ADR-007）。
pub const DEFAULT_HANDOFF_BUDGET_NS: u64 = 100_000_000;
/// slot generation 從 1 開始；0 保留為無效。
pub const FIRST_GENERATION: u32 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SlotSpec {
    pub width: u32,
    pub height: u32,
    pub pixel_format: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VerifierConfig {
    pub handoff_budget_ns: u64,
}

impl Default for VerifierConfig {
    fn default() -> Self {
        Self { handoff_budget_ns: DEFAULT_HANDOFF_BUDGET_NS }
    }
}

/// 交還給 core 的 slot（`SLOT_RETURN` 訊息內容）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SlotReturn {
    pub slot_index: u16,
    pub slot_generation: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VerifyError {
    Malformed(DecodeError),
    BadPublicKey,
    BadSignature,
    Terminated,
    SessionMismatch,
    StaleEpoch { certificate: u32, current: u32 },
    Replay { frame_id: u64, last: u64 },
    SlotOutOfRange { slot_index: u16 },
    SlotHeld { slot_index: u16 },
    GenerationMismatch { expected: u32, actual: u32 },
    FormatMismatch,
    MissingRequiredChecks { missing: u32 },
    ClockAnomaly,
    HandoffExpired,
    DeadlineExceeded,
    NoLease,
}

impl VerifyError {
    /// 穩定代碼，供 telemetry 與測試向量使用（不含內容）。
    pub fn code(&self) -> &'static str {
        match self {
            Self::Malformed(_) => "MALFORMED",
            Self::BadPublicKey => "BAD_PUBLIC_KEY",
            Self::BadSignature => "BAD_SIGNATURE",
            Self::Terminated => "TERMINATED",
            Self::SessionMismatch => "SESSION_MISMATCH",
            Self::StaleEpoch { .. } => "STALE_EPOCH",
            Self::Replay { .. } => "REPLAY",
            Self::SlotOutOfRange { .. } => "SLOT_OUT_OF_RANGE",
            Self::SlotHeld { .. } => "SLOT_HELD",
            Self::GenerationMismatch { .. } => "GENERATION_MISMATCH",
            Self::FormatMismatch => "FORMAT_MISMATCH",
            Self::MissingRequiredChecks { .. } => "MISSING_REQUIRED_CHECKS",
            Self::ClockAnomaly => "CLOCK_ANOMALY",
            Self::HandoffExpired => "HANDOFF_EXPIRED",
            Self::DeadlineExceeded => "DEADLINE_EXCEEDED",
            Self::NoLease => "NO_LEASE",
        }
    }
}

impl fmt::Display for VerifyError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "release certificate rejected: {}", self.code())
    }
}
impl std::error::Error for VerifyError {}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VerifyRejection {
    pub error: VerifyError,
    /// slot 已合法交給 egress、但影格不可送出時，必須送回 core 的 slot。
    pub reclaim: Option<SlotReturn>,
}

impl From<VerifyError> for VerifyRejection {
    fn from(error: VerifyError) -> Self {
        Self { error, reclaim: None }
    }
}

/// 通過驗證、可交給編碼器的影格憑據。只能由 [`EgressVerifier::verify`] 產生。
#[derive(Debug)]
pub struct EgressFrame {
    cert: ReleaseCertificate,
}

impl EgressFrame {
    pub fn certificate(&self) -> &ReleaseCertificate {
        &self.cert
    }
    pub fn frame_id(&self) -> u64 {
        self.cert.frame_id
    }
    pub fn slot_index(&self) -> u16 {
        self.cert.slot_index
    }
}

#[derive(Debug, Clone, Copy)]
struct SlotState {
    spec: SlotSpec,
    next_generation: u32,
    held: bool,
}

/// egress 端的憑證驗證狀態（每個 session 一個）。
#[derive(Debug)]
pub struct EgressVerifier {
    key: VerifyingKey,
    session_id: [u8; 16],
    epoch: u32,
    terminated: bool,
    last_frame_id: Option<u64>,
    slots: Vec<SlotState>,
    lease_until_ns: Option<u64>,
    cfg: VerifierConfig,
}

impl EgressVerifier {
    pub fn new(
        public_key: &[u8; 32],
        session_id: [u8; 16],
        epoch: u32,
        slots: &[SlotSpec],
        cfg: VerifierConfig,
    ) -> Result<Self, VerifyError> {
        let key = VerifyingKey::from_bytes(public_key).map_err(|_| VerifyError::BadPublicKey)?;
        if key.is_weak() {
            return Err(VerifyError::BadPublicKey);
        }
        Ok(Self {
            key,
            session_id,
            epoch,
            terminated: false,
            last_frame_id: None,
            slots: slots
                .iter()
                .map(|&spec| SlotState { spec, next_generation: FIRST_GENERATION, held: false })
                .collect(),
            lease_until_ns: None,
            cfg,
        })
    }

    /// controller 發放（或續期）放行租約。
    pub fn grant_lease(&mut self, until_ns: u64) {
        self.lease_until_ns = Some(until_ns);
    }

    /// 收到 TERMINATE：之後的所有憑證一律拒絕（含尚未送出的）。新分享須建立新的 verifier。
    pub fn terminate(&mut self, new_epoch: u32) {
        self.terminated = true;
        self.epoch = self.epoch.max(new_epoch);
        self.lease_until_ns = None;
    }

    pub fn is_terminated(&self) -> bool {
        self.terminated
    }

    pub fn verify(&mut self, wire: &[u8], now_ns: u64) -> Result<EgressFrame, VerifyRejection> {
        // 1. 結構
        if wire.len() != WIRE_LEN {
            return Err(
                VerifyError::Malformed(DecodeError::WrongLength { expected: WIRE_LEN, actual: wire.len() }).into()
            );
        }
        let (body, sig) = wire.split_at(BODY_LEN);
        let cert = ReleaseCertificate::decode(body).map_err(VerifyError::Malformed)?;

        // 2. 簽章
        let mut body_arr = [0u8; BODY_LEN];
        body_arr.copy_from_slice(body);
        let mut sig_arr = [0u8; SIGNATURE_LEN];
        sig_arr.copy_from_slice(sig);
        let signature = Signature::from_bytes(&sig_arr);
        self.key.verify_strict(&signing_message(&body_arr), &signature).map_err(|_| VerifyError::BadSignature)?;

        // 3. session／epoch
        if self.terminated {
            return Err(VerifyError::Terminated.into());
        }
        if cert.session_id != self.session_id {
            return Err(VerifyError::SessionMismatch.into());
        }
        if cert.termination_epoch != self.epoch {
            return Err(VerifyError::StaleEpoch { certificate: cert.termination_epoch, current: self.epoch }.into());
        }

        // 4. 重放：簽章有效、屬於本 session／epoch 的 frame_id 一經出現就消耗掉
        if let Some(last) = self.last_frame_id
            && cert.frame_id <= last
        {
            return Err(VerifyError::Replay { frame_id: cert.frame_id, last }.into());
        }
        self.last_frame_id = Some(cert.frame_id);

        // 5. slot
        let idx = usize::from(cert.slot_index);
        let Some(slot) = self.slots.get(idx).copied() else {
            return Err(VerifyError::SlotOutOfRange { slot_index: cert.slot_index }.into());
        };
        if slot.held {
            return Err(VerifyError::SlotHeld { slot_index: cert.slot_index }.into());
        }
        if cert.slot_generation != slot.next_generation {
            return Err(VerifyError::GenerationMismatch {
                expected: slot.next_generation,
                actual: cert.slot_generation,
            }
            .into());
        }
        // 從這裡開始，slot 已合法交給 egress；之後失敗要歸還。
        let reclaim = SlotReturn { slot_index: cert.slot_index, slot_generation: cert.slot_generation };
        let reject = |this: &mut Self, error: VerifyError| {
            this.slots[idx].next_generation = this.slots[idx].next_generation.wrapping_add(1).max(FIRST_GENERATION);
            Err(VerifyRejection { error, reclaim: Some(reclaim) })
        };

        if (cert.width, cert.height, cert.pixel_format) != (slot.spec.width, slot.spec.height, slot.spec.pixel_format) {
            return reject(self, VerifyError::FormatMismatch);
        }

        // 6. 必要檢查
        let missing = checks::REQUIRED & !cert.checks;
        if missing != 0 {
            return reject(self, VerifyError::MissingRequiredChecks { missing });
        }

        // 7. 時間
        if cert.captured_at_ns > cert.released_at_ns || cert.released_at_ns > now_ns {
            return reject(self, VerifyError::ClockAnomaly);
        }
        if now_ns - cert.released_at_ns > self.cfg.handoff_budget_ns {
            return reject(self, VerifyError::HandoffExpired);
        }
        if now_ns - cert.captured_at_ns > u64::from(cert.deadline_ms) * 1_000_000 {
            return reject(self, VerifyError::DeadlineExceeded);
        }

        // 8. 租約
        if !self.lease_until_ns.is_some_and(|until| now_ns <= until) {
            return reject(self, VerifyError::NoLease);
        }

        self.slots[idx].held = true;
        Ok(EgressFrame { cert })
    }

    /// 編碼完成後歸還 slot（會消耗 EgressFrame），回傳要送給 core 的 `SLOT_RETURN`。
    pub fn return_slot(&mut self, frame: EgressFrame) -> SlotReturn {
        let idx = usize::from(frame.cert.slot_index);
        if let Some(s) = self.slots.get_mut(idx) {
            s.held = false;
            s.next_generation = s.next_generation.wrapping_add(1).max(FIRST_GENERATION);
        }
        SlotReturn { slot_index: frame.cert.slot_index, slot_generation: frame.cert.slot_generation }
    }
}
