// 第八輪效能優化的差分測試（§O）：優化後的函式和第七輪的原始寫法（逐字複製在下面）在隨機輸入上逐一相同。
// 整頁的逐位元組比對（tune、val、dev、eval 共 28 集、17,800 頁）在 AI 科學家的 golden 工具裡做，結果寫在 §O。
import { describe, expect, it } from 'vitest';
import { __perfInternals } from '../src/policy/classify.js';
import * as LEX from '../src/policy/lexicon.js';
import { explain } from '../src/policy/classify.js';
import { __normCacheActive, compact, findTerm, hasTerm, lower, withNormCache } from '../src/policy/text.js';
import { HEAVY, rng } from './helpers.js';

// ---- 第七輪的原始寫法（8611e75，逐字複製，只改函式名稱） ----
function refLower(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/[：﹕]/g, ':');
}
function refCompact(s: string): string {
  return refLower(s).replace(/[\s:*＊()（）\[\]【】.,，、·•\-_/|>＞<]/g, '');
}
const REF_ASCII_RE = /^[\x00-\x7f]+$/;
const refTermReCache = new Map<string, RegExp>();
function refHasTerm(text: string, term: string): boolean {
  if (REF_ASCII_RE.test(term)) {
    let re = refTermReCache.get(term);
    if (!re) {
      const body = [...term].map((c) => c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('[\\s_-]*');
      re = new RegExp(`(?<![a-z])${body}(?![a-z])`);
      refTermReCache.set(term, re);
    }
    return re.test(refLower(text));
  }
  return refCompact(text).includes(term);
}
function refFindTerm(text: string, terms: readonly string[]): string | undefined {
  for (const t of terms) if (refHasTerm(text, t)) return t;
  return undefined;
}
type R = { x: number; y: number; w: number; h: number };
type B = { r: R };
const xOverlap = (a: R, b: R) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
const refAbove = (all: B[], o: B, limit: number) =>
  all.filter((c) => c !== o && c.r.y + c.r.h <= o.r.y + 2 && xOverlap(c.r, o.r) > Math.min(8, 0.3 * Math.min(c.r.w, o.r.w))).sort((p, q) => q.r.y - p.r.y).slice(0, limit);
/** 逐一比對是不是同一個物件（相同座標的不同框也要分得出順序，所以不能用 toEqual）。 */
function same(got: Iterable<B>, ref: B[]): void {
  const g = [...got];
  expect(g.length).toBe(ref.length);
  g.forEach((b, i) => expect(b).toBe(ref[i]));
}
const refBelow = (all: B[], o: B, limit: number) =>
  all.filter((q) => q !== o && q.r.y >= o.r.y + o.r.h - 2 && xOverlap(q.r, o.r) > Math.min(8, 0.3 * Math.min(q.r.w, o.r.w))).sort((p, q) => p.r.y - q.r.y).slice(0, limit);

// ---- 隨機輸入 ----
const TERM_LISTS: string[][] = Object.values(LEX).flatMap((v) => {
  if (!Array.isArray(v)) return [];
  if (v.every((t) => typeof t === 'string')) return [v as string[]];
  // PII_LABELS 這種 [field, terms][]
  return v.filter((e) => Array.isArray(e) && Array.isArray(e[1])).map((e) => (e as unknown as readonly [unknown, string[]])[1]);
});
const ALL_TERMS = [...new Set(TERM_LISTS.flat())];
const NOISE = ['', ' ', '\t', '：', '﹕', ':', '-', '_', '.', '*', '＊', '（', '）', '(', '【', '】', '·', '•', '|', '>', '＞', '<', '/', '，', '、', 'Ａ', 'ｂ', '１', '２', '０', 'é', 'Ç', '😀', '​', 'x', 'Q', '9', '王', '號', '碼', '帳', '戶'];
function randomText(r: () => number): string {
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)] as T;
  const parts: string[] = [];
  const n = 1 + Math.floor(r() * 5);
  for (let i = 0; i < n; i++) {
    if (r() < 0.5) {
      // 詞彙本身，加上大小寫、全形、插入空白或連字號的變化
      let t = pick(ALL_TERMS);
      if (r() < 0.3) t = t.toUpperCase();
      if (r() < 0.2) t = [...t].map((c) => (c >= '!' && c <= '~' ? String.fromCharCode(c.charCodeAt(0) + 0xfee0) : c)).join('');
      if (r() < 0.2) t = [...t].join(pick([' ', '-', '_', '']));
      parts.push(t);
    } else parts.push(Array.from({ length: 1 + Math.floor(r() * 4) }, () => pick(NOISE)).join(''));
  }
  return parts.join(pick(['', ' ', '：', ':', ' - ']));
}

