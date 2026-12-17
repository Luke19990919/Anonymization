/**
 * 量測建置的遮罩診斷（usability 過度遮蔽，PM 12-16）：替每個遮罩帶出理由代碼和來源細節，讓 AI 科學家定位到規則。
 * 只在 VITE_PERF_PROBE=1 時呼叫（analysis.worker.ts），正式建置不會打包。
 *
 * 不輸出任何文字內容：每個框只有幾何、信心、字元類別的「計數」和行片段的統計（核心 12-16 要求）。
 *
 * 來源標記（src）：
 * - rule:<理由>        逐框 classify 的候選
 * - line:<理由>        行片段投影（lines.ts）；span 為真表示只遮一段，否則整框
 * - REC_NO_SPLIT／REC_BUDGET／REC_EMPTY／REC_LOW_CONF   讀不出來的原因（unreadable.ts 的整框遮）
 * - REC_NEIGHBOR       讀不出字的框旁邊的數字串（unreadableNeighborCandidates）
 * - SEMANTIC_MODEL_MASK／UNKNOWN_SEMANTIC_FAILCLOSED／unk  語意模型、fail-closed、逐框 <unk>
 */
import { refineToInk, resolveInkSourceRegion, type Candidate, type FrameSize, type MaskRect, type TextBox } from '@anon/privacy-core';
import { lineGroups } from './lines';
import { isUnreadable } from './unreadable';

export type ProbeGroups = {
  rule: readonly Candidate[];
  line: readonly Candidate[];
  unreadable: readonly Candidate[];
  neighbor: readonly Candidate[];
  semantic: readonly Candidate[];
  unkIds?: ReadonlySet<string>;
  /** 帶 span 的候選實際的結果（spanOutcomes）：'SPAN' 只遮一段，否則是 planMasks 退回整框的原因 */
  spanOutcome?: ReadonlyMap<string, readonly string[]>;
  /** 幾何放行 G2b 的 CTC 軟證據 P_ub（只記讀不出字的框） */
  nonBlankP?: ReadonlyMap<string, number>;
};

export type ProbeBoxInfo = {
  id: string;
  src: string[];
  span: boolean;
  w: number;
  h: number;
  ar: number;
  fontPx: number;
  conf: number;
  len: number;
  digit: number;
  latin: number;
  cjk: number;
  sym: number;
  /**
   * 所在行片段（lines.ts 的 lineGroups）：框數、和左右鄰框的間距 ÷ fontPx、左右鄰框的字元類別（不含文字），
   * nearAlnum：同一片段裡最近的「讀得出來、含數字或英文」的框的距離 ÷ fontPx（沒有是 null）。不在多框片段裡是 null。
   */
  line: {
    n: number;
    gapLeft: number | null;
    gapRight: number | null;
    left: Neighbor | null;
    right: Neighbor | null;
    nearAlnum: number | null;
  } | null;
  /**
   * 只有讀不出來的框才有（核心 12-16，OTP 單格排除條件的誤傷評估）：同一列（垂直重疊 ≥ 半個框高）大小相近
   * （w、h 都在 ±30%）的框，含自己。n 框數；pitch 相鄰中心距中位數 ÷ fontPx；pitchCv 中心距變異係數；sizeCv 面積變異係數。
   * n = 1 時 pitch、pitchCv 為 null。
   */
  rowPeers?: { n: number; pitch: number | null; pitchCv: number | null; sizeCv: number };
  /**
   * 這個框上帶 span 的候選，planMasks 實際怎麼處理（PM 12-16：每個退回整框的遮罩都要看得出原因）：
   * 'SPAN' = 只遮一段；NO_CHAR_GEOMETRY／SPAN_NOT_COVERED／INVALID_SPAN／INVALID_CHAR_GEOMETRY／NO_INK_EVIDENCE／
   * INK_UNRESOLVED／NO_BACKGROUND_GAP = 退回整框的原因；'FULL_RANGE' = span 擴到整個框（例如只有一段的 chars）。沒有 span 候選就沒有這個欄位。
   */
  spanOutcome?: string[];
  /** 讀不出字的框：CTC 軟證據 P_ub = max_t (1 − p_blank(t))（G2b 的 τ 校準，核心 12-16） */
  pUb?: number;
};

type Neighbor = { readable: boolean; len: number; digit: number; latin: number; cjk: number; sym: number };

