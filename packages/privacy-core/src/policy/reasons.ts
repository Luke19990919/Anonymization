// 擁有者：AI 科學家（src/policy/）。
/**
 * 穩定的理由代碼。每個 Candidate.reason 必須取自這裡；遙測只記錄代碼，不記錄文字內容。
 * 以 UNKNOWN_ 開頭的代碼表示「已預設遮蔽，但語意尚未確定」（見 isUnresolved）。
 */
export const REASON_CODES = {
  // 身分證
  ID_TW_CHECKSUM: 'ID_TW_CHECKSUM', // 台灣身分證／新式居留證，檢查碼正確
  ID_TW_FORMAT: 'ID_TW_FORMAT', // 格式相符但檢查碼不符（可能是 OCR 誤讀），保守遮蔽
  ID_TW_PARTIAL: 'ID_TW_PARTIAL', // 部分遮蔽的身分證（A12****789）
  ID_FOREIGN_FORMAT: 'ID_FOREIGN_FORMAT', // ADR-014：外國身分號碼（SSN／ITIN 123-45-6789，含 •••-••-6789）
  // 電話
  PHONE_MOBILE: 'PHONE_MOBILE',
  PHONE_LANDLINE: 'PHONE_LANDLINE',
  PHONE_MASKED: 'PHONE_MASKED',
  // email
  EMAIL_PATTERN: 'EMAIL_PATTERN',
  // 卡號
  CARD_LUHN: 'CARD_LUHN',
  CARD_FORMAT: 'CARD_FORMAT', // 4-4-4-4 分組但 Luhn 不符（OCR 誤讀），保守遮蔽
  CARD_MASKED: 'CARD_MASKED',
  // 帳號
  ACCOUNT_PATTERN: 'ACCOUNT_PATTERN', // 連字號分組的長數字
  ACCOUNT_LONG_DIGITS: 'ACCOUNT_LONG_DIGITS', // 10–16 位連續數字，無反證標籤
  ACCOUNT_MASKED: 'ACCOUNT_MASKED', // ****1234
  ACCOUNT_SHAPE_NEAR_NAME: 'ACCOUNT_SHAPE_NEAR_NAME', // 第四輪 Bn：1–3 字母＋4–5 碼的獨立代號，同一張卡片或同一列裡有人名（§K）
  RESIDENCE_UNIT: 'RESIDENCE_UNIT', // 第七輪 R／Rn（指引 v3.4 第 1 條）：社區住戶的棟樓戶別（B-12F-3、A棟12F-3；標籤旁、同框、同欄、明確形狀，或弱形狀＋人名）
  ACCOUNT_SHAPE: 'ACCOUNT_SHAPE', // 形狀像證件或帳號的獨立字串（1–3 個英文字母接 6–9 位數字），不看標籤（ADR-014 補充 B 第 2 點）
  // 第五輪（指引 v3.2，ADR-014 §8、§10）
  PHONE_EXTENSION: 'PHONE_EXTENSION', // X：分機（「分機 6918」「ext. 2231」、分機欄或分機標籤旁的「#537」「6918」、人名卡片裡的「#537」）
  CARD_LAST4: 'CARD_LAST4', // L：完整呈現的卡號末四碼（「Visa 0953」、付款方式欄或標籤旁的「0953」）
  ACCOUNT_NETWORK_ADDRESS: 'ACCOUNT_NETWORK_ADDRESS', // V：IP 位址（IPv4、IPv6，含私有網段）與 MAC 位址
  ACCOUNT_PERSON_ISSUED: 'ACCOUNT_PERSON_ISSUED', // N：發給個人的編號（停車證、門禁卡、餐卡、識別證、工作許可函號）
  // 標籤旁的值
  LABEL_ADJ_ID: 'LABEL_ADJ_ID',
  LABEL_ADJ_PHONE: 'LABEL_ADJ_PHONE',
  LABEL_ADJ_EMAIL: 'LABEL_ADJ_EMAIL',
  LABEL_ADJ_ACCOUNT: 'LABEL_ADJ_ACCOUNT',
  LABEL_ADJ_CARD: 'LABEL_ADJ_CARD',
  LABEL_ADJ_NAME: 'LABEL_ADJ_NAME',
  LABEL_ADJ_ADDRESS: 'LABEL_ADJ_ADDRESS',
  LABEL_ADJ_BIRTHDAY: 'LABEL_ADJ_BIRTHDAY',
  LABEL_ADJ_PII_OTHER: 'LABEL_ADJ_PII_OTHER',
  // 密碼
  PASSWORD_LABEL_ADJ: 'PASSWORD_LABEL_ADJ',
  PASSWORD_DOTS: 'PASSWORD_DOTS',
  // 個資填寫頁預遮
  FORM_PAGE_INPUT: 'FORM_PAGE_INPUT',
  FORM_KNOWN_INPUT_FIELD: 'FORM_KNOWN_INPUT_FIELD',
  // 金額
  BALANCE_LABEL_INLINE: 'BALANCE_LABEL_INLINE', // 同一方框內「可用餘額 12,345」
  BALANCE_LABEL_ADJ: 'BALANCE_LABEL_ADJ', // 鄰近標籤
  BALANCE_COLUMN_HEADER: 'BALANCE_COLUMN_HEADER', // 表格欄標題是餘額類
  AVAILABLE_CREDIT: 'AVAILABLE_CREDIT', // ADR-006：可用額度、剩餘額度、Available credit（標籤在同框、鄰近或欄標題）
  UNLABELED_ACCOUNT_CARD: 'UNLABELED_ACCOUNT_CARD', // 無標籤，但位於帳戶卡片／帳戶上下文
  UNLABELED_HERO_AMOUNT: 'UNLABELED_HERO_AMOUNT', // 無標籤，金融頁上的大字主金額
  UNKNOWN_AMOUNT_DEFAULT_MASK: 'UNKNOWN_AMOUNT_DEFAULT_MASK', // 語意不明，預設遮蔽
  UNKNOWN_REC_UNREADABLE: 'UNKNOWN_REC_UNREADABLE', // det 有框但 rec 讀不出來（空字串或信心 < 門檻），預設整框遮蔽
  // 通知
  NOTIF_TEXT: 'NOTIF_TEXT', // 通知卡片內的寄件者／標題／內文
  NOTIF_REGION_TEXT: 'NOTIF_REGION_TEXT', // 由 ctx.notificationRegions 提供的通知區
  // 啟發式
  ADDRESS_PATTERN: 'ADDRESS_PATTERN', // 台灣地址樣式（縣市＋區＋路街）
  PLATE_PATTERN: 'PLATE_PATTERN', // ADR-014：車牌（ABC-1234、2150-PX）
  CODE_CELLS: 'CODE_CELLS', // 驗證碼／備用碼的逐格數字（一格一碼、或 4-4 分組的備用碼清單）
  NAME_PATTERN: 'NAME_PATTERN', // 單獨的人名方框（常見姓氏＋1–3 字，或英文「名 姓」）
  NAME_SIGNATURE: 'NAME_SIGNATURE', // v8.1.1：email 簽名區塊（分隔線或結尾敬語下一行）的人名
  SIGNATURE_PHONE: 'SIGNATURE_PHONE', // v8.1.1：簽名區塊裡電話規則沒認出的電話行（OCR 雜訊）
  NAME_BREADCRUMB: 'NAME_BREADCRUMB', // v8.1.1：麵包屑「客戶 > 名字」裡的人名（同一框時整框遮）
  PHONE_CHAR_CHAIN: 'PHONE_CHAR_CHAIN', // v8.1.1：直排或橫排、一字一框的電話號碼（「(」「+」開頭，只收電話字元）
  NAME_LINE_START: 'NAME_LINE_START', // v8.1.1：清單或段落行首的完整中文人名，後面的敘述是只有人會發生的事（受傷、請假、值班…）
  ROLE_ID_CODE: 'ROLE_ID_CODE', // v8.1.1：角色或證件詞後面的個人短編號（停車證 P-0342、倉管 #257）
  NAME_ROLE_LABEL: 'NAME_ROLE_LABEL', // v8.2：「角色｜名字」「角色：名字」同一框（「櫃台｜林俊豪」「師傅：周妤翰」），整框遮
  NAME_EMBEDDED: 'NAME_EMBEDDED', // 句子中的人名（轉帳給 X、X 回覆了你）
  FREE_TEXT_SECRET: 'FREE_TEXT_SECRET', // 句子中的密碼／驗證碼
  WRAPPED_NUMBER: 'WRAPPED_NUMBER', // 換行拆成兩行的號碼：相鄰兩行接起來才符合格式（ADR-014 補充 B，R7）
  // 一般個資樣式出現在自由文字中
  FREE_TEXT_PII: 'FREE_TEXT_PII',
} as const;

