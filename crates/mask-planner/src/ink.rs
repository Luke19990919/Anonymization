//! 依墨水邊界校正 OCR 框（contracts v0.8、ADR-010）。移植自
//! `packages/privacy-core/src/geometry/ink.ts`，行為以 `test-vectors/geometry/ink-*.json` 為準。
//!
//! 1. `luma` 是分析影格的灰階影像，長度 = width × height，row-major。
//! 2. 整數化只往外（與整數相差 ≤ [`crate::SNAP_EPSILON`] 先吸附），夾在影格內；框完全在影格外 → 原樣回傳、OK。
//! 3. 擴張上限 L 預設 max(1, ceil(h))（1 倍行高）；停止縫隙 G 預設 max(1, ceil(ceil(h)/4))（暫定）。
//! 4. 局部背景：視窗（整數框外擴 L、夾在影格內）中框外像素的灰階眾數，同票取較小值；框外沒有像素時用框內。
//! 5. 墨水：|luma − bg| > threshold（預設 [`INK_THRESHOLD_DEFAULT`]，暫定）。
//! 6. 四邊依「左、右、上、下」反覆檢查外側最近 G 條線，找到墨水就推到那一條。某一邊要推過視窗時，
//!    把那一邊**釘在視窗的邊界**、不再檢查，其他邊照常推到一輪沒有變化（contracts v0.10、ADR-010 補充 B）。
//!    有任何一邊被釘住 → `InkUnresolved`，rect 是收斂後的矩形（⊆ 視窗）；沒有 → `Ok`，rect 是包含整數框、
//!    四邊外側各有連續 G 條背景的最小矩形。兩種情況的結果都與檢查順序無關。
//! 7. **被釘住的上下邊往內收**（contracts v0.11 草案、ADR-010 補充 C；只在 `neighbors` 是 `Some` 時，與 TS `ink.ts` 檔頭第 8 點相同）：
//!    第 6 點得到 R1。R1 的上邊（下邊）被釘住、有同欄鄰框（x 重疊 xo > 0 且 xo ≥ 0.5·min(兩寬)、中心 y = y + h/2 嚴格在上方（下方），
//!    取中心最近；同樣近時上方取下緣最小、下方取上緣最大），而且從 ⌊鄰框中心⌋ 往 ⌊自己中心⌋ 掃（以 R1 的 x 範圍）找得到第一段
//!    連續背景列 [s, e) 時：上邊 T* = max(R1.y0, min(⌊(s+e)/2⌋, ⌊鄰框下緣⌋, Y0 − C))；下邊 B* = min(R1.y1, max(⌈(s+e)/2⌉, ⌈鄰框上緣⌉, Y1 + C))。
//!    C = [`valley_clip_margin_px`]`(h)` = max(6, ⌈2h/5⌉)（分析影格像素）。結果 = [第 8 點的左右] × [T*, B*)：不重新收斂，status 同 R1。
//!    不變量：R1 ⊇ 整數框（debug_assert）；結果 ⊆ R1、⊇ R1 ∩（整數框 ± C 的列）。OCR 框上下被裁 ≤ C 時自己的墨水不會比 R1 多露。
//!    行為以整個 `neighbors` 集合定義（傳整幀或只傳 x 重疊 > 0 的子集合結果相同，[`crate::plan_masks_with_ink`] 用後者）。
//!    **v0.15**（ADR-010 補充 D）：沒有同欄鄰框、或掃不到背景段時，被釘住的上邊改成 max(R1.y0, Y0 − C)、下邊 min(R1.y1, Y1 + C)
//!    （v0.11 在這裡照 R1）。`Some(&[])` 也算有傳（沒有鄰框）。
//! 8. **被釘住的左右邊往內收**（contracts v0.15、ADR-010 補充 D；只在 `neighbors` 是 `Some` 時）：左 → max(R1.x0, X0 − C_lr)、
//!    右 → min(R1.x1, X1 + C_lr)；C_lr = [`side_clip_margin_px`]`(h)` = max(6, ⌈3h/5⌉)（暫定）。沒被釘住的邊照 R1。
//!    結果 ⊆ R1、⊇ R1 ∩（整數框 ±（上下 C、左右 C_lr））；status 同 R1。

