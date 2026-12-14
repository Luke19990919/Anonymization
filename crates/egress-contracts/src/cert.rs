//! ReleaseCertificate v1 的固定版面編碼（little-endian，140 bytes 本體）。
//!
//! 一份內容只有一種合法編碼：保留欄位必須為 0、未知旗標與檢查位元一律拒絕。

use std::fmt;

pub const MAGIC: [u8; 4] = *b"RCRT";
pub const VERSION: u16 = 1;
/// 本體長度（不含簽章）。
pub const BODY_LEN: usize = 140;
pub const SIGNATURE_LEN: usize = 64;
/// 傳輸長度：本體 + Ed25519 簽章。
pub const WIRE_LEN: usize = BODY_LEN + SIGNATURE_LEN;

/// 放行時的分流路徑（對應 FrameState 的 CACHE_VALID／SAFE／FULL_ANALYSIS）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Route {
    CacheValid = 0,
    Safe = 1,
    FullAnalysis = 2,
}

impl Route {
    fn from_u8(v: u8) -> Option<Self> {
        match v {
            0 => Some(Self::CacheValid),
            1 => Some(Self::Safe),
            2 => Some(Self::FullAnalysis),
            _ => None,
        }
    }
}

/// 放行時已通過的檢查（bitfield）。
pub mod checks {
    /// 影格走完管線（SANITIZED）。
    pub const COMPLETE: u32 = 1 << 0;
    /// 遮罩覆蓋與尺寸上限已驗證。
    pub const COVERAGE_VERIFIED: u32 = 1 << 1;
    /// 通知檢查有效。
    pub const NOTIFICATION_OK: u32 = 1 << 2;
    /// 模型與管線健康。
    pub const MODEL_HEALTHY: u32 = 1 << 3;
    /// v1 定義的全部位元；其餘位元必須為 0。
    pub const KNOWN: u32 = COMPLETE | COVERAGE_VERIFIED | NOTIFICATION_OK | MODEL_HEALTHY;
    /// egress 放行所需的最少集合（v1：全部）。
    pub const REQUIRED: u32 = KNOWN;
}

/// 放行憑證內容（不含簽章）。欄位意義見 contracts「ReleaseCertificate v1」。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReleaseCertificate {
    pub session_id: [u8; 16],
    pub termination_epoch: u32,
    pub frame_id: u64,
    pub slot_index: u16,
    pub slot_generation: u32,
    pub width: u32,
    pub height: u32,
    /// FourCC，例如 BGRA = `u32::from_be_bytes(*b"BGRA")`。
    pub pixel_format: u32,
    /// 系統單調時鐘（macOS `mach_continuous_time`、Windows QPC，已換算為 ns）。
    pub captured_at_ns: u64,
    pub released_at_ns: u64,
    pub deadline_ms: u32,
    pub geometry_version: u64,
    pub policy_version: u32,
    pub model_version: u32,
    pub router_version: u32,
    pub route: Route,
    pub checks: u32,
    pub mask_count: u16,
    /// 正規化遮罩清單的 SHA-256（見 [`crate::mask_plan_digest`]）；不含文字或像素。
    pub mask_plan_digest: [u8; 32],
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DecodeError {
    WrongLength { expected: usize, actual: usize },
    BadMagic,
    UnsupportedVersion(u16),
    UnknownFlags(u16),
    NonZeroReserved { offset: usize },
    InvalidRoute(u8),
    UnknownCheckBits(u32),
}

impl fmt::Display for DecodeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "malformed release certificate: {self:?}")
    }
}
impl std::error::Error for DecodeError {}

// 版面（offset）：與 contracts 表格一致。
mod off {
    pub const MAGIC: usize = 0;
    pub const VERSION: usize = 4;
    pub const FLAGS: usize = 6;
    pub const SESSION_ID: usize = 8;
    pub const EPOCH: usize = 24;
    pub const FRAME_ID: usize = 28;
    pub const SLOT_INDEX: usize = 36;
    pub const RESERVED_A: usize = 38; // u16
    pub const SLOT_GENERATION: usize = 40;
    pub const WIDTH: usize = 44;
    pub const HEIGHT: usize = 48;
    pub const PIXEL_FORMAT: usize = 52;
    pub const CAPTURED_AT: usize = 56;
    pub const RELEASED_AT: usize = 64;
    pub const DEADLINE_MS: usize = 72;
    pub const GEOMETRY_VERSION: usize = 76;
    pub const POLICY_VERSION: usize = 84;
    pub const MODEL_VERSION: usize = 88;
    pub const ROUTER_VERSION: usize = 92;
    pub const ROUTE: usize = 96;
    pub const RESERVED_B: usize = 97; // 3 bytes
    pub const CHECKS: usize = 100;
    pub const MASK_COUNT: usize = 104;
    pub const RESERVED_C: usize = 106; // u16
    pub const DIGEST: usize = 108;
    pub const END: usize = 140;
}

const _: () = assert!(off::END == BODY_LEN);

struct W<'a>(&'a mut [u8; BODY_LEN]);
impl W<'_> {
    fn put(&mut self, at: usize, b: &[u8]) {
        self.0[at..at + b.len()].copy_from_slice(b);
    }
}

