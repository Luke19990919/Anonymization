/**
 * 跨 det 框的行片段分類（PM 補充 5）：det 可能把同一串號碼拆成兩個框（「手機 0912」｜「345 678」），
 * 核心 classify 只看單一框的文字，前段會被認出，後段單獨看不出是號碼 → 後段外露。
 *
 * 作法（只會多遮，不會少遮）：
 * 1. 同一行、彼此相鄰（垂直重疊 ≥ 半個字高、水平間距 ≤ LINE_GAP_RATIO·字高）的 det 框串成一個行片段。
 * 2. 行片段的文字 = 各框文字以空白串接、也以無空白串接（兩種都分類、取聯集），交給核心 classify。
 * 3. 行片段上的候選投影回它涵蓋到的每個 det 框：涵蓋整框 → 整框候選；部分涵蓋 → 該框的局部 span
 *    （planMasks 再依該框的段落幾何決定；沒有幾何就整框遮）。沒有 span 的候選 → 行片段內每個框整框遮。
 * 4. 呼叫端把投影結果與「逐框 classify」的結果合併，planMasks 會合併重疊的遮罩。
 * 讀不出字的框（空字串或信心低）不串進文字：它們本來就由 unreadable.ts 整框遮蔽。
 * 但號碼可能一半在讀得出的框、一半在讀不出的框（「手機 091」｜??）→ 讀得出那一側緊貼的數字串也要遮
 * （unreadableNeighborCandidates）。
 */
import { CURRENCY_PATTERN, classify, type Candidate, type TextBox } from '@anon/privacy-core';
import { REC_UNREADABLE, isUnreadable } from './unreadable';

type PageContext = Parameters<typeof classify>[1];

export const LINE_GAP_RATIO = 1.5;

/**
 * H0'（PM 2026-12-16 裁定，unreadable-geometric-release.md §7）：行片段對這些 reason 停止投影。
 * **預設關閉**：要等 (1) AI 科學家在 tune 的 OCR 版本確認「只靠 line 遮住的敏感框 = 0」、(2) split E2E（含小字版）0 px，才打開。
 * 逐框 classify 不受影響。打開方式：VITE_LINE_SKIP=1 建置（量測用），定案後改成常數。
 */
export const LINE_SKIP_REASONS: ReadonlySet<string> = new Set(['ADDRESS_PATTERN', 'BALANCE_LABEL_INLINE', 'RESIDENCE_UNIT', 'NAME_PATTERN', 'LABEL_ADJ_NAME']);
export const LINE_SKIP_ENABLED = import.meta.env.VITE_LINE_SKIP === '1';

/** 把框（含讀不出字的框）串成行片段（只回傳 ≥ 2 個框的片段），每個片段內依 x 排序。 */
export function lineGroups(boxes: readonly TextBox[]): TextBox[][] {
  const live = [...boxes].sort((a, b) => a.rect.x - b.rect.x);
  const used = new Set<TextBox>();
  const groups: TextBox[][] = [];
  for (const seed of live) {
    if (used.has(seed)) continue;
    const g = [seed];
    used.add(seed);
    let last = seed;
    for (const b of live) {
      if (used.has(b) || b.rect.x < last.rect.x) continue;
      const h = Math.max(last.rect.h, b.rect.h);
      const overlap = Math.min(last.rect.y + last.rect.h, b.rect.y + b.rect.h) - Math.max(last.rect.y, b.rect.y);
      const gap = b.rect.x - (last.rect.x + last.rect.w);
      if (overlap >= 0.5 * Math.min(last.rect.h, b.rect.h) && gap <= LINE_GAP_RATIO * h) {
        g.push(b);
        used.add(b);
        last = b;
      }
    }
    if (g.length > 1) groups.push(g);
  }
  return groups;
}

/** 行片段分類後投影回 det 框的候選（不含逐框 classify 的結果）。 */
export function lineCandidates(boxes: readonly TextBox[], ctx: PageContext): Candidate[] {
  const out: Candidate[] = [];
  lineGroups(boxes).forEach((all, gi) => {
    const g = all.filter((b) => !isUnreadable(b));
    if (g.length < 2) return;
    const x0 = Math.min(...g.map((b) => b.rect.x));
    const y0 = Math.min(...g.map((b) => b.rect.y));
    const x1 = Math.max(...g.map((b) => b.rect.x + b.rect.w));
    const y1 = Math.max(...g.map((b) => b.rect.y + b.rect.h));
    // det 框有外擴，框距看不出字與字之間有沒有空白 → 兩種串法都分類、取聯集（「0912」｜「-345-678」要串成無空白才認得出）
    for (const sep of [' ', '']) {
      let text = '';
      const ranges: { box: TextBox; start: number; end: number }[] = [];
      for (const b of g) {
        if (ranges.length) text += sep;
        ranges.push({ box: b, start: text.length, end: text.length + b.text.length });
        text += b.text;
      }
      const line: TextBox = {
        id: `line:${gi}`,
        text,
        rect: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 },
        confidence: Math.min(...g.map((b) => b.confidence)),
        fontPx: Math.max(...g.map((b) => b.fontPx)),
      };
      for (const c of classify([line], ctx)) {
        if (LINE_SKIP_ENABLED && LINE_SKIP_REASONS.has(c.reason)) continue;
        const s = c.span?.start ?? 0;
        const e = c.span?.end ?? text.length;
        for (const r of ranges) {
          const ls = Math.max(s, r.start) - r.start;
          const le = Math.min(e, r.end) - r.start;
          if (le <= ls) continue;
          const p: Candidate = { boxId: r.box.id, category: c.category, reason: c.reason, confidence: c.confidence };
          if (ls > 0 || le < r.box.text.length) p.span = { start: ls, end: le };
          out.push(p);
        }
      }
    }
  });
  return out;
}