use std::fmt;

use frame_contracts::{FrameSize, InkStatus, Rect};

use crate::SNAP_EPSILON;

/// 背景門檻預設值（灰階差 0–255）。**暫定**，由 AI 科學家以像素外露指標校準（ADR-010 §5）。
pub const INK_THRESHOLD_DEFAULT: u8 = 24;

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct InkOptions<'a> {
    /// |luma − bg| ≤ threshold 為背景；0–254。
    pub threshold: Option<u8>,
    /// 擴張上限（px，≥ 1）。預設 max(1, ceil(rect.h))。
    pub max_expand_px: Option<u32>,
    /// 停止縫隙（px，≥ 1）。預設 [`default_min_gap_px`]`(ceil(rect.h))`。
    pub min_gap_px: Option<u32>,
    /// 同一幀的其他 OCR 框（分析影格座標，框自己會被排除）。`Some` 時被釘住的邊往內收（檔頭第 7–8 點，含 `Some(&[])`）；`None` 和 v0.10 相同。
    pub neighbors: Option<&'a [Rect]>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct InkResult {
    pub rect: Rect,
    pub status: InkStatus,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InkError {
    InvalidLuma,
    InvalidFrame,
    InvalidRect,
    InvalidOptions,
}

impl InkError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidLuma => "INVALID_LUMA",
            Self::InvalidFrame => "INVALID_FRAME",
            Self::InvalidRect => "INVALID_RECT",
            Self::InvalidOptions => "INVALID_OPTIONS",
        }
    }
}

impl fmt::Display for InkError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.code())
    }
}
impl std::error::Error for InkError {}

fn snap(v: f64) -> f64 {
    let r = v.round();
    if (v - r).abs() <= SNAP_EPSILON { r } else { v }
}

/// f64 → i64（已是整數值；超出範圍時飽和）。
#[allow(clippy::cast_possible_truncation)]
fn int(v: f64) -> i64 {
    v as i64
}

#[derive(Debug, Clone, Copy)]
struct IBox {
    x0: i64,
    y0: i64,
    x1: i64,
    y1: i64,
}

impl IBox {
    #[allow(clippy::cast_precision_loss)]
    fn to_rect(self) -> Rect {
        Rect::new(self.x0 as f64, self.y0 as f64, (self.x1 - self.x0) as f64, (self.y1 - self.y0) as f64)
    }
}

pub(crate) fn validate_luma(luma: &[u8], frame: FrameSize) -> Result<(), InkError> {
    if frame.width == 0 || frame.height == 0 {
        return Err(InkError::InvalidFrame);
    }
    if luma.len() as u64 != u64::from(frame.width) * u64::from(frame.height) {
        return Err(InkError::InvalidLuma);
    }
    Ok(())
}

pub(crate) fn resolve_threshold(t: Option<u8>) -> Result<u8, InkError> {
    let v = t.unwrap_or(INK_THRESHOLD_DEFAULT);
    if v > 254 { Err(InkError::InvalidOptions) } else { Ok(v) }
}

/// 預設擴張上限：1 倍行高（框高，無條件進位），至少 1px。
pub fn default_max_expand_px(rect: &Rect) -> i64 {
    int(snap(rect.h).ceil()).max(1)
}

/// 預設停止縫隙：行高的 1/4（無條件進位），至少 1px。**暫定**。
pub fn default_min_gap_px(line_height_px: i64) -> i64 {
    ((line_height_px + 3).div_euclid(4)).max(1)
}

