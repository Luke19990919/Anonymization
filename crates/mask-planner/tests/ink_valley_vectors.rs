//! 被釘住的上下邊往內收（contracts v0.11 草案、ADR-010 補充 C，V3）與 TS 共用的手算向量：
//! packages/privacy-core/test-vectors/geometry/ink-valley.json（refine 21 題、plan 4 題）。
//! 每題比對：沒有 neighbors 的 v0.10 結果、V3 結果、C、自己墨水的外露像素數；plan 題比對遮罩並檢查縫（rect 聯集覆蓋）。

use frame_contracts::{Candidate, Category, FrameSize, InkStatus, Rect, TextBox};
use mask_planner::{
    InkContext, InkOptions, plan_masks_with_ink, px_per_pt, refine_to_ink, side_clip_margin_px, valley_clip_margin_px,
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

#[derive(Deserialize)]
struct VRes {
    rect: Rect,
    status: InkStatus,
}

#[derive(Deserialize)]
struct VOpts {
    neighbors: Vec<Rect>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VCheck {
    own_ink: Vec<Rect>,
    must_cover: bool,
    exposed_px: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VRefine {
    name: String,
    scene: Scene,
    rect: Rect,
    opts: VOpts,
    #[serde(rename = "C")]
    c: i64,
    expect_v010: VRes,
    expect: VRes,
    check: Option<VCheck>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VBox {
    id: String,
    text: String,
    rect: Rect,
    font_px: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VMask {
    rect: Rect,
    category: Category,
    source_box_id: String,
    source_box_ids: Vec<String>,
    categories: Vec<Category>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VPlan {
    name: String,
    frame: FrameSize,
    dpi_scale: f64,
    scene: Scene,
    boxes: Vec<VBox>,
    candidates: Vec<String>,
    must_cover: Vec<Rect>,
    expect_masks: Vec<VMask>,
}

#[derive(Deserialize)]
struct VFile {
    frame: FrameSize,
    refine: Vec<VRefine>,
    plan: Vec<VPlan>,
}

fn load() -> VFile {
    let path =
        format!("{}/../../packages/privacy-core/test-vectors/geometry/ink-valley.json", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {path}: {e}"));
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("parse {path}: {e}"))
}

fn inside(r: &Rect, x: f64, y: f64) -> bool {
    x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h
}

/// region 是否被 rects 的聯集完全覆蓋（座標壓縮後逐格看中點；精確，和 TS rectCoveredByMasks 的整數座標情況相同）。
fn covered(region: &Rect, rects: &[Rect]) -> bool {
    let (rx1, ry1) = (region.x + region.w, region.y + region.h);
    let mut xs = vec![region.x, rx1];
    let mut ys = vec![region.y, ry1];
    for m in rects {
        for v in [m.x, m.x + m.w] {
            if v > region.x && v < rx1 {
                xs.push(v);
            }
        }
        for v in [m.y, m.y + m.h] {
            if v > region.y && v < ry1 {
                ys.push(v);
            }
        }
    }
    xs.sort_by(f64::total_cmp);
    ys.sort_by(f64::total_cmp);
    for xw in xs.windows(2) {
        for yw in ys.windows(2) {
            let (mx, my) = ((xw[0] + xw[1]) / 2.0, (yw[0] + yw[1]) / 2.0);
            if xw[1] > xw[0] && yw[1] > yw[0] && !rects.iter().any(|m| inside(m, mx, my)) {
                return false;
            }
        }
    }
    true
}

#[test]
fn refine_vectors_match_typescript() {
    let file = load();
    let frame = file.frame;
    assert_eq!(file.refine.len(), 24);
    let mut known_limit = Vec::new();
    for c in &file.refine {
        let luma = render(&c.scene, frame);
        let base = refine_to_ink(&c.rect, &luma, frame, InkOptions::default()).expect("valid");
        let opts = InkOptions { neighbors: Some(&c.opts.neighbors), ..InkOptions::default() };
        let got = refine_to_ink(&c.rect, &luma, frame, opts).expect("valid");
        assert_eq!((base.rect, base.status), (c.expect_v010.rect, c.expect_v010.status), "{} v0.10", c.name);
        assert_eq!((got.rect, got.status), (c.expect.rect, c.expect.status), "{} v0.15", c.name);
        assert_eq!(valley_clip_margin_px(c.rect.h), c.c, "{} C", c.name);
        // 結果 ⊆ R1、status 同 R1；左右（v0.15）：要嘛等於 R1，要嘛收到整數框 ± C_lr
        assert!(
            got.rect.y >= base.rect.y && got.rect.y + got.rect.h <= base.rect.y + base.rect.h,
            "{} ⊆ R1 (y)",
            c.name
        );
        assert!(
            got.rect.x >= base.rect.x && got.rect.x + got.rect.w <= base.rect.x + base.rect.w,
            "{} ⊆ R1 (x)",
            c.name
        );
        assert_eq!(got.status, base.status, "{} status", c.name);
        let c_lr = side_clip_margin_px(c.rect.h) as f64;
        let (ix0, ix1) = (c.rect.x.floor(), (c.rect.x + c.rect.w).ceil());
        assert!(got.rect.x == base.rect.x || got.rect.x == ix0 - c_lr, "{} left = R1 or X0 − C_lr", c.name);
        assert!(
            got.rect.x + got.rect.w == base.rect.x + base.rect.w || got.rect.x + got.rect.w == ix1 + c_lr,
            "{} right = R1 or X1 + C_lr",
            c.name
        );
        if let Some(k) = &c.check {
            let mut exposed = 0i64;
            for g in &k.own_ink {
                let (x0, y0) = (g.x as i64, g.y as i64);
                for y in y0..y0 + g.h as i64 {
                    for x in x0..x0 + g.w as i64 {
                        let (px, py) = (x as f64 + 0.5, y as f64 + 0.5);
                        if inside(&base.rect, px, py) && !inside(&got.rect, px, py) {
                            exposed += 1;
                        }
                    }
                }
            }
            assert_eq!(exposed, k.exposed_px, "{} exposedPx", c.name);
            if k.must_cover {
                assert_eq!(exposed, 0, "{} clip ≤ C → 0 exposed", c.name);
            } else {
                known_limit.push(exposed);
            }
        }
    }
    assert_eq!(known_limit, vec![72], "known-limitation case (clip > C) exposes the same pixels as TS");
}

#[test]
fn plan_vectors_no_seams() {
    let file = load();
    assert_eq!(file.plan.len(), 5);
    for p in &file.plan {
        let luma = render(&p.scene, p.frame);
        let boxes: Vec<TextBox> = p
            .boxes
            .iter()
            .map(|b| TextBox {
                id: b.id.clone(),
                text: b.text.clone(),
                rect: b.rect,
                confidence: 1.0,
                font_px: b.font_px,
                chars: None,
                ink_status: None,
            })
            .collect();
        let cands: Vec<Candidate> = p
            .candidates
            .iter()
            .map(|id| Candidate {
                box_id: id.clone(),
                category: Category::PersonalInfo,
                reason: "T".into(),
                confidence: 1.0,
                span: None,
            })
            .collect();
        let got = plan_masks_with_ink(
            &boxes,
            &cands,
            p.dpi_scale,
            p.frame,
            Some(InkContext { luma: &luma, threshold: None }),
        )
        .expect("valid");
        assert_eq!(got.len(), p.expect_masks.len(), "{} mask count", p.name);
        for (g, w) in got.iter().zip(&p.expect_masks) {
            assert_eq!(g.rect, w.rect, "{} rect", p.name);
            assert_eq!(g.category, w.category, "{} category", p.name);
            assert_eq!(g.source_box_id, w.source_box_id, "{} source", p.name);
            assert_eq!(g.source_box_ids, w.source_box_ids, "{} ids", p.name);
            assert_eq!(g.categories, w.categories, "{} categories", p.name);
        }
        let rects: Vec<Rect> = got.iter().map(|m| m.rect).collect();
        for r in &p.must_cover {
            assert!(covered(r, &rects), "{} seam {r:?}", p.name);
        }
        let pad = px_per_pt(p.dpi_scale).expect("dpi");
        for b in p.boxes.iter().filter(|b| p.candidates.contains(&b.id)) {
            let r = Rect::new(b.rect.x - pad, b.rect.y - pad, b.rect.w + 2.0 * pad, b.rect.h + 2.0 * pad);
            assert!(covered(&r, &rects), "{} box {} ±1pt", p.name, b.id);
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VRandCase {
    scene: Scene,
    rect: Rect,
    opts: VOpts,
    expect_v010: VRes,
    expect: VRes,
}

#[derive(Deserialize)]
struct VRandFile {
    frame: FrameSize,
    refine: Vec<VRandCase>,
}

#[test]
fn random_vectors_match_typescript() {
    let path = format!(
        "{}/../../packages/privacy-core/test-vectors/geometry/ink-valley-random.json",
        env!("CARGO_MANIFEST_DIR")
    );
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {path}: {e}"));
    let file: VRandFile = serde_json::from_str(&text).unwrap_or_else(|e| panic!("parse {path}: {e}"));
    assert!(file.refine.len() >= 400);
    let mut tightened = 0;
    for (i, c) in file.refine.iter().enumerate() {
        let luma = render(&c.scene, file.frame);
        let base = refine_to_ink(&c.rect, &luma, file.frame, InkOptions::default()).expect("valid");
        let got = refine_to_ink(
            &c.rect,
            &luma,
            file.frame,
            InkOptions { neighbors: Some(&c.opts.neighbors), ..InkOptions::default() },
        )
        .expect("valid");
        assert_eq!((base.rect, base.status), (c.expect_v010.rect, c.expect_v010.status), "case {i} v0.10");
        assert_eq!((got.rect, got.status), (c.expect.rect, c.expect.status), "case {i} v0.15");
        if got.rect != base.rect {
            tightened += 1;
        }
    }
    assert!(tightened > 40, "rule exercised: {tightened}");
}
