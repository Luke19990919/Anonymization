//! 與 TypeScript 參考實作共用的測試向量：packages/privacy-core/test-vectors/geometry/*.json

use frame_contracts::{Candidate, Category, CharBox, FrameSize, Rect, TextBox, TextSpan};
use mask_planner::{
    RefinedBox, SNAP_EPSILON, SpanFallback, clamp_rect, coverage_bounds, expand_rect, overlaps, plan_masks, px_per_pt,
    resolve_ink_source_region, resolve_source_region,
};
use serde::Deserialize;

#[derive(Deserialize)]
struct VBox {
    id: String,
    rect: Rect,
    #[serde(default)]
    text: String,
    chars: Option<Vec<CharBox>>,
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
#[serde(untagged)]
enum VExpect {
    Masks { masks: Vec<VMask> },
    Error { error: String },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VCase {
    name: String,
    dpi_scale: f64,
    frame: FrameSize,
    boxes: Vec<VBox>,
    candidates: Vec<VCand>,
    expect: VExpect,
}

#[derive(Deserialize)]
struct VFile {
    cases: Vec<VCase>,
}

fn load(rel: &str) -> VFile {
    let path = format!("{}/../../packages/privacy-core/test-vectors/{rel}", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {path}: {e}"));
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("parse {path}: {e}"))
}

fn to_boxes(v: &[VBox]) -> Vec<TextBox> {
    v.iter()
        .map(|b| TextBox {
            id: b.id.clone(),
            text: b.text.clone(),
            rect: b.rect,
            confidence: 1.0,
            font_px: b.rect.h,
            chars: b.chars.clone(),
            ink_status: None,
        })
        .collect()
}

fn to_cands(v: &[VCand]) -> Vec<Candidate> {
    v.iter()
        .map(|c| Candidate {
            box_id: c.box_id.clone(),
            category: c.category,
            reason: "TEST".into(),
            confidence: 1.0,
            span: c.span,
        })
        .collect()
}

fn run_file(rel: &str) -> usize {
    let file = load(rel);
    for c in &file.cases {
        let got = plan_masks(&to_boxes(&c.boxes), &to_cands(&c.candidates), c.dpi_scale, c.frame);
        match (&c.expect, got) {
            (VExpect::Error { error }, Err(e)) => assert_eq!(e.code(), error, "{}", c.name),
            (VExpect::Error { error }, Ok(m)) => panic!("{}: expected error {error}, got {m:?}", c.name),
            (VExpect::Masks { .. }, Err(e)) => panic!("{}: unexpected error {e}", c.name),
            (VExpect::Masks { masks }, Ok(got)) => {
                assert_eq!(got.len(), masks.len(), "{}: mask count", c.name);
                for (i, (g, w)) in got.iter().zip(masks).enumerate() {
                    assert_eq!(g.rect, w.rect, "{} mask {i} rect", c.name);
                    assert_eq!(g.source_box_ids, w.source_box_ids, "{} mask {i} ids", c.name);
                    assert_eq!(g.categories, w.categories, "{} mask {i} categories", c.name);
                    assert_eq!(g.source_box_id, g.source_box_ids[0], "{}", c.name);
                    assert_eq!(g.category, g.categories[0], "{}", c.name);
                }
            }
        }
    }
    file.cases.len()
}

#[test]
fn hand_written_vectors() {
    assert!(run_file("geometry/plan-masks.json") >= 32);
}

/// TS 實作產生的 300 組隨機案例：逐筆比對，確保跨語言浮點取整一致。
#[test]
fn ts_generated_random_vectors() {
    assert_eq!(run_file("geometry/plan-masks-random.json"), 300);
}

// ───── 性質測試（與 TS 相同的不變量；含 span 與字元幾何） ─────

struct Lcg(u64);
impl Lcg {
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (self.0 >> 11) as f64 / (1u64 << 53) as f64
    }
    fn below(&mut self, n: usize) -> usize {
        ((self.next() * n as f64) as usize).min(n.saturating_sub(1))
    }
}

const DPI: [f64; 10] = [0.75, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0, 2.25, 2.5, 3.0];
const GLYPHS: [&str; 6] = ["王", "明", "A", "1", "😀", "👍🏽"];

/// 容許 SNAP_EPSILON 的浮點雜訊。
fn contains(o: &Rect, i: &Rect) -> bool {
    o.x <= i.x + SNAP_EPSILON
        && o.y <= i.y + SNAP_EPSILON
        && o.right() >= i.right() - SNAP_EPSILON
        && o.bottom() >= i.bottom() - SNAP_EPSILON
}

struct Case {
    dpi: f64,
    frame: FrameSize,
    boxes: Vec<TextBox>,
    cands: Vec<Candidate>,
}

fn random_case(r: &mut Lcg) -> Case {
    let dpi = DPI[r.below(DPI.len())];
    let frame = FrameSize { width: 200 + (r.next() * 400.0) as u32, height: 100 + (r.next() * 300.0) as u32 };
    let n = 1 + r.below(12);
    let mut boxes = Vec::new();
    for i in 0..n {
        let rect = Rect::new(
            ((r.next() * (f64::from(frame.width) + 40.0) - 20.0) * 4.0).round() / 4.0,
            ((r.next() * (f64::from(frame.height) + 40.0) - 20.0) * 4.0).round() / 4.0,
            (r.next() * 120.0 * 8.0).round() / 8.0,
            ((4.0 + r.next() * 30.0) * 8.0).round() / 8.0,
        );
        let glyphs: Vec<&str> = (0..1 + r.below(10)).map(|_| GLYPHS[r.below(GLYPHS.len())]).collect();
        let text: String = glyphs.concat();
        let chars = (r.next() < 0.75).then(|| {
            let cw = rect.w / glyphs.len() as f64;
            let mut at = 0u32;
            let mut v: Vec<CharBox> = glyphs
                .iter()
                .enumerate()
                .map(|(k, g)| {
                    let len = g.encode_utf16().count() as u32;
                    let c = CharBox {
                        start: at,
                        end: at + len,
                        rect: Rect::new(rect.x + k as f64 * cw, rect.y, cw, rect.h),
                    };
                    at += len;
                    c
                })
                .collect();
            if r.next() < 0.1 && v.len() > 1 {
                let k = r.below(v.len());
                v.remove(k);
            }
            v
        });
        boxes.push(TextBox {
            id: format!("b{i}"),
            text,
            rect,
            confidence: 1.0,
            font_px: rect.h,
            chars,
            ink_status: None,
        });
    }
    let mut cands = Vec::new();
    for b in &boxes {
        if r.next() >= 0.8 {
            continue;
        }
        for _ in 0..(if r.next() < 0.15 { 2 } else { 1 }) {
            let len = b.utf16_len() as u32;
            let span = (r.next() < 0.6).then(|| {
                let s = r.below(len as usize + 1) as u32;
                TextSpan { start: s, end: s + 1 + r.below((len - s.min(len)) as usize + 1) as u32 }
            });
            cands.push(Candidate {
                box_id: b.id.clone(),
                category: [Category::PersonalInfo, Category::UnknownSensitive, Category::Phone][r.below(3)],
                reason: String::new(),
                confidence: 1.0,
                span,
            });
        }
    }
    Case { dpi, frame, boxes, cands }
}

#[test]
fn coverage_and_upper_bound_properties_with_spans() {
    let mut r = Lcg(0x5eed);
    let (mut span_regions, mut fallbacks) = (0, 0);
    for _ in 0..500 {
        let c = random_case(&mut r);
        let masks = plan_masks(&c.boxes, &c.cands, c.dpi, c.frame).expect("valid");
        let frame_rect = Rect::new(0.0, 0.0, f64::from(c.frame.width), f64::from(c.frame.height));
        let regions: Vec<_> = c
            .cands
            .iter()
            .map(|cand| {
                let b = c.boxes.iter().find(|b| b.id == cand.box_id).expect("box");
                // 字元層級的 span 估計仍要被大量走到（v0.5 路徑）
                if resolve_source_region(b, cand.span).range.is_some() {
                    span_regions += 1;
                }
                // v0.8：沒有灰階影像 → span 一律退回整框
                let refined = RefinedBox { rect: b.rect, status: b.ink_status };
                let g = resolve_ink_source_region(b, &refined, cand.span, None, c.frame);
                assert!(g.range.is_none(), "no ink → never span");
                if g.fallback.is_some() {
                    fallbacks += 1;
                }
                let placed = clamp_rect(&expand_rect(&g.rect, c.dpi).expect("ok"), c.frame);
                (cand.box_id.clone(), g, placed)
            })
            .collect();

        // 完整覆蓋（contracts v0.10：一個來源區域可能被拆在同一群的幾塊裡）：遮罩互不重疊，所以
        // 「需要的區域 ∩ 各遮罩」的面積加總 = 需要的面積 ⇔ 完整覆蓋；碰到它的每一塊都要列出這個框
        for (id, g, _) in &regions {
            let need = coverage_bounds(&g.rect, c.dpi).expect("ok").required;
            let Some(need) = clamp_rect(&need, c.frame) else { continue };
            let mut covered = 0.0;
            for m in &masks {
                let w = m.rect.right().min(need.right()) - m.rect.x.max(need.x);
                let h = m.rect.bottom().min(need.bottom()) - m.rect.y.max(need.y);
                if w > 0.0 && h > 0.0 {
                    covered += w * h;
                    assert!(m.source_box_ids.contains(id), "piece touching {id} must list it");
                }
            }
            assert!((covered - need.w * need.h).abs() < 1e-6, "region of {id} fully covered");
        }
        for (i, m) in masks.iter().enumerate() {
            for v in [m.rect.x, m.rect.y, m.rect.w, m.rect.h] {
                assert_eq!(v.fract(), 0.0);
            }
            assert!(contains(&frame_rect, &m.rect));
            for o in &masks[i + 1..] {
                assert!(!overlaps(&m.rect, &o.rect));
            }
            // 尺寸上限：不超過它所屬那一群（= 它列出的框）的來源區域上限的外接矩形
            let parts: Vec<_> =
                regions.iter().filter(|(id, _, p)| p.is_some() && m.source_box_ids.contains(id)).collect();
            assert!(!parts.is_empty());
            let limits: Vec<Rect> =
                parts.iter().map(|(_, g, _)| coverage_bounds(&g.rect, c.dpi).expect("ok").limit).collect();
            let x0 = limits.iter().map(|l| l.x).fold(f64::INFINITY, f64::min);
            let y0 = limits.iter().map(|l| l.y).fold(f64::INFINITY, f64::min);
            let x1 = limits.iter().map(Rect::right).fold(f64::NEG_INFINITY, f64::max);
            let y1 = limits.iter().map(Rect::bottom).fold(f64::NEG_INFINITY, f64::max);
            assert!(m.rect.x > x0 && m.rect.y > y0 && m.rect.right() < x1 && m.rect.bottom() < y1);
        }
    }
    assert!(span_regions > 300, "span regions exercised: {span_regions}");
    assert!(fallbacks > 300, "fallbacks exercised: {fallbacks}");
}

#[test]
fn name_label_value_span_and_fallbacks() {
    let name = "姓名：王小明";
    let chars: Vec<CharBox> = (0..6u32)
        .map(|i| CharBox { start: i, end: i + 1, rect: Rect::new(100.0 + 12.0 * f64::from(i), 50.0, 12.0, 12.0) })
        .collect();
    let mut b = TextBox {
        id: "n".into(),
        text: name.into(),
        rect: Rect::new(100.0, 50.0, 72.0, 12.0),
        confidence: 1.0,
        font_px: 12.0,
        chars: Some(chars.clone()),
        ink_status: None,
    };
    let span = Some(TextSpan { start: 3, end: 6 });
    let g = resolve_source_region(&b, span);
    assert_eq!(g.rect, Rect::new(136.0, 50.0, 36.0, 12.0));
    assert_eq!(g.range, Some(TextSpan { start: 3, end: 6 }));
    assert_eq!(
        resolve_source_region(&b, Some(TextSpan { start: 3, end: 7 })).fallback,
        Some(SpanFallback::InvalidSpan)
    );
    assert_eq!(
        resolve_source_region(&b, Some(TextSpan { start: 4, end: 4 })).fallback,
        Some(SpanFallback::InvalidSpan)
    );
    b.chars = Some(chars.iter().copied().filter(|c| c.start != 4).collect());
    assert_eq!(resolve_source_region(&b, span).fallback, Some(SpanFallback::SpanNotCovered));
    b.chars = Some(vec![CharBox { start: 6, end: 5, rect: chars[0].rect }]);
    assert_eq!(resolve_source_region(&b, span).fallback, Some(SpanFallback::InvalidCharGeometry));
    b.chars = None;
    let g = resolve_source_region(&b, span);
    assert_eq!((g.rect, g.fallback), (b.rect, Some(SpanFallback::NoCharGeometry)));
}

#[test]
fn per_side_expansion_is_at_least_1pt_and_below_2pt() {
    let mut r = Lcg(42);
    for dpi in DPI {
        let pad = px_per_pt(dpi).expect("dpi");
        for _ in 0..400 {
            let rect =
                Rect::new(50.0 + r.next() * 100.0, 50.0 + r.next() * 100.0, r.next() * 80.0, 1.0 + r.next() * 30.0);
            let m = expand_rect(&rect, dpi).expect("ok");
            for e in [rect.x - m.x, rect.y - m.y, m.right() - rect.right(), m.bottom() - rect.bottom()] {
                assert!(e >= pad - 1e-9, "e={e} pad={pad}");
                assert!(e < pad + 1.0, "e={e} pad={pad}");
                assert!(e < 2.0 * pad, "e={e} pad={pad}");
            }
        }
    }
}
