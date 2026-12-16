import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PREPROCESS_PARAMS, canonicalJson, preprocessFingerprint } from '../src/sender/preprocess';
import LOCK from '../scripts/ocr-models.lock.json';

/**
 * PREPROCESS_FINGERPRINT 寫死在這裡（PM 裁定，核心 12-16）。
 * 這個測試失敗 = 有人改了會影響 explain 輸入的前處理（src/sender/preprocess.ts 列的常數或規則）。
 * 不要只改這個值：同時更新語意模型 manifest 的 preprocess.digest，並請 AI 科學家重新驗證模型。
 */
const EXPECTED = '494546e124764f5c55b5b79daec2bafb0a424cda247081e4f66d05515b2aaf94';

describe('PREPROCESS_FINGERPRINT', () => {
  it('digest 和寫死的值相同', async () => {
    expect(await preprocessFingerprint()).toBe(EXPECTED);
  });

  it('canonicalJson：鍵依字典序、陣列保留順序；改任一個值 digest 就變', () => {
    expect(canonicalJson({ b: 1, a: [2, 1], c: { y: 'x', x: 0.5 } })).toBe('{"a":[2,1],"b":1,"c":{"x":0.5,"y":"x"}}');
    expect(() => canonicalJson({ a: Infinity })).toThrow();
    const changed = JSON.parse(JSON.stringify(PREPROCESS_PARAMS)) as { det: { unclip: number } };
    changed.det.unclip = 1.6;
    expect(canonicalJson(changed)).not.toBe(canonicalJson(PREPROCESS_PARAMS));
  });

  it('OCR 雜湊取自鎖檔（官方原檔與實際發布的檔都在）', () => {
    for (const [k, n] of [['det', 'det.onnx'], ['rec', 'rec.onnx'], ['dict', 'rec.yml']] as const) {
      const l = LOCK[n];
      expect(PREPROCESS_PARAMS.ocr[k]).toEqual({ sha256: l.sha256, published: l.publishedSha256 });
      expect(l.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(l.publishedSha256).toMatch(/^[0-9a-f]{64}$/);
    }
    // fetch-ocr-models.mjs 讀同一份鎖檔，且驗證寫出的檔
    const fetch = readFileSync(new URL('../scripts/fetch-ocr-models.mjs', import.meta.url), 'utf8');
    expect(fetch).toContain("'ocr-models.lock.json'");
    expect(fetch).toMatch(/publishedSha256\) fail\(/);
    expect(fetch).not.toMatch(/sha256: '[0-9a-f]{64}'/); // 雜湊只在鎖檔一處
  });

  it('前處理的常數不在程式裡另外寫死（splitLongBox、recWidth、blankColumnFn 用具名常數）', () => {
    const src = readFileSync(new URL('../src/sender/ppocr.ts', import.meta.url), 'utf8');
    expect(src).toContain('Math.max(SPLIT_MIN_GAP_PX, Math.round(SPLIT_MIN_GAP_RATIO * h))');
    expect(src).toContain('Math.max(REC_MIN_W, Math.ceil(');
    expect(src).toContain('delta = BLANK_SPACE_DELTA');
  });

  it('鎖檔不含網址（會被打包進 worker；外部網址只留在建置腳本）', () => {
    expect(JSON.stringify(LOCK)).not.toMatch(/https?:/);
  });
});
