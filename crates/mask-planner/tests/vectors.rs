//! 與 TypeScript 參考實作共用的測試向量：packages/privacy-core/test-vectors/geometry/*.json

use frame_contracts::{Candidate, Category, FrameSize, Rect, TextBox};
use mask_planner::{coverage_bounds, expand_rect, overlaps, plan_masks, px_per_pt};
use serde::Deserialize;

#[derive(Deserialize)]
struct VBox {
    id: String,
    rect: Rect,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VCand {
    box_id: String,
    category: Category,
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
        .map(|b| TextBox { id: b.id.clone(), text: String::new(), rect: b.rect, confidence: 1.0, font_px: b.rect.h })
        .collect()
}

fn to_cands(v: &[VCand]) -> Vec<Candidate> {
    v.iter()
        .map(|c| Candidate { box_id: c.box_id.clone(), category: c.category, reason: "TEST".into(), confidence: 1.0 })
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
    assert!(run_file("geometry/plan-masks.json") >= 19);
}

/// TS 實作產生的 300 組隨機案例：逐筆比對，確保跨語言浮點取整一致。
#[test]
fn ts_generated_random_vectors() {
    assert_eq!(run_file("geometry/plan-masks-random.json"), 300);
}

// ───── 性質測試（與 TS 相同的不變量） ─────

struct Lcg(u64);
impl Lcg {
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (self.0 >> 11) as f64 / (1u64 << 53) as f64
    }
}

const DPI: [f64; 10] = [0.75, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0, 2.25, 2.5, 3.0];

fn contains(o: &Rect, i: &Rect) -> bool {
    o.x <= i.x && o.y <= i.y && o.right() >= i.right() && o.bottom() >= i.bottom()
}

#[test]
fn coverage_and_upper_bound_properties() {
    let mut r = Lcg(0x5eed);
    for _ in 0..500 {
        let dpi = DPI[(r.next() * DPI.len() as f64) as usize];
        let frame = FrameSize { width: 200 + (r.next() * 400.0) as u32, height: 100 + (r.next() * 300.0) as u32 };
        let n = 1 + (r.next() * 12.0) as usize;
        let boxes: Vec<TextBox> = (0..n)
            .map(|i| {
                let rect = Rect::new(
                    ((r.next() * (f64::from(frame.width) + 40.0) - 20.0) * 4.0).round() / 4.0,
                    ((r.next() * (f64::from(frame.height) + 40.0) - 20.0) * 4.0).round() / 4.0,
                    (r.next() * 120.0 * 8.0).round() / 8.0,
                    ((4.0 + r.next() * 30.0) * 8.0).round() / 8.0,
                );
                TextBox { id: format!("b{i}"), text: String::new(), rect, confidence: 1.0, font_px: rect.h }
            })
            .collect();
        let cands: Vec<Candidate> = boxes
            .iter()
            .filter(|_| r.next() < 0.8)
            .map(|b| Candidate {
                box_id: b.id.clone(),
                category: Category::UnknownSensitive,
                reason: String::new(),
                confidence: 1.0,
            })
            .collect();
        let masks = plan_masks(&boxes, &cands, dpi, frame).expect("valid");
        let frame_rect = Rect::new(0.0, 0.0, f64::from(frame.width), f64::from(frame.height));
        let find = |id: &str| boxes.iter().find(|b| b.id == id).expect("box").rect;

        // 完整覆蓋
        for c in &cands {
            let need = coverage_bounds(&find(&c.box_id), dpi).expect("ok").required;
            let Some(need) = mask_planner::clamp_rect(&need, frame) else { continue };
            let holder = masks.iter().find(|m| m.source_box_ids.contains(&c.box_id)).expect("holder");
            assert!(contains(&holder.rect, &need), "coverage {}", c.box_id);
        }
        // 整數、影格內、互不重疊、尺寸上限
        for (i, m) in masks.iter().enumerate() {
            for v in [m.rect.x, m.rect.y, m.rect.w, m.rect.h] {
                assert_eq!(v.fract(), 0.0);
            }
            assert!(contains(&frame_rect, &m.rect));
            for o in &masks[i + 1..] {
                assert!(!overlaps(&m.rect, &o.rect));
            }
            let limits: Vec<Rect> =
                m.source_box_ids.iter().map(|id| coverage_bounds(&find(id), dpi).expect("ok").limit).collect();
            let x0 = limits.iter().map(|l| l.x).fold(f64::INFINITY, f64::min);
            let y0 = limits.iter().map(|l| l.y).fold(f64::INFINITY, f64::min);
            let x1 = limits.iter().map(Rect::right).fold(f64::NEG_INFINITY, f64::max);
            let y1 = limits.iter().map(Rect::bottom).fold(f64::NEG_INFINITY, f64::max);
            assert!(m.rect.x > x0 && m.rect.y > y0 && m.rect.right() < x1 && m.rect.bottom() < y1);
        }
    }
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
