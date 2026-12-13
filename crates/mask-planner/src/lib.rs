//! 遮罩幾何（移植自 `packages/privacy-core/src/geometry/planMasks.ts`，行為以 test-vectors 為準）。
//!
//! 1. 1pt = dpiScale × 96/72 實體像素；每側外擴 pad = 1pt（寬高總外擴 2pt）。
//! 2. 保守取整：x0 = floor(x − pad)、y0 = floor(y − pad)、x1 = ceil(x + w + pad)、y1 = ceil(y + h + pad)；
//!    與整數相差 ≤ [`SNAP_EPSILON`] 的值先吸附到該整數。每側實際外擴 e 滿足 pad ≤ e < pad + 1px。
//! 3. dpiScale ∈ [0.75, 8]，因此 pad ≥ 1px，e < 2pt（不會變成每側 2pt）。
//! 4. 夾在影格內，空遮罩丟棄；正面積重疊者反覆合併為外接矩形；依 (y, x, sourceBoxId) 排序。

#![forbid(unsafe_code)]

use std::cmp::Ordering;
use std::collections::HashMap;
use std::fmt;

use frame_contracts::{Candidate, Category, FrameSize, MaskRect, Rect, TextBox, js_str_cmp};

pub const SNAP_EPSILON: f64 = 1e-9;
pub const MIN_DPI_SCALE: f64 = 0.75;
pub const MAX_DPI_SCALE: f64 = 8.0;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MaskPlanningError {
    InvalidDpi,
    InvalidFrame,
    InvalidRect {
        label: String,
    },
    DuplicateBoxId {
        box_id: String,
    },
    /// 候選找不到對應文字框：無法定位，不可放行。
    UnlocatableCandidate {
        box_id: String,
    },
}

impl MaskPlanningError {
    /// 與 TS `MaskPlanningError.code` 相同的穩定代碼。
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidDpi => "INVALID_DPI",
            Self::InvalidFrame => "INVALID_FRAME",
            Self::InvalidRect { .. } => "INVALID_RECT",
            Self::DuplicateBoxId { .. } => "DUPLICATE_BOX_ID",
            Self::UnlocatableCandidate { .. } => "UNLOCATABLE_CANDIDATE",
        }
    }
}

impl fmt::Display for MaskPlanningError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidRect { label } => write!(f, "{}: {label}", self.code()),
            Self::DuplicateBoxId { box_id } | Self::UnlocatableCandidate { box_id } => {
                write!(f, "{}: {box_id}", self.code())
            }
            _ => f.write_str(self.code()),
        }
    }
}
impl std::error::Error for MaskPlanningError {}

fn check_dpi(dpi_scale: f64) -> Result<(), MaskPlanningError> {
    if dpi_scale.is_finite() && (MIN_DPI_SCALE..=MAX_DPI_SCALE).contains(&dpi_scale) {
        Ok(())
    } else {
        Err(MaskPlanningError::InvalidDpi)
    }
}

/// 1pt 對應的實體像素數（運算順序與 TS 相同：dpiScale * 96 / 72）。
pub fn px_per_pt(dpi_scale: f64) -> Result<f64, MaskPlanningError> {
    check_dpi(dpi_scale)?;
    Ok(dpi_scale * 96.0 / 72.0)
}

fn snap(v: f64) -> f64 {
    let r = v.round();
    if (v - r).abs() <= SNAP_EPSILON { r } else { v }
}

fn check_rect(r: &Rect, label: &str) -> Result<(), MaskPlanningError> {
    if r.is_valid() { Ok(()) } else { Err(MaskPlanningError::InvalidRect { label: label.to_owned() }) }
}

/// 單一文字框外擴後的遮罩（未夾邊界）。
pub fn expand_rect(rect: &Rect, dpi_scale: f64) -> Result<Rect, MaskPlanningError> {
    check_rect(rect, "expand_rect")?;
    let pad = px_per_pt(dpi_scale)?;
    let x0 = snap(rect.x - pad).floor();
    let y0 = snap(rect.y - pad).floor();
    let x1 = snap(rect.x + rect.w + pad).ceil();
    let y1 = snap(rect.y + rect.h + pad).ceil();
    Ok(Rect::new(x0, y0, x1 - x0, y1 - y0))
}

/// 驗證用上下界：`required` 為完整覆蓋所需最小區域，`limit` 為尺寸上限（每側 pad + 1px）。
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CoverageBounds {
    pub required: Rect,
    pub limit: Rect,
    pub pad: f64,
}

pub fn coverage_bounds(rect: &Rect, dpi_scale: f64) -> Result<CoverageBounds, MaskPlanningError> {
    check_rect(rect, "coverage_bounds")?;
    let pad = px_per_pt(dpi_scale)?;
    let grow = |p: f64| Rect::new(rect.x - p, rect.y - p, rect.w + 2.0 * p, rect.h + 2.0 * p);
    Ok(CoverageBounds { required: grow(pad), limit: grow(pad + 1.0), pad })
}