/** 數字串（含號碼常見的 + - 空白 括號），貼著框的尾端／開頭。 */
const TAIL_RUN = /[+\-\s()0-9０-９]*[0-9０-９][+\-\s()0-9０-９]*$/u;
const HEAD_RUN = /^[+\-\s()0-9０-９]*[0-9０-９][+\-\s()0-9０-９]*/u;

/**
 * v1 數字片段例外的排除（PM 2026-12-17；核心 v1-scope，向量 test-vectors/scope/v1-regions.json 的 digitNeighbor）：
 * 緊貼的數字串如果是**標了幣別或 % 的金額**、**時鐘時間**（時 ≤ 23、分 ≤ 59，可帶上午／下午／AM／PM）或**日期**
 * （YYYY[/-.]MM[/-.]DD、年 19xx／20xx；或斜線 MM/DD），就不是號碼的一部分。連字號 MM-DD、點 MM.DD、裸數字都**不**排除（fail-safe）。
 * 幣別記號用 privacy-core 的 CURRENCY_PATTERN（和規則 text.ts 的 CUR 同字面值，核心測試看守）。
 */
const AMOUNT_TAIL = new RegExp(`${CURRENCY_PATTERN}\\s?[-−+]?[0-9０-９][0-9０-９,.]*\\s*$`, 'iu');
const AMOUNT_HEAD = new RegExp(`^\\s*[-−+]?[0-9０-９][0-9０-９,.]*\\s?(?:元|円|圓|萬|億|ntd|twd|usd|jpy|eur)`, 'iu');
/** 百分比（折扣 -75%）：不是錢，和時間、日期一樣一律排除（核心向量 N3；PM 12-18 (iii) 只管金額）。只認開頭（尾端從來沒有比對 %）。 */
const PERCENT_HEAD = /^\s*[-−+]?[0-9０-９][0-9０-９,.]*\s?(?:%|％)/u;
const TIME = '(?:(?:上午|下午|am|pm)\\s?)?(?:[01]?\\d|2[0-3])[:：][0-5]\\d(?:[:：][0-5]\\d)?(?:\\s?(?:am|pm))?';
const DATE = '(?:(?:19|20)\\d{2}[\\/\\-.](?:0?[1-9]|1[0-2])[\\/\\-.](?:0?[1-9]|[12]\\d|3[01])|(?:0?[1-9]|1[0-2])\\/(?:0?[1-9]|[12]\\d|3[01]))';
const TD_TAIL = new RegExp(`(?:^|[^0-9])(?:${TIME}|${DATE})\\s*$`, 'iu');
const TD_HEAD = new RegExp(`^\\s*(?:${TIME}|${DATE})(?![0-9])`, 'iu');

/** 緊貼的數字串是標了幣別的金額。 */
export function amountNumber(text: string, side: 'tail' | 'head'): boolean {
  return side === 'tail' ? AMOUNT_TAIL.test(text) : AMOUNT_HEAD.test(text);
}

/** 緊貼的數字串是百分比（只認開頭）。 */
export function percentNumber(text: string, side: 'tail' | 'head'): boolean {
  return side === 'head' && PERCENT_HEAD.test(text);
}

/** 緊貼的數字串是時鐘時間或日期。 */
export function timeDateNumber(text: string, side: 'tail' | 'head'): boolean {
  const t = text.normalize('NFKC');
  return side === 'tail' ? TD_TAIL.test(t) : TD_HEAD.test(t);
}

/** 緊貼讀不出字框那一側的數字串是不是「不是個資的數字」（金額、百分比、時間、日期；不看 OUT 判定）。side：數字在可讀框的尾端（tail）或開頭（head）。 */
export function nonPiiNumber(text: string, side: 'tail' | 'head'): boolean {
  return amountNumber(text, side) || percentNumber(text, side) || timeDateNumber(text, side);
}

/**
 * 鄰接金額的排除（PM 2026-12-18 裁定 (iii)，**fail-closed**）：讀不出字框旁的金額，只有**正面判定是 OUT** 的才排除（不加鄰接候選、
 * 不留讀不出字框）；判定不了就照遮。時間、日期照舊一律排除（使用者定案的 OUT，PM 12-18 裁定 2）。
 * - positiveOut(金額框)：核心正面判定是 OUT 的區域或頁面（商品卡片、商品頁、報價板、第三方後台）。v1 退路 (i)：scope.released 帶 outClass 的框。
 * - isLabel：自己的錢的標籤（核心 isOwnMoneyLabel）。即使在 OUT 裡，金額框本身、同一個行片段，或金額框／讀不出字框**正上方**
 *   （x 有重疊、上方框的下緣到這個框的上緣 ≤ 1.5 × 這個框高）有這種標籤，就照遮（IN 優先）。
 * 判定都由呼叫端傳入（核心定義），這裡只做幾何。
 */
