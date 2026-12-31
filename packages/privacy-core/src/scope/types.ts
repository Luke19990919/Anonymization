import type { Candidate, Rect } from '../types.js';

/**
 * v1 範圍遮蔽設定（scope profile v1，PM 2026-12-17 核准；設計：core/v1scope/V1-SCOPE-DESIGN.md）。
 *
 * 規則（classify.ts）不改：這一層接在 explain() 後面，只根據它的 decisions、page 和框的幾何，決定哪些遮蔽在 v1 保留。
 * 不在 classify.ts 的 import 閉包內，所以**不影響規則指紋**。版本以 SCOPE_PROFILE 標示。
 */
export const SCOPE_PROFILE = 'v1.8a' as const;

/** v1.8a.1 inputRects 的模式（前端設計 §5.1、PM 12-19 D1）：add = 框裡的值都遮（新增遮罩）；recall = 只收回 v1.7a.1 有遮的。 */
export type InputRectMode = 'add' | 'recall';

/**
 * v1.8b 逐框 add（前端 12-31 介面協議）：前端給的輸入框外框，可以帶單框的模式。
 * - add: true：上鎖的框（前端看到有人在框裡輸入的證據：游標、字從右緣變長）。框裡的字一律遮（SCOPE_INPUT_RECT_LOCKED），
 *   提示字、按鈕字、選單字、欄位標籤都不排除；只保留幾何歸屬（交集 ≥ 0.6、垂直中心在框裡）。讀不出字的框由 'input' 區域遮。
 * - add: false：這一框照 'recall'。
 * - 沒有 add：照 opts.inputRectMode（沒指定是 'recall'）。
 */
export type InputRect = Rect & { add?: boolean };

/**
 * 區域種類。field：欄位標籤和值（也包括證件號碼欄頭下的整欄）；notif：通知卡片；chat：聊天清單的一列；profile：個人資料頁或聯絡人、員工、客戶抽屜；
 * conversation：對話窗格（PM 12-17：對話視窗裡不放行任何 v8.2 的遮蔽，整個氣泡遮是 v1.1）；page：isPiiForm 的頁面整頁（PM 12-17）；
 * finance：金融或消費頁的整頁（v1.2，使用者 12-17「自己的錢要遮，商品價格不遮」：銀行、信用卡、電子錢包、帳單、購物車、結帳、訂單紀錄）。
 * input：v1.8a.1 前端從像素找到的輸入框外框（applyScopeV1 的 opts.inputRects，id 'input:N'）；只出現在 ScopeResult.regions（框裡讀不出字的框照遮），
 * 不在 judgeRegions、不是 field（不牽動欄位歸屬、欄位類型、SCOPE_FIELD_VALUE）。
 */
export type RegionKind = 'field' | 'notif' | 'chat' | 'profile' | 'conversation' | 'page' | 'finance' | 'input';

/** 欄位類型（由標籤決定；沒有標籤的輸入框是 'unlabeled'）。 */
export type FieldType =
  | 'account' | 'password' | 'email' | 'phone' | 'address' | 'id' | 'card' | 'name' | 'birthday'
  | 'other' | 'nationality' | 'unlabeled';

export type Region = {
  /** 同一幀內唯一、順序固定：'field#0'、'notif#0'、'chat#0'、'profile#0'。 */
  id: string;
  kind: RegionKind;
  /** 分析影格像素，和 TextBox.rect 同單位（dpiScale 之前），已夾在影格內。 */
  rect: Rect;
  /** 造出這個區域的框（標籤、通知框、聊天列的標題和預覽、個人頁標題）。 */
  seedBoxIds: string[];
  /** 只有 kind 'field' 有。masked: false 的欄位不算區域：regionOf 不回傳它。v1.1 起只有國籍是 masked: false（PM 12-17：使用者只豁免國籍）。 */
  field?: { type: FieldType; masked: boolean };
  /**
   * v1.7a（PM 12-18 D-A1）：chat、conversation、profile 區域裡只遮「字大小」的讀不出字框（特殊字體的人名照遮；貼圖、照片、頭像不遮）。
   * = 1.6 × 區域內讀得出的框的高度中位數（沒有就用整頁的）。regionOf 對有這個欄位的區域只收 rect.h ≤ 它的框，所以前端 scopeUnreadable 不用改。
   */
  maxUnreadableH?: number;
};

