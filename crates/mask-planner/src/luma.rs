//! RGBA／BGRA → 灰階（與 TS `toLuma` 相同；contracts v0.8、ADR-011 補充 A 第 5 點）。
//!
//! luma = (77·R + 150·G + 29·B) >> 8（BT.601 整數係數，係數和 = 256，無條件捨去，0–255）。
//! alpha 不參與計算。輸入必須緊密排列、長度剛好 w × h × 4。

use std::fmt;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PixelFormat {
    Rgba,
    Bgra,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LumaError {
    InvalidSize,
}

impl fmt::Display for LumaError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("INVALID_SIZE")
    }
}
impl std::error::Error for LumaError {}

pub fn to_luma(pixels: &[u8], w: u32, h: u32, format: PixelFormat) -> Result<Vec<u8>, LumaError> {
    if w == 0 || h == 0 {
        return Err(LumaError::InvalidSize);
    }
    let n = usize::try_from(u64::from(w) * u64::from(h)).map_err(|_| LumaError::InvalidSize)?;
    if n.checked_mul(4) != Some(pixels.len()) {
        return Err(LumaError::InvalidSize);
    }
    let (ri, bi) = match format {
        PixelFormat::Rgba => (0, 2),
        PixelFormat::Bgra => (2, 0),
    };
    let (px, _) = pixels.as_chunks::<4>();
    Ok(px
        .iter()
        .map(|p| {
            let v = (u32::from(p[ri]) * 77 + u32::from(p[1]) * 150 + u32::from(p[bi]) * 29) >> 8;
            u8::try_from(v).unwrap_or(u8::MAX) // 係數和 256 → v ≤ 255
        })
        .collect())
}
