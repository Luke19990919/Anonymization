//! 共用測試向量：packages/privacy-core/test-vectors/gate/*.json

use std::collections::HashMap;

use frame_contracts::{FrameMeta, FrameSize, FrameState, MaskPlan, RawFrame, sanitize};
use release_gate::*;
use serde::Deserialize;

fn load<T: for<'de> Deserialize<'de>>(rel: &str) -> T {
    let path = format!("{}/../../packages/privacy-core/test-vectors/{rel}", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {path}: {e}"));
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("parse {path}: {e}"))
}

#[derive(Deserialize)]
struct Expect {
    state: FrameState,
    decision: Option<String>,
    reason: Option<RejectReason>,
    error: Option<String>,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
enum Step {
    Transition {
        to: FrameState,
        expect: Expect,
    },
    Reject {
        reason: RejectReason,
        expect: Expect,
    },
    #[serde(rename_all = "camelCase")]
    Release {
        now_ms: f64,
        current_geometry_version: Option<u64>,
        expect: Expect,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VFrame {
    captured_at_ms: f64,
    geometry_version: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VConfig {
    deadline_ms: Option<f64>,
}

#[derive(Deserialize)]
struct GateCase {
    name: String,
    frame: VFrame,
    config: VConfig,
    steps: Vec<Step>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GateFile {
    triage_routing: HashMap<String, FrameState>,
    cases: Vec<GateCase>,
}

#[test]
fn release_gate_vectors() {
    let file: GateFile = load("gate/release-gate.json");

    for (k, v) in &file.triage_routing {
        let outcome: TriageOutcome = serde_json::from_value(serde_json::Value::String(k.clone())).expect("outcome");
        assert_eq!(route_triage(outcome), *v, "triage {k}");
    }

    assert!(file.cases.len() >= 15);
    for c in &file.cases {
        let cfg = c
            .config
            .deadline_ms
            .map_or_else(ReleaseGateConfig::default, |d| ReleaseGateConfig::new(d).expect("valid deadline"));
        let mut f = Frame::new(c.name.clone(), c.frame.captured_at_ms, c.frame.geometry_version);
        for (i, step) in c.steps.iter().enumerate() {
            let at = format!("{} step {i}", c.name);
            let (result, expect): (Result<Option<GateDecision>, GateError>, &Expect) = match step {
                Step::Transition { to, expect } => (f.transition(*to).map(|()| None), expect),
                Step::Reject { reason, expect } => (f.reject(*reason).map(|()| None), expect),
                Step::Release { now_ms, current_geometry_version, expect } => {
                    let ctx = ReleaseContext { current_geometry_version: *current_geometry_version };
                    (release_gate(&mut f, *now_ms, &cfg, &ctx).map(Some), expect)
                }
            };
            match (result, &expect.error) {
                (Err(e), Some(code)) => assert_eq!(e.code(), code, "{at}"),
                (Err(e), None) => panic!("{at}: unexpected error {e}"),
                (Ok(_), Some(code)) => panic!("{at}: expected error {code}"),
                (Ok(decision), None) => {
                    if let Some(d) = decision {
                        let (name, reason) = match d {
                            GateDecision::Released => ("RELEASED", None),
                            GateDecision::Rejected(r) => ("REJECTED", Some(r)),
                        };
                        assert_eq!(Some(name), expect.decision.as_deref(), "{at} decision");
                        assert_eq!(reason, expect.reason, "{at} reason");
                    }
                }
            }
            assert_eq!(f.state(), expect.state, "{at} state");
        }
    }
}

#[derive(Deserialize)]
struct TermCase {
    name: String,
    threshold: u32,
    outcomes: String,
    expect: Vec<(u32, bool)>,
    cause: Option<TerminationCause>,
}

#[derive(Deserialize)]
struct TermFile {
    cases: Vec<TermCase>,
}

#[test]
fn termination_vectors() {
    let file: TermFile = load("gate/termination.json");
    assert!(file.cases.len() >= 5);
    for c in &file.cases {
        let cfg = TerminationConfig::new(c.threshold).expect("threshold");
        let mut s = TerminationState::default();
        for (i, ch) in c.outcomes.chars().enumerate() {
            let o = match ch {
                'R' => FrameOutcome::Released,
                'J' => FrameOutcome::Rejected { fatal: false },
                'F' => FrameOutcome::Rejected { fatal: true },
                other => panic!("unknown outcome {other}"),
            };
            s = record_frame_outcome(s, o, &cfg);
            assert_eq!((s.consecutive_rejects, s.terminated), c.expect[i], "{} #{i}", c.name);
        }
        assert_eq!(s.cause, c.cause, "{} cause", c.name);
    }
}

// ───── Rust 專屬：型別層級的放行 ─────

fn sanitized(id: &str, version: u64) -> frame_contracts::SanitizedFrame {
    let meta = FrameMeta { frame_id: id.into(), captured_at_ms: 0.0, geometry_version: version };
    let raw = RawFrame::from_capture(meta, FrameSize { width: 2, height: 2 }, vec![1; 16]).expect("raw");
    sanitize(raw, &MaskPlan { frame_id: id.into(), geometry_version: version, masks: vec![] }).expect("sanitized")
}

fn complete_frame(id: &str, version: u64) -> Frame {
    let mut f = Frame::new(id, 0.0, version);
    for s in [FrameState::Triaged, FrameState::Safe, FrameState::MaskReady, FrameState::Sanitized] {
        f.transition(s).expect("transition");
    }
    f
}

#[test]
fn release_wraps_sanitized_frame_only_when_gate_passes() {
    let cfg = ReleaseGateConfig::default();
    let ctx = ReleaseContext::default();

    let mut f = complete_frame("f1", 1);
    let out = release(&mut f, sanitized("f1", 1), 100.0, &cfg, &ctx).expect("released");
    assert_eq!(out.frame().meta().frame_id, "f1");
    assert_eq!(f.state(), FrameState::Released);
    // 同一紀錄不能再放行第二次
    assert_eq!(
        release(&mut f, sanitized("f1", 1), 101.0, &cfg, &ctx).err(),
        Some(ReleaseRefused::Gate(GateError::AlreadyReleased { frame_id: "f1".into() }))
    );

    let mut late = complete_frame("f2", 1);
    assert_eq!(
        release(&mut late, sanitized("f2", 1), 1501.0, &cfg, &ctx).err(),
        Some(ReleaseRefused::Rejected(RejectReason::DeadlineExceeded))
    );

    let mut mismatched = complete_frame("f3", 1);
    assert_eq!(
        release(&mut mismatched, sanitized("other", 1), 10.0, &cfg, &ctx).err(),
        Some(ReleaseRefused::Rejected(RejectReason::SourceError))
    );
    let mut wrong_version = complete_frame("f4", 1);
    assert_eq!(
        release(&mut wrong_version, sanitized("f4", 2), 10.0, &cfg, &ctx).err(),
        Some(ReleaseRefused::Rejected(RejectReason::SourceError))
    );
}

#[test]
fn transition_cannot_reach_terminal_states_and_sweep_rejects_overdue() {
    let mut f = complete_frame("x", 1);
    assert!(f.transition(FrameState::Released).is_err());
    assert!(f.transition(FrameState::Rejected).is_err());
    assert_eq!(f.state(), FrameState::Sanitized);

    let mut frames = vec![Frame::new("fresh", 1000.0, 1), Frame::new("old", 0.0, 1), complete_frame("done", 0)];
    frames[1].transition(FrameState::Triaged).expect("ok");
    let mut done = frames.pop().expect("done");
    release_gate(&mut done, 100.0, &ReleaseGateConfig::default(), &ReleaseContext::default()).expect("released");
    frames.push(done);
    sweep_overdue(&mut frames, 1600.0, &ReleaseGateConfig::default());
    let states: Vec<_> = frames.iter().map(Frame::state).collect();
    assert_eq!(states, vec![FrameState::Captured, FrameState::Rejected, FrameState::Released]);
    assert_eq!(frames[1].reject_reason(), Some(RejectReason::DeadlineExceeded));
}

#[test]
fn invalid_configs_rejected_and_defaults_match_ts() {
    assert!(ReleaseGateConfig::new(0.0).is_err());
    assert!(ReleaseGateConfig::new(f64::NAN).is_err());
    assert!(TerminationConfig::new(0).is_err());
    assert_eq!(ReleaseGateConfig::default().deadline_ms(), 1500.0);
    assert_eq!(TerminationConfig::default().threshold(), 30);
}
