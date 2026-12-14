use egress_contracts::*;
use frame_contracts::{Category, MaskRect, Rect};

const SESSION: [u8; 16] = *b"session-0000-001";
const SECRET: [u8; 32] = [7u8; 32];
const BGRA: u32 = u32::from_be_bytes(*b"BGRA");
const MS: u64 = 1_000_000;

fn signer() -> SessionSigner {
    SessionSigner::from_secret_bytes(SESSION, &SECRET)
}

fn cert(frame_id: u64, slot: u16, generation: u32) -> ReleaseCertificate {
    ReleaseCertificate {
        session_id: SESSION,
        termination_epoch: 3,
        frame_id,
        slot_index: slot,
        slot_generation: generation,
        width: 1920,
        height: 1080,
        pixel_format: BGRA,
        captured_at_ns: 1_000 * MS,
        released_at_ns: 1_400 * MS,
        deadline_ms: 1500,
        geometry_version: 42,
        policy_version: 0x0a0b_0c0d,
        model_version: 0x1122_3344,
        router_version: 0x5566_7788,
        route: Route::FullAnalysis,
        checks: checks::REQUIRED,
        mask_count: 2,
        mask_plan_digest: [0xAB; 32],
    }
}

const SLOTS: [SlotSpec; 4] = [SlotSpec { width: 1920, height: 1080, pixel_format: BGRA }; 4];
const NOW: u64 = 1_450 * MS;

fn verifier() -> EgressVerifier {
    let mut v =
        EgressVerifier::new(&signer().public_key(), SESSION, 3, &SLOTS, VerifierConfig::default()).expect("valid key");
    v.grant_lease(NOW + 1_000 * MS);
    v
}

fn wire(c: &ReleaseCertificate) -> Vec<u8> {
    signer().sign(c).expect("sign").as_bytes().to_vec()
}

fn err(r: Result<EgressFrame, VerifyRejection>) -> VerifyRejection {
    r.expect_err("must be rejected")
}

#[test]
fn encode_decode_roundtrip_and_layout() {
    let c = cert(9, 1, 1);
    let body = c.encode();
    assert_eq!(body.len(), 140);
    assert_eq!(&body[..4], b"RCRT");
    assert_eq!(ReleaseCertificate::decode(&body), Ok(c));
    assert_eq!(WIRE_LEN, 204);
}

#[test]
fn valid_certificate_yields_egress_frame() {
    let mut v = verifier();
    let f = v.verify(&wire(&cert(1, 0, 1)), NOW).expect("valid");
    assert_eq!((f.frame_id(), f.slot_index()), (1, 0));
    assert_eq!(v.return_slot(f), SlotReturn { slot_index: 0, slot_generation: 1 });
}

/// 竄改任一位元組（本體或簽章，各種位元型樣）都必須被拒絕。
#[test]
fn tampering_any_byte_is_rejected() {
    let good = wire(&cert(1, 0, 1));
    let mut checked = 0;
    for i in 0..WIRE_LEN {
        for mask in [0x01u8, 0x80, 0xFF, 0x55] {
            let mut w = good.clone();
            w[i] ^= mask;
            let e = err(verifier().verify(&w, NOW));
            let expected_kind = matches!(e.error, VerifyError::BadSignature | VerifyError::Malformed(_));
            assert!(expected_kind, "byte {i} mask {mask:#x}: {:?}", e.error);
            assert_eq!(e.reclaim, None, "tampered certificates never transfer a slot");
            checked += 1;
        }
    }
    assert_eq!(checked, WIRE_LEN * 4);
    // 截斷或加長也拒絕
    assert!(matches!(err(verifier().verify(&good[..WIRE_LEN - 1], NOW)).error, VerifyError::Malformed(_)));
    let mut longer = good.clone();
    longer.push(0);
    assert!(matches!(err(verifier().verify(&longer, NOW)).error, VerifyError::Malformed(_)));
}

#[test]
fn signature_from_another_key_is_rejected() {
    let other = SessionSigner::from_secret_bytes(SESSION, &[9u8; 32]);
    let w = other.sign(&cert(1, 0, 1)).expect("sign");
    assert_eq!(err(verifier().verify(w.as_bytes(), NOW)).error, VerifyError::BadSignature);
}

#[test]
fn frame_id_must_strictly_increase_and_replay_is_rejected() {
    let mut v = verifier();
    let w5 = wire(&cert(5, 0, 1));
    let f = v.verify(&w5, NOW).expect("first");
    v.return_slot(f);
    // 完全相同的憑證重放
    assert_eq!(err(v.verify(&w5, NOW)).error, VerifyError::Replay { frame_id: 5, last: 5 });
    // 較小的 frame_id（即使 slot／generation 正確）
    assert_eq!(err(v.verify(&wire(&cert(4, 0, 2)), NOW)).error, VerifyError::Replay { frame_id: 4, last: 5 });
    // 較大的 frame_id 才接受
    assert!(v.verify(&wire(&cert(6, 0, 2)), NOW).is_ok());
}