export type ProbeMaskInfo = { reasons: string[]; boxes: ProbeBoxInfo[] };

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};
const cv = (a: number[]) => {
  const m = a.reduce((x, y) => x + y, 0) / a.length;
  if (!m) return 0;
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length) / m;
};
const neighbor = (b: TextBox | undefined): Neighbor | null => (b ? { readable: !isUnreadable(b), ...charClasses(b.text) } : null);

/** 同一列、大小相近的框（含自己），依 x 排序。 */
function rowPeers(b: TextBox, boxes: readonly TextBox[]): NonNullable<ProbeBoxInfo['rowPeers']> {
  const near = (x: number, y: number) => Math.abs(x - y) <= 0.3 * Math.max(x, y);
  const peers = boxes
    .filter((o) => {
      const overlap = Math.min(b.rect.y + b.rect.h, o.rect.y + o.rect.h) - Math.max(b.rect.y, o.rect.y);
      return overlap >= 0.5 * Math.min(b.rect.h, o.rect.h) && near(o.rect.w, b.rect.w) && near(o.rect.h, b.rect.h);
    })
    .sort((x, y) => x.rect.x - y.rect.x);
  const f = Math.max(1, b.fontPx ?? b.rect.h);
  const c = peers.map((o) => o.rect.x + o.rect.w / 2);
  const d = c.slice(1).map((x, i) => x - c[i]!);
  return {
    n: peers.length,
    pitch: d.length ? r3(median(d) / f) : null,
    pitchCv: d.length ? r3(cv(d)) : null,
    sizeCv: r3(cv(peers.map((o) => o.rect.w * o.rect.h))),
  };
}

export function charClasses(text: string): { len: number; digit: number; latin: number; cjk: number; sym: number } {
  let digit = 0;
  let latin = 0;
  let cjk = 0;
  let sym = 0;
  let len = 0;
  for (const ch of text) {
    if (/\s/u.test(ch)) continue;
    len++;
    if (/[0-9０-９]/u.test(ch)) digit++;
    else if (/[A-Za-zＡ-Ｚａ-ｚ]/u.test(ch)) latin++;
    else if (/\p{Script=Han}/u.test(ch)) cjk++;
    else sym++;
  }
  return { len, digit, latin, cjk, sym };
}

/**
 * 帶 span 的候選，照 planMasks 的同一套判斷（resolveInkSourceRegion、未校正的框先 refineToInk）重算一次，記下結果。
 * 只用於量測建置的探針；不影響遮罩本身。
 */
export function spanOutcomes(boxes: readonly TextBox[], cands: readonly Candidate[], luma: Uint8Array, frame: FrameSize): Map<string, string[]> {
  const byId = new Map(boxes.map((b) => [b.id, b]));
  // 和 planMasks 相同：整幀的框都當鄰框（contracts v0.11 草案，被釘住的上下邊停在行間谷底）
  const neighbors = boxes.map((b) => b.rect);
  const refined = new Map<string, ReturnType<typeof refineToInk> | { rect: TextBox['rect']; status: TextBox['inkStatus'] }>();
  const out = new Map<string, Set<string>>();
  for (const c of cands) {
    if (!c.span) continue;
    const b = byId.get(c.boxId);
    if (!b) continue;
    let r = refined.get(b.id);
    if (!r) refined.set(b.id, (r = b.inkStatus === undefined ? refineToInk(b.rect, luma, frame, { neighbors }) : { rect: b.rect, status: b.inkStatus }));
    const reg = resolveInkSourceRegion(b, r, c.span, { luma }, frame);
    const v = reg.mode === 'span' ? 'SPAN' : (reg.fallback ?? 'FULL_RANGE');
    let set = out.get(b.id);
    if (!set) out.set(b.id, (set = new Set()));
    set.add(v);
  }
  return new Map([...out].map(([k, v]) => [k, [...v].sort()]));
}

