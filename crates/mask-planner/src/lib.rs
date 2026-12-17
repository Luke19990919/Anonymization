//! 遮罩幾何（移植自 `packages/privacy-core/src/geometry/planMasks.ts`，行為以 test-vectors 為準）。
//!
//! 1. 1pt = dpiScale × 96/72 實體像素；每側外擴 pad = 1pt（寬高總外擴 2pt）。
//! 2. 保守取整：x0 = floor(x − pad)、y0 = floor(y − pad)、x1 = ceil(x + w + pad)、y1 = ceil(y + h + pad)；
//!    與整數相差 ≤ [`SNAP_EPSILON`] 的值先吸附到該整數。每側實際外擴 e 滿足 pad ≤ e < pad + 1px。
//! 3. dpiScale ∈ [0.75, 8]，因此 pad ≥ 1px，e < 2pt（不會變成每側 2pt）。
//! 4. 夾在影格內，空遮罩丟棄；依 (y, x, sourceBoxId) 排序。合併（contracts v0.10）：draft 依正面積重疊分群，
//!    每群輸出聯集的帶狀分解（[`union_pieces`]）；塊數 > [`MERGE_PIECE_CAP`] × 群內項目數的群換成外接矩形後
//!    **重新分群**，直到沒有群退回。輸出互不重疊，而且都是整數矩形（不是整數 → `NonIntegerMask`，不取整放行）。
//! 5. span（contracts v0.5）：見 [`resolve_source_region`]。拿不到完整字元幾何時退回整個框（不丟錯）。
//! 6. 墨水校正（contracts v0.8）：見 [`ink`] 與 [`plan_masks_with_ink`]。span 只遮值必須有灰階影像、
//!    校正 OK，且切點在已驗證的背景縫隙上；否則遮整個（校正後的）框。沒有灰階影像時 span 一律遮整框。

#![forbid(unsafe_code)]

pub mod ink;
pub mod luma;

use std::cmp::Ordering;
use std::collections::HashMap;
use std::fmt;

use frame_contracts::{Candidate, Category, FrameSize, InkStatus, MaskRect, Rect, TextBox, TextSpan, js_str_cmp};

pub use ink::{
    INK_THRESHOLD_DEFAULT, InkError, InkOptions, InkResult, SpanCut, SpanCutOptions, SpanCutSide,
    default_max_expand_px, default_min_gap_px, refine_to_ink, resolve_span_cut, side_clip_margin_px,
    valley_clip_margin_px,
};
pub use luma::{LumaError, PixelFormat, to_luma};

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
    /// 灰階影像或門檻不合法（contracts v0.8）。
    InvalidInk,
    /// 合併後的遮罩不是整數矩形（contracts v0.10；理論上不會發生，發生就不能放行）。
    NonIntegerMask,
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
            Self::InvalidInk => "INVALID_INK",
            Self::NonIntegerMask => "NON_INTEGER_MASK",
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

/// 帶 span 卻退回整個框的原因。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SpanFallback {
    /// start ≥ end 或超出 text 的 UTF-16 長度。
    InvalidSpan,
    /// 文字框沒有字元幾何。
    NoCharGeometry,
    /// 字元幾何有不合法元素（範圍或矩形）。
    InvalidCharGeometry,
    /// 字元幾何沒有連續覆蓋整個 span。
    SpanNotCovered,
    /// 沒有灰階影像，無法驗證切點（v0.8）。
    NoInkEvidence,
    /// 文字框墨水校正失敗（v0.8）。
    InkUnresolved,
    /// 標籤與值之間找不到可驗證的背景縫隙（v0.8）。
    NoBackgroundGap,
}

/// plan_masks 的墨水校正輸入（contracts v0.8）。`luma.len()` 必須等於 width × height。
#[derive(Debug, Clone, Copy)]
pub struct InkContext<'a> {
    pub luma: &'a [u8],
    pub threshold: Option<u8>,
}

/// 校正後的文字框。
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RefinedBox {
    pub rect: Rect,
    pub status: Option<InkStatus>,
}

