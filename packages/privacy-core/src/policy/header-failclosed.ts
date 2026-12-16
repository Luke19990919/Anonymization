// 擁有者：AI 科學家（src/policy/）。
/**
 * 第八輪（PM 2026-12-16，QA mislabel 第 2 頁）：欄頭讀不出來時，那一欄形狀強的值照樣遮（header fail-closed）。
 *
 * 起因：換頁後第一幀 rec 預算不夠，欄頭「VIN」那一框沒有跑 rec（REC_BUDGET，整框遮），欄位推導失去線索，整欄 VIN 外露一幀。
 * 只靠欄頭語意才遮的值（VIN 欄、帳號欄、會員編號欄…）在欄頭讀錯或沒讀到的幀都會這樣。
 *
 * 位置：規則指紋（sha256-closure-v1，classify.ts 的 import 閉包）之外。classify.ts 不得 import 這個檔（model-binding 測試會擋），
 * 所以這一輪改了也不影響規則指紋與模型綁定。reason 也定義在這裡，不放 reasons.ts（reasons.ts 在閉包裡）。
 *
 * 執行順序：規則 → 語意模型 → 這一輪 → line、unreadable、幾何放行。規則 ∪ 模型：模型只會加遮，不會把規則的 mask 改成 keep；
 * 這一輪放在模型之後，是為了看到「最後的」keep 集合，不重複加遮已經被規則或模型遮掉的框。
 *
 * 條件（核心審查條件 H1'–H4）：
 *   H1'  欄頭位置上有一框「rec 讀不出來」或「rec 沒跑」（REC_BUDGET、REC_NO_SPLIT）。同一列（垂直中心差 ≤ 半個框高、框高比 ≤ 1.5）
 *        要有 ≥ minRow 個框（含這一框；沒跑 rec 的鄰居也算，第一幀可能整列欄頭都沒跑），其餘讀得出來的框都要像欄頭
 *        （字短：緊湊 ≤ 16 字、數字 < 3 個、沒有個資樣式、不是金額）。minRow = 3（H1'-3）或 2（H1'-2，2 欄的「項目｜值」表格）。
 *   H2   這一框下方 4 個框高內開始，有 ≥ 2 個對齊的格子（左緣、右緣或中心差 < 2 個字寬），格子之間的間距 ≤ 2.5 個框高。
 *   H3   只遮形狀強的值：格式型樣式（電話、email、證號、卡號、帳號樣式、密碼樣式）、VIN 那種英數混合的 run、≥ 6 個數字的帳號形狀。
 *        金額、日期、時間、百分比、版本、數量不算。欄要同質：由上往下，遇到第一格不符合就停（已遮的格子、讀不出來的格子跳過）。
 *   H4   獨立的一輪，只能 keep→mask：只回傳「加遮」的框，不改任何既有決定；讀不出來的框不回饋到 detectHeaderRows、headerCellFor、
 *        鍵值右鄰這些規則路徑（這一輪不呼叫 classify／explain）。
 * 列標籤（同一列左邊讀不出來）的版本不做：「圖示＋數字」太多。
 */
import type { TextBox } from '../types.js';
import { compact, detectPattern, parseAmount, vinRunValue } from './text.js';

/** 這一輪加遮的 reason（閉包外，同前端的 REC_UNREADABLE、line 的 reason）。 */
export const COL_HEADER_UNREADABLE = 'COL_HEADER_UNREADABLE' as const;

/** 每一框的 rec 狀態：read（讀出字、信心夠）、unreadable（讀了但讀不出來或信心低）、skipped（rec 沒跑：預算、找不到可切的欄）。 */
export type RecState = 'read' | 'unreadable' | 'skipped';

export interface HeaderFailClosedOptions {
  /** H1' 同一列至少幾個框（含讀不出來的那一框）：3（預設）或 2。 */
  minRow?: 2 | 3;
}

export interface HeaderFailClosedMask {
  boxId: string;
  reason: typeof COL_HEADER_UNREADABLE;
  /** 觸發的欄頭位置（讀不出來的那一框）。 */
  headerId: string;
}

const FMT_KINDS = new Set(['phone', 'email', 'id', 'card', 'account', 'password']);
const DATE_RE = /\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}|\d{1,2}月\d{1,2}日|\d{4}年/;
const TIME_RE = /\d{1,2}:\d{2}/;
const VERSION_RE = /^v?\d+(?:\.\d+){1,3}(?:[-+][\w.]+)?$/i;
const QUANTITY_RE = /\d\s?(?:件|個|箱|人|名|位|次|筆|項|天|小時|分鐘|秒|pcs|items?|units?|kg|g|ml|l|cm|mm|km|gb|mb|tb|%)$/i;

const digitsOf = (t: string): number => (t.match(/\d/g) ?? []).length;

/** H1' 其餘讀得出來的框要像欄頭。 */
function headerLike(b: TextBox): boolean {
  const c = compact(b.text);
  return c.length >= 1 && c.length <= 16 && digitsOf(c) < 3 && detectPattern(b.text) === undefined && parseAmount(b.text) === undefined;
}