fn resolve_px(v: Option<u32>, default: i64) -> Result<i64, InkError> {
    match v {
        Some(0) => Err(InkError::InvalidOptions),
        Some(n) => Ok(i64::from(n)),
        None => Ok(default),
    }
}

fn floor_s(v: f64) -> i64 {
    int(snap(v).floor())
}
fn ceil_s(v: f64) -> i64 {
    int(snap(v).ceil())
}

/// 第 7 點的裁切容忍 C（px）= max(6, ⌈2h/5⌉)，h = OCR 框高（分析影格像素；與 TS `valleyClipMarginPx` 相同的算式，先 snap 再 ceil）。
pub fn valley_clip_margin_px(h: f64) -> i64 {
    ceil_s((2.0 * h) / 5.0).max(6)
}

/// 第 8 點的左右裁切容忍 C_lr（px）= max(6, ⌈3h/5⌉)（與 TS `sideClipMarginPx` 相同的算式；contracts v0.15，**暫定**）。
pub fn side_clip_margin_px(h: f64) -> i64 {
    ceil_s((3.0 * h) / 5.0).max(6)
}

/// 同欄、中心在上方（`up`）或下方最近的鄰框；中心同樣近時取保守的（上方：下緣最小；下方：上緣最大）。
fn nearest_column_neighbor<'n>(rect: &Rect, ns: &'n [Rect], up: bool) -> Option<&'n Rect> {
    let cy = rect.y + rect.h / 2.0;
    let mut best: Option<&Rect> = None;
    let mut best_c = 0.0f64;
    for q in ns {
        let xo = (rect.x + rect.w).min(q.x + q.w) - rect.x.max(q.x);
        // 座標都已驗證為有限值，所以下面的比較和 TS 的 !(xo > 0 && …)、!(qy < cy) 相同
        if xo <= 0.0 || xo < 0.5 * rect.w.min(q.w) {
            continue;
        }
        let qy = q.y + q.h / 2.0;
        let on_side = if up { qy < cy } else { qy > cy };
        if !on_side {
            continue;
        }
        let closer = match best {
            None => true,
            Some(_) => {
                if up {
                    qy > best_c
                } else {
                    qy < best_c
                }
            }
        };
        #[allow(clippy::float_cmp)]
        let tie_safer = match best {
            Some(b) if qy == best_c => {
                if up {
                    q.y + q.h < b.y + b.h
                } else {
                    q.y > b.y
                }
            }
            _ => false,
        };
        if closer || tie_safer {
            best = Some(q);
            best_c = qy;
        }
    }
    best
}

/// 第一段連續背景列 [s, e)：上邊（`up`）從 `lo` 往下掃到 `hi`，下邊從 `hi` 往上掃到 `lo`；以 [x0, x1) 判斷。沒有 → None。
fn first_background_run(ink: &Ink<'_>, lo: i64, hi: i64, x0: i64, x1: i64, up: bool) -> Option<(i64, i64)> {
    let bg = |y: i64| !ink.row(y, x0, x1);
    if up {
        let mut y = lo;
        while y <= hi && !bg(y) {
            y += 1;
        }
        if y > hi {
            return None;
        }
        let s = y;
        while y <= hi && bg(y) {
            y += 1;
        }
        Some((s, y))
    } else {
        let mut y = hi;
        while y >= lo && !bg(y) {
            y -= 1;
        }
        if y < lo {
            return None;
        }
        let e = y + 1;
        while y >= lo && bg(y) {
            y -= 1;
        }
        Some((y + 1, e))
    }
}

fn outward_int(r: &Rect) -> IBox {
    IBox {
        x0: int(snap(r.x).floor()),
        y0: int(snap(r.y).floor()),
        x1: int(snap(r.x + r.w).ceil()),
        y1: int(snap(r.y + r.h).ceil()),
    }
}