/// 依墨水證據決定候選的來源區域（與 TS `resolveInkSourceRegion` 相同）。rect 一律以校正後的框為準。
pub fn resolve_ink_source_region(
    b: &TextBox,
    refined: &RefinedBox,
    span: Option<TextSpan>,
    ink: Option<&InkContext<'_>>,
    frame: FrameSize,
) -> SourceRegion {
    let whole = |fallback| SourceRegion { rect: refined.rect, range: None, fallback };
    if span.is_none() {
        return whole(None);
    }
    let est = resolve_source_region(b, span);
    let Some(range) = est.range else { return whole(est.fallback) };
    let Some(ink) = ink else { return whole(Some(SpanFallback::NoInkEvidence)) };
    if refined.status != Some(InkStatus::Ok) {
        return whole(Some(SpanFallback::InkUnresolved));
    }
    let len = u32::try_from(b.utf16_len()).unwrap_or(u32::MAX);
    if range.start == 0 && range.end == len {
        return whole(None);
    }
    let chars: &[frame_contracts::CharBox] = b.chars.as_deref().unwrap_or(&[]);
    let span_l = est.rect.x;
    let span_r = est.rect.x + est.rect.w;
    let opts = SpanCutOptions { threshold: ink.threshold, ..SpanCutOptions::default() };
    let r = refined.rect;
    let mut x0 = r.x;
    let mut x1 = r.x + r.w;
    #[allow(clippy::cast_precision_loss)]
    let cut_at = |approx: f64, side| -> Option<f64> {
        resolve_span_cut(&r, ink.luma, frame, approx, side, opts).ok().flatten().map(|c| c.x as f64)
    };
    if range.start > 0 {
        let prev = chars.iter().filter(|c| c.end <= range.start).map(|c| c.rect.x + c.rect.w);
        let approx = prev.reduce(f64::max).map_or(span_l, |m| (m + span_l) / 2.0);
        match cut_at(approx, SpanCutSide::Start) {
            Some(x) => x0 = x,
            None => return whole(Some(SpanFallback::NoBackgroundGap)),
        }
    }
    if range.end < len {
        let next = chars.iter().filter(|c| c.start >= range.end).map(|c| c.rect.x);
        let approx = next.reduce(f64::min).map_or(span_r, |m| (span_r + m) / 2.0);
        match cut_at(approx, SpanCutSide::End) {
            Some(x) => x1 = x,
            None => return whole(Some(SpanFallback::NoBackgroundGap)),
        }
    }
    if x1 <= x0 {
        return whole(Some(SpanFallback::NoBackgroundGap));
    }
    SourceRegion { rect: Rect::new(x0, r.y, x1 - x0, r.h), range: Some(range), fallback: None }
}

/// 候選實際要遮的來源區域（未外擴）。
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SourceRegion {
    /// 整個文字框，或 span 的字元外接矩形。
    pub rect: Rect,
    /// 只遮 span 時，實際納入的字元範圍（已擴到完整字素叢集）；遮整個框時為 `None`。
    pub range: Option<TextSpan>,
    /// 有 span 但退回整個框的原因。
    pub fallback: Option<SpanFallback>,
}

/// 決定候選要遮的來源矩形（與 TS `resolveSourceRegion` 相同）。
///
/// 和 span 有交集的字元框整個納入（跨邊界的字素叢集也會遮），取外接矩形；
/// 任何不確定都退回整個框（保守：多遮不漏遮）。
pub fn resolve_source_region(b: &TextBox, span: Option<TextSpan>) -> SourceRegion {
    let whole = |fallback| SourceRegion { rect: b.rect, range: None, fallback };
    let Some(span) = span else { return whole(None) };
    let len = b.utf16_len();
    if span.start >= span.end || span.end as usize > len {
        return whole(Some(SpanFallback::InvalidSpan));
    }
    let chars = match &b.chars {
        Some(c) if !c.is_empty() => c,
        _ => return whole(Some(SpanFallback::NoCharGeometry)),
    };
    if chars.iter().any(|c| c.start >= c.end || c.end as usize > len || !c.rect.is_valid()) {
        return whole(Some(SpanFallback::InvalidCharGeometry));
    }
    let mut hits: Vec<_> = chars.iter().filter(|c| c.start < span.end && span.start < c.end).collect();
    hits.sort_by_key(|c| (c.start, c.end));
    let mut covered = span.start;
    for c in &hits {
        if c.start > covered {
            break;
        }
        covered = covered.max(c.end);
    }
    let Some(first) = hits.first() else { return whole(Some(SpanFallback::SpanNotCovered)) };
    if first.start > span.start || covered < span.end {
        return whole(Some(SpanFallback::SpanNotCovered));
    }
    let rect = hits[1..].iter().fold(first.rect, |u, c| union_rect(&u, &c.rect));
    let start = hits.iter().map(|c| c.start).min().unwrap_or(span.start);
    let end = hits.iter().map(|c| c.end).max().unwrap_or(span.end);
    SourceRegion { rect, range: Some(TextSpan { start, end }), fallback: None }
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

/// (box id, 實際納入的字元範圍；`None` 代表整個框)
type DraftKey<'a> = (&'a str, Option<(u32, u32)>);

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

/// 合併上限：某群拆出的塊數 > 這個倍數 × 群內項目數時，那一群退回外接矩形（contracts v0.10，暫定）。
pub const MERGE_PIECE_CAP: usize = 4;

