import { describe, expect, it } from 'vitest';
import {
  TRIAGE_REASONS,
  compareTiles,
  reasonKind,
  routeTriage,
  triage,
  type TileStatus,
  type TriageInput,
  type TriageResult,
} from '../src/index.js';
import { loadVector } from './helpers.js';
import { randomTriageInput } from './randomTriage.js';

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

/** 物件遞迴合併；陣列、原始值、null 直接取代（與 Rust 測試相同語意）。 */
export function deepMerge(base: Json, patch: Json): Json {
  if (patch && typeof patch === 'object' && !Array.isArray(patch) && base && typeof base === 'object' && !Array.isArray(base)) {
    const out: { [k: string]: Json } = { ...base };
    for (const [k, v] of Object.entries(patch)) out[k] = k in out ? deepMerge(out[k]!, v) : v;
    return out;
  }
  return patch;
}

describe('risk-router triage — test vectors', () => {
  const vec = loadVector<{ base: Json; cases: { name: string; patch: Json; expect: TriageResult }[] }>('risk-router/triage.json');
  for (const c of vec.cases) {
    it(c.name, () => {
      const input = deepMerge(vec.base, c.patch) as unknown as TriageInput;
      expect(triage(input)).toEqual(c.expect);
    });
  }
});

describe('compareTiles — test vectors', () => {
  const vec = loadVector<{
    cases: { name: string; width: number; height: number; tileSize: number; bytesPerPixel: number; prev: number[]; cur: number[]; expect: TileStatus[] }[];
  }>('risk-router/tiles.json');
  for (const c of vec.cases) {
    it(c.name, () => {
      expect(compareTiles(new Uint8Array(c.prev), new Uint8Array(c.cur), c.width, c.height, c.tileSize, c.bytesPerPixel)).toEqual(c.expect);
    });
  }

  it('1 個位元組的差異一定被偵測（不使用容忍值）', () => {
    const w = 37, h = 23, prev = new Uint8Array(w * h * 4);
    for (let i = 0; i < prev.length; i++) {
      const cur = prev.slice();
      cur[i] = 1;
      const st = compareTiles(prev, cur, w, h, 8);
      expect(st.filter((s) => s === 'CHANGED')).toHaveLength(1);
    }
  });
});

describe('risk-router — 不變量（2000 組隨機輸入）', () => {
  const inputs = Array.from({ length: 2000 }, (_, i) => randomTriageInput(i + 1));

  it('每種路由都有樣本', () => {
    const routes = new Set(inputs.map((x) => triage(x).route));
    expect([...routes].sort()).toEqual(['CACHE_VALID', 'RISK', 'SAFE', 'UNKNOWN']);
  });

  it('任何不完整／未知／正向風險訊號都不會進 CACHE_VALID 或 SAFE', () => {
    for (const x of inputs) {
      const { route } = triage(x);
      const incomplete =
        Object.values(x.events).some((s) => s !== 'ABSENT') ||
        x.text.status !== 'COMPLETE' ||
        !x.text.nativeResolution ||
        !x.health.coordinatesValid ||
        !x.health.timingValid ||
        !x.health.pipelineHealthy;
      if (incomplete) expect(['RISK', 'UNKNOWN']).toContain(route);
    }
  });

  it('CACHE_VALID 必須：有快取、版本全同、未逾期、事件連續、tile 覆蓋完整且全部 IDENTICAL', () => {
    for (const x of inputs) {
      if (triage(x).route !== 'CACHE_VALID') continue;
      const c = x.cache!;
      expect(c).not.toBeNull();
      expect(c.versions).toEqual(x.versions);
      expect(x.nowMs - c.analyzedAtMs).toBeGreaterThanOrEqual(0);
      expect(x.nowMs - c.analyzedAtMs).toBeLessThanOrEqual(c.maxAgeMs);
      expect(c.eventsContinuous).toBe(true);
      expect(x.tiles.expectedCount).toBeGreaterThan(0);
      expect(x.tiles.status).toHaveLength(x.tiles.expectedCount);
      expect(x.tiles.status.every((s) => s === 'IDENTICAL')).toBe(true);
    }
  });

  it('SAFE 必須：已校準且分數達門檻、場景已驗收、非分布外、無衝突、無疑似個資／未解析／未驗證候選', () => {
    for (const x of inputs) {
      if (triage(x).route !== 'SAFE') continue;
      expect(x.page.safeThreshold).not.toBeNull();
      expect(x.page.safeScore).toBeGreaterThanOrEqual(x.page.safeThreshold!);
      expect(x.page.status).toBe('OK');
      expect(x.page.acceptedScenario && !x.page.outOfDistribution && x.page.checksConsistent).toBe(true);
      for (const c of x.text.candidates) {
        expect(c.kind).not.toBe('pii_suspect');
        expect(c.resolved && c.verifiedNonSensitiveIdentical).toBe(true);
        expect(x.cache).not.toBeNull();
      }
    }
  });

  it('把任一 ABSENT 訊號改成 PRESENT／UNAVAILABLE 永遠不會變成 SAFE／CACHE_VALID（單調性）', () => {
    for (const x of inputs) {
      for (const k of ['inputField', 'notification', 'sceneChange'] as const) {
        for (const v of ['PRESENT', 'UNAVAILABLE'] as const) {
          const y = { ...x, events: { ...x.events, [k]: v } };
          expect(['RISK', 'UNKNOWN']).toContain(triage(y).route);
        }
      }
    }
  });

  it('理由碼已排序、去重，路由與理由種類一致；RISK／UNKNOWN 都映射到 FULL_ANALYSIS', () => {
    for (const x of inputs) {
      const res = triage(x);
      const idx = res.reasons.map((r) => TRIAGE_REASONS.indexOf(r));
      expect(idx).toEqual([...new Set(idx)].sort((a, b) => a - b));
      const kinds = res.reasons.map(reasonKind);
      if (res.route === 'RISK') expect(kinds).toContain('RISK');
      if (res.route === 'UNKNOWN') expect(kinds).toContain('UNKNOWN');
      if (res.route === 'SAFE' || res.route === 'CACHE_VALID')
        expect(kinds.every((k) => k === 'INFO' || k === 'POSITIVE')).toBe(true);
      if (res.route === 'RISK' || res.route === 'UNKNOWN') expect(routeTriage(res.route)).toBe('FULL_ANALYSIS');
    }
  });
});