describe('第八輪效能：lower、compact、hasTerm、findTerm 和第七輪相同', () => {
  const randomPass = (): number => {
    const r = rng(20261216);
    let hits = 0;
    for (let k = 0; k < 4000; k++) {
      const t = randomText(r);
      expect(lower(t)).toBe(refLower(t));
      expect(compact(t)).toBe(refCompact(t));
      for (const terms of TERM_LISTS) {
        const a = findTerm(t, terms);
        expect(a).toBe(refFindTerm(t, terms));
        if (a !== undefined) hits++;
      }
      const term = ALL_TERMS[k % ALL_TERMS.length] as string;
      expect(hasTerm(t, term)).toBe(refHasTerm(t, term));
    }
    return hits;
  };
  // 這兩個是正確性的等價測試，不是計時測試（超時說明見 helpers.ts 的 HEAVY）
  it('隨機文字 × 所有詞彙表（快取範圍外）', HEAVY, () => {
    expect(randomPass()).toBeGreaterThan(1000); // 確認測試真的有命中
  });
  it('隨機文字 × 所有詞彙表（withNormCache 裡跑兩遍，第二遍全部走快取）', HEAVY, () => {
    withNormCache(() => {
      const a = randomPass();
      expect(randomPass()).toBe(a);
    });
  });
  it('快取範圍：withNormCache 裡面結果照舊（含重複輸入）；離開後（含例外、巢狀）不留任何快取', () => {
    expect(__normCacheActive()).toBe(false);
    withNormCache(() => {
      expect(__normCacheActive()).toBe(true);
      for (let k = 0; k < 3000; k++) {
        const t = `Ｔｅｓｔ：${k % 700}＊ 帳號`;
        expect(lower(t)).toBe(refLower(t));
        expect(compact(t)).toBe(refCompact(t));
        for (const terms of TERM_LISTS) expect(findTerm(t, terms)).toBe(refFindTerm(t, terms));
      }
      withNormCache(() => expect(__normCacheActive()).toBe(true));
      expect(__normCacheActive()).toBe(true); // 巢狀的內層結束不會丟掉外層的快取
    });
    expect(__normCacheActive()).toBe(false);
    expect(() => withNormCache<void>(() => { throw new Error('x'); })).toThrow('x');
    expect(__normCacheActive()).toBe(false);
    expect(withNormCache(() => 42)).toBe(42);
    // @ts-expect-error 非同步的 fn 在型別上不允許（快取只能活在同步的呼叫裡）
    void (() => withNormCache(async () => 1));
    // explain()（classify() 經由它）結束後不留 OCR 原文
    explain([{ id: 'a', text: '帳號：wang_yt', rect: { x: 0, y: 0, w: 120, h: 20 }, fontPx: 16, confidence: 0.99 }], { frameWidth: 400, frameHeight: 300, dpiScale: 1 } as never);
    expect(__normCacheActive()).toBe(false);
  });
  it('空字串的詞和空文字', () => {
    expect(hasTerm('abc', '')).toBe(refHasTerm('abc', ''));
    expect(findTerm('', ['', 'a'])).toBe(refFindTerm('', ['', 'a']));
    expect(findTerm('', ALL_TERMS)).toBe(refFindTerm('', ALL_TERMS));
  });
});

describe('第八輪效能：欄位索引 colAboveOf／colBelowOf 和 filter＋stable sort＋slice 相同', () => {
  const { colAboveOf, colBelowOf } = __perfInternals as unknown as {
    colAboveOf: (all: B[], o: B, n: number) => Iterable<B>; colBelowOf: (all: B[], o: B, n: number) => Iterable<B>;
  };
  const layout = (r: () => number, n: number, odd: boolean): B[] =>
    Array.from({ length: n }, () => {
      // y 落在粗格點上，製造很多同 y 的框（測 stable sort 的順序）；也有完全相同的框、寬或高是 0 的框
      const y = Math.floor(r() * 40) * (r() < 0.5 ? 22 : 30) + (r() < 0.2 ? 0.25 : 0);
      const x = Math.floor(r() * 12) * 150 + (r() < 0.3 ? Math.floor(r() * 9) - 4 : 0);
      const w = r() < 0.05 ? 0 : 20 + Math.floor(r() * 200);
      const h = r() < 0.05 ? 0 : odd && r() < 0.05 ? -3 : 14 + Math.floor(r() * 16);
      return { r: { x, y, w, h } };
    });
  it('隨機版面（含同 y、相同框、寬高為 0）', () => {
    const r = rng(8611);
    for (let p = 0; p < 60; p++) {
      const all = layout(r, 20 + Math.floor(r() * 300), false);
      if (p % 7 === 0) all.push({ ...all[0]!, r: { ...all[0]!.r } }, all[1]!); // 相同的框、同一個物件出現兩次
      for (const o of all) for (const lim of [1, 20, 40, 80]) {
        same(colAboveOf(all, o, lim), refAbove(all, o, lim));
        same(colBelowOf(all, o, lim), refBelow(all, o, lim));
      }
    }
  });
  it('框高為負或座標不是有限數：退回原本的寫法', () => {
    const r = rng(8711);
    for (let p = 0; p < 20; p++) {
      const all = layout(r, 50 + Math.floor(r() * 100), true);
      if (p % 2) all.push({ r: { x: NaN, y: 10, w: 30, h: 20 } }, { r: { x: 10, y: Infinity, w: 30, h: 20 } });
      for (const o of all) for (const lim of [20, 40]) {
        same(colAboveOf(all, o, lim), refAbove(all, o, lim));
        same(colBelowOf(all, o, lim), refBelow(all, o, lim));
      }
    }
  });
  it('呼叫端提早 break：產生的前幾個和原本相同', () => {
    const r = rng(9101);
    const all = layout(r, 400, false);
    for (const o of all.slice(0, 50)) {
      const got: B[] = [];
      for (const c of colAboveOf(all, o, 40)) { got.push(c); if (got.length === 3) break; }
      same(got, refAbove(all, o, 40).slice(0, 3));
    }
  });
});