fn clamp_box(b: IBox, f: FrameSize) -> IBox {
    let (w, h) = (i64::from(f.width), i64::from(f.height));
    IBox { x0: b.x0.clamp(0, w), y0: b.y0.clamp(0, h), x1: b.x1.clamp(0, w), y1: b.y1.clamp(0, h) }
}

#[allow(clippy::cast_sign_loss, clippy::cast_possible_truncation)]
fn at(luma: &[u8], width: i64, x: i64, y: i64) -> u8 {
    luma[(y * width + x) as usize]
}

fn estimate_background(luma: &[u8], width: i64, b: IBox, win: IBox) -> u8 {
    let mut hist = [0u32; 256];
    let mut n = 0u64;
    for y in win.y0..win.y1 {
        let in_rows = y >= b.y0 && y < b.y1;
        for x in win.x0..win.x1 {
            if in_rows && x >= b.x0 && x < b.x1 {
                continue;
            }
            hist[usize::from(at(luma, width, x, y))] += 1;
            n += 1;
        }
    }
    if n == 0 {
        for y in b.y0..b.y1 {
            for x in b.x0..b.x1 {
                hist[usize::from(at(luma, width, x, y))] += 1;
            }
        }
    }
    let mut best = 0usize;
    for v in 1..256 {
        if hist[v] > hist[best] {
            best = v;
        }
    }
    u8::try_from(best).unwrap_or(u8::MAX)
}

struct Ink<'a> {
    luma: &'a [u8],
    width: i64,
    bg: u8,
    threshold: u8,
}

impl Ink<'_> {
    fn is_ink(&self, x: i64, y: i64) -> bool {
        at(self.luma, self.width, x, y).abs_diff(self.bg) > self.threshold
    }
    fn col(&self, x: i64, y0: i64, y1: i64) -> bool {
        (y0..y1).any(|y| self.is_ink(x, y))
    }
    fn row(&self, y: i64, x0: i64, x1: i64) -> bool {
        (x0..x1).any(|x| self.is_ink(x, y))
    }
}

/// 從 `from` 往 `step` 方向看最多 G 條線（超出 [0, limit) 即停），回傳最近有墨水的距離 k（1..=G），沒有則 0。
fn nearest_ink(has_ink: impl Fn(i64) -> bool, from: i64, step: i64, g: i64, limit: i64) -> i64 {
    for k in 1..=g {
        let line = from + step * (k - 1);
        if line < 0 || line >= limit {
            return 0;
        }
        if has_ink(line) {
            return k;
        }
    }
    0
}