/** v1 在 explain 的遮蔽之外新加的候選理由（不在 REASON_CODES：那是規則的代碼，在規則指紋裡）。 */
export const SCOPE_REASONS = {
  /** masked 欄位的值：不看內容就遮（OCR 讀錯的 email、autofill 小字）。 */
  FIELD_VALUE: 'SCOPE_FIELD_VALUE',
  /** 區域內 OCR 容錯的 email 形狀（& ／ ＠ ／ 缺尾巴）。 */
  EMAIL_FUZZY: 'SCOPE_EMAIL_FUZZY',
  /** 聊天清單預覽的那一行。 */
  CHAT_PREVIEW: 'SCOPE_CHAT_PREVIEW',
  /** 個人資料頁上沒有標籤、通過嚴格名字形狀的大字顯示名稱。 */
  PROFILE_NAME: 'SCOPE_PROFILE_NAME',
  /** 前端整卡遮的合成候選（scope:notif#N），privacy-core 本身不產生。 */
  NOTIF_CARD: 'SCOPE_NOTIF_CARD',
  /**
   * v1.2 本人的錢：規則判成一般金額（OTHER_AMOUNT_*）、但其實是使用者自己的錢。兩種：
   * 自己的錢的標籤旁的單一金額（「本期應繳金額 NT$3,200」「小計 $1,290」，任何地方）；金融或消費頁（'finance' 區域）裡的金額（價格、行情、商品卡片的價格除外）。
   */
  OWN_MONEY: 'SCOPE_OWN_MONEY',
  /**
   * v1.8a.1（PM 12-19 D1，inputRectMode 'add'）：前端 inputRects 框裡、v1.7a.1 沒遮的值（placeholder、按鈕字、選單字、欄位標籤除外）。
   * 唯一會比 v1.7a.1 多遮的 scope 理由（通知卡片之外）；'recall' 模式不會出現。
   */
  INPUT_RECT: 'SCOPE_INPUT_RECT',
  /**
   * v1.8b 逐框 add（前端 12-31）：上鎖的框（InputRect.add === true）裡、還沒遮的字，提示字、按鈕字、選單字、欄位標籤也遮。
   * 和 SCOPE_INPUT_RECT 分開，census 和 QA 才量得出逐框 add 多遮了多少。
   */
  INPUT_RECT_LOCKED: 'SCOPE_INPUT_RECT_LOCKED',
} as const;

/** 通知卡片的整卡遮罩（kind 'notif' 的區域）。前端以 inkStatus 'OK' 的合成框交給 planMasks（12-17 接法）。 */
export type NotifCard = { id: string; rect: Rect };

/**
 * 被 v1 放掉的 explain 遮蔽（給量測探針和 gate；不影響遮罩）。public_contact（v1.2，使用者 12-17）：公司或店家的聯絡方式（免付費電話、公司線標籤旁的市話、
 * 角色 email）在區域外。手機、個人 email 不會是 public_contact。
 * v1.4（fail-closed）起不再產生 'outside_region'（區域外照規則遮），型別保留給讀舊結果的程式；'out_of_scope' 一定帶 outClass。
 */
/** v1.8a no_shape（使用者 12-19 形狀原則）：v1.7a.1 會遮，但不是通知卡片、不是輸入框內容，文字本身也沒有個資形狀（shape.ts）。 */
export type ScopeRelease = { boxId: string; reason: string; why: 'outside_region' | 'out_of_scope' | 'unmasked_field' | 'button_or_placeholder' | 'public_contact' | 'no_shape'; outClass?: ScopeOutClass };

/**
 * v1.4（PM 12-18 fail-closed）：'out_of_scope' 放行的正面 OUT 類別。plate = 表格裡有車輛欄頭的車牌欄；admin = 第三方後台頁；quote = 報價板；
 * product = 商品頁或商品卡片；people = 人名表格裡和人名同一列的金額。
 */
/** v1.7a：login = 登入頁（使用者 12-18：登入頁只遮輸入欄位）：表單外 finance／never 類的遮罩、驗證碼圖片和公告上的誤判、整框是欄位標籤的框。 */
export type ScopeOutClass = 'plate' | 'admin' | 'quote' | 'product' | 'people' | 'login';

