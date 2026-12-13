//! L1 快取證據：逐 tile 完整像素比對（與 TS `compareTiles` 相同）。
//! 只做位元組完全相等比較，不用 hash、縮圖或容忍值。尺寸或緩衝長度不符時全部回傳 UNVERIFIED。

use crate::TileStatus;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TileGrid {
    pub cols: usize,
    pub rows: usize,
    pub count: usize,
}

pub fn tile_grid(width: usize, height: usize, tile_size: usize) -> TileGrid {
    if width == 0 || height == 0 || tile_size == 0 {
        return TileGrid { cols: 0, rows: 0, count: 0 };
    }
    let cols = width.div_ceil(tile_size);
    let rows = height.div_ceil(tile_size);
    TileGrid { cols, rows, count: cols * rows }
}

pub fn compare_tiles(
    prev: &[u8],
    cur: &[u8],
    width: usize,
    height: usize,
    tile_size: usize,
    bytes_per_pixel: usize,
) -> Vec<TileStatus> {
    let grid = tile_grid(width, height, tile_size);
    let expected_len = width.checked_mul(height).and_then(|n| n.checked_mul(bytes_per_pixel));
    let valid = bytes_per_pixel > 0 && grid.count > 0 && expected_len == Some(prev.len()) && cur.len() == prev.len();
    if !valid {
        return vec![TileStatus::Unverified; grid.count];
    }
    let stride = width * bytes_per_pixel;
    let mut out = Vec::with_capacity(grid.count);
    for ty in 0..grid.rows {
        let y0 = ty * tile_size;
        let y1 = (y0 + tile_size).min(height);
        for tx in 0..grid.cols {
            let x0 = tx * tile_size * bytes_per_pixel;
            let x1 = ((tx + 1) * tile_size).min(width) * bytes_per_pixel;
            let same = (y0..y1).all(|y| {
                let row = y * stride;
                prev[row + x0..row + x1] == cur[row + x0..row + x1]
            });
            out.push(if same { TileStatus::Identical } else { TileStatus::Changed });
        }
    }
    out
}
