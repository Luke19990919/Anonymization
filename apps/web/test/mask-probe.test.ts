import { describe, expect, it } from 'vitest';
import type { Candidate, MaskRect, TextBox } from '@anon/privacy-core';
import { charClasses, maskProbe } from '../src/sender/mask-probe';

const box = (id: string, x: number, text: string, confidence = 0.95): TextBox => ({ id, text, rect: { x, y: 10, w: 40, h: 18 }, confidence, fontPx: 12 });
const cand = (boxId: string, reason: string, span?: { start: number; end: number }): Candidate => ({ boxId, category: 'unknown_sensitive', reason, confidence: 1, ...(span ? { span } : {}) });
const mask = (ids: string[]): MaskRect => ({ rect: { x: 0, y: 0, w: 10, h: 10 }, sourceBoxIds: ids }) as unknown as MaskRect;

describe('mask-probe（usability 診斷，量測建置）', () => {
  it('charClasses 只算數量', () => {
    expect(charClasses('王小明 0912-345 abc')).toEqual({ len: 14, digit: 7, latin: 3, cjk: 3, sym: 1 });
    expect(charClasses('')).toEqual({ len: 0, digit: 0, latin: 0, cjk: 0, sym: 0 });
  });

  it('每個遮罩帶出理由代碼和來源；讀不出來的原因、鄰接、行片段 span 分得出來；不含文字', () => {
    const boxes = [box('a', 0, '電話'), box('b', 45, '0912'), box('c', 90, '', 0), box('d', 135, '345678'), box('e', 400, 'Library')];
    const why = new Map([['c', 'REC_BUDGET']]);
    const info = maskProbe(
      [mask(['a', 'b']), mask(['c']), mask(['d']), mask(['e'])],
      boxes,
      {
        rule: [cand('a', 'PHONE_LABELED')],
        line: [cand('b', 'PHONE_LABELED', { start: 0, end: 4 })],
        unreadable: [cand('c', 'UNKNOWN_REC_UNREADABLE')],
        neighbor: [cand('d', 'UNKNOWN_REC_UNREADABLE', { start: 0, end: 6 })],
        semantic: [cand('e', 'UNKNOWN_SEMANTIC_FAILCLOSED')],
      },
      why,
    );
    expect(info.map((m) => m.reasons)).toEqual([['PHONE_LABELED'], ['REC_BUDGET'], ['REC_NEIGHBOR'], ['UNKNOWN_SEMANTIC_FAILCLOSED']]);
    expect(info[0]!.boxes.map((b) => [b.id, b.src, b.span])).toEqual([
      ['a', ['rule:PHONE_LABELED'], false],
      ['b', ['line:PHONE_LABELED'], true],
    ]);
    // 行片段：a、b、c、d 間距 5 px ÷ fontPx 12；e 太遠不在同一片段
    expect(info[0]!.boxes[1]!.line).toEqual({
      n: 4,
      gapLeft: 0.417,
      gapRight: 0.417,
      left: { readable: true, len: 2, digit: 0, latin: 0, cjk: 2, sym: 0 },
      right: { readable: false, len: 0, digit: 0, latin: 0, cjk: 0, sym: 0 },
      nearAlnum: 4.167, // d（345678）：b 右緣 85 → d 左緣 135 = 50 px ÷ 12
    });
    // 讀不出來的 c：同列大小相近的框 a、b、c、d、e（等距 45 px，e 在 400）
    expect(info[1]!.boxes[0]!.rowPeers).toMatchObject({ n: 5, sizeCv: 0 });
    expect(info[0]!.boxes[0]!.rowPeers).toBeUndefined();
    expect(info[3]!.boxes[0]!.line).toBeNull();
    expect(info[0]!.boxes[1]).toMatchObject({ w: 40, h: 18, ar: 2.222, fontPx: 12, conf: 0.95, len: 4, digit: 4 });
    // 不得輸出任何文字內容
    const json = JSON.stringify(info);
    for (const t of ['電話', '0912', '345678', 'Library']) expect(json).not.toContain(t);
  });

  it('v0.10：好幾塊遮罩帶同一群框時，每個框只算一次、各塊共用同一個物件，內容和單獨算的一樣', () => {
    const boxes = [box('a', 0, '電話'), box('b', 45, '0912'), box('c', 90, '', 0)];
    const groups = { rule: [cand('a', 'PHONE_LABELED')], line: [], unreadable: [cand('c', 'UNKNOWN_REC_UNREADABLE')], neighbor: [], semantic: [] };
    const why = new Map([['c', 'REC_UNREADABLE']]);
    // 聯集合併把一群框拆成三塊，每一塊都帶整群的 sourceBoxIds
    const split = maskProbe([mask(['a', 'b', 'c']), mask(['a', 'b', 'c']), mask(['a', 'b', 'c'])], boxes, groups, why);
    for (let k = 0; k < 3; k++) expect(split[1]!.boxes[k]).toBe(split[0]!.boxes[k]);
    expect(split[2]!.boxes[2]).toBe(split[0]!.boxes[2]);
    // 內容和「一塊遮罩只帶一個框」時算出來的一樣（快取不改變任何欄位）
    const single = maskProbe([mask(['a']), mask(['b']), mask(['c'])], boxes, groups, why);
    expect(split[0]!.boxes).toEqual(single.map((m) => m.boxes[0]));
    expect(split.map((m) => m.reasons)).toEqual([0, 1, 2].map(() => [...new Set(single.flatMap((m) => m.reasons))].sort()));
  });

  it('rowPeers：等距的圖示列 pitchCv 為 0；n = 1 時 pitch 為 null', () => {
    const icons = [0, 1, 2, 3].map((i) => box(`i${i}`, 100 + i * 44, '', 0));
    const lone = box('z', 0, '', 0);
    lone.rect.y = 300;
    const info = maskProbe([mask(['i1']), mask(['z'])], [...icons, lone], { rule: [], line: [], unreadable: [], neighbor: [], semantic: [] }, new Map());
    expect(info[0]!.boxes[0]!.rowPeers).toEqual({ n: 4, pitch: 3.667, pitchCv: 0, sizeCv: 0 });
    expect(info[1]!.boxes[0]!.rowPeers).toEqual({ n: 1, pitch: null, pitchCv: null, sizeCv: 0 });
  });

  it('只在量測建置呼叫（worker 的呼叫被 VITE_PERF_PROBE 常數包住）', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../src/sender/analysis.worker.ts', import.meta.url), 'utf8');
    const i = src.indexOf('probeInfo = maskProbe(');
    expect(i).toBeGreaterThan(0);
    expect(src.slice(Math.max(0, i - 300), i)).toMatch(/if \(import\.meta\.env\.VITE_PERF_PROBE === '1'\) \{/);
  });
});

