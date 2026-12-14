/**
 * 合成資料集真值格式（Ground truth schema）。
 *
 * 只用合成假資料：所有姓名、身分證、帳號、卡號、電話、email、地址、金額都是隨機產生，
 * 不取自任何真實個人。email 只用 RFC 2606 保留網域（example.com / example.org / example.net）。
 *
 * TextBox 的形狀與 packages/privacy-core/src/types.ts 一致（contracts §2）。
 */

export type Rect = { x: number; y: number; w: number; h: number };
export type TextBox = { id: string; text: string; rect: Rect; confidence: number; fontPx: number };

/** 細分真值類型，評測依此分層報告。 */
export type TruthKind =
  // ---- 必須遮蔽（sensitive）----
  | 'id_number' // 台灣身分證／居留證號（含部分遮蔽的 A12****789）
  | 'phone' // 手機與市話
  | 'email'
  | 'account' // 銀行帳號、證券帳號、登入帳號（使用者代號）
  | 'card' // 信用卡號
  | 'password' // 密碼欄的值（含 ●●●● 圓點）
  | 'pii_value' // 姓名、地址、生日等個資欄位的值（展示頁或表單）
  | 'input_value' // 個資填寫頁上其他輸入欄位的值（如職業、年收入），因頁面預遮規則而必須遮蔽
  | 'balance_labeled' // 有餘額類標籤的餘額
  | 'balance_unlabeled' // 沒有標籤、需由上下文判斷的餘額
  | 'notification_text' // 通知卡片的寄件者、標題、內文
  // ---- 必須保留（keep）----
  | 'other_amount' // 一般金額：價格、手續費、委託價、交易金額……，不可遮
  | 'notification_meta' // 通知卡片中的 App 名稱與時間（非敏感，允許遮也允許不遮，見下方 optional）
  | 'label' // 欄位標籤
  | 'placeholder' // 輸入框提示文字（請輸入…）
  | 'text'; // 一般文字

export type Truth = {
  sensitive: boolean;
  kind: TruthKind;
  /**
   * true 表示這個 keep 方框被遮或不遮都可以，不計入誤遮率。
   * 例如通知卡片的 App 名稱與時間：需求只要求保留圖示。
   */
  optional?: boolean;
  /**
   * 如果敏感值和標籤在同一個 OCR 方框（例如「姓名：王小明」），標成 true。
   * 遮整個方框時，標籤也會一起被遮；評測會另外統計這種情況。
   */
  inline?: boolean;
  /**
   * true 表示這個方框只是某個值的一部分：捲動到畫面邊緣被切掉的半框、以省略號截斷的值、
   * 換行後被拆成兩行的值。kind 仍照完整值的類別。指引 v3.1：片段的字元數（不含空白）≤ 4、
   * 附近沒有標籤、而且本身沒有遮蔽殘留標記（•、*、X）時，評測視為 optional（由評測端判斷，生成器只要標 fragment）。
   */
  fragment?: boolean;
};

export type Scene = {
  id: string;
  /** 版型名稱，例如 bank_overview、broker_trade、pii_form。 */
  layout: string;
  /** dev 或 holdout */
  split: 'dev' | 'holdout';
  width: number;
  height: number;
  /** 傳給 classify 的 PageContext（網頁版：只有影格尺寸，沒有 AX）。 */
  ctx: { frameWidth: number; frameHeight: number; locale?: string };
  boxes: TextBox[];
  truth: Record<string, Truth>;
  /** App 圖示矩形：任何遮罩都不得覆蓋（評測：圖示保留率）。 */
  icons: Rect[];
  /** 真值：這一頁是不是個資填寫頁。 */
  isPiiForm: boolean;
};

export type Dataset = {
  schemaVersion: 1;
  generator: string;
  split: 'dev' | 'holdout';
  seed: number;
  createdNote: string;
  scenes: Scene[];
};