export type AmountContext = { positiveOut: (box: TextBox) => boolean; isLabel: (text: string) => boolean };
/** 沒有任何正面 OUT 判定：金額一律照遮（= 原本的止血版 (a)）。digitNeighborScan 的預設值。 */
export const FAIL_CLOSED_AMOUNTS: AmountContext = Object.freeze({ positiveOut: () => false, isLabel: () => false });
export const OWN_MONEY_ABOVE_GAP_H = 1.5;

/** 正上方的框：x 重疊 > 0，上方框的下緣在 a 的上緣之上 0 – 1.5·h(a)（允許 2 px 的重疊誤差）。 */
function directlyAbove(b: TextBox, a: TextBox): boolean {
  const xo = Math.min(a.rect.x + a.rect.w, b.rect.x + b.rect.w) - Math.max(a.rect.x, b.rect.x);
  const gap = a.rect.y - (b.rect.y + b.rect.h);
  return xo > 0 && gap >= -2 && gap <= OWN_MONEY_ABOVE_GAP_H * a.rect.h;
}

function ownLabelNear(amountBox: TextBox, unreadableBox: TextBox, group: readonly TextBox[], boxes: readonly TextBox[], isLabel: (text: string) => boolean): boolean {
  const label = (x: TextBox) => !isUnreadable(x) && isLabel(x.text);
  if (label(amountBox) || group.some((x) => x !== amountBox && label(x))) return true;
  return boxes.some((x) => x !== amountBox && x !== unreadableBox && label(x) && (directlyAbove(x, amountBox) || directlyAbove(x, unreadableBox)));
}

/**
 * 鄰接候選（unreadableNeighborCandidates）也套用上面的排除（PM 2026-12-17 裁定 1）：金額、時間、日期旁有讀不出字的框時，
 * 不再遮那個可讀框（span 止血下原本是整框遮）。使用者的 v1 決定：時間、日期、金額都不在範圍內，部署規則允許範圍外的 mask→keep。
 * 號碼形、裸數字串照樣遮。和核心向量 digitNeighbor 的 neighborMasked 一致。
 */
export const NEIGHBOR_EXCLUDE_NON_PII = true;

export type DigitNeighborScan = {
  /** 讀不出字框左右緊貼的數字串候選（同 v8.2；NEIGHBOR_EXCLUDE_NON_PII 時排除金額、時間、日期）。 */
  cands: Candidate[];
  /** v1：旁邊有號碼形數字串（已排除金額、時間、日期）的讀不出字框——在區域外也照樣整框遮。 */
  keptUnreadable: Set<string>;
};

/**
 * 讀不出字的框左右相鄰（同一行片段）的可讀框：緊貼那一側的數字串視為號碼的一部分，一併遮蔽（fail-closed）。
 * 同一次掃描也算出 v1 數字片段例外（keptUnreadable），worker 只掃一次 lineGroups。
 */
export function digitNeighborScan(boxes: readonly TextBox[], amounts: AmountContext = FAIL_CLOSED_AMOUNTS): DigitNeighborScan {
  const cands: Candidate[] = [];
  const keptUnreadable = new Set<string>();
  for (const g of lineGroups(boxes)) {
    g.forEach((b, i) => {
      if (!isUnreadable(b)) return;
      const visit = (n: TextBox | undefined, side: 'tail' | 'head') => {
        if (!n || isUnreadable(n)) return;
        const m = side === 'tail' ? TAIL_RUN.exec(n.text) : HEAD_RUN.exec(n.text);
        if (!m || m[0].trim() === '') return;
        // 金額的排除遇到自己的錢就取消（(b)）；時間、日期照舊排除
        const nonPii = timeDateNumber(n.text, side) || percentNumber(n.text, side) || (amountNumber(n.text, side) && amounts.positiveOut(n) && !ownLabelNear(n, b, g, boxes, amounts.isLabel));
        if (!nonPii) keptUnreadable.add(b.id);
        if (nonPii && NEIGHBOR_EXCLUDE_NON_PII) return;
        const start = side === 'tail' ? m.index : 0;
        const end = start + m[0].length;
        const c: Candidate = { boxId: n.id, category: 'unknown_sensitive', reason: REC_UNREADABLE, confidence: 1 };
        if (start > 0 || end < n.text.length) c.span = { start, end };
        cands.push(c);
      };
      visit(g[i - 1], 'tail');
      visit(g[i + 1], 'head');
    });
  }
  return { cands, keptUnreadable };
}

/** 讀不出字框旁的數字串候選（v8.2 介面；worker 改用 digitNeighborScan）。 */
export function unreadableNeighborCandidates(boxes: readonly TextBox[]): Candidate[] {
  return digitNeighborScan(boxes).cands;
}
