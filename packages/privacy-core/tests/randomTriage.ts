import type { TriageInput } from '../src/index.js';
import { rng } from './helpers.js';

const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

/** 決定性隨機 triage 輸入，偏向接近快路的情況，讓每種路由都有足夠樣本。 */
export function randomTriageInput(seed: number): TriageInput {
  const r = rng(seed);
  const often = (p: number) => r() < p;
  const versions = {
    source: 'display:1',
    geometry: 7,
    dpiScale: 2,
    window: 'w1',
    crop: 'c0',
    policy: 'p1',
    model: 'm1',
    permission: 'granted',
  };
  const cachedVersions = { ...versions };
  if (often(0.15)) cachedVersions.geometry = 6;
  if (often(0.05)) cachedVersions.dpiScale = 1;
  if (often(0.05)) cachedVersions.window = 'w0';
  const expectedCount = pick(r, [0, 1, 4, 6]);
  const n = often(0.85) ? expectedCount : Math.floor(r() * 7);
  const status = Array.from({ length: n }, () => (often(0.85) ? 'IDENTICAL' : pick(r, ['CHANGED', 'UNVERIFIED'] as const)));
  const sig = () => (often(0.85) ? 'ABSENT' : pick(r, ['PRESENT', 'UNAVAILABLE'] as const));
  const candidates = Array.from({ length: often(0.5) ? 0 : 1 + Math.floor(r() * 3) }, () => ({
    kind: pick(r, ['text', 'digit', 'amount', 'pii_suspect'] as const),
    resolved: often(0.9),
    verifiedNonSensitiveIdentical: often(0.7),
  }));
  const analyzedAtMs = 900;
  return {
    nowMs: pick(r, [800, 1000, 1400, 1401, 2000]),
    versions,
    health: { coordinatesValid: often(0.95), timingValid: often(0.95), pipelineHealthy: often(0.95) },
    events: { inputField: sig(), notification: sig(), sceneChange: sig() },
    tiles: { expectedCount, status },
    text: {
      status: often(0.9) ? 'COMPLETE' : pick(r, ['INCOMPLETE', 'FAILED'] as const),
      nativeResolution: often(0.93),
      candidates,
    },
    page: {
      status: often(0.95) ? 'OK' : 'FAILED',
      safeScore: pick(r, [0.5, 0.79, 0.8, 0.95]),
      safeThreshold: often(0.7) ? 0.8 : null,
      acceptedScenario: often(0.92),
      outOfDistribution: often(0.08),
      checksConsistent: often(0.95),
    },
    cache: often(0.8)
      ? { versions: cachedVersions, analyzedAtMs, maxAgeMs: pick(r, [500, 500, 0]), eventsContinuous: often(0.93) }
      : null,
  };
}