/** H3 欄裡的佔位格子：跳過，不讓欄位中斷。 */
const PLACEHOLDER_CELL = /^(?:[—–\-－~～]+|n\/?a|無|空白|null|none|)$/i;

/** H3：形狀強的值。 */
export function strongValueShape(text: string): boolean {
  const t = text.normalize('NFKC').trim();
  if (t === '') return false;
  const p = detectPattern(t);
  if (p && (p.kind === 'phone' || p.kind === 'email' || p.kind === 'id' || p.kind === 'card')) return true;
  if (/%/.test(t) || DATE_RE.test(t) || TIME_RE.test(t) || VERSION_RE.test(t) || QUANTITY_RE.test(t)) return false;
  if (parseAmount(t) !== undefined) return false;
  if (p && FMT_KINDS.has(p.kind)) return true;
  // VIN 那種英數混合的 run（轉大寫，去掉 OCR 多切的空白）
  const run = t.replace(/\s/g, '');
  if (/^[A-Za-z0-9-]{6,20}$/.test(run) && /[A-Za-z]/.test(run) && digitsOf(run) >= 4 && (run.match(/[a-z]/g) ?? []).length <= 3 && vinRunValue(run.toUpperCase())) return true;
  // ≥ 6 個數字的帳號形狀（可有 ≤ 4 個字母的前綴、連字號或空白分段）
  return /^[A-Za-z]{0,4}[-\s]?\d[\d\s-]*\d$/.test(t) && digitsOf(t) >= 6;
}

const sameRow = (a: TextBox, b: TextBox): boolean =>
  Math.abs(a.rect.y + a.rect.h / 2 - (b.rect.y + b.rect.h / 2)) <= 0.5 * Math.max(a.rect.h, b.rect.h);
const similarHeight = (a: TextBox, b: TextBox): boolean => Math.max(a.rect.h, b.rect.h) <= 1.5 * Math.max(1, Math.min(a.rect.h, b.rect.h));

function aligned(h: TextBox, c: TextBox): boolean {
  const tol = 2 * Math.max(h.fontPx, c.fontPx, 1);
  const hl = h.rect.x; const hr = h.rect.x + h.rect.w; const cl = c.rect.x; const cr = c.rect.x + c.rect.w;
  return Math.abs(hl - cl) < tol || Math.abs(hr - cr) < tol || Math.abs((hl + hr) / 2 - (cl + cr) / 2) < tol;
}

/**
 * 欄頭讀不出來時的加遮（H1'–H4）。masked：規則 ∪ 模型之後已經遮的框（這一輪不重複加遮）。
 * 回傳加遮的框，依欄頭、由上往下；同一框只回一次。
 */
export function headerFailClosed(
  boxes: readonly TextBox[],
  recState: (b: TextBox) => RecState,
  masked: ReadonlySet<string>,
  opts: HeaderFailClosedOptions = {},
): HeaderFailClosedMask[] {
  const minRow = opts.minRow ?? 3;
  const out: HeaderFailClosedMask[] = [];
  const added = new Set<string>();
  for (const u of boxes) {
    if (recState(u) === 'read') continue;
    // H1'：同一列、框高相近的鄰居（含沒跑 rec 的）；讀得出來的都要像欄頭
    const row = boxes.filter((o) => o !== u && sameRow(u, o) && similarHeight(u, o));
    if (row.length + 1 < minRow) continue;
    if (!row.every((o) => recState(o) !== 'read' || headerLike(o))) continue;
    // H2：下方對齊的格子
    const below = boxes
      .filter((c) => c !== u && c.rect.y >= u.rect.y + u.rect.h - 2 && !sameRow(u, c) && aligned(u, c))
      .sort((p, q) => p.rect.y - q.rect.y);
    const col: TextBox[] = [];
    let prevBottom = u.rect.y + u.rect.h;
    for (const c of below) {
      const gap = c.rect.y - prevBottom;
      const lim = col.length === 0 ? 4 * u.rect.h : 2.5 * Math.max(c.rect.h, u.rect.h);
      if (gap > lim) break;
      if (col.some((o) => sameRow(o, c))) continue; // 同一列只取一格（最上面、最先對齊的）
      col.push(c);
      prevBottom = Math.max(prevBottom, c.rect.y + c.rect.h);
    }
    if (col.length < 2) continue;
    // H3：同質的強形狀值，遇到第一格不符合就停；佔位的格子（—、-、N/A、無、null、空白）跳過繼續
    // （核心 2026-12-16：和規則的 wSkip、整幀 fail-closed 的 (b2) 一致）
    for (const c of col) {
      if (masked.has(c.id) || recState(c) !== 'read') continue;
      if (PLACEHOLDER_CELL.test(c.text.normalize('NFKC').trim())) continue;
      if (!strongValueShape(c.text)) break;
      if (!added.has(c.id)) {
        added.add(c.id);
        out.push({ boxId: c.id, reason: COL_HEADER_UNREADABLE, headerId: u.id });
      }
    }
  }
  return out;
}
