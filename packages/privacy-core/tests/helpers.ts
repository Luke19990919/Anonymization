import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function loadVector<T = any>(rel: string): T {
  const url = new URL(`../test-vectors/${rel}`, import.meta.url);
  return JSON.parse(readFileSync(fileURLToPath(url), 'utf8')) as T;
}

/**
 * 重型測試的超時：數千個隨機場景逐像素檢查、或大量隨機文字的等價比對。這些是正確性測試，不是計時測試；
 * 機器忙碌或 CI runner 比開發機慢數倍時，5 秒預設值不夠。
 */
export const HEAVY = { timeout: 60_000 };

/** 決定性 PRNG（mulberry32），讓隨機測試可重現。 */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