/// 校正 OCR 框到墨水邊界（與 TS `refineToInk` 相同）。
pub fn refine_to_ink(rect: &Rect, luma: &[u8], frame: FrameSize, opts: InkOptions<'_>) -> Result<InkResult, InkError> {
    validate_luma(luma, frame)?;
    if !rect.is_valid() {
        return Err(InkError::InvalidRect);
    }
    if let Some(ns) = opts.neighbors
        && ns.iter().any(|q| !q.is_valid())
    {
        return Err(InkError::InvalidOptions);
    }
    let threshold = resolve_threshold(opts.threshold)?;
    let line_h = default_max_expand_px(rect);
    let l = resolve_px(opts.max_expand_px, line_h)?;
    let g = resolve_px(opts.min_gap_px, default_min_gap_px(line_h))?;

    let raw = outward_int(rect);
    let b0 = clamp_box(raw, frame);
    let mut b = b0;
    if b.x1 <= b.x0 || b.y1 <= b.y0 {
        return Ok(InkResult { rect: *rect, status: InkStatus::Ok });
    }
    let win = clamp_box(IBox { x0: raw.x0 - l, y0: raw.y0 - l, x1: raw.x1 + l, y1: raw.y1 + l }, frame);
    let width = i64::from(frame.width);
    let height = i64::from(frame.height);
    let ink = Ink { luma, width, bg: estimate_background(luma, width, b, win), threshold };
    // ADR-010 補充 B：推過視窗的那一邊釘在視窗邊界、不再檢查；其他邊照常收斂
    let (mut pin_l, mut pin_r, mut pin_t, mut pin_b) = (false, false, false, false);
    let mut changed = true;
    while changed {
        changed = false;
        if !pin_l {
            let k = nearest_ink(|x| ink.col(x, b.y0, b.y1), b.x0 - 1, -1, g, width);
            if k > 0 {
                if b.x0 - k < win.x0 {
                    b.x0 = win.x0;
                    pin_l = true;
                } else {
                    b.x0 -= k;
                }
                changed = true;
            }
        }
        if !pin_r {
            let k = nearest_ink(|x| ink.col(x, b.y0, b.y1), b.x1, 1, g, width);
            if k > 0 {
                if b.x1 + k > win.x1 {
                    b.x1 = win.x1;
                    pin_r = true;
                } else {
                    b.x1 += k;
                }
                changed = true;
            }
        }
        if !pin_t {
            let k = nearest_ink(|y| ink.row(y, b.x0, b.x1), b.y0 - 1, -1, g, height);
            if k > 0 {
                if b.y0 - k < win.y0 {
                    b.y0 = win.y0;
                    pin_t = true;
                } else {
                    b.y0 -= k;
                }
                changed = true;
            }
        }
        if !pin_b {
            let k = nearest_ink(|y| ink.row(y, b.x0, b.x1), b.y1, 1, g, height);
            if k > 0 {
                if b.y1 + k > win.y1 {
                    b.y1 = win.y1;
                    pin_b = true;
                } else {
                    b.y1 += k;
                }
                changed = true;
            }
        }
    }
    let status = if pin_l || pin_r || pin_t || pin_b { InkStatus::InkUnresolved } else { InkStatus::Ok };
    debug_assert!(b.x0 <= b0.x0 && b.y0 <= b0.y0 && b.x1 >= b0.x1 && b.y1 >= b0.y1, "R1 ⊇ integer box");
    let Some(ns) = opts.neighbors else { return Ok(InkResult { rect: b.to_rect(), status }) };
    if !(pin_l || pin_r || pin_t || pin_b) {
        return Ok(InkResult { rect: b.to_rect(), status });
    }
    // 第 7–8 點：被釘住的邊往內收（不重新收斂），但不收進「整數框 ± C」（上下）或「整數框 ± C_lr」（左右）
    let cy = floor_s(rect.y + rect.h / 2.0);
    let c = valley_clip_margin_px(rect.h);
    let c_lr = side_clip_margin_px(rect.h);
    let (mut top, mut bottom) = (b.y0, b.y1);
    if pin_t {
        // v0.11：有同欄鄰框而且有谷底 → 谷底公式；v0.15：否則 Y0 − C
        let valley = nearest_column_neighbor(rect, ns, true).and_then(|n| {
            first_background_run(&ink, win.y0.max(floor_s(n.y + n.h / 2.0)), (height - 1).min(cy), b.x0, b.x1, true)
                .map(|(s, e)| (s + e).div_euclid(2).min(floor_s(n.y + n.h)).min(b0.y0 - c))
        });
        top = b.y0.max(valley.unwrap_or(b0.y0 - c));
    }
    if pin_b {
        let valley = nearest_column_neighbor(rect, ns, false).and_then(|n| {
            first_background_run(&ink, cy.max(0), (win.y1 - 1).min(floor_s(n.y + n.h / 2.0)), b.x0, b.x1, false)
                .map(|(s, e)| (s + e + 1).div_euclid(2).max(ceil_s(n.y)).max(b0.y1 + c))
        });
        bottom = b.y1.min(valley.unwrap_or(b0.y1 + c));
    }
    // v0.15 第 8 點：被釘住的左右邊收到 C_lr（被釘住 ⇔ 已在視窗邊界，所以結果仍 ⊆ R1）
    let left = if pin_l { b.x0.max(b0.x0 - c_lr) } else { b.x0 };
    let right = if pin_r { b.x1.min(b0.x1 + c_lr) } else { b.x1 };
    Ok(InkResult { rect: IBox { x0: left, y0: top, x1: right, y1: bottom }.to_rect(), status })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SpanCutSide {
    /// 值從切點開始（切在值的左邊）；同寬縫隙取最左。
    Start,
    /// 值到切點為止（切在值的右邊）；同寬縫隙取最右。
    End,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SpanCut {
    pub x: i64,
    /// 已驗證的背景縫隙，欄 [start, end)。
    pub gap_start: i64,
    pub gap_end: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct SpanCutOptions {
    pub threshold: Option<u8>,
    /// 搜尋半徑（px）；預設 = 框高。
    pub search_radius_px: Option<f64>,
    /// 縫隙最小寬度（px，≥ 1）；預設 [`default_min_gap_px`]`(框高)`。
    pub min_gap_px: Option<u32>,
}

/// 在（已校正的）文字框內找標籤與值之間的背景縫隙，切點放在縫隙靠值的那一緣（ADR-010 補充 A；與 TS `resolveSpanCut` 相同）。
/// 找不到 ≥ G 欄的縫隙 → `None`（呼叫端遮整個框）。
pub fn resolve_span_cut(
    bx: &Rect,
    luma: &[u8],
    frame: FrameSize,
    approx_x: f64,
    side: SpanCutSide,
    opts: SpanCutOptions,
) -> Result<Option<SpanCut>, InkError> {
    validate_luma(luma, frame)?;
    if !bx.is_valid() {
        return Err(InkError::InvalidRect);
    }
    if !approx_x.is_finite() {
        return Err(InkError::InvalidOptions);
    }
    let threshold = resolve_threshold(opts.threshold)?;
    let raw = outward_int(bx);
    let b = clamp_box(raw, frame);
    if b.x1 <= b.x0 || b.y1 <= b.y0 {
        return Ok(None);
    }
    let line_h = (raw.y1 - raw.y0).max(1);
    let g = resolve_px(opts.min_gap_px, default_min_gap_px(line_h))?;
    #[allow(clippy::cast_precision_loss)]
    let r = opts.search_radius_px.unwrap_or(line_h as f64);
    if !r.is_finite() || r < 0.0 {
        return Err(InkError::InvalidOptions);
    }

    let win =
        clamp_box(IBox { x0: raw.x0 - line_h, y0: raw.y0 - line_h, x1: raw.x1 + line_h, y1: raw.y1 + line_h }, frame);
    let width = i64::from(frame.width);
    let ink = Ink { luma, width, bg: estimate_background(luma, width, b, win), threshold };

    let wx0 = b.x0.max(int(snap(approx_x - r).floor()));
    let wx1 = b.x1.min(int(snap(approx_x + r).ceil()));
    let mut best: Option<(i64, i64)> = None;
    let mut run_start: Option<i64> = None;
    // 縫隙以框內完整範圍計算（不被搜尋窗截斷），只保留與搜尋窗 [wx0, wx1) 有交集者
    let mut x = b.x0;
    while x <= b.x1 {
        let bg_col = x < b.x1 && !ink.col(x, b.y0, b.y1);
        if bg_col {
            run_start.get_or_insert(x);
        } else if let Some(s) = run_start.take() {
            let len = x - s;
            if len >= g && x > wx0 && s < wx1 {
                let best_len = best.map_or(0, |(a, e)| e - a);
                if best.is_none() || len > best_len || (len == best_len && side == SpanCutSide::End) {
                    best = Some((s, x));
                }
            }
        }
        x += 1;
    }
    Ok(best.map(|(s, e)| {
        let x = match side {
            SpanCutSide::Start => e,
            SpanCutSide::End => s,
        };
        SpanCut { x, gap_start: s, gap_end: e }
    }))
}
