import { toLuma } from '@anon/privacy-core';
import { describe, expect, it } from 'vitest';
import { planDisplay } from '../src/shared/display';
import { analysisContext } from '../src/sender/sanitize';

// tesseract 的 word 合併（words.ts）已移除（ADR-013 §5）；以下是仍適用於 PP-OCR 路徑的 worker 上下文測試。

describe('toLuma (contracts v0.8, privacy-core)', () => {
  it('RGBA → one byte per pixel; worker uses the core version', () => {
    const rgba = new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255, 0, 255, 0, 255]);
    const l = toLuma(rgba, 4, 1, 'RGBA');
    expect(l).toHaveLength(4);
    expect(l[0]).toBe(255);
    expect(l[1]).toBe(0);
    expect(l[3]!).toBeGreaterThan(l[2]!); // 綠色比紅色亮
  });
});

describe('classify ctx.dpiScale (contracts v0.7)', () => {
  it('2x screen: classify gets dpr × s, the same value planMasks uses', () => {
    const plan = planDisplay({ width: 2880, height: 1800, dpr: 2, screenWidth: 1440 });
    if (!plan.ok) throw new Error('expected supported');
    expect(plan.dpiScale).toBeCloseTo(2 * Math.sqrt((1920 * 1080) / (2880 * 1800)), 6);
    const ctx = analysisContext(plan.analysisWidth, plan.analysisHeight, plan.dpiScale);
    expect(ctx.dpiScale).toBe(plan.dpiScale);
    expect(ctx.frameWidth).toBe(plan.analysisWidth);
    expect(ctx.frameHeight).toBe(plan.analysisHeight);
  });

  it('worker passes analysisContext to classify (no hard-coded ctx)', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../src/sender/analysis.worker.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/const pageCtx = analysisContext\(w, h, dpiScale\);/);
    // 逐框 ＋ 行片段（跨 det 框的號碼）＋ 讀不出字 ＋ 讀不出字旁的數字串，全部進 planMasks
    // 第八輪：規則候選來自 classify（旗標關閉）或同一份 explain 判定（旗標開啟，candidates.ts）；兩者都用 pageCtx
    expect(src).toMatch(/explain\(boxes, pageCtx\)/);
    expect(src).toMatch(/ruleCands = classify\(boxes, pageCtx\)/);
    // span 止血（PM 12-16，span-off.ts）：各來源先拿掉 span，送進 planMasks 前再拿一次
    // v1 範圍：行片段先照 scope 過濾（傳整個 applyScopeV1 結果，v1.3 的人名否決要 nameBoxIds）；沒有 scope 時全留
    expect(src).toMatch(/lineCandsScoped = lineCandidates\(boxes, pageCtx\)/);
    expect(src).toMatch(/lineScope = scope \? scopeFilterCandidates\(lineCandsScoped, boxes, scope\) : \{ kept: lineCandsScoped, released: \[\] \}/);
    expect(src).toMatch(/lineCandsRaw = lineScope\.kept/);
    // 讀不出字旁的數字串：digitNeighborScan（unreadableNeighborCandidates 加上金額／時間／日期的排除和自己的錢）
    expect(src).toMatch(/scan = digitNeighborScan\(boxes, /);
    // v1.8a：鄰接候選先過核心的 scopeShapeFilter（只留通知卡片、輸入框內容或有個資形狀的框）
    expect(src).toMatch(/const neighborCandsRaw = scope \? scopeShapeFilter\(scan\.cands, boxes, scope\)\.kept : scan\.cands;/);
    expect(src).toMatch(/const lineCands = stripSpans\(lineCandsRaw\)/);
    expect(src).toMatch(/const neighborCands = stripSpans\(neighborCandsRaw\)/);
    expect(src).toMatch(/extra = \[\.\.\.lineCands, \.\.\.unreadable, \.\.\.neighborCands, \.\.\.conservative\]/);
    expect(src).toMatch(/cands = stripSpans\(\[\.\.\.ruleCands, \.\.\.extra, \.\.\.semanticCands\]\)/);
    // contracts v0.8：luma 由 privacy-core 的 toLuma 產生（RGBA），本地版本已刪除
    expect(src).toMatch(/luma = toLuma\(pixels, w, h, 'RGBA'\)/);
    expect(src).toMatch(/planMasks\(boxes, cands, dpiScale, \{ width: w, height: h \}, \{ luma \}\)/);
  });
});
