//! 跨程序放行憑證 ReleaseCertificate v1（docs/architecture/desktop-process-isolation.md §5、ADR-007、
//! contracts「ReleaseCertificate v1」）。
//!
//! - core：[`SessionSigner`] 對 [`ReleaseCertificate`] 做固定版面編碼並以 Ed25519 簽章。
//! - egress：[`EgressVerifier::verify`] 是產生 [`EgressFrame`] 的唯一途徑；編碼器只接受 `EgressFrame`。
//!
//! 簽章是縱深防禦：IPC 通道本身已驗證對方程式碼簽章。簽章防的是其他本機程序注入假憑證，並讓稽核
//! 能事後確認每一幀都經過 gate；它**不能**防止已被攻破的 egress 捏造影像（egress 本來就拿不到 raw）。

#![forbid(unsafe_code)]

mod cert;
mod digest;
mod sign;
mod verify;

// 只用來鎖定 curve25519-dalek 的版本下限（RUSTSEC-2026-0620），程式碼不直接使用。
use curve25519_dalek as _;

pub use cert::{BODY_LEN, DecodeError, MAGIC, ReleaseCertificate, Route, SIGNATURE_LEN, VERSION, WIRE_LEN, checks};
pub use digest::{DigestError, mask_plan_digest};
pub use sign::{SIGNING_DOMAIN, SessionSigner, SignError, SignedCertificate};
pub use verify::{
    DEFAULT_HANDOFF_BUDGET_NS, EgressFrame, EgressVerifier, FIRST_GENERATION, SlotReturn, SlotSpec, VerifierConfig,
    VerifyError, VerifyRejection,
};