/// 矩形聯集拆成互不重疊的帶狀矩形（與 TS `unionPieces` 相同）：依 y 邊界切帶，帶內 x 區間取聯集
/// （碰邊接起來），上下相鄰、區間相同的帶合成一塊。輸入是整數矩形時，輸出也是。
pub fn union_pieces(rects: &[Rect]) -> Vec<Rect> {
    let mut ys: Vec<f64> = rects.iter().flat_map(|r| [r.y, r.bottom()]).collect();
    ys.sort_by(|a, b| num_cmp(*a, *b));
    ys.dedup();
    let mut out: Vec<Rect> = Vec::new();
    let mut open: Vec<Rect> = Vec::new();
    for band in ys.windows(2) {
        let (y0, y1) = (band[0], band[1]);
        let mut iv: Vec<(f64, f64)> =
            rects.iter().filter(|r| r.y < y1 && r.bottom() > y0).map(|r| (r.x, r.right())).collect();
        iv.sort_by(|a, b| num_cmp(a.0, b.0));
        let mut runs: Vec<(f64, f64)> = Vec::new();
        for (x0, x1) in iv {
            match runs.last_mut() {
                Some(last) if x0 <= last.1 => last.1 = last.1.max(x1),
                _ => runs.push((x0, x1)),
            }
        }
        let mut next: Vec<Rect> = Vec::with_capacity(runs.len());
        for (x0, x1) in runs {
            #[allow(clippy::float_cmp)] // 整數座標，相等比較是精確的
            let cont = open.iter().position(|p| p.x == x0 && p.right() == x1 && p.bottom() == y0);
            if let Some(i) = cont {
                let mut p = open.swap_remove(i);
                p.h = y1 - p.y;
                next.push(p);
            } else {
                next.push(Rect::new(x0, y0, x1 - x0, y1 - y0));
            }
        }
        out.append(&mut open);
        open = next;
    }
    out.append(&mut open);
    out
}

fn find_root(parent: &mut [usize], mut i: usize) -> usize {
    while parent[i] != i {
        parent[i] = parent[parent[i]];
        i = parent[i];
    }
    i
}

/// 依正面積重疊的連通關係分群（union-find；群的順序 = 各群第一個項目的順序，與 TS 相同）。
fn overlap_groups(items: Vec<Draft>) -> Vec<Vec<Draft>> {
    let n = items.len();
    let mut parent: Vec<usize> = (0..n).collect();
    for i in 0..n {
        for j in (i + 1)..n {
            if overlaps(&items[i].rect, &items[j].rect) {
                let (ri, rj) = (find_root(&mut parent, i), find_root(&mut parent, j));
                parent[rj] = ri;
            }
        }
    }
    let mut index: HashMap<usize, usize> = HashMap::new();
    let mut groups: Vec<Vec<Draft>> = Vec::new();
    for (i, d) in items.into_iter().enumerate() {
        let root = find_root(&mut parent, i);
        let gi = *index.entry(root).or_insert_with(|| {
            groups.push(Vec::new());
            groups.len() - 1
        });
        groups[gi].push(d);
    }
    groups
}

fn group_draft(g: &[Draft], rect: Rect) -> Draft {
    let mut d = Draft { rect, ids: Vec::new(), cats: Vec::new() };
    for x in g {
        for id in &x.ids {
            push_unique(&mut d.ids, id.clone());
        }
        for c in &x.cats {
            push_unique(&mut d.cats, *c);
        }
    }
    d
}

/// 見模組說明第 4 點（與 TS `mergeDrafts` 相同）。
fn merge_drafts(input: Vec<Draft>) -> Vec<Draft> {
    let mut items = input;
    loop {
        let mut changed = false;
        let mut next: Vec<Draft> = Vec::with_capacity(items.len());
        for g in overlap_groups(items) {
            let rects: Vec<Rect> = g.iter().map(|d| d.rect).collect();
            let bbox = rects.iter().copied().reduce(|a, r| union_rect(&a, &r));
            match bbox {
                Some(bb) if g.len() > 1 && union_pieces(&rects).len() > MERGE_PIECE_CAP * g.len() => {
                    next.push(group_draft(&g, bb));
                    changed = true;
                }
                _ => next.extend(g),
            }
        }
        items = next;
        if !changed {
            break;
        }
    }
    let mut out: Vec<Draft> = Vec::new();
    for g in overlap_groups(items) {
        if g.len() == 1 {
            out.extend(g);
            continue;
        }
        let rects: Vec<Rect> = g.iter().map(|d| d.rect).collect();
        for r in union_pieces(&rects) {
            out.push(group_draft(&g, r));
        }
    }
    out
}

