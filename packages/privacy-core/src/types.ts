/**
 * privacy-core 核心型別（docs/architecture/contracts.md §2）。
 *
 * 座標一律為擷取影格的實體像素（physical px），原點在影格左上角，x 向右、y 向下。
 * 本檔是 TS 與未來 Rust 實作共用的參考規格；改動須同步更新 contracts.md 與 test-vectors/。
 */

/** 軸對齊矩形，實體像素。w、h 必須 >= 0 且為有限數。 */
export type Rect = { x: number; y: number; w: number; h: number };

/**
 * 字元（或字素叢集）的實體像素框。[start, end) 是它在 TextBox.text 中的 UTF-16 範圍
 * （emoji、代理對、組合字元可合成一個元素）。由 OCR adapter 提供。（contracts v0.5）
 */
export type CharBox = { start: number; end: number; rect: Rect };

/**
 * OCR／偵測得到的文字框。fontPx 為字高（實體像素），僅供參考，不參與遮罩外擴計算。
 * chars：可選的字元級幾何；沒有時，帶 span 的候選會退回遮整個框。
 * inkStatus（contracts v0.8）：rect 已經過 refineToInk 時填入，rect 必須是 refineToInk 回傳的 rect
 * （INK_UNRESOLVED 時即「OCR 框加上擴張上限」）。未填且 planMasks 收到灰階影像時，planMasks 會自行校正。
 */
export type TextBox = {
  id: string;
  text: string;
  rect: Rect;
  confidence: number;
  fontPx: number;
  chars?: CharBox[];
  inkStatus?: 'OK' | 'INK_UNRESOLVED';
};

/** 文字框內的字元範圍，UTF-16 index，半開區間 [start, end)（同 JS text.slice）。 */
export type TextSpan = { start: number; end: number };

export const CATEGORIES = [
  'id_number',
  'phone',
  'email',
  'account',
  'card',
  'password_field',
  'input_field',
  'balance',
  'notification_text',
  'personal_info',
  'unknown_sensitive',
] as const;

export type Category = (typeof CATEGORIES)[number];

/**
 * 政策判定為需遮蔽的候選。出現在 Candidate 清單者一律遮蔽（一般金額不得列為候選）。
 * span：只遮文字框中的這段字元（例如只遮值、不遮標籤）；拿不到字元幾何時退回遮整個框。（contracts v0.5）
 */
export type Candidate = { boxId: string; category: Category; reason: string; confidence: number; span?: TextSpan };

/**
 * 遮罩矩形（整數實體像素，已夾在影格內）。
 * contracts §2 的欄位為 rect／category／sourceBoxId；
 * 合併重疊遮罩後，額外以 sourceBoxIds／categories 列出全部來源（已排序、去重）。
 * sourceBoxId 等於 sourceBoxIds[0]，category 等於 categories[0]。
 */
export type MaskRect = {
  rect: Rect;
  category: Category;
  sourceBoxId: string;
  sourceBoxIds: string[];
  categories: Category[];
};

/** 影格尺寸（實體像素）。 */
export type FrameSize = { width: number; height: number };

/**
 * 逐幀狀態（architecture-v0.2 §4）。
 * contracts §2 的 FrameState 另加 CACHE_VALID 與 SAFE 兩個分流狀態。
 */
export const FRAME_STATES = [
  'CAPTURED',
  'TRIAGED',
  'CACHE_VALID',
  'SAFE',
  'FULL_ANALYSIS',
  'MASK_READY',
  'SANITIZED',
  'RELEASED',
  'REJECTED',
] as const;

export type FrameState = (typeof FRAME_STATES)[number];

/** PageContext 由 policy 模組（AI 科學家）定義。 */
export type { PageContext } from './policy/context.js';
