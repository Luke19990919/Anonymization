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
import { classify, type Candidate, type TextBox } from '@anon/privacy-core';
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
 * 讀不出字的框左右相鄰（同一行片段）的可讀框：緊貼那一側的數字串視為號碼的一部分，一併遮蔽（fail-closed）。
 */
export function unreadableNeighborCandidates(boxes: readonly TextBox[]): Candidate[] {
  const out: Candidate[] = [];
  for (const g of lineGroups(boxes)) {
    g.forEach((b, i) => {
      if (!isUnreadable(b)) return;
      const push = (n: TextBox | undefined, side: 'tail' | 'head') => {
        if (!n || isUnreadable(n)) return;
        const m = side === 'tail' ? TAIL_RUN.exec(n.text) : HEAD_RUN.exec(n.text);
        if (!m || m[0].trim() === '') return;
        const start = side === 'tail' ? m.index : 0;
        const end = start + m[0].length;
        const c: Candidate = { boxId: n.id, category: 'unknown_sensitive', reason: REC_UNREADABLE, confidence: 1 };
        if (start > 0 || end < n.text.length) c.span = { start, end };
        out.push(c);
      };
      push(g[i - 1], 'tail');
      push(g[i + 1], 'head');
    });
  }
  return out;
}
