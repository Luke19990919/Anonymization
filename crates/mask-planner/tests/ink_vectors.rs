//! 墨水校正（contracts v0.8）與 TS 共用的測試向量：
//! packages/privacy-core/test-vectors/geometry/ink-refine.json（手算）、ink-refine-random.json（TS 產生）。

use frame_contracts::{Candidate, Category, CharBox, FrameSize, InkStatus, Rect, TextBox, TextSpan};
use mask_planner::{
    InkContext, InkOptions, SpanCutOptions, SpanCutSide, default_max_expand_px, default_min_gap_px,
    plan_masks_with_ink, refine_to_ink, resolve_span_cut,
};
use serde::Deserialize;

#[derive(Deserialize)]
struct Scene {
    background: u8,
    fills: Vec<[i64; 5]>,
}

fn render(scene: &Scene, f: FrameSize) -> Vec<u8> {
    let (w, h) = (i64::from(f.width), i64::from(f.height));
    let mut out = vec![scene.background; usize::try_from(w * h).expect("size")];
    for &[x, y, fw, fh, v] in &scene.fills {
        let (x0, y0, x1, y1) = (x.max(0), y.max(0), (x + fw).min(w), (y + fh).min(h));
        for yy in y0..y1 {
            for xx in x0..x1 {
                out[usize::try_from(yy * w + xx).expect("idx")] = u8::try_from(v).expect("luma");
            }
        }
    }
    out
}

#[derive(Deserialize, Default, Clone, Copy)]
#[serde(rename_all = "camelCase")]
struct VOpts {
    threshold: Option<u8>,
    max_expand_px: Option<u32>,
    min_gap_px: Option<u32>,
}

impl From<VOpts> for InkOptions<'static> {
    fn from(o: VOpts) -> Self {
        Self { threshold: o.threshold, max_expand_px: o.max_expand_px, min_gap_px: o.min_gap_px, neighbors: None }
    }
}

#[derive(Deserialize)]
struct VRefineExpect {
    rect: Rect,
    status: InkStatus,
}

#[derive(Deserialize)]
struct VRefine {
    name: String,
    frame: Option<FrameSize>,
    scene: Scene,
    rect: Rect,
    #[serde(default)]
    opts: VOpts,
    expect: VRefineExpect,
}

#[derive(Deserialize)]
struct VGap {
    start: i64,
    end: i64,
}