/** 每個遮罩：涵蓋的框的理由代碼（排序、去重）與逐框特徵。 */
export function maskProbe(masks: readonly MaskRect[], boxes: readonly TextBox[], g: ProbeGroups, why: ReadonlyMap<string, string>): ProbeMaskInfo[] {
  const src = new Map<string, Set<string>>();
  const spans = new Set<string>();
  const add = (id: string, s: string) => {
    let set = src.get(id);
    if (!set) src.set(id, (set = new Set()));
    set.add(s);
  };
  for (const c of g.rule) add(c.boxId, `rule:${c.reason}`);
  for (const c of g.line) {
    add(c.boxId, `line:${c.reason}`);
    if (c.span) spans.add(c.boxId);
  }
  for (const c of g.unreadable) add(c.boxId, why.get(c.boxId) ?? 'REC_UNREADABLE');
  for (const c of g.neighbor) add(c.boxId, 'REC_NEIGHBOR');
  for (const c of g.semantic) add(c.boxId, g.unkIds?.has(c.boxId) ? 'unk' : c.reason);

  // 行片段：每個框所在的片段大小、和左右鄰框的間距（÷ fontPx）
  const line = new Map<string, ProbeBoxInfo['line']>();
  for (const grp of lineGroups(boxes)) {
    if (grp.length < 2) continue;
    const sorted = [...grp].sort((a, b) => a.rect.x - b.rect.x);
    sorted.forEach((b, i) => {
      const f = Math.max(1, b.fontPx ?? b.rect.h);
      const l = sorted[i - 1];
      const r = sorted[i + 1];
      const dist = (o: TextBox) => Math.max(0, o.rect.x > b.rect.x ? o.rect.x - (b.rect.x + b.rect.w) : b.rect.x - (o.rect.x + o.rect.w)) / f;
      const alnum = sorted.filter((o) => o !== b && !isUnreadable(o) && /[0-9０-９A-Za-zＡ-Ｚａ-ｚ]/u.test(o.text)).map(dist);
      line.set(b.id, {
        n: grp.length,
        gapLeft: l ? r3((b.rect.x - (l.rect.x + l.rect.w)) / f) : null,
        gapRight: r ? r3((r.rect.x - (b.rect.x + b.rect.w)) / f) : null,
        left: neighbor(l),
        right: neighbor(r),
        nearAlnum: alnum.length ? r3(Math.min(...alnum)) : null,
      });
    });
  }

  const byId = new Map(boxes.map((b) => [b.id, b]));
  // contracts v0.10：一群重疊的框會拆成好幾塊遮罩，每一塊都帶整群的 sourceBoxIds，所以同一個框會出現在好幾塊的 boxes 裡。
  // 下游（harness、分析腳本）要數「框數」時，請依 boxes[].id 去重；這裡照遮罩逐塊輸出，不去重（核心 12-16）。
  // 每個框只算一次（rowPeers 是 O(n)，重算會讓量測建置的 analysisMs 灌高約 8 倍，核心 12-16），各塊共用同一個物件；
  // postMessage 的 structured clone 保留共用參考，所以傳輸也只有一份。
  const srcOf = new Map<string, string[]>();
  const sortedSrc = (id: string): string[] => {
    let s = srcOf.get(id);
    if (!s) srcOf.set(id, (s = [...(src.get(id) ?? [])].sort()));
    return s;
  };
  const infoOf = new Map<string, ProbeBoxInfo | null>();
  const boxInfo = (id: string): ProbeBoxInfo | null => {
    if (infoOf.has(id)) return infoOf.get(id)!;
    const b = byId.get(id);
    const info: ProbeBoxInfo | null = b
      ? {
          id,
          src: sortedSrc(id),
          span: spans.has(id),
          w: Math.round(b.rect.w),
          h: Math.round(b.rect.h),
          ar: r3(b.rect.w / Math.max(1, b.rect.h)),
          fontPx: r3(b.fontPx ?? b.rect.h),
          conf: r3(b.confidence),
          ...charClasses(b.text),
          line: line.get(id) ?? null,
          ...(isUnreadable(b) ? { rowPeers: rowPeers(b, boxes) } : {}),
          ...(g.spanOutcome?.has(id) ? { spanOutcome: [...g.spanOutcome.get(id)!] } : {}),
          ...(isUnreadable(b) && g.nonBlankP?.has(id) ? { pUb: r3(g.nonBlankP.get(id)!) } : {}),
        }
      : null;
    infoOf.set(id, info);
    return info;
  };
  return masks.map((m) => {
    const reasons = new Set<string>();
    const info: ProbeBoxInfo[] = [];
    for (const id of m.sourceBoxIds) {
      for (const x of sortedSrc(id)) reasons.add(x.replace(/^(rule|line):/, ''));
      const bi = boxInfo(id);
      if (bi) info.push(bi);
    }
    return { reasons: [...reasons].sort(), boxes: info };
  });
}