describe('probeMs（PM 12-16：QA 用 analysisMs − probeMs 對照正式建置）', () => {
  it('計時涵蓋 maskOrigins、spanOutcome（span 止血期間是 SPAN_OFF）、maskProbe，在 worker 回傳結果之前，只在量測建置；兩種 perf 紀錄都帶出', async () => {
    const { readFileSync } = await import('node:fs');
    const w = readFileSync(new URL('../src/sender/analysis.worker.ts', import.meta.url), 'utf8');
    const block = w.slice(w.indexOf("if (import.meta.env.VITE_PERF_PROBE === '1') {\n      const tp = performance.now();"), w.indexOf('probeMs = performance.now() - tp;'));
    expect(block).toMatch(/origins = maskOrigins\(/);
    expect(block).toMatch(/const spanOutcome = spanOffOutcome\(spanOff\);/);
    expect(block).toMatch(/probeInfo = maskProbe\(/);
    expect(w).toMatch(/\.\.\.\(import\.meta\.env\.VITE_PERF_PROBE === '1' && probeMs !== undefined \? \{ probeMs: Math\.round\(probeMs \* 10\) \/ 10 \} : \{\}\)/);
    const p = readFileSync(new URL('../src/sender/pipeline.ts', import.meta.url), 'utf8');
    expect(p.match(/\.\.\.\(result\.probeMs !== undefined \? \{ probeMs: result\.probeMs \} : \{\}\)/g)).toHaveLength(2);
  });
});

describe('spanOutcomes（PM 12-16：退回整框的原因）', () => {
  // 白底黑字的合成灰階：每個字一塊 6 px 寬的墨，字距 1 px（網址那種緊密字距）
  const W = 400;
  const H = 40;
  const lumaWith = (x0: number, n: number, pitch: number, inkW: number) => {
    const l = new Uint8Array(W * H).fill(250);
    for (let i = 0; i < n; i++) for (let y = 12; y < 28; y++) for (let x = x0 + i * pitch; x < x0 + i * pitch + inkW; x++) l[y * W + x] = 20;
    return l;
  };
  const cand = (boxId: string, start: number, end: number) => ({ boxId, category: 'personal_info' as const, reason: 'URL_PII', confidence: 1, span: { start, end } });

  it('沒有字元幾何（rec 只給整框）→ NO_CHAR_GEOMETRY', async () => {
    const { spanOutcomes } = await import('../src/sender/mask-probe');
    const box = { id: 'u', text: 'example.com/user/48213907', rect: { x: 10, y: 10, w: 175, h: 20 }, confidence: 0.95, fontPx: 13.33 };
    const out = spanOutcomes([box], [cand('u', 17, 25)], lumaWith(10, 25, 7, 6), { width: W, height: H });
    expect(out.get('u')).toEqual(['NO_CHAR_GEOMETRY']);
  });

  it('有逐段幾何、段間有真正的空白 → SPAN；沒有 span 的候選不記錄', async () => {
    const { spanOutcomes } = await import('../src/sender/mask-probe');
    // 兩段：「user」（4 字）和「48213907」（8 字），中間 12 px 空白
    const l = new Uint8Array(W * H).fill(250);
    const ink = (x0: number, x1: number) => { for (let y = 12; y < 28; y++) for (let x = x0; x < x1; x++) l[y * W + x] = 20; };
    ink(10, 38);
    ink(50, 106);
    const box = {
      id: 's', text: 'user 48213907', rect: { x: 10, y: 10, w: 96, h: 20 }, confidence: 0.95, fontPx: 13.33,
      chars: [{ start: 0, end: 4, rect: { x: 10, y: 10, w: 28, h: 20 } }, { start: 5, end: 13, rect: { x: 50, y: 10, w: 56, h: 20 } }],
    };
    const out = spanOutcomes([box], [cand('s', 5, 13), { boxId: 's', category: 'personal_info' as const, reason: 'X', confidence: 1 }], l, { width: W, height: H });
    expect(out.get('s')).toEqual(['SPAN']);
  });
});

describe('NOTEXT 子模式（PM 12-17：真實畫面量測只送幾何）', () => {
  it('只在量測建置成立；探針沒有文字、信心、逐段欄、理由和特徵；遮罩來源只有 notif／other；例外不印內容', async () => {
    const { readFileSync } = await import('node:fs');
    const w = readFileSync(new URL('../src/sender/analysis.worker.ts', import.meta.url), 'utf8');
    expect(w).toContain("const NOTEXT = import.meta.env.VITE_PERF_PROBE === '1' && import.meta.env.VITE_PERF_NOTEXT === '1';");
    // probeBoxRow：第 5 欄 ''、第 7 欄 -1、第 8 欄 null（核心 12-17：改 probeBoxRow 時不要漏掉這個分支）
    expect(w).toContain("NOTEXT ? [b.rect.x, b.rect.y, b.rect.w, b.rect.h, '', b.fontPx, -1, null] :");
    expect(w).toContain("if (import.meta.env.VITE_PERF_PROBE === '1' && !NOTEXT) probeSegs.set(");
    expect(w).toContain("if (import.meta.env.VITE_PERF_PROBE === '1' && !NOTEXT && isUnreadable(tb))");
    expect(w).toContain('if (!NOTEXT) probeInfo = maskProbe(');
    expect(w).toContain('if (NOTEXT) origins = notifOrigins(masks, cands);');
    expect(w).toContain('NOTEXT ? [] : (probeInfo?.[i]?.reasons ?? []), NOTEXT ? [] : (probeInfo?.[i]?.boxes ?? [])');
    // console：例外一律經過 probeErr；其他參數只有固定標籤或代碼
    const errs = w.match(/console\.(?:error|warn|log|info|debug)\([^\n]*/g) ?? [];
    expect(errs.length).toBe(5);
    for (const l of errs) expect(l).toMatch(/probeErr\(|e\.code\);$/);
    expect(w).toContain("NOTEXT ? '' : detail");
    const p = readFileSync(new URL('../src/sender/pipeline.ts', import.meta.url), 'utf8');
    expect(p).toContain("__anonProbeMode = import.meta.env.VITE_PERF_NOTEXT === '1' ? 'PERF_NOTEXT' : 'full';");
    expect(readFileSync(new URL('../scripts/check-dist-probe.mjs', import.meta.url), 'utf8')).toContain("'PERF_NOTEXT'");
  });
});
