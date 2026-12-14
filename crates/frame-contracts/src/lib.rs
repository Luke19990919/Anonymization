//! 共用資料契約（docs/architecture/contracts.md §2、§4 v0.2）。
//!
//! 對應 TypeScript 參考實作 `packages/privacy-core/src/types.ts`；行為以
//! `packages/privacy-core/test-vectors/*.json` 為準。
//!
//! 座標一律為擷取影格的實體像素（physical px）。
//!
//! 另外提供 [`RawFrame`] 與 [`SanitizedFrame`]（架構 §3）：兩者是不同型別，
//! [`SanitizedFrame`] 只能由 [`sanitize`] 從 [`RawFrame`] 產生，外部無法任意建構，
//! 也無法從 [`SanitizedFrame`] 取回原始像素。

#![forbid(unsafe_code)]

mod frame;
mod types;

pub use frame::{FrameError, FrameMeta, MASK_FILL_BGRA, MaskPlan, RawFrame, SanitizeError, SanitizedFrame, sanitize};
pub use types::{
    CATEGORIES, Candidate, Category, CharBox, FRAME_STATES, FrameSize, FrameState, InkStatus, MaskRect, Rect, TextBox,
    TextSpan, js_str_cmp,
};
