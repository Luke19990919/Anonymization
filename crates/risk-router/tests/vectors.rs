//! 共用測試向量：packages/privacy-core/test-vectors/risk-router/*.json

use frame_contracts::FrameState;
use release_gate::{TriageOutcome, route_triage};
use risk_router::*;
use serde::Deserialize;
use serde_json::Value;

fn load(rel: &str) -> Value {
    let path = format!("{}/../../packages/privacy-core/test-vectors/{rel}", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {path}: {e}"));
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("parse {path}: {e}"))
}

/// 物件遞迴合併；陣列、原始值、null 直接取代（與 TS 測試相同語意）。
fn deep_merge(base: &Value, patch: &Value) -> Value {
    match (base, patch) {
        (Value::Object(b), Value::Object(p)) => {
            let mut out = b.clone();
            for (k, v) in p {
                let merged = match out.get(k) {
                    Some(existing) => deep_merge(existing, v),
                    None => v.clone(),
                };
                out.insert(k.clone(), merged);
            }
            Value::Object(out)
        }
        _ => patch.clone(),
    }
}

fn check(name: &str, input: TriageInput, expect: &Value) {
    let got = triage(&input);
    let want: TriageResult = serde_json::from_value(expect.clone()).unwrap_or_else(|e| panic!("{name}: expect {e}"));
    assert_eq!(got, want, "{name}");
    // 再以 JSON 比一次，確保序列化格式與 TS 完全相同。
    assert_eq!(serde_json::to_value(&got).expect("serialize"), *expect, "{name} (json)");
}

#[test]
fn hand_written_triage_vectors() {
    let file = load("risk-router/triage.json");
    let base = &file["base"];
    let cases = file["cases"].as_array().expect("cases");
    assert!(cases.len() >= 46);
    for c in cases {
        let name = c["name"].as_str().expect("name");
        let input: TriageInput =
            serde_json::from_value(deep_merge(base, &c["patch"])).unwrap_or_else(|e| panic!("{name}: input {e}"));
        check(name, input, &c["expect"]);
    }
}

/// TS 實作產生的 500 組隨機輸入：逐筆比對，確保跨語言一致。
#[test]
fn ts_generated_random_triage_vectors() {
    let file = load("risk-router/triage-random.json");
    let cases = file["cases"].as_array().expect("cases");
    assert_eq!(cases.len(), 500);
    for c in cases {
        let name = c["name"].as_str().expect("name");
        let input: TriageInput =
            serde_json::from_value(c["input"].clone()).unwrap_or_else(|e| panic!("{name}: input {e}"));
        check(name, input, &c["expect"]);
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TileCase {
    name: String,
    width: usize,
    height: usize,
    tile_size: usize,
    bytes_per_pixel: usize,
    prev: Vec<u8>,
    cur: Vec<u8>,
    expect: Vec<TileStatus>,
}

#[test]
fn compare_tiles_vectors() {
    let file = load("risk-router/tiles.json");
    let cases: Vec<TileCase> = serde_json::from_value(file["cases"].clone()).expect("cases");
    assert!(cases.len() >= 7);
    for c in cases {
        assert_eq!(
            compare_tiles(&c.prev, &c.cur, c.width, c.height, c.tile_size, c.bytes_per_pixel),
            c.expect,
            "{}",
            c.name
        );
    }
}

#[test]
fn every_single_byte_change_is_detected() {
    let (w, h) = (37, 23);
    let prev = vec![0u8; w * h * 4];
    for i in 0..prev.len() {
        let mut cur = prev.clone();
        cur[i] = 1;
        let st = compare_tiles(&prev, &cur, w, h, 8, 4);
        assert_eq!(st.iter().filter(|s| **s == TileStatus::Changed).count(), 1, "byte {i}");
    }
}

#[test]
fn routes_map_to_gate_states() {
    for (route, outcome, state) in [
        (TriageRoute::CacheValid, TriageOutcome::CacheValid, FrameState::CacheValid),
        (TriageRoute::Safe, TriageOutcome::Safe, FrameState::Safe),
        (TriageRoute::Risk, TriageOutcome::Risk, FrameState::FullAnalysis),
        (TriageRoute::Unknown, TriageOutcome::Unknown, FrameState::FullAnalysis),
    ] {
        assert_eq!(TriageOutcome::from(route), outcome);
        assert_eq!(route_triage(route.into()), state);
    }
}
