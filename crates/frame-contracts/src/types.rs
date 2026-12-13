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

/// 字元（或字素叢集）的實體像素框。`[start, end)` 是它在 `TextBox::text` 中的 UTF-16 範圍
/// （emoji、代理對、組合字元可合成一個元素）。由 OCR adapter 提供。（contracts v0.5）
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct CharBox {
    pub start: u32,
    pub end: u32,
    pub rect: Rect,
}

/// 文字框內的字元範圍，UTF-16 index，半開區間 `[start, end)`（同 JS `text.slice`）。（contracts v0.5）
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct TextSpan {
    pub start: u32,
    pub end: u32,
}

/// OCR／偵測得到的文字框。`chars` 是可選的字元級幾何；沒有時，帶 span 的候選會退回遮整個框。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextBox {
    pub id: String,
    pub text: String,
    pub rect: Rect,
    pub confidence: f64,
    pub font_px: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chars: Option<Vec<CharBox>>,
    /// rect 已經過 refineToInk 時填入（contracts v0.8）；rect 必須是 refineToInk 回傳的 rect。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ink_status: Option<InkStatus>,
}

/// 墨水校正結果（contracts v0.8、ADR-010）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum InkStatus {
    /// 四邊都找到背景縫隙；rect 是墨水外接框（只外擴、不內縮）。
    Ok,
    /// 擴到上限仍找不到背景；rect 是「OCR 框加上擴張上限」（保守遮蔽）。
    InkUnresolved,
}

impl TextBox {
    /// 文字長度（UTF-16 code units，與 JS `text.length` 相同）。
    pub fn utf16_len(&self) -> usize {
        self.text.encode_utf16().count()
    }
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
    PersonalInfo,
    UnknownSensitive,
}

/// 與 TS `CATEGORIES` 相同順序；`Category` 的 `Ord` 即依此順序。
pub const CATEGORIES: [Category; 11] = [
    Category::IdNumber,
    Category::Phone,
    Category::Email,
    Category::Account,
    Category::Card,
    Category::PasswordField,
    Category::InputField,
    Category::Balance,
    Category::NotificationText,
    Category::PersonalInfo,
    Category::UnknownSensitive,
];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub box_id: String,
    pub category: Category,
    pub reason: String,
    pub confidence: f64,
    /// 只遮文字框中的這段字元；拿不到字元幾何時退回遮整個框。（contracts v0.5）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub span: Option<TextSpan>,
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
