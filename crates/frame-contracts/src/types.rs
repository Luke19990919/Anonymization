use std::cmp::Ordering;

use serde::{Deserialize, Serialize};

/// 軸對齊矩形，實體像素。`w`、`h` 必須 >= 0 且為有限數。
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Rect {
    pub const fn new(x: f64, y: f64, w: f64, h: f64) -> Self {
        Self { x, y, w, h }
    }
    pub fn right(&self) -> f64 {
        self.x + self.w
    }
    pub fn bottom(&self) -> f64 {
        self.y + self.h
    }
    pub fn is_valid(&self) -> bool {
        self.x.is_finite()
            && self.y.is_finite()
            && self.w.is_finite()
            && self.h.is_finite()
            && self.w >= 0.0
            && self.h >= 0.0
    }
}

/// OCR／偵測得到的文字框。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextBox {
    pub id: String,
    pub text: String,
    pub rect: Rect,
    pub confidence: f64,
    pub font_px: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Category {
    IdNumber,
    Phone,
    Email,
    Account,
    Card,
    PasswordField,
    InputField,
    Balance,
    NotificationText,
    UnknownSensitive,
}

/// 與 TS `CATEGORIES` 相同順序；`Category` 的 `Ord` 即依此順序。
pub const CATEGORIES: [Category; 10] = [
    Category::IdNumber,
    Category::Phone,
    Category::Email,
    Category::Account,
    Category::Card,
    Category::PasswordField,
    Category::InputField,
    Category::Balance,
    Category::NotificationText,
    Category::UnknownSensitive,
];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub box_id: String,
    pub category: Category,
    pub reason: String,
    pub confidence: f64,
}

/// 遮罩矩形（整數實體像素，已夾在影格內）。合併後的遮罩以 `source_box_ids`／`categories` 列出全部來源。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MaskRect {
    pub rect: Rect,
    pub category: Category,
    pub source_box_id: String,
    pub source_box_ids: Vec<String>,
    pub categories: Vec<Category>,
}

/// 影格尺寸（實體像素）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct FrameSize {
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum FrameState {
    Captured,
    Triaged,
    CacheValid,
    Safe,
    FullAnalysis,
    MaskReady,
    Sanitized,
    Released,
    Rejected,
}

pub const FRAME_STATES: [FrameState; 9] = [
    FrameState::Captured,
    FrameState::Triaged,
    FrameState::CacheValid,
    FrameState::Safe,
    FrameState::FullAnalysis,
    FrameState::MaskReady,
    FrameState::Sanitized,
    FrameState::Released,
    FrameState::Rejected,
];

/// 與 JavaScript 預設字串比較相同（UTF-16 code unit 順序），確保排序結果與 TS 一致。
pub fn js_str_cmp(a: &str, b: &str) -> Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}
