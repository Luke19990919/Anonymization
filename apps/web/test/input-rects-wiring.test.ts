/**
 * v1.8b inputRects 接線（設計 §5.1；PM 12-19）：worker 把同一份輸入框外框交給核心的 applyScopeV1 opts。
 * 靜態檢查：兩個呼叫點用同一份 scopeOpts；'off' 不傳 opts、不偵測（和 v1.8a 位元相同）；只傳幾何。
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '..');
const src = readFileSync(join(ROOT, 'src/sender/analysis.worker.ts'), 'utf8');
const code = src.split('\n').filter((l) => !l.trimStart().startsWith('//') && !l.trimStart().startsWith('*'));

describe('v1.8b: inputRects reach applyScopeV1 (design §5.1)', () => {
  it('both applyScopeV1 call sites pass the same scopeOpts, and there is no third call', () => {
    const calls = code.filter((l) => /\bapplyScopeV1\(/.test(l));
    expect(calls).toHaveLength(2);
    for (const l of calls) expect(l.trim()).toBe('scope = applyScopeV1(boxes, decisions, page, pageCtx, scopeOpts);');
  });

  it("scopeOpts: 'off' passes nothing; otherwise geometry only (no kind) plus the build's mode", () => {
    const decl = code.filter((l) => /\bconst scopeOpts\b/.test(l));
    expect(decl).toHaveLength(1);
    expect(decl[0]!.trim()).toBe(
      "const scopeOpts = INPUT_RECTS_MODE === 'off' ? {} : { inputRects: inputRects.map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h })), inputRectMode: INPUT_RECTS_MODE };",
    );
    // scopeOpts 只在宣告和兩個呼叫點出現
    expect(code.filter((l) => /\bscopeOpts\b/.test(l))).toHaveLength(3);
  });

  it("'off' skips detection too: detectInputRects is called once, inside the INPUT_RECTS_MODE !== 'off' branch", () => {
    const at = code.findIndex((l) => /\bdetectInputRects\(/.test(l));
    expect(code.filter((l) => /\bdetectInputRects\(/.test(l))).toHaveLength(1);
    expect(code[at - 1]!.trim()).toBe("if (INPUT_RECTS_MODE !== 'off') {");
  });

  it('scopeOpts is built after inputRects is final (the cached and the fresh paths both assign it before scope runs)', () => {
    const declAt = src.indexOf('const scopeOpts =');
    expect(src.lastIndexOf('inputRects = cache.inputRects;', declAt)).toBeGreaterThan(0);
    expect(src.lastIndexOf('inputRects = irScan.rects;', declAt)).toBeGreaterThan(0);
    expect(src.indexOf('inputRects =', declAt)).toBe(-1);
  });
});
