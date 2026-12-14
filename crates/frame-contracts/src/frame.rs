//! RawFrame／SanitizedFrame（架構 §3）。
//!
//! 型別層級的保證：
//! - [`RawFrame`] 與 [`SanitizedFrame`] 是不同型別，欄位全部私有，不能用 struct literal 建構。
//! - [`RawFrame`] 只能經 [`RawFrame::from_capture`]（驗證尺寸與緩衝長度）建立；不可 Clone、不可序列化，
//!   Debug 不印像素，Drop 時清零緩衝（盡力而為，見架構 §4.2 的保證邊界）。
//! - [`SanitizedFrame`] 只能由 [`sanitize`] 產生：它消耗 `RawFrame`，把像素複製到**獨立**輸出緩衝後
//!   以不透明色填滿每個遮罩；原始緩衝隨即清零釋放。沒有任何 API 能從 `SanitizedFrame` 取回 `RawFrame`。
//! - `SanitizedFrame` 不可 Clone，避免同一影格被重複送出。
//!
//! ```compile_fail
//! use frame_contracts::{FrameMeta, FrameSize, SanitizedFrame};
//! // 欄位私有：外部不能任意建構 SanitizedFrame
//! let _s = SanitizedFrame { meta: FrameMeta { frame_id: "f".into(), captured_at_ms: 0.0, geometry_version: 1 },
//!                           size: FrameSize { width: 1, height: 1 }, pixels: vec![0; 4], mask_count: 0 };
//! ```
//!
//! ```compile_fail
//! use frame_contracts::{FrameMeta, FrameSize, RawFrame};
//! // 欄位私有：外部不能繞過 from_capture 建構 RawFrame
//! let _r = RawFrame { meta: FrameMeta { frame_id: "f".into(), captured_at_ms: 0.0, geometry_version: 1 },
//!                     size: FrameSize { width: 1, height: 1 }, pixels: vec![0; 4] };
//! ```
//!
//! ```compile_fail
//! use frame_contracts::RawFrame;
//! // RawFrame 不可 Clone
//! fn dup(r: &RawFrame) -> RawFrame { r.clone() }
//! ```
//!
//! ```compile_fail
//! use frame_contracts::{RawFrame, SanitizedFrame};
//! // 型別不同：RawFrame 不能當成 SanitizedFrame 交給出口
//! fn egress(_f: SanitizedFrame) {}
//! fn leak(r: RawFrame) { egress(r) }
//! ```

use std::fmt;

use crate::types::{FrameSize, MaskRect};

/// 遮罩填色（BGRA，不透明）。不使用模糊。
pub const MASK_FILL_BGRA: [u8; 4] = [0x20, 0x20, 0x20, 0xFF];

/// 影格中繼資料（不含任何畫面內容）。
#[derive(Debug, Clone, PartialEq)]
pub struct FrameMeta {
    pub frame_id: String,
    /// 擷取時的單調時間（ms）。
    pub captured_at_ms: f64,
    /// 幾何／來源版本（視窗、DPI、裁切等）。
    pub geometry_version: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FrameError {
    InvalidSize,
    BufferLengthMismatch { expected: usize, actual: usize },
}

impl fmt::Display for FrameError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidSize => write!(f, "frame size must be positive"),
            Self::BufferLengthMismatch { expected, actual } => {
                write!(f, "BGRA buffer length mismatch: expected {expected}, got {actual}")
            }
        }
    }
}
impl std::error::Error for FrameError {}

fn zeroize(buf: &mut [u8]) {
    buf.fill(0);
    std::hint::black_box(&*buf);
}

/// 原始影格（BGRA8，列優先，無 padding）。只存在記憶體。
pub struct RawFrame {
    meta: FrameMeta,
    size: FrameSize,
    pixels: Vec<u8>,
}

impl RawFrame {
    /// 由擷取端建立。驗證尺寸 > 0 且緩衝長度 = width × height × 4。
    pub fn from_capture(meta: FrameMeta, size: FrameSize, pixels: Vec<u8>) -> Result<Self, FrameError> {
        let expected = buffer_len(size).ok_or(FrameError::InvalidSize)?;
        if pixels.len() != expected {
            let actual = pixels.len();
            let mut pixels = pixels;
            zeroize(&mut pixels);
            return Err(FrameError::BufferLengthMismatch { expected, actual });
        }
        Ok(Self { meta, size, pixels })
    }

