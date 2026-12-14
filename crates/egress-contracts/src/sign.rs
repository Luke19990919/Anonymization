//! core 端：每個 session 一把 Ed25519 私鑰，只存在 core 記憶體，Drop 時清零（ed25519-dalek `zeroize`）。

use std::fmt;

use ed25519_dalek::{Signer, SigningKey};
use zeroize::Zeroize;

use crate::cert::{BODY_LEN, ReleaseCertificate, WIRE_LEN};

/// 簽章的領域分隔字首：簽章對象是 `DOMAIN || body`，避免同一把金鑰的簽章被挪作他用。
pub const SIGNING_DOMAIN: &[u8] = b"anon.release-certificate.v1\0";

pub(crate) fn signing_message(body: &[u8; BODY_LEN]) -> [u8; SIGNING_DOMAIN.len() + BODY_LEN] {
    let mut m = [0u8; SIGNING_DOMAIN.len() + BODY_LEN];
    m[..SIGNING_DOMAIN.len()].copy_from_slice(SIGNING_DOMAIN);
    m[SIGNING_DOMAIN.len()..].copy_from_slice(body);
    m
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SignError {
    /// 系統亂數來源失敗。
    Entropy,
    /// 憑證的 session_id 不是這把金鑰所屬的 session。
    SessionMismatch,
}

impl fmt::Display for SignError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Entropy => f.write_str("system randomness unavailable"),
            Self::SessionMismatch => f.write_str("certificate session_id does not belong to this signer"),
        }
    }
}
impl std::error::Error for SignError {}

/// 簽好的憑證：`body(140) || signature(64)`，直接作為 IPC 訊息內容。
#[derive(Clone, PartialEq, Eq)]
pub struct SignedCertificate {
    bytes: [u8; WIRE_LEN],
}

impl SignedCertificate {
    pub fn as_bytes(&self) -> &[u8; WIRE_LEN] {
        &self.bytes
    }
}

impl fmt::Debug for SignedCertificate {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SignedCertificate").field("len", &WIRE_LEN).finish_non_exhaustive()
    }
}

/// session 簽章者。不可 Clone；Debug 不印私鑰。
pub struct SessionSigner {
    session_id: [u8; 16],
    key: SigningKey,
}

impl fmt::Debug for SessionSigner {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SessionSigner").field("public_key", &self.public_key()).finish_non_exhaustive()
    }
}

impl SessionSigner {
    /// 用系統亂數產生新的 session 金鑰。
    pub fn generate(session_id: [u8; 16]) -> Result<Self, SignError> {
        let mut seed = [0u8; 32];
        getrandom::fill(&mut seed).map_err(|_| SignError::Entropy)?;
        let signer = Self::from_secret_bytes(session_id, &seed);
        seed.zeroize();
        Ok(signer)
    }

    /// 由 32-byte 私鑰種子建立。只供測試與測試向量使用；正式流程請用 [`SessionSigner::generate`]。
    pub fn from_secret_bytes(session_id: [u8; 16], secret: &[u8; 32]) -> Self {
        Self { session_id, key: SigningKey::from_bytes(secret) }
    }

    pub fn session_id(&self) -> [u8; 16] {
        self.session_id
    }

    /// 公鑰（經 controller 交給 egress）。
    pub fn public_key(&self) -> [u8; 32] {
        self.key.verifying_key().to_bytes()
    }

    /// 編碼並簽章。憑證必須屬於本 session。
    pub fn sign(&self, cert: &ReleaseCertificate) -> Result<SignedCertificate, SignError> {
        if cert.session_id != self.session_id {
            return Err(SignError::SessionMismatch);
        }
        let body = cert.encode();
        let sig = self.key.sign(&signing_message(&body));
        let mut bytes = [0u8; WIRE_LEN];
        bytes[..BODY_LEN].copy_from_slice(&body);
        bytes[BODY_LEN..].copy_from_slice(&sig.to_bytes());
        Ok(SignedCertificate { bytes })
    }
}
