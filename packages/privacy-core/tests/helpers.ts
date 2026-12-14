import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function loadVector<T = any>(rel: string): T {
  const url = new URL(`../test-vectors/${rel}`, import.meta.url);
  return JSON.parse(readFileSync(fileURLToPath(url), 'utf8')) as T;
}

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