/** v1.4：正面判定 OUT 的區域（整頁的判定 = 整個畫面；個資填寫頁沒有）。前端用 outRegionOf 判斷讀不出字框旁的金額。 */
/** v1.7a：login = 登入頁表單外框以外的四條帶狀區域（表單本身不在任何 OUT 區域裡）。 */
export type OutRegion = { kind: 'admin' | 'quote' | 'product_page' | 'people' | 'product_card' | 'login'; rect: Rect };

export type ScopeResult = {
  profile: typeof SCOPE_PROFILE;
  /**
   * 讀不出字的框要遮的區域（前端 scopeUnreadable 用）。v1.7a（使用者 12-18「圖片不用遮」）：只有欄位（輸入）、通知卡片，
   * 以及帶 maxUnreadableH（只收字大小的框）的 chat、conversation、profile 和個資填寫頁的 page；finance 不在這裡（只在 judgeRegions）。
   */
  regions: Region[];
  /** v1.7a：規則遮罩的保留和放行用的區域（= v1.6.1 的 regions，含 page、finance）。scopeFilterCandidates 用它，和 applyScopeV1 同一套判斷。 */
  judgeRegions: Region[];
  /** v1.7a：登入頁（使用者 12-18：只遮輸入欄位）。探針 loginPage。 */
  loginPage: boolean;
  /** v1.7a：登入頁上放行的 anywhere 類誤判的框（驗證碼圖片、公告上的本人的錢），排序。scopeFilterCandidates 用。 */
  loginReleaseIds: string[];
  /** v1.7a：登入頁上整框是欄位標籤的框（「身分證字號」「圖形驗證碼」），排序。web 的行片段投影到標籤框的候選由 scopeFilterCandidates 放行。 */
  loginLabelIds: string[];
  /** v1.7a.1 D-B1：本人帳戶頁（使用者 12-19：餘額查詢頁只遮帳號和餘額金額）。只在 true 時出現。scopeFilterCandidates 用。 */
  accountPage?: boolean;
  /**
   * v1.8a（使用者 12-19 形狀原則）：輸入框內容的框（登入頁的登入欄位值、個資填寫頁的欄位值和 FORM_*），排序。
   * scopeFilterCandidates、scopeShapeFilter 用；沒有這個欄位的舊結果當成空的（沒有形狀就放）。
   */
  inputBoxIds?: string[];
  /** v1.8a：對話窗格照 v1.7a.1 保留（PM 12-19 的開關，等使用者回覆；預設 false = 沒有形狀就放）。只在 true 時出現。 */
  chatStrict?: boolean;
  /** 要送進 planMasks 的規則候選（取代 classify() 的結果）：保留的 explain 遮蔽（span 照 explain；worker 送 planMasks 前仍 stripSpans）+ v1 新候選（沒有 span）。 */
  candidates: Candidate[];
  /** = kind 'notif' 的區域，整卡遮。 */
  notifCards: NotifCard[];
  /**
   * v1.8a 通知 P1：沒收成卡片的通知候選（3 張以上的浮動通知、沒有頁面證據的）。不畫、不加遮；裡面 v1.7a.1 已經遮的候選照遮
   * （scopeFilterCandidates、scopeShapeFilter 用；沒有這個欄位的舊結果當成空的）。只在非空時出現。
   */
  notifSoft?: Rect[];
  /**
   * v1.8a P0（PM 12-19，QA 第 31 頁：報稅表單輸入框裡的中文名字被放掉）：個資填寫頁（explain 的 isPiiForm，本人帳戶頁除外）。
   * 這種頁上整框的人名照 v1.7a.1 遮（scopeFilterCandidates 也用）。只在 true 時出現。
   */
  piiFormPage?: boolean;
  released: ScopeRelease[];
  /** 被選成某個欄位的值的框 → 欄位區域 id（scopeFilterCandidates 判斷 FORM_* 的歸屬用；fixtures 也比對它）。 */
  fieldValues: { boxId: string; regionId: string }[];
  /** v1.3 F：規則遮成人名的框（NAME_*、LABEL_ADJ_NAME），排序。scopeFilterCandidates 的公司線人名否決用。 */
  nameBoxIds: string[];
  /** v1.4（PM 12-18 裁定 (iii)）：正面判定 OUT 的區域；前端用 outRegionOf 判斷讀不出字框旁的金額要不要遮。 */
  outRegions: OutRegion[];
};