#[derive(Deserialize)]
struct VCutExpect {
    x: i64,
    gap: VGap,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VSpanCut {
    name: String,
    scene: Scene,
    #[serde(rename = "box")]
    bx: Rect,
    approx_x: f64,
    side: String,
    expect: Option<VCutExpect>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VBox {
    id: String,
    text: String,
    rect: Rect,
    chars: Option<Vec<CharBox>>,
    ink_status: Option<InkStatus>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VCand {
    box_id: String,
    category: Category,
    span: Option<TextSpan>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VMask {
    rect: Rect,
    source_box_ids: Vec<String>,
    categories: Vec<Category>,
}

#[derive(Deserialize)]
struct VMasks {
    masks: Vec<VMask>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VPlan {
    name: String,
    dpi_scale: f64,
    frame: Option<FrameSize>,
    scene: Scene,
    boxes: Vec<VBox>,
    candidates: Vec<VCand>,
    expect: VMasks,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VFile {
    frame: Option<FrameSize>,
    refine: Vec<VRefine>,
    #[serde(default)]
    span_cut: Vec<VSpanCut>,
    plan: Vec<VPlan>,
}

fn load(rel: &str) -> VFile {
    let path = format!("{}/../../packages/privacy-core/test-vectors/{rel}", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {path}: {e}"));
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("parse {path}: {e}"))
}

fn check_refine(file: &VFile) -> usize {
    for c in &file.refine {
        let frame = c.frame.or(file.frame).expect("frame");
        let got = refine_to_ink(&c.rect, &render(&c.scene, frame), frame, c.opts.into()).expect("valid");
        assert_eq!(got.rect, c.expect.rect, "{} rect", c.name);
        assert_eq!(got.status, c.expect.status, "{} status", c.name);
    }
    file.refine.len()
}

fn check_plan(file: &VFile) -> usize {
    for c in &file.plan {
        let frame = c.frame.or(file.frame).expect("frame");
        let luma = render(&c.scene, frame);
        let boxes: Vec<TextBox> = c
            .boxes
            .iter()
            .map(|b| TextBox {
                id: b.id.clone(),
                text: b.text.clone(),
                rect: b.rect,
                confidence: 1.0,
                font_px: b.rect.h,
                chars: b.chars.clone(),
                ink_status: b.ink_status,
            })
            .collect();
        let cands: Vec<Candidate> = c
            .candidates
            .iter()
            .map(|x| Candidate {
                box_id: x.box_id.clone(),
                category: x.category,
                reason: "TEST".into(),
                confidence: 1.0,
                span: x.span,
            })
            .collect();
        let got =
            plan_masks_with_ink(&boxes, &cands, c.dpi_scale, frame, Some(InkContext { luma: &luma, threshold: None }))
                .expect("valid");
        assert_eq!(got.len(), c.expect.masks.len(), "{} mask count", c.name);
        for (g, w) in got.iter().zip(&c.expect.masks) {
            assert_eq!(g.rect, w.rect, "{} rect", c.name);
            assert_eq!(g.source_box_ids, w.source_box_ids, "{} ids", c.name);
            assert_eq!(g.categories, w.categories, "{} categories", c.name);
        }
    }
    file.plan.len()
}

#[test]
fn hand_vectors() {
    let file = load("geometry/ink-refine.json");
    let frame = file.frame.expect("frame");
    assert_eq!(check_refine(&file), 23);
    for c in &file.span_cut {
        let side = if c.side == "start" { SpanCutSide::Start } else { SpanCutSide::End };
        let got = resolve_span_cut(&c.bx, &render(&c.scene, frame), frame, c.approx_x, side, SpanCutOptions::default())
            .expect("valid");
        match (&c.expect, got) {
            (None, None) => {}
            (Some(w), Some(g)) => {
                assert_eq!((g.x, g.gap_start, g.gap_end), (w.x, w.gap.start, w.gap.end), "{}", c.name);
            }
            (w, g) => panic!("{}: expected {:?}, got {g:?}", c.name, w.as_ref().map(|w| w.x)),
        }
    }
    assert_eq!(file.span_cut.len(), 7);
    assert_eq!(check_plan(&file), 4);
}

#[test]
fn random_vectors_match_typescript() {
    let file = load("geometry/ink-refine-random.json");
    assert_eq!(check_refine(&file), 300);
    assert_eq!(check_plan(&file), 150);
    let unresolved = file.refine.iter().filter(|c| c.expect.status == InkStatus::InkUnresolved).count();
    assert!(unresolved > 30 && unresolved < 270, "both outcomes exercised: {unresolved}");
}

/// 獨立 oracle（集合寫法、四邊同時擴、每輪夾在視窗 W 內；與 refine_to_ink 的逐邊、最近墨水順序完全不同）：
/// 結果必須等於最小的「封閉」矩形（每一邊外側 G 條沒有墨水，或那一邊在 W 的邊界；contracts v0.10、
/// ADR-010 補充 B），status 是 InkUnresolved ⇔ 有某一邊在 W 的邊界、外側 G 條內（影格內）仍有墨水。
#[test]
fn refine_matches_independent_closure_oracle() {
    let file = load("geometry/ink-refine-random.json");
    for c in &file.refine {
        let f = c.frame.expect("frame");
        let (w, h) = (i64::from(f.width), i64::from(f.height));
        let luma = render(&c.scene, f);
        #[allow(clippy::cast_possible_truncation)]
        let ob = [
            c.rect.x.floor() as i64,
            c.rect.y.floor() as i64,
            c.rect.right().ceil() as i64,
            c.rect.bottom().ceil() as i64,
        ];
        if ob[2] <= 0 || ob[3] <= 0 || ob[0] >= w || ob[1] >= h {
            continue;
        }
        let l = default_max_expand_px(&c.rect);
        let g = default_min_gap_px(l);
        let t = c.opts.threshold.unwrap_or(24);
        // 背景：視窗外圈眾數（同票取小）
        let mut hist = [0u32; 256];
        for y in (ob[1] - l).max(0)..(ob[3] + l).min(h) {
            for x in (ob[0] - l).max(0)..(ob[2] + l).min(w) {
                let inside = x >= ob[0].max(0) && x < ob[2].min(w) && y >= ob[1].max(0) && y < ob[3].min(h);
                if !inside {
                    hist[usize::from(luma[usize::try_from(y * w + x).expect("i")])] += 1;
                }
            }
        }
        let bg = (0..256).fold(0usize, |b, v| if hist[v] > hist[b] { v } else { b });
        let bg = u8::try_from(bg).expect("bg");
        let ink = |x: i64, y: i64| luma[usize::try_from(y * w + x).expect("i")].abs_diff(bg) > t;
        let (mut x0, mut y0, mut x1, mut y1) = (ob[0].max(0), ob[1].max(0), ob[2].min(w), ob[3].min(h));
        let win = ((ob[0] - l).max(0), (ob[1] - l).max(0), (ob[2] + l).min(w), (ob[3] + l).min(h));
        loop {
            let (mut nx0, mut ny0, mut nx1, mut ny1) = (x0, y0, x1, y1);
            for y in y0..y1 {
                for x in (x0 - g).max(0)..(x1 + g).min(w) {
                    if ink(x, y) {
                        nx0 = nx0.min(x);
                        nx1 = nx1.max(x + 1);
                    }
                }
            }
            for x in x0..x1 {
                for y in (y0 - g).max(0)..(y1 + g).min(h) {
                    if ink(x, y) {
                        ny0 = ny0.min(y);
                        ny1 = ny1.max(y + 1);
                    }
                }
            }
            (nx0, ny0, nx1, ny1) = (nx0.max(win.0), ny0.max(win.1), nx1.min(win.2), ny1.min(win.3));
            if (nx0, ny0, nx1, ny1) == (x0, y0, x1, y1) {
                break;
            }
            (x0, y0, x1, y1) = (nx0, ny0, nx1, ny1);
        }
        let any_ink = |xs: i64, xe: i64, ys: i64, ye: i64| {
            (ys.max(0)..ye.min(h)).any(|y| (xs.max(0)..xe.min(w)).any(|x| ink(x, y)))
        };
        let unresolved = (x0 == win.0 && any_ink(x0 - g, x0, y0, y1))
            || (x1 == win.2 && any_ink(x1, x1 + g, y0, y1))
            || (y0 == win.1 && any_ink(x0, x1, y0 - g, y0))
            || (y1 == win.3 && any_ink(x0, x1, y1, y1 + g));
        let got = refine_to_ink(&c.rect, &luma, f, c.opts.into()).expect("valid");
        let want_status = if unresolved { InkStatus::InkUnresolved } else { InkStatus::Ok };
        assert_eq!(got.status, want_status, "{}", c.name);
        #[allow(clippy::cast_precision_loss)]
        let want = Rect::new(x0 as f64, y0 as f64, (x1 - x0) as f64, (y1 - y0) as f64);
        assert_eq!(got.rect, want, "{}", c.name);
    }
}

#[test]
fn invalid_inputs_are_rejected() {
    let f = FrameSize { width: 4, height: 3 };
    let luma = [255u8; 12];
    let r = Rect::new(0.0, 0.0, 1.0, 1.0);
    assert!(refine_to_ink(&r, &luma[..11], f, InkOptions::default()).is_err());
    assert!(refine_to_ink(&Rect::new(0.0, 0.0, -1.0, 1.0), &luma, f, InkOptions::default()).is_err());
    assert!(refine_to_ink(&r, &luma, f, InkOptions { threshold: Some(255), ..InkOptions::default() }).is_err());
    assert!(refine_to_ink(&r, &luma, f, InkOptions { max_expand_px: Some(0), ..InkOptions::default() }).is_err());
    assert!(refine_to_ink(&r, &luma, f, InkOptions { min_gap_px: Some(0), ..InkOptions::default() }).is_err());
    let b = TextBox {
        id: "a".into(),
        text: String::new(),
        rect: r,
        confidence: 1.0,
        font_px: 1.0,
        chars: None,
        ink_status: None,
    };
    let c =
        Candidate { box_id: "a".into(), category: Category::Phone, reason: "T".into(), confidence: 1.0, span: None };
    let e = plan_masks_with_ink(&[b], &[c], 1.0, f, Some(InkContext { luma: &luma[..3], threshold: None }));
    assert_eq!(e.expect_err("invalid").code(), "INVALID_INK");
    assert_eq!([1, 4, 5, 16, 17].map(default_min_gap_px), [1, 1, 2, 4, 5]);
}

#[test]
fn span_needs_ink_evidence_even_when_box_claims_ok() {
    use mask_planner::{RefinedBox, SpanFallback, resolve_ink_source_region};
    let frame = FrameSize { width: 240, height: 80 };
    let chars: Vec<CharBox> = (0..4u32)
        .map(|i| CharBox { start: i, end: i + 1, rect: Rect::new(100.0 + 10.0 * f64::from(i), 30.0, 8.0, 16.0) })
        .collect();
    let b = TextBox {
        id: "a".into(),
        text: "ab12".into(),
        rect: Rect::new(100.0, 30.0, 38.0, 16.0),
        confidence: 1.0,
        font_px: 16.0,
        chars: Some(chars),
        ink_status: Some(InkStatus::Ok),
    };
    let span = Some(TextSpan { start: 2, end: 4 });
    let refined = RefinedBox { rect: b.rect, status: Some(InkStatus::Ok) };
    let g = resolve_ink_source_region(&b, &refined, span, None, frame);
    assert_eq!((g.rect, g.range, g.fallback), (b.rect, None, Some(SpanFallback::NoInkEvidence)));
    let unresolved = RefinedBox { rect: b.rect, status: Some(InkStatus::InkUnresolved) };
    let luma = vec![255u8; 240 * 80];
    let ink = InkContext { luma: &luma, threshold: None };
    assert_eq!(
        resolve_ink_source_region(&b, &unresolved, span, Some(&ink), frame).fallback,
        Some(SpanFallback::InkUnresolved)
    );
}