/// 依候選產生遮罩。所有候選一律遮蔽；找不到對應文字框時回傳 `UnlocatableCandidate`。
/// 沒有灰階影像（帶 span 的候選遮整個框）；需要墨水校正時用 [`plan_masks_with_ink`]。
pub fn plan_masks(
    boxes: &[TextBox],
    cands: &[Candidate],
    dpi_scale: f64,
    frame: FrameSize,
) -> Result<Vec<MaskRect>, MaskPlanningError> {
    plan_masks_with_ink(boxes, cands, dpi_scale, frame, None)
}

/// 與 TS `planMasks(boxes, cands, dpiScale, frame, ink)` 相同。沒有 `ink_status` 的文字框會先以
/// [`refine_to_ink`] 校正；已有 `ink_status` 者直接使用 `rect`。
pub fn plan_masks_with_ink(
    boxes: &[TextBox],
    cands: &[Candidate],
    dpi_scale: f64,
    frame: FrameSize,
    ink: Option<InkContext<'_>>,
) -> Result<Vec<MaskRect>, MaskPlanningError> {
    check_dpi(dpi_scale)?;
    if frame.width == 0 || frame.height == 0 {
        return Err(MaskPlanningError::InvalidFrame);
    }
    if let Some(i) = &ink {
        ink::validate_luma(i.luma, frame).map_err(|_| MaskPlanningError::InvalidInk)?;
        ink::resolve_threshold(i.threshold).map_err(|_| MaskPlanningError::InvalidInk)?;
    }

    let mut by_id: HashMap<&str, &TextBox> = HashMap::with_capacity(boxes.len());
    for b in boxes {
        if by_id.contains_key(b.id.as_str()) {
            return Err(MaskPlanningError::DuplicateBoxId { box_id: b.id.clone() });
        }
        check_rect(&b.rect, &b.id)?;
        by_id.insert(&b.id, b);
    }

    // 依（box, 來源區域）首次出現的順序保存（對應 TS Map 的插入順序）；
    // 同一 box、同一字元範圍（或整框）的候選合成一個 draft，類別取聯集。
    let mut refined_by_id: HashMap<&str, RefinedBox> = HashMap::new();
    // contracts v0.11 草案（ADR-010 補充 C）：整幀的框都是 refine_to_ink 的鄰框（框自己會被排除；與 TS planMasks 相同，
    // TS 為了效能只傳 x 重疊 > 0 的子集合，結果相同）
    let neighbors: Vec<Rect> = if ink.is_some() { boxes.iter().map(|b| b.rect).collect() } else { Vec::new() };
    let mut drafts: Vec<Draft> = Vec::new();
    let mut draft_index: HashMap<DraftKey<'_>, Option<usize>> = HashMap::new();
    for c in cands {
        let Some(b) = by_id.get(c.box_id.as_str()) else {
            return Err(MaskPlanningError::UnlocatableCandidate { box_id: c.box_id.clone() });
        };
        let refined = match refined_by_id.get(b.id.as_str()) {
            Some(r) => *r,
            None => {
                let r = match (&ink, b.ink_status) {
                    (Some(i), None) => {
                        let opts =
                            InkOptions { threshold: i.threshold, neighbors: Some(&neighbors), ..InkOptions::default() };
                        // 輸入已驗證（rect、luma、門檻），不會失敗；保險起見失敗就保守用原框並標為未解決
                        refine_to_ink(&b.rect, i.luma, frame, opts)
                            .map_or(RefinedBox { rect: b.rect, status: Some(InkStatus::InkUnresolved) }, |res| {
                                RefinedBox { rect: res.rect, status: Some(res.status) }
                            })
                    }
                    _ => RefinedBox { rect: b.rect, status: b.ink_status },
                };
                refined_by_id.insert(&b.id, r);
                r
            }
        };
        let region = resolve_ink_source_region(b, &refined, c.span, ink.as_ref(), frame);
        let key = (c.box_id.as_str(), region.range.map(|r| (r.start, r.end)));
        match draft_index.get(&key) {
            Some(Some(i)) => push_unique(&mut drafts[*i].cats, c.category),
            Some(None) => {} // 已知完全在影格外
            None => match clamp_rect(&expand_rect(&region.rect, dpi_scale)?, frame) {
                Some(rect) => {
                    draft_index.insert(key, Some(drafts.len()));
                    drafts.push(Draft { rect, ids: vec![c.box_id.clone()], cats: vec![c.category] });
                }
                None => {
                    draft_index.insert(key, None);
                }
            },
        }
    }

    let merged = merge_drafts(drafts);
    #[allow(clippy::float_cmp)]
    if merged.iter().any(|d| [d.rect.x, d.rect.y, d.rect.w, d.rect.h].iter().any(|v| v.fract() != 0.0)) {
        return Err(MaskPlanningError::NonIntegerMask);
    }
    let mut masks: Vec<MaskRect> = merged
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