    pub fn meta(&self) -> &FrameMeta {
        &self.meta
    }
    pub fn size(&self) -> FrameSize {
        self.size
    }
    /// 唯讀存取原始像素（供 OCR／偵測使用）。
    pub fn pixels(&self) -> &[u8] {
        &self.pixels
    }
}

impl Drop for RawFrame {
    fn drop(&mut self) {
        zeroize(&mut self.pixels);
    }
}

impl fmt::Debug for RawFrame {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RawFrame").field("meta", &self.meta).field("size", &self.size).finish_non_exhaustive()
    }
}

fn buffer_len(size: FrameSize) -> Option<usize> {
    if size.width == 0 || size.height == 0 {
        return None;
    }
    (size.width as usize).checked_mul(size.height as usize)?.checked_mul(4)
}

/// 某影格的遮罩計畫。必須與影格的 frame_id 與幾何版本一致。
#[derive(Debug, Clone, PartialEq)]
pub struct MaskPlan {
    pub frame_id: String,
    pub geometry_version: u64,
    pub masks: Vec<MaskRect>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SanitizeError {
    FrameIdMismatch,
    GeometryVersionMismatch,
    /// 遮罩不是整數像素、為空或超出影格。
    InvalidMask {
        index: usize,
    },
}

impl fmt::Display for SanitizeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::FrameIdMismatch => write!(f, "mask plan frame_id does not match frame"),
            Self::GeometryVersionMismatch => write!(f, "mask plan geometry version does not match frame"),
            Self::InvalidMask { index } => write!(f, "mask #{index} is not a valid in-frame integer rect"),
        }
    }
}
impl std::error::Error for SanitizeError {}

/// 遮蔽後影格。只能由 [`sanitize`] 產生。
pub struct SanitizedFrame {
    meta: FrameMeta,
    size: FrameSize,
    pixels: Vec<u8>,
    mask_count: usize,
}

impl SanitizedFrame {
    pub fn meta(&self) -> &FrameMeta {
        &self.meta
    }
    pub fn size(&self) -> FrameSize {
        self.size
    }
    pub fn pixels(&self) -> &[u8] {
        &self.pixels
    }
    pub fn mask_count(&self) -> usize {
        self.mask_count
    }
}

impl Drop for SanitizedFrame {
    fn drop(&mut self) {
        zeroize(&mut self.pixels);
    }
}

impl fmt::Debug for SanitizedFrame {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SanitizedFrame")
            .field("meta", &self.meta)
            .field("size", &self.size)
            .field("mask_count", &self.mask_count)
            .finish_non_exhaustive()
    }
}

fn mask_bounds(m: &MaskRect, size: FrameSize) -> Option<(usize, usize, usize, usize)> {
    let r = &m.rect;
    let ints = [r.x, r.y, r.w, r.h].iter().all(|v| v.is_finite() && v.fract() == 0.0);
    if !ints || r.x < 0.0 || r.y < 0.0 || r.w <= 0.0 || r.h <= 0.0 {
        return None;
    }
    if r.right() > f64::from(size.width) || r.bottom() > f64::from(size.height) {
        return None;
    }
    // 已確認為範圍內的非負整數，轉型安全。
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    Some((r.x as usize, r.y as usize, r.right() as usize, r.bottom() as usize))
}

/// 產生遮蔽後影格：先驗證計畫，再把像素複製到獨立緩衝並以不透明色填滿遮罩。
/// 無論成功或失敗，`raw` 都會被消耗並清零。
pub fn sanitize(raw: RawFrame, plan: &MaskPlan) -> Result<SanitizedFrame, SanitizeError> {
    if plan.frame_id != raw.meta.frame_id {
        return Err(SanitizeError::FrameIdMismatch);
    }
    if plan.geometry_version != raw.meta.geometry_version {
        return Err(SanitizeError::GeometryVersionMismatch);
    }
    let bounds = plan
        .masks
        .iter()
        .enumerate()
        .map(|(index, m)| mask_bounds(m, raw.size).ok_or(SanitizeError::InvalidMask { index }))
        .collect::<Result<Vec<_>, _>>()?;

    let width = raw.size.width as usize;
    let mut out = raw.pixels.clone(); // 獨立輸出緩衝
    for &(x0, y0, x1, y1) in &bounds {
        for y in y0..y1 {
            let row = y * width * 4;
            let (pxs, _) = out[row + x0 * 4..row + x1 * 4].as_chunks_mut::<4>();
            pxs.fill(MASK_FILL_BGRA);
        }
    }
    Ok(SanitizedFrame { meta: raw.meta.clone(), size: raw.size, pixels: out, mask_count: bounds.len() })
    // raw 在此 drop → 清零
}