pub fn clamp_rect(r: &Rect, frame: FrameSize) -> Option<Rect> {
    let x0 = r.x.max(0.0);
    let y0 = r.y.max(0.0);
    let x1 = r.right().min(f64::from(frame.width));
    let y1 = r.bottom().min(f64::from(frame.height));
    if x1 <= x0 || y1 <= y0 { None } else { Some(Rect::new(x0, y0, x1 - x0, y1 - y0)) }
}

/// 正面積交集（只碰邊不算重疊）。
pub fn overlaps(a: &Rect, b: &Rect) -> bool {
    a.x < b.right() && b.x < a.right() && a.y < b.bottom() && b.y < a.bottom()
}

pub fn union_rect(a: &Rect, b: &Rect) -> Rect {
    let x0 = a.x.min(b.x);
    let y0 = a.y.min(b.y);
    let x1 = a.right().max(b.right());
    let y1 = a.bottom().max(b.bottom());
    Rect::new(x0, y0, x1 - x0, y1 - y0)
}

#[derive(Debug)]
struct Draft {
    rect: Rect,
    ids: Vec<String>,
    cats: Vec<Category>,
}

fn push_unique<T: PartialEq>(v: &mut Vec<T>, x: T) {
    if !v.contains(&x) {
        v.push(x);
    }
}

/// 與 TS 相同的合併順序：找到第一對 (i, j) 重疊就把 j 併入 i，重新開始，直到沒有重疊。
fn merge_drafts(mut out: Vec<Draft>) -> Vec<Draft> {
    'again: loop {
        for i in 0..out.len() {
            for j in (i + 1)..out.len() {
                if overlaps(&out[i].rect, &out[j].rect) {
                    let b = out.remove(j);
                    let a = &mut out[i];
                    a.rect = union_rect(&a.rect, &b.rect);
                    for id in b.ids {
                        push_unique(&mut a.ids, id);
                    }
                    for c in b.cats {
                        push_unique(&mut a.cats, c);
                    }
                    continue 'again;
                }
            }
        }
        return out;
    }
}

/// 依候選產生遮罩。所有候選一律遮蔽；找不到對應文字框時回傳 `UnlocatableCandidate`。
pub fn plan_masks(
    boxes: &[TextBox],
    cands: &[Candidate],
    dpi_scale: f64,
    frame: FrameSize,
) -> Result<Vec<MaskRect>, MaskPlanningError> {
    check_dpi(dpi_scale)?;
    if frame.width == 0 || frame.height == 0 {
        return Err(MaskPlanningError::InvalidFrame);
    }

    let mut by_id: HashMap<&str, &TextBox> = HashMap::with_capacity(boxes.len());
    for b in boxes {
        if by_id.contains_key(b.id.as_str()) {
            return Err(MaskPlanningError::DuplicateBoxId { box_id: b.id.clone() });
        }
        check_rect(&b.rect, &b.id)?;
        by_id.insert(&b.id, b);
    }

    // 依候選首次出現的順序保存（對應 TS Map 的插入順序）。
    let mut drafts: Vec<Draft> = Vec::new();
    let mut draft_index: HashMap<&str, Option<usize>> = HashMap::new();
    for c in cands {
        let Some(b) = by_id.get(c.box_id.as_str()) else {
            return Err(MaskPlanningError::UnlocatableCandidate { box_id: c.box_id.clone() });
        };
        match draft_index.get(c.box_id.as_str()) {
            Some(Some(i)) => push_unique(&mut drafts[*i].cats, c.category),
            Some(None) => {} // 已知完全在影格外
            None => {
                let clamped = clamp_rect(&expand_rect(&b.rect, dpi_scale)?, frame);
                match clamped {
                    Some(rect) => {
                        draft_index.insert(&c.box_id, Some(drafts.len()));
                        drafts.push(Draft { rect, ids: vec![c.box_id.clone()], cats: vec![c.category] });
                    }
                    None => {
                        draft_index.insert(&c.box_id, None);
                    }
                }
            }
        }
    }

    let mut masks: Vec<MaskRect> = merge_drafts(drafts)
        .into_iter()
        .map(|mut d| {
            d.ids.sort_by(|a, b| js_str_cmp(a, b));
            d.cats.sort();
            MaskRect {
                rect: d.rect,
                category: d.cats[0],
                source_box_id: d.ids[0].clone(),
                source_box_ids: d.ids,
                categories: d.cats,
            }
        })
        .collect();

    masks.sort_by(|a, b| {
        // 與 TS 的 `a - b` 比較相同（-0 與 0 視為相等）。
        num_cmp(a.rect.y, b.rect.y)
            .then(num_cmp(a.rect.x, b.rect.x))
            .then_with(|| js_str_cmp(&a.source_box_id, &b.source_box_id))
    });
    Ok(masks)
}

fn num_cmp(a: f64, b: f64) -> Ordering {
    a.partial_cmp(&b).unwrap_or(Ordering::Equal)
}
