//! 共用測試向量：packages/privacy-core/test-vectors/recording/lifecycle.json，以及競爭全排列測試。

use recording_lifecycle::*;
use serde::Deserialize;

#[derive(Deserialize)]
struct VExpect {
    state: RecordingState,
    accepted: bool,
    changed: bool,
    reason: Option<ApplyReason>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VEvent {
    #[serde(rename = "type")]
    kind: RecordingEventType,
    recording_id: Option<String>,
    epoch: Option<u64>,
    expect: VExpect,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VRec {
    recording_id: String,
    epoch: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VFinal {
    can_access: bool,
    can_write_segments: bool,
    can_report_destroyed: bool,
    admin_status: AdminRecordingStatus,
}

#[derive(Deserialize)]
struct VCase {
    name: String,
    recording: VRec,
    events: Vec<VEvent>,
    #[serde(rename = "final")]
    fin: VFinal,
}

#[derive(Deserialize)]
struct VFile {
    cases: Vec<VCase>,
}

#[test]
fn lifecycle_vectors() {
    let path =
        format!("{}/../../packages/privacy-core/test-vectors/recording/lifecycle.json", env!("CARGO_MANIFEST_DIR"));
    let file: VFile = serde_json::from_str(&std::fs::read_to_string(&path).expect("read")).expect("parse");
    assert!(file.cases.len() >= 12);
    for c in &file.cases {
        let mut r = Recording::new(c.recording.recording_id.clone(), c.recording.epoch);
        for (i, e) in c.events.iter().enumerate() {
            let ev = RecordingEvent {
                kind: e.kind,
                recording_id: e.recording_id.clone().unwrap_or_else(|| r.recording_id().to_owned()),
                epoch: e.epoch.unwrap_or(r.epoch()),
            };
            let res = r.apply(&ev);
            r = res.recording;
            let at = format!("{} #{i} {:?}", c.name, e.kind);
            assert_eq!(r.state(), e.expect.state, "{at} state");
            assert_eq!(res.accepted, e.expect.accepted, "{at} accepted");
            assert_eq!(res.changed, e.expect.changed, "{at} changed");
            assert_eq!(res.reason, e.expect.reason, "{at} reason");
        }
        assert_eq!(can_access(r.state()), c.fin.can_access, "{}", c.name);
        assert_eq!(can_write_segments(r.state()), c.fin.can_write_segments, "{}", c.name);
        assert_eq!(can_report_destroyed(r.state()), c.fin.can_report_destroyed, "{}", c.name);
        assert_eq!(admin_status(Some(&r)), c.fin.admin_status, "{}", c.name);
    }
}

fn permutations<T: Copy>(xs: &[T]) -> Vec<Vec<T>> {
    if xs.len() <= 1 {
        return vec![xs.to_vec()];
    }
    let mut out = Vec::new();
    for i in 0..xs.len() {
        let mut rest = xs.to_vec();
        let x = rest.remove(i);
        for mut p in permutations(&rest) {
            p.insert(0, x);
            out.push(p);
        }
    }
    out
}

/// 與 TS 相同的競爭測試：7 個事件的全部 5040 種交錯順序。
#[test]
fn race_all_interleavings() {
    use RecordingEventType as E;
    let events = [
        E::StopRequested,
        E::StopConfirmed,
        E::Fault,
        E::LeaseExpired,
        E::Disconnected,
        E::DestroyFailed,
        E::DestroySucceeded,
    ];
    let perms = permutations(&events);
    assert_eq!(perms.len(), 5040);
    for order in perms {
        let mut r = Recording::new("rec", 1);
        let mut seen = vec![r.state()];
        for &k in &order {
            let before = r.clone();
            let res = r.apply(&r.event(k));
            assert_eq!(res.recording.version(), before.version() + u64::from(res.changed));
            if res.changed {
                assert_ne!(res.recording.state(), before.state());
            }
            r = res.recording;
            seen.push(r.state());
        }
        let idx = |k: E| order.iter().position(|&x| x == k).expect("present");
        let first_abort = [E::Fault, E::LeaseExpired, E::Disconnected].into_iter().map(idx).min().expect("abort");
        let should_commit = idx(E::StopRequested) < idx(E::StopConfirmed) && idx(E::StopConfirmed) < first_abort;
        let label = format!("{order:?}");

        assert_eq!(r.state() == RecordingState::Committed, should_commit, "{label}");
        if let Some(p) = seen.iter().position(|&s| is_abort_path(s)) {
            assert!(seen[p..].iter().all(|&s| is_abort_path(s)), "{label}");
        }
        if let Some(p) = seen.iter().position(|&s| s == RecordingState::Committed) {
            assert!(seen[p..].iter().all(|&s| s == RecordingState::Committed), "{label}");
        }
        if !should_commit {
            let expected = if idx(E::DestroySucceeded) > first_abort {
                RecordingState::Destroyed
            } else if idx(E::DestroyFailed) > first_abort {
                RecordingState::DestructionPending
            } else {
                RecordingState::Aborting
            };
            assert_eq!(r.state(), expected, "{label}");
        }
        assert_eq!(can_access(r.state()), r.state() == RecordingState::Committed);
        assert_eq!(can_report_destroyed(r.state()), r.state() == RecordingState::Destroyed);
    }
}

#[test]
fn session_fault_aborts_only_uncommitted() {
    let old = Recording::new("rec-old", 1);
    let old =
        old.apply_all(&[old.event(RecordingEventType::StopRequested), old.event(RecordingEventType::StopConfirmed)]);
    let active = Recording::new("rec-new", 2);
    let fin = Recording::new("rec-fin", 3);
    let fin = fin.apply(&fin.event(RecordingEventType::StopRequested)).recording;

    let out = abort_uncommitted(&[old, active, fin], AbortCause::Fault);
    let states: Vec<_> = out.iter().map(Recording::state).collect();
    use RecordingState as S;
    assert_eq!(states, vec![S::Committed, S::Aborting, S::Aborting]);
    assert_eq!(out[1].abort_cause(), Some(AbortCause::Fault));
    let again: Vec<_> = abort_uncommitted(&out, AbortCause::Abort).iter().map(Recording::state).collect();
    assert_eq!(again, states);
    assert_eq!(admin_status(None), AdminRecordingStatus::NotEnabled);
    for s in RECORDING_STATES {
        assert_eq!(is_final_recording_state(s), matches!(s, S::Committed | S::Destroyed));
    }
}
