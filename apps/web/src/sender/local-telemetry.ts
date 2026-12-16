/**
 * 本機遙測（ADR-013「只在本機計數，不新增對外連線」、ADR-015 遙測）：只記代碼與次數，不記文字、畫面或任何識別碼。
 * 不會送出：這個模組沒有任何網路呼叫，也不寫入 storage。量測建置把它掛在 globalThis.__anonTelemetry 給 QA 讀。
 */
import type { RejectDetail } from './worker-protocol';

/** RejectDetail：被拒絕的幀是哪一層壞了（plan:／paint:／verify:，核心 v0.10 (c)） */
export type LocalCode = 'SEMANTIC_INFERENCE_OVERRUN' | RejectDetail;

const counts = new Map<LocalCode, number>();

export function countLocal(code: LocalCode): void {
  counts.set(code, (counts.get(code) ?? 0) + 1);
  if (import.meta.env.VITE_PERF_PROBE === '1') (globalThis as { __anonTelemetry?: Record<string, number> }).__anonTelemetry = Object.fromEntries(counts);
}

export function localCount(code: LocalCode): number {
  return counts.get(code) ?? 0;
}