export type ReasonCode = (typeof REASON_CODES)[keyof typeof REASON_CODES];

/** 保留（不遮）判定的理由代碼，只出現在 explain() 的結果中，不會成為 Candidate。 */
export const KEEP_REASONS = {
  OTHER_AMOUNT_LABEL_INLINE: 'OTHER_AMOUNT_LABEL_INLINE',
  OTHER_AMOUNT_LABEL_ADJ: 'OTHER_AMOUNT_LABEL_ADJ',
  OTHER_AMOUNT_COLUMN_HEADER: 'OTHER_AMOUNT_COLUMN_HEADER',
  OTHER_AMOUNT_PRICE_CONTEXT: 'OTHER_AMOUNT_PRICE_CONTEXT',
  NON_SENSITIVE_NUMBER_LABEL: 'NON_SENSITIVE_NUMBER_LABEL', // 訂單編號、發票號碼等（只作用在非格式型的數字；見 classify 第 2 步的 fail-closed 說明）
  TOLL_FREE_NUMBER: 'TOLL_FREE_NUMBER', // 0800／080x 免付費客服專線（標註指引：不算個人電話）
  HS_CODE_LABEL: 'HS_CODE_LABEL', // 第六輪 T：標籤或欄頭明說是 HS／稅則號、值是帶點的稅則號形狀、樣式只命中帳號（指引 v3.3 第 9 條）
  QUANTITY_NOT_AMOUNT: 'QUANTITY_NOT_AMOUNT', // 股數、數量欄
  OTHER_AMOUNT_PAGE_COMMERCE: 'OTHER_AMOUNT_PAGE_COMMERCE', // 整頁是購物／報價情境
  OTHER_AMOUNT_NONBALANCE_LABEL: 'OTHER_AMOUNT_NONBALANCE_LABEL', // 鍵值版面，左側標籤不是餘額類
  OTHER_AMOUNT_FREE_TEXT: 'OTHER_AMOUNT_FREE_TEXT', // 句子中的金額，沒有餘額類詞彙
  OTHER_AMOUNT_SIGNED_LIST: 'OTHER_AMOUNT_SIGNED_LIST', // 列表中帶正負號的交易金額
  NOTIF_META: 'NOTIF_META', // 通知的 App 名稱與時間
  NO_RULE: 'NO_RULE',
} as const;

export type KeepReason = (typeof KEEP_REASONS)[keyof typeof KEEP_REASONS];

/** 已預設遮蔽，但語意仍未確定；依 architecture §6，期限內仍無法確定時應拒絕該影格。 */
export function isUnresolved(reason: string): boolean {
  return reason.startsWith('UNKNOWN_');
}