fn rd<const N: usize>(b: &[u8], at: usize) -> [u8; N] {
    let mut out = [0u8; N];
    out.copy_from_slice(&b[at..at + N]);
    out
}

impl ReleaseCertificate {
    /// 固定版面編碼。保留欄位寫 0。
    pub fn encode(&self) -> [u8; BODY_LEN] {
        let mut buf = [0u8; BODY_LEN];
        let mut w = W(&mut buf);
        w.put(off::MAGIC, &MAGIC);
        w.put(off::VERSION, &VERSION.to_le_bytes());
        w.put(off::FLAGS, &0u16.to_le_bytes());
        w.put(off::SESSION_ID, &self.session_id);
        w.put(off::EPOCH, &self.termination_epoch.to_le_bytes());
        w.put(off::FRAME_ID, &self.frame_id.to_le_bytes());
        w.put(off::SLOT_INDEX, &self.slot_index.to_le_bytes());
        w.put(off::SLOT_GENERATION, &self.slot_generation.to_le_bytes());
        w.put(off::WIDTH, &self.width.to_le_bytes());
        w.put(off::HEIGHT, &self.height.to_le_bytes());
        w.put(off::PIXEL_FORMAT, &self.pixel_format.to_le_bytes());
        w.put(off::CAPTURED_AT, &self.captured_at_ns.to_le_bytes());
        w.put(off::RELEASED_AT, &self.released_at_ns.to_le_bytes());
        w.put(off::DEADLINE_MS, &self.deadline_ms.to_le_bytes());
        w.put(off::GEOMETRY_VERSION, &self.geometry_version.to_le_bytes());
        w.put(off::POLICY_VERSION, &self.policy_version.to_le_bytes());
        w.put(off::MODEL_VERSION, &self.model_version.to_le_bytes());
        w.put(off::ROUTER_VERSION, &self.router_version.to_le_bytes());
        w.put(off::ROUTE, &[self.route as u8]);
        w.put(off::CHECKS, &self.checks.to_le_bytes());
        w.put(off::MASK_COUNT, &self.mask_count.to_le_bytes());
        w.put(off::DIGEST, &self.mask_plan_digest);
        buf
    }

    /// 嚴格解碼：長度、magic、版本、旗標、保留欄位、route、檢查位元都必須合法。
    pub fn decode(b: &[u8]) -> Result<Self, DecodeError> {
        if b.len() != BODY_LEN {
            return Err(DecodeError::WrongLength { expected: BODY_LEN, actual: b.len() });
        }
        if rd::<4>(b, off::MAGIC) != MAGIC {
            return Err(DecodeError::BadMagic);
        }
        let version = u16::from_le_bytes(rd(b, off::VERSION));
        if version != VERSION {
            return Err(DecodeError::UnsupportedVersion(version));
        }
        let flags = u16::from_le_bytes(rd(b, off::FLAGS));
        if flags != 0 {
            return Err(DecodeError::UnknownFlags(flags));
        }
        for (at, len) in [(off::RESERVED_A, 2), (off::RESERVED_B, 3), (off::RESERVED_C, 2)] {
            if let Some(i) = b[at..at + len].iter().position(|&x| x != 0) {
                return Err(DecodeError::NonZeroReserved { offset: at + i });
            }
        }
        let route_byte = b[off::ROUTE];
        let route = Route::from_u8(route_byte).ok_or(DecodeError::InvalidRoute(route_byte))?;
        let check_bits = u32::from_le_bytes(rd(b, off::CHECKS));
        if check_bits & !checks::KNOWN != 0 {
            return Err(DecodeError::UnknownCheckBits(check_bits & !checks::KNOWN));
        }
        Ok(Self {
            session_id: rd(b, off::SESSION_ID),
            termination_epoch: u32::from_le_bytes(rd(b, off::EPOCH)),
            frame_id: u64::from_le_bytes(rd(b, off::FRAME_ID)),
            slot_index: u16::from_le_bytes(rd(b, off::SLOT_INDEX)),
            slot_generation: u32::from_le_bytes(rd(b, off::SLOT_GENERATION)),
            width: u32::from_le_bytes(rd(b, off::WIDTH)),
            height: u32::from_le_bytes(rd(b, off::HEIGHT)),
            pixel_format: u32::from_le_bytes(rd(b, off::PIXEL_FORMAT)),
            captured_at_ns: u64::from_le_bytes(rd(b, off::CAPTURED_AT)),
            released_at_ns: u64::from_le_bytes(rd(b, off::RELEASED_AT)),
            deadline_ms: u32::from_le_bytes(rd(b, off::DEADLINE_MS)),
            geometry_version: u64::from_le_bytes(rd(b, off::GEOMETRY_VERSION)),
            policy_version: u32::from_le_bytes(rd(b, off::POLICY_VERSION)),
            model_version: u32::from_le_bytes(rd(b, off::MODEL_VERSION)),
            router_version: u32::from_le_bytes(rd(b, off::ROUTER_VERSION)),
            route,
            checks: check_bits,
            mask_count: u16::from_le_bytes(rd(b, off::MASK_COUNT)),
            mask_plan_digest: rd(b, off::DIGEST),
        })
    }
}
