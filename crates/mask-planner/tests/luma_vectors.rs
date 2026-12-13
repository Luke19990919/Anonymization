//! packages/privacy-core/test-vectors/geometry/luma.json（Python 獨立實作產生，TS 與 Rust 共用）。

use mask_planner::{LumaError, PixelFormat, to_luma};
use serde::Deserialize;

#[derive(Deserialize)]
struct C {
    name: String,
    w: u32,
    h: u32,
    rgba: Vec<u8>,
    bgra: Vec<u8>,
    expect: Vec<u8>,
}

#[derive(Deserialize)]
struct F {
    cases: Vec<C>,
}

#[test]
fn luma_vectors() {
    let path = format!("{}/../../packages/privacy-core/test-vectors/geometry/luma.json", env!("CARGO_MANIFEST_DIR"));
    let f: F = serde_json::from_str(&std::fs::read_to_string(&path).expect("read")).expect("parse");
    assert_eq!(f.cases.len(), 7);
    for c in &f.cases {
        assert_eq!(to_luma(&c.rgba, c.w, c.h, PixelFormat::Rgba).expect("ok"), c.expect, "{} rgba", c.name);
        assert_eq!(to_luma(&c.bgra, c.w, c.h, PixelFormat::Bgra).expect("ok"), c.expect, "{} bgra", c.name);
    }
}

#[test]
fn exhaustive_rg_and_invalid_sizes() {
    for b in [0u32, 1, 127, 128, 254, 255] {
        let px: Vec<u8> = (0..65536u32)
            .flat_map(|i| {
                [u8::try_from(i >> 8).expect("r"), u8::try_from(i & 255).expect("g"), u8::try_from(b).expect("b"), 255]
            })
            .collect();
        let out = to_luma(&px, 256, 256, PixelFormat::Rgba).expect("ok");
        for (i, &v) in (0..65536u32).zip(&out) {
            assert_eq!(u32::from(v), ((i >> 8) * 77 + (i & 255) * 150 + b * 29) / 256);
        }
    }
    assert_eq!(to_luma(&[0; 7], 2, 1, PixelFormat::Rgba), Err(LumaError::InvalidSize));
    assert_eq!(to_luma(&[0; 12], 2, 1, PixelFormat::Rgba), Err(LumaError::InvalidSize));
    assert_eq!(to_luma(&[], 0, 1, PixelFormat::Rgba), Err(LumaError::InvalidSize));
}
