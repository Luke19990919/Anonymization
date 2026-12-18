/**
 * v1 的理由分類（設計 §2，PM 2026-12-17 裁定第 1 點）。
 *
 * - anywhere：任何地方都遮（格式型個資 D2、信用卡號、密碼和驗證碼；以及標籤旁的值）。
 * - input：表單輸入框（FORM_*）。保留，除非落在 masked:false 的欄位（國籍、性別…）裡，或本身是按鈕字、placeholder。
 * - region：只在區域內保留。
 * - finance（v1.2）：只在金融或消費頁（'finance' 區域）保留：欄頭下的餘額欄、沒有標籤的大字金額、語意不明的金額。
 *   管理端表格裡第三方的餘額欄（員工餐卡、會員名冊）不算金融頁，放行（PM 12-17 Q1）。
 * - never：任何地方都放行（車牌、店家代碼：使用者說不在範圍內）。
 *
 * v1.2（使用者 12-17「自己的錢要遮，商品價格不遮」，PM 核准）：標籤旁的餘額、可用額度、帳戶卡片 → anywhere（點數、購物金、Steam 錢包也算，PM Q2）。
 * 電話、email 的 anywhere 類在 profile-v1.ts 另有一層：公司或店家的聯絡方式在區域外放行（contact.ts）。
 *
 * **不在表裡的理由一律當 anywhere**（fail-closed）：規則新增代碼時，測試會要求在這裡明確分類。
 *
 * 標籤旁的值（LABEL_ADJ_*、PASSWORD_LABEL_ADJ）設計稿原本是 region（「有標籤就一定在欄位區域裡」）。實作改成 anywhere：
 * classify 認得的標籤比 scope 的標籤判斷寬，region 的話，scope 沒認出的標籤旁的值會被放掉，等於範圍內的漏遮（部署規則要求 0）。
 * 代價只是範圍外、有標籤的值照 v8.2 遮。例外：PASSWORD_LABEL_ADJ 落在網址形狀的框（%E8 編碼的搜尋網址，QA 第 17 頁）當 region。
 */
export type ReasonClassV1 = 'anywhere' | 'input' | 'region' | 'finance' | 'never';

const ANYWHERE = [
  // D2 格式型個資
  'ID_TW_CHECKSUM', 'ID_TW_FORMAT', 'ID_TW_PARTIAL', 'ID_FOREIGN_FORMAT',
  'PHONE_MOBILE', 'PHONE_LANDLINE', 'PHONE_MASKED', 'PHONE_CHAR_CHAIN', 'SIGNATURE_PHONE',
  // PM 12-17（gate 第 1 輪）：分機的真值是電話（IN 3,725／OUT 10）；遮了一部分的證號、電話、帳號（IN 4,318／OUT 4,306）
  'PHONE_EXTENSION', 'ACCOUNT_MASKED',
  'EMAIL_PATTERN', 'WRAPPED_NUMBER',
  // PM 裁定 1：信用卡號、密碼、驗證碼、OTP
  'CARD_LUHN', 'CARD_FORMAT', 'CARD_MASKED', 'CARD_LAST4', 'PASSWORD_DOTS', 'CODE_CELLS', 'FREE_TEXT_SECRET',
  // 標籤旁的值（見檔頭）
  'LABEL_ADJ_ID', 'LABEL_ADJ_PHONE', 'LABEL_ADJ_EMAIL', 'LABEL_ADJ_ACCOUNT', 'LABEL_ADJ_CARD', 'LABEL_ADJ_NAME',
  'LABEL_ADJ_ADDRESS', 'LABEL_ADJ_BIRTHDAY', 'PASSWORD_LABEL_ADJ',
  // v8.2 Rl：同一框「角色或欄位詞＋分隔＋人名」（「負責人：王小明」）。和 LABEL_ADJ_NAME 一樣是標籤旁的值
  'NAME_ROLE_LABEL',
  // 通知內文：規則只在偵測到的通知卡片裡給這兩個理由，本身就是範圍內（核心 12-17：Nh(3)、Nu(4) 的卡片不在 notificationBoxIds 裡，靠區域會漏）
  'NOTIF_TEXT', 'NOTIF_REGION_TEXT',
  // v1.2 本人的錢（使用者 12-17，PM 核准）：標籤旁的餘額、可用額度；帳戶卡片（帳號、卡號在範圍內）
  'BALANCE_LABEL_INLINE', 'BALANCE_LABEL_ADJ', 'AVAILABLE_CREDIT', 'UNLABELED_ACCOUNT_CARD',
] as const;

const INPUT = ['FORM_PAGE_INPUT', 'FORM_KNOWN_INPUT_FIELD'] as const;

const REGION = [
  'NAME_PATTERN', 'NAME_EMBEDDED', 'NAME_LINE_START', 'NAME_SIGNATURE', 'NAME_BREADCRUMB',
  'ADDRESS_PATTERN', 'LABEL_ADJ_PII_OTHER',
  'ACCOUNT_PATTERN', 'ACCOUNT_LONG_DIGITS', 'ACCOUNT_SHAPE_NEAR_NAME', 'ACCOUNT_SHAPE',
  'ACCOUNT_NETWORK_ADDRESS', 'ACCOUNT_PERSON_ISSUED', 'RESIDENCE_UNIT', 'ROLE_ID_CODE',
  'FREE_TEXT_PII', 'UNKNOWN_REC_UNREADABLE',
] as const;

const FINANCE = ['BALANCE_COLUMN_HEADER', 'UNLABELED_HERO_AMOUNT', 'UNKNOWN_AMOUNT_DEFAULT_MASK'] as const;

const NEVER = ['PLATE_PATTERN'] as const;

const TABLE = new Map<string, ReasonClassV1>([
  ...ANYWHERE.map((r) => [r, 'anywhere'] as const),
  ...INPUT.map((r) => [r, 'input'] as const),
  ...REGION.map((r) => [r, 'region'] as const),
  ...FINANCE.map((r) => [r, 'finance'] as const),
  ...NEVER.map((r) => [r, 'never'] as const),
]);

/** 有明確分類的理由（測試用：REASON_CODES 的每個代碼都要在這裡）。 */
export const CLASSIFIED_REASONS_V1: ReadonlySet<string> = new Set(TABLE.keys());

/** 網址形狀：PASSWORD_LABEL_ADJ 在這種框裡當 region（QA 第 17 頁：%E8 編碼的搜尋網址被當成「密碼」標籤旁的值）。 */
const URL_LIKE_RE = /(?:^|\s)(?:https?:\/\/|www\.)|%[0-9A-Fa-f]{2}.*%[0-9A-Fa-f]{2}|[a-z0-9-]+\.(?:com|net|org|tw|io|co|gov|edu)(?:[/:?#]|$)/i;

/** 句中的格式型個資（FREE_TEXT_PII）：類別是電話、email、身分證、卡號時在哪裡都遮（使用者：格式化個資任何地方都要遮）；帳號照 region 類。 */
const FREE_TEXT_ANYWHERE: ReadonlySet<string> = new Set(['phone', 'email', 'id_number', 'card']);

export function reasonClassV1(reason: string, boxText?: string, category?: string): ReasonClassV1 {
  if (reason === 'FREE_TEXT_PII' && category !== undefined && FREE_TEXT_ANYWHERE.has(category)) return 'anywhere';
  const c = TABLE.get(reason) ?? 'anywhere';
  if (reason === 'PASSWORD_LABEL_ADJ' && boxText !== undefined && URL_LIKE_RE.test(boxText.normalize('NFKC'))) return 'region';
  return c;
}
