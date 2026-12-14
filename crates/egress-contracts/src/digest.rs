//! 遮罩計畫摘要：只雜湊整數矩形，不含類別、文字或像素。

use frame_contracts::MaskRect;
use sha2::{Digest, Sha256};

/// 摘要的領域分隔字首。
const DOMAIN: &[u8] = b"anon.mask-plan.v1\0";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DigestError {
    /// 不是非負整數（或超出 u32）的遮罩索引。
    pub index: usize,
}

impl std::fmt::Display for DigestError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "mask #{} is not a non-negative u32 integer rect", self.index)
    }
}
impl std::error::Error for DigestError {}

fn as_u32(v: f64) -> Option<u32> {
    (v.is_finite() && v.fract() == 0.0 && (0.0..=f64::from(u32::MAX)).contains(&v)).then(|| {
        // 已確認為範圍內的非負整數。
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        let x = v as u32;
        x
    })
}

/// `SHA-256(DOMAIN || count:u32 || (x,y,w,h:u32)*)`，全部 little-endian，依傳入順序
/// （請傳 `plan_masks` 的輸出，它已排序）。
pub fn mask_plan_digest(masks: &[MaskRect]) -> Result<[u8; 32], DigestError> {
    let mut h = Sha256::new();
    h.update(DOMAIN);
    let count = u32::try_from(masks.len()).map_err(|_| DigestError { index: u32::MAX as usize })?;
    h.update(count.to_le_bytes());
    for (index, m) in masks.iter().enumerate() {
        for v in [m.rect.x, m.rect.y, m.rect.w, m.rect.h] {
            h.update(as_u32(v).ok_or(DigestError { index })?.to_le_bytes());
        }
    }
    Ok(h.finalize().into())
}