#[test]
fn rejected_certificate_cannot_be_replayed_later() {
    let mut v = verifier();
    let late = wire(&cert(7, 0, 1));
    // 交接逾期：被拒，但 slot 已合法交付 → 必須歸還
    let e = err(v.verify(&late, NOW + 200 * MS));
    assert_eq!(e.error, VerifyError::HandoffExpired);
    assert_eq!(e.reclaim, Some(SlotReturn { slot_index: 0, slot_generation: 1 }));
    // 同一張憑證在「看起來沒逾期」的時間重放也不行
    assert_eq!(err(v.verify(&late, NOW)).error, VerifyError::Replay { frame_id: 7, last: 7 });
}

#[test]
fn stale_termination_epoch_is_rejected() {
    let mut v = verifier();
    let mut old = cert(1, 0, 1);
    old.termination_epoch = 2;
    assert_eq!(err(v.verify(&wire(&old), NOW)).error, VerifyError::StaleEpoch { certificate: 2, current: 3 });
    let mut future = cert(2, 0, 1);
    future.termination_epoch = 4;
    assert_eq!(err(v.verify(&wire(&future), NOW)).error, VerifyError::StaleEpoch { certificate: 4, current: 3 });
}

#[test]
fn after_terminate_everything_is_rejected() {
    let mut v = verifier();
    v.terminate(4);
    assert!(v.is_terminated());
    assert_eq!(err(v.verify(&wire(&cert(1, 0, 1)), NOW)).error, VerifyError::Terminated);
    let mut next = cert(2, 0, 1);
    next.termination_epoch = 4;
    assert_eq!(err(v.verify(&wire(&next), NOW)).error, VerifyError::Terminated);
}

#[test]
fn slot_generation_must_match_and_slot_must_be_returned() {
    let mut v = verifier();
    // 預期 generation 從 1 開始
    assert_eq!(
        err(v.verify(&wire(&cert(1, 2, 2)), NOW)).error,
        VerifyError::GenerationMismatch { expected: 1, actual: 2 }
    );
    let f = v.verify(&wire(&cert(2, 2, 1)), NOW).expect("gen 1");
    // 尚未歸還就再交同一個 slot
    assert_eq!(err(v.verify(&wire(&cert(3, 2, 2)), NOW)).error, VerifyError::SlotHeld { slot_index: 2 });
    assert_eq!(v.return_slot(f), SlotReturn { slot_index: 2, slot_generation: 1 });
    // 歸還後預期 generation 變成 2；舊 generation 1 被拒
    assert_eq!(
        err(v.verify(&wire(&cert(4, 2, 1)), NOW)).error,
        VerifyError::GenerationMismatch { expected: 2, actual: 1 }
    );
    assert!(v.verify(&wire(&cert(5, 2, 2)), NOW).is_ok());
    assert_eq!(err(v.verify(&wire(&cert(6, 9, 1)), NOW)).error, VerifyError::SlotOutOfRange { slot_index: 9 });
}

#[test]
fn reclaimed_slot_advances_generation() {
    let mut v = verifier();
    let mut c = cert(1, 1, 1);
    c.checks = checks::COMPLETE;
    let e = err(v.verify(&wire(&c), NOW));
    assert_eq!(e.error, VerifyError::MissingRequiredChecks { missing: checks::REQUIRED & !checks::COMPLETE });
    assert_eq!(e.reclaim, Some(SlotReturn { slot_index: 1, slot_generation: 1 }));
    assert!(v.verify(&wire(&cert(2, 1, 2)), NOW).is_ok(), "next use of slot 1 is generation 2");
}

