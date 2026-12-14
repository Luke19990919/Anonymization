//! ReleaseCertificate v1 測試向量（只有 Rust 端；網頁版不使用）。
//! `UPDATE_VECTORS=1 cargo test -p egress-contracts --test vectors` 重新產生；平常為逐位元組比對。
//! 金鑰是公開的測試種子，只能用於向量，不能用於正式流程。

use egress_contracts::*;
use serde_json::{Value, json};

const PATH: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/test-vectors/release-certificate.json");
const SESSION: [u8; 16] = *b"vector-session-1";
const MS: u64 = 1_000_000;

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn unhex(s: &str) -> Vec<u8> {
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).expect("hex")).collect()
}

fn seed() -> [u8; 32] {
    std::array::from_fn(|i| u8::try_from(i).expect("small") * 3 + 1)
}

fn base(frame_id: u64, slot: u16, generation: u32) -> ReleaseCertificate {
    ReleaseCertificate {
        session_id: SESSION,
        termination_epoch: 1,
        frame_id,
        slot_index: slot,
        slot_generation: generation,
        width: 2560,
        height: 1664,
        pixel_format: u32::from_be_bytes(*b"BGRA"),
        captured_at_ns: 5_000 * MS,
        released_at_ns: 5_300 * MS,
        deadline_ms: 1500,
        geometry_version: 7,
        policy_version: 0xdead_beef,
        model_version: 0x0102_0304,
        router_version: 0x00c0_ffee,
        route: Route::Safe,
        checks: checks::REQUIRED,
        mask_count: 0,
        mask_plan_digest: mask_plan_digest(&[]).expect("empty plan"),
    }
}

const SLOTS: [SlotSpec; 2] = [SlotSpec { width: 2560, height: 1664, pixel_format: u32::from_be_bytes(*b"BGRA") }; 2];

/// 一個「序列」：依序驗證多張憑證，記錄每一步的結果代碼與 reclaim。
fn run(signer: &SessionSigner, steps: &[(Vec<u8>, u64, Option<&str>)]) -> Vec<Value> {
    let mut v = EgressVerifier::new(&signer.public_key(), SESSION, 1, &SLOTS, VerifierConfig::default()).expect("key");
    v.grant_lease(10_000 * MS);
    let mut held = Vec::new();
    steps
        .iter()
        .map(|(wire, now, action)| {
            match *action {
                Some("return_all") => held.drain(..).for_each(|f| {
                    v.return_slot(f);
                }),
                Some("terminate") => v.terminate(2),
                _ => {}
            }
            let out = match v.verify(wire, *now) {
                Ok(f) => {
                    let r = json!({ "ok": true, "frameId": f.frame_id() });
                    held.push(f);
                    r
                }
                Err(e) => json!({
                    "ok": false,
                    "code": e.error.code(),
                    "reclaim": e.reclaim.map(|r| json!({ "slot": r.slot_index, "generation": r.slot_generation })),
                }),
            };
            json!({ "before": action, "wire": hex(wire), "nowNs": now, "expect": out })
        })
        .collect()
}

fn build() -> Value {
    let signer = SessionSigner::from_secret_bytes(SESSION, &seed());
    let sign = |c: &ReleaseCertificate| signer.sign(c).expect("sign").as_bytes().to_vec();
    let now = 5_350 * MS;

    let ok1 = sign(&base(1, 0, 1));
    let mut with_masks = base(2, 1, 1);
    with_masks.route = Route::FullAnalysis;
    with_masks.mask_count = 1;
    with_masks.mask_plan_digest = [0x5a; 32];
    let ok2 = sign(&with_masks);
    let mut stale = base(3, 0, 2);
    stale.termination_epoch = 0;
    let mut flipped = sign(&base(4, 0, 2));
    flipped[100] ^= 0x01;

    let sequences = json!([
        { "name": "accept_then_replay_and_generation",
          "steps": run(&signer, &[
              (ok1.clone(), now, None),
              (ok2.clone(), now, None),
              (ok1.clone(), now, Some("return_all")),
              (sign(&base(3, 0, 1)), now, None),
              (sign(&base(4, 0, 2)), now, None),
          ]) },
        { "name": "stale_epoch_tamper_and_late",
          "steps": run(&signer, &[
              (sign(&stale), now, None),
              (flipped, now, None),
              (sign(&base(5, 1, 1)), 5_300 * MS + DEFAULT_HANDOFF_BUDGET_NS + 1, None),
              (sign(&base(6, 1, 2)), now, None),
          ]) },
        { "name": "terminate_rejects_everything",
          "steps": run(&signer, &[
              (sign(&base(1, 0, 1)), now, None),
              (sign(&base(2, 1, 1)), now, Some("terminate")),
          ]) },
    ]);

    json!({
        "description": "ReleaseCertificate v1 vectors (Rust-only). Test-only key; never use in production.",
        "secretSeedHex": hex(&seed()),
        "publicKeyHex": hex(&signer.public_key()),
        "sessionIdHex": hex(&SESSION),
        "epoch": 1,
        "slots": [{ "width": 2560, "height": 1664, "pixelFormat": "BGRA" }, { "width": 2560, "height": 1664, "pixelFormat": "BGRA" }],
        "leaseUntilNs": 10_000 * MS,
        "handoffBudgetNs": DEFAULT_HANDOFF_BUDGET_NS,
        "emptyMaskPlanDigestHex": hex(&mask_plan_digest(&[]).expect("empty")),
        "encodings": [
            { "name": "safe_route_empty_plan", "bodyHex": hex(&base(1, 0, 1).encode()), "wireHex": hex(&ok1) },
            { "name": "full_analysis_one_mask", "bodyHex": hex(&with_masks.encode()), "wireHex": hex(&ok2) },
        ],
        "sequences": sequences,
    })
}

#[test]
fn release_certificate_vectors() {
    let built = build();
    if std::env::var_os("UPDATE_VECTORS").is_some() {
        let text = serde_json::to_string_pretty(&built).expect("json") + "\n";
        std::fs::write(PATH, text).expect("write vectors");
        return;
    }
    let stored: Value = serde_json::from_str(&std::fs::read_to_string(PATH).expect("vectors exist")).expect("json");
    assert_eq!(stored, built, "vectors drifted; rerun with UPDATE_VECTORS=1 only if the change is intended");

    // 獨立於產生器：直接用 JSON 中的公鑰與 wire 重新驗證（不靠 signer）
    let pk: [u8; 32] = unhex(stored["publicKeyHex"].as_str().expect("pk")).try_into().expect("32");
    for enc in stored["encodings"].as_array().expect("encodings") {
        let wire = unhex(enc["wireHex"].as_str().expect("wire"));
        let body = ReleaseCertificate::decode(&wire[..BODY_LEN]).expect("decodes");
        assert_eq!(hex(&body.encode()), enc["bodyHex"].as_str().expect("body"), "canonical re-encode");
        let mut v = EgressVerifier::new(&pk, SESSION, 1, &SLOTS, VerifierConfig::default()).expect("key");
        v.grant_lease(u64::MAX);
        assert!(v.verify(&wire, 5_350 * MS).is_ok(), "{}", enc["name"]);
    }
}
