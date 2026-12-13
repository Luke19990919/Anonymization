//! risk-router：每幀 L0 輕量檢查結果 → 分流決策（architecture-v0.2 §4.1）。
//!
//! 移植自 `packages/privacy-core/src/router/`，行為以
//! `packages/privacy-core/test-vectors/risk-router/*.json` 為準。判斷順序與規則見 TS 版檔頭說明：
//!
//! - A：每幀必做（健康、事件、文字檢查狀態）；B：快取前提（版本、時效、時鐘、事件連續性）。
//! - L1 CACHE_VALID：A、B 無理由，且 tile 覆蓋完整、全部逐 tile 完整像素一致。
//! - L2 SAFE：所有快路條件同時成立；否則產生 RISK／UNKNOWN 理由。
//! - 有 RISK 理由 → RISK；否則有 UNKNOWN 理由 → UNKNOWN；否則 SAFE。
//!
//! 刻意不接受系統負載作為輸入：GPU 忙碌不能讓影格轉 SAFE（§11.3a）。

#![forbid(unsafe_code)]

mod tiles;

use std::collections::BTreeSet;

use release_gate::TriageOutcome;
use serde::{Deserialize, Serialize};

pub use tiles::{TileGrid, compare_tiles, tile_grid};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Signal {
    Absent,
    Present,
    Unavailable,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum TileStatus {
    Identical,
    Changed,
    Unverified,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum TriageRoute {
    CacheValid,
    Safe,
    Risk,
    Unknown,
}

impl From<TriageRoute> for TriageOutcome {
    fn from(r: TriageRoute) -> Self {
        match r {
            TriageRoute::CacheValid => TriageOutcome::CacheValid,
            TriageRoute::Safe => TriageOutcome::Safe,
            TriageRoute::Risk => TriageOutcome::Risk,
            TriageRoute::Unknown => TriageOutcome::Unknown,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum VersionField {
    Source,
    Geometry,
    DpiScale,
    Window,
    Crop,
    Policy,
    Model,
    Permission,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionVector {
    pub source: String,
    pub geometry: u64,
    pub dpi_scale: f64,
    pub window: String,
    pub crop: String,
    pub policy: String,
    pub model: String,
    pub permission: String,
}

impl VersionVector {
    /// 與另一版本不同的欄位（VersionField 宣告順序）。f64 以 `==` 比較：NaN 永遠不同，-0 與 0 相同。
    pub fn diff(&self, other: &VersionVector) -> Vec<VersionField> {
        let mut out = Vec::new();
        let mut check = |same: bool, f: VersionField| {
            if !same {
                out.push(f);
            }
        };
        check(self.source == other.source, VersionField::Source);
        check(self.geometry == other.geometry, VersionField::Geometry);
        check(self.dpi_scale == other.dpi_scale, VersionField::DpiScale);
        check(self.window == other.window, VersionField::Window);
        check(self.crop == other.crop, VersionField::Crop);
        check(self.policy == other.policy, VersionField::Policy);
        check(self.model == other.model, VersionField::Model);
        check(self.permission == other.permission, VersionField::Permission);
        out
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Health {
    pub coordinates_valid: bool,
    pub timing_valid: bool,
    pub pipeline_healthy: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Events {
    pub input_field: Signal,
    pub notification: Signal,
    pub scene_change: Signal,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tiles {
    pub expected_count: usize,
    pub status: Vec<TileStatus>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TextCandidateKind {
    Text,
    Digit,
    Amount,
    PiiSuspect,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextCandidateSummary {
    pub kind: TextCandidateKind,
    pub resolved: bool,
    pub verified_non_sensitive_identical: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum TextCheckStatus {
    Complete,
    Incomplete,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextCheck {
    pub status: TextCheckStatus,
    pub native_resolution: bool,
    pub candidates: Vec<TextCandidateSummary>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum PageStatus {
    Ok,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageCheck {
    pub status: PageStatus,
    pub safe_score: f64,
    /// 校準後的安全門檻；`None` 表示尚未校準 → 不可能 SAFE。
    pub safe_threshold: Option<f64>,
    pub accepted_scenario: bool,
    pub out_of_distribution: bool,
    pub checks_consistent: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheEntry {
    pub versions: VersionVector,
    pub analyzed_at_ms: f64,
    pub max_age_ms: f64,
    pub events_continuous: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TriageInput {
    pub now_ms: f64,
    pub versions: VersionVector,
    pub health: Health,
    pub events: Events,
    /// 相對於快取影格的逐 tile 比對結果。IDENTICAL 只能來自 [`compare_tiles`] 的完整像素比對。
    pub tiles: Tiles,
    pub text: TextCheck,
    pub page: PageCheck,
    /// 上次完成完整分析的快取；第一幀為 `None`。
    pub cache: Option<CacheEntry>,
}

/// 理由碼。宣告順序即輸出排序（與 TS `TRIAGE_REASONS` 相同）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum TriageReason {
    // UNKNOWN
    CoordinatesInvalid,
    TimingInvalid,
    PipelineUnhealthy,
    ClockAnomaly,
    InputFieldCheckUnavailable,
    NotificationCheckUnavailable,
    SceneCheckUnavailable,
    TextCheckIncomplete,
    TextCheckFailed,
    TextCheckNotNative,
    CacheExpired,
    EventsDiscontinuous,
    ScenarioNotAccepted,
    OutOfDistribution,
    PageClassifierFailed,
    ClassifierUncalibrated,
    ClassifierLowConfidence,
    CheckConflict,
    // RISK
    InputFieldPresent,
    NotificationPresent,
    SceneChanged,
    VersionChanged,
    UnresolvedText,
    PiiSuspect,
    UnverifiedAmount,
    NewDigits,
    NewText,
    // INFO
    NoCache,
    TilesChanged,
    TilesUnverified,
    TileCoverageIncomplete,
    // POSITIVE
    CachePixelIdentical,
    SafeAllChecksPassed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReasonKind {
    Unknown,
    Risk,
    Info,
    Positive,
}

impl TriageReason {
    pub fn kind(self) -> ReasonKind {
        use TriageReason as R;
        if self <= R::CheckConflict {
            ReasonKind::Unknown
        } else if self <= R::NewText {
            ReasonKind::Risk
        } else if self <= R::TileCoverageIncomplete {
            ReasonKind::Info
        } else {
            ReasonKind::Positive
        }
    }
    fn blocks(self) -> bool {
        matches!(self.kind(), ReasonKind::Unknown | ReasonKind::Risk)
    }
}

/// 不能沿用上次結果的 tile。JSON 表示為 `"ALL"` 或索引陣列。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "ReprocessRepr", into = "ReprocessRepr")]
pub enum ReprocessTiles {
    All,
    Tiles(Vec<usize>),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged)]
enum ReprocessRepr {
    Word(String),
    List(Vec<usize>),
}

impl TryFrom<ReprocessRepr> for ReprocessTiles {
    type Error = String;
    fn try_from(r: ReprocessRepr) -> Result<Self, String> {
        match r {
            ReprocessRepr::Word(w) if w == "ALL" => Ok(Self::All),
            ReprocessRepr::Word(w) => Err(format!("expected \"ALL\", got {w:?}")),
            ReprocessRepr::List(v) => Ok(Self::Tiles(v)),
        }
    }
}

impl From<ReprocessTiles> for ReprocessRepr {
    fn from(t: ReprocessTiles) -> Self {
        match t {
            ReprocessTiles::All => Self::Word("ALL".into()),
            ReprocessTiles::Tiles(v) => Self::List(v),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TriageResult {
    pub route: TriageRoute,
    pub reasons: Vec<TriageReason>,
    pub reprocess_tiles: ReprocessTiles,
    pub version_changes: Vec<VersionField>,
}

fn signal(s: Signal, present: TriageReason, unavailable: TriageReason, out: &mut BTreeSet<TriageReason>) {
    match s {
        Signal::Absent => {}
        Signal::Present => {
            out.insert(present);
        }
        Signal::Unavailable => {
            out.insert(unavailable);
        }
    }
}

pub fn triage(input: &TriageInput) -> TriageResult {
    use TriageReason as R;
    let mut reasons = BTreeSet::new();

    // ── A. 每幀必做 ──
    if !input.health.coordinates_valid {
        reasons.insert(R::CoordinatesInvalid);
    }
    if !input.health.timing_valid || !input.now_ms.is_finite() {
        reasons.insert(R::TimingInvalid);
    }
    if !input.health.pipeline_healthy {
        reasons.insert(R::PipelineUnhealthy);
    }
    signal(input.events.input_field, R::InputFieldPresent, R::InputFieldCheckUnavailable, &mut reasons);
    signal(input.events.notification, R::NotificationPresent, R::NotificationCheckUnavailable, &mut reasons);
    signal(input.events.scene_change, R::SceneChanged, R::SceneCheckUnavailable, &mut reasons);
    match input.text.status {
        TextCheckStatus::Complete => {}
        TextCheckStatus::Incomplete => {
            reasons.insert(R::TextCheckIncomplete);
        }
        TextCheckStatus::Failed => {
            reasons.insert(R::TextCheckFailed);
        }
    }
    if !input.text.native_resolution {
        reasons.insert(R::TextCheckNotNative);
    }

    // ── B. 快取前提 ──
    let mut version_changes = Vec::new();
    if let Some(cache) = &input.cache {
        version_changes = cache.versions.diff(&input.versions);
        if !version_changes.is_empty() {
            reasons.insert(R::VersionChanged);
        }
        let age = input.now_ms - cache.analyzed_at_ms;
        if age < 0.0 {
            reasons.insert(R::ClockAnomaly);
        } else if !(cache.max_age_ms.is_finite() && cache.max_age_ms > 0.0 && age <= cache.max_age_ms) {
            reasons.insert(R::CacheExpired);
        }
        if !cache.events_continuous {
            reasons.insert(R::EventsDiscontinuous);
        }
    }

    // ── tile 覆蓋 ──
    let st = &input.tiles.status;
    let coverage_complete = input.tiles.expected_count > 0 && st.len() == input.tiles.expected_count;
    let non_identical: Vec<usize> =
        st.iter().enumerate().filter(|(_, s)| **s != TileStatus::Identical).map(|(i, _)| i).collect();

    // ── L1 ──
    let blocking = reasons.iter().any(|r| r.blocks());
    if input.cache.is_some() && !blocking && coverage_complete && non_identical.is_empty() {
        return TriageResult {
            route: TriageRoute::CacheValid,
            reasons: vec![R::CachePixelIdentical],
            reprocess_tiles: ReprocessTiles::Tiles(vec![]),
            version_changes,
        };
    }

    // ── 資訊理由與重處理範圍 ──
    let reprocess_tiles = if input.cache.is_none() {
        reasons.insert(R::NoCache);
        ReprocessTiles::All
    } else {
        if st.contains(&TileStatus::Changed) {
            reasons.insert(R::TilesChanged);
        }
        if st.contains(&TileStatus::Unverified) {
            reasons.insert(R::TilesUnverified);
        }
        if !coverage_complete {
            reasons.insert(R::TileCoverageIncomplete);
        }
        if blocking || !coverage_complete { ReprocessTiles::All } else { ReprocessTiles::Tiles(non_identical) }
    };

    // ── L2 安全快路條件 ──
    let p = &input.page;
    if !p.accepted_scenario {
        reasons.insert(R::ScenarioNotAccepted);
    }
    if p.out_of_distribution {
        reasons.insert(R::OutOfDistribution);
    }
    match (p.status, p.safe_threshold) {
        (PageStatus::Failed, _) => {
            reasons.insert(R::PageClassifierFailed);
        }
        (PageStatus::Ok, None) => {
            reasons.insert(R::ClassifierUncalibrated);
        }
        (PageStatus::Ok, Some(t)) if !t.is_finite() => {
            reasons.insert(R::ClassifierUncalibrated);
        }
        (PageStatus::Ok, Some(t)) => {
            // `!(score >= t)` 讓 NaN 分數也視為低信心。
            if !p.safe_score.is_finite() || p.safe_score < t {
                reasons.insert(R::ClassifierLowConfidence);
            }
        }
    }
    if !p.checks_consistent {
        reasons.insert(R::CheckConflict);
    }

    let prior_verification_usable = input.cache.is_some()
        && !reasons.contains(&R::VersionChanged)
        && !reasons.contains(&R::CacheExpired)
        && !reasons.contains(&R::ClockAnomaly)
        && !reasons.contains(&R::EventsDiscontinuous);
    for c in &input.text.candidates {
        if c.kind == TextCandidateKind::PiiSuspect {
            reasons.insert(R::PiiSuspect);
            continue;
        }
        if !c.resolved {
            reasons.insert(R::UnresolvedText);
            continue;
        }
        if c.verified_non_sensitive_identical && prior_verification_usable {
            continue;
        }
        reasons.insert(match c.kind {
            TextCandidateKind::Amount => R::UnverifiedAmount,
            TextCandidateKind::Digit => R::NewDigits,
            TextCandidateKind::Text => R::NewText,
            TextCandidateKind::PiiSuspect => R::PiiSuspect,
        });
    }

    let route = if reasons.iter().any(|r| r.kind() == ReasonKind::Risk) {
        TriageRoute::Risk
    } else if reasons.iter().any(|r| r.kind() == ReasonKind::Unknown) {
        TriageRoute::Unknown
    } else {
        TriageRoute::Safe
    };
    let mut reasons: Vec<_> = reasons.into_iter().collect();
    if route == TriageRoute::Safe {
        reasons.push(R::SafeAllChecksPassed);
    }
    TriageResult { route, reasons, reprocess_tiles, version_changes }
}
