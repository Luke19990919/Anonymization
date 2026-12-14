use frame_contracts::{
    Category, FrameError, FrameMeta, FrameSize, MASK_FILL_BGRA, MaskPlan, MaskRect, RawFrame, Rect, SanitizeError,
    sanitize,
};

fn meta(id: &str, v: u64) -> FrameMeta {
    FrameMeta { frame_id: id.into(), captured_at_ms: 0.0, geometry_version: v }
}

fn raw(w: u32, h: u32, fill: u8) -> RawFrame {
    RawFrame::from_capture(meta("f1", 1), FrameSize { width: w, height: h }, vec![fill; (w * h * 4) as usize])
        .expect("valid frame")
}

fn mask(x: f64, y: f64, w: f64, h: f64) -> MaskRect {
    MaskRect {
        rect: Rect::new(x, y, w, h),
        category: Category::Phone,
        source_box_id: "a".into(),
        source_box_ids: vec!["a".into()],
        categories: vec![Category::Phone],
    }
}

fn plan(masks: Vec<MaskRect>) -> MaskPlan {
    MaskPlan { frame_id: "f1".into(), geometry_version: 1, masks }
}

#[test]
fn from_capture_validates_buffer() {
    let size = FrameSize { width: 4, height: 2 };
    assert_eq!(
        RawFrame::from_capture(meta("f", 1), size, vec![0; 31]).err(),
        Some(FrameError::BufferLengthMismatch { expected: 32, actual: 31 })
    );
    assert_eq!(
        RawFrame::from_capture(meta("f", 1), FrameSize { width: 0, height: 2 }, vec![]).err(),
        Some(FrameError::InvalidSize)
    );
    assert!(RawFrame::from_capture(meta("f", 1), size, vec![0; 32]).is_ok());
}

#[test]
fn sanitize_fills_exactly_the_mask_opaquely() {
    let s = sanitize(raw(10, 5, 0xAB), &plan(vec![mask(2.0, 1.0, 3.0, 2.0)])).expect("sanitized");
    assert_eq!(s.mask_count(), 1);
    let px = s.pixels();
    for y in 0..5usize {
        for x in 0..10usize {
            let i = (y * 10 + x) * 4;
            let inside = (2..5).contains(&x) && (1..3).contains(&y);
            let want: [u8; 4] = if inside { MASK_FILL_BGRA } else { [0xAB; 4] };
            assert_eq!(&px[i..i + 4], &want, "pixel ({x},{y})");
        }
    }
}

#[test]
fn sanitize_rejects_mismatched_or_invalid_plans() {
    let mut p = plan(vec![]);
    p.frame_id = "other".into();
    assert_eq!(sanitize(raw(4, 4, 1), &p).err(), Some(SanitizeError::FrameIdMismatch));

    let mut p = plan(vec![]);
    p.geometry_version = 2;
    assert_eq!(sanitize(raw(4, 4, 1), &p).err(), Some(SanitizeError::GeometryVersionMismatch));

    for (i, m) in [
        mask(-1.0, 0.0, 2.0, 2.0),
        mask(0.5, 0.0, 2.0, 2.0),
        mask(3.0, 0.0, 2.0, 2.0),
        mask(0.0, 0.0, 0.0, 2.0),
        mask(0.0, 0.0, f64::NAN, 2.0),
    ]
    .into_iter()
    .enumerate()
    {
        assert_eq!(
            sanitize(raw(4, 4, 1), &plan(vec![mask(0.0, 0.0, 1.0, 1.0), m])).err(),
            Some(SanitizeError::InvalidMask { index: 1 }),
            "case {i}"
        );
    }
}

#[test]
fn full_frame_mask_allowed_and_debug_hides_pixels() {
    let s = sanitize(raw(3, 3, 9), &plan(vec![mask(0.0, 0.0, 3.0, 3.0)])).expect("sanitized");
    assert!(s.pixels().as_chunks::<4>().0.iter().all(|p| *p == MASK_FILL_BGRA));
    let dbg = format!("{s:?} {:?}", raw(2, 2, 7));
    assert!(!dbg.contains("pixels"), "{dbg}");
}