#[test]
fn session_format_time_and_lease_checks() {
    // session 不符（同一把金鑰、不同 session）
    let other = SessionSigner::from_secret_bytes(*b"session-9999-999", &SECRET);
    let mut c = cert(1, 0, 1);
    c.session_id = *b"session-9999-999";
    let w = other.sign(&c).expect("sign");
    assert_eq!(err(verifier().verify(w.as_bytes(), NOW)).error, VerifyError::SessionMismatch);
    // signer 拒簽其他 session 的憑證
    assert_eq!(signer().sign(&c), Err(SignError::SessionMismatch));

    let check = |mutate: fn(&mut ReleaseCertificate), now: u64, want: VerifyError| {
        let mut c = cert(1, 0, 1);
        mutate(&mut c);
        let e = err(verifier().verify(&wire(&c), now));
        assert_eq!(e.error, want);
        assert!(e.reclaim.is_some(), "{want:?} happens after the slot was handed over");
    };
    check(|c| c.width = 1280, NOW, VerifyError::FormatMismatch);
    check(|c| c.pixel_format = u32::from_be_bytes(*b"RGBA"), NOW, VerifyError::FormatMismatch);
    check(|c| c.released_at_ns = c.captured_at_ns - 1, NOW, VerifyError::ClockAnomaly);
    check(|_| {}, 1_399 * MS, VerifyError::ClockAnomaly);
    check(|_| {}, 1_400 * MS + DEFAULT_HANDOFF_BUDGET_NS + 1, VerifyError::HandoffExpired);
    check(|c| c.deadline_ms = 400, NOW, VerifyError::DeadlineExceeded);

    // 剛好在邊界上：可以
    let mut v = verifier();
    assert!(v.verify(&wire(&cert(1, 0, 1)), 1_400 * MS + DEFAULT_HANDOFF_BUDGET_NS).is_ok());

    // 租約
    let mut v =
        EgressVerifier::new(&signer().public_key(), SESSION, 3, &SLOTS, VerifierConfig::default()).expect("key");
    assert_eq!(err(v.verify(&wire(&cert(1, 0, 1)), NOW)).error, VerifyError::NoLease);
    v.grant_lease(NOW - 1);
    assert_eq!(err(v.verify(&wire(&cert(2, 0, 2)), NOW)).error, VerifyError::NoLease);
    v.grant_lease(NOW);
    assert!(v.verify(&wire(&cert(3, 0, 3)), NOW).is_ok());
}

#[test]
fn decode_is_strict_and_canonical() {
    let body = cert(1, 0, 1).encode();
    let mutate = |at: usize, v: u8| {
        let mut b = body;
        b[at] = v;
        ReleaseCertificate::decode(&b)
    };
    assert_eq!(mutate(0, b'X'), Err(DecodeError::BadMagic));
    assert_eq!(mutate(4, 2), Err(DecodeError::UnsupportedVersion(2)));
    assert_eq!(mutate(6, 1), Err(DecodeError::UnknownFlags(1)));
    for at in [38, 39, 97, 98, 99, 106, 107] {
        assert_eq!(mutate(at, 1), Err(DecodeError::NonZeroReserved { offset: at }), "offset {at}");
    }
    assert_eq!(mutate(96, 3), Err(DecodeError::InvalidRoute(3)));
    assert_eq!(mutate(100, 0x10 | 0x0F), Err(DecodeError::UnknownCheckBits(0x10)));
    assert!(matches!(ReleaseCertificate::decode(&body[..139]), Err(DecodeError::WrongLength { .. })));
}

#[test]
fn weak_or_invalid_public_keys_are_refused() {
    // 單位元素（identity point）是弱公鑰
    let mut identity = [0u8; 32];
    identity[0] = 1;
    assert_eq!(
        EgressVerifier::new(&identity, SESSION, 0, &SLOTS, VerifierConfig::default()).err(),
        Some(VerifyError::BadPublicKey)
    );
}

#[test]
fn generated_session_keys_differ_and_work() {
    let a = SessionSigner::generate(SESSION).expect("entropy");
    let b = SessionSigner::generate(SESSION).expect("entropy");
    assert_ne!(a.public_key(), b.public_key());
    let mut v = EgressVerifier::new(&a.public_key(), SESSION, 3, &SLOTS, VerifierConfig::default()).expect("key");
    v.grant_lease(u64::MAX);
    assert!(v.verify(a.sign(&cert(1, 0, 1)).expect("sign").as_bytes(), NOW).is_ok());
    assert!(!format!("{a:?}").contains(&format!("{:?}", SECRET)));
}

#[test]
fn mask_plan_digest_is_deterministic_and_rejects_non_integer_rects() {
    let m = |x: f64| MaskRect {
        rect: Rect::new(x, 2.0, 3.0, 4.0),
        category: Category::Phone,
        source_box_id: "a".into(),
        source_box_ids: vec!["a".into()],
        categories: vec![Category::Phone],
    };
    let d1 = mask_plan_digest(&[m(1.0), m(10.0)]).expect("ok");
    assert_eq!(d1, mask_plan_digest(&[m(1.0), m(10.0)]).expect("ok"));
    assert_ne!(d1, mask_plan_digest(&[m(10.0), m(1.0)]).expect("ok"), "order matters");
    assert_ne!(mask_plan_digest(&[]).expect("ok"), d1);
    assert_eq!(mask_plan_digest(&[m(1.0), m(1.5)]), Err(DigestError { index: 1 }));
    assert_eq!(mask_plan_digest(&[m(-1.0)]), Err(DigestError { index: 0 }));
}
