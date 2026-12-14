/**
 * S2 引擎啟動失敗的診斷代碼（PM：診斷不能被吞掉）。只分類錯誤種類，不含任何畫面內容；
 * 正式版不把原始錯誤訊息顯示給使用者，只記錄代碼（data-diag），量測建置才在 console 印出 e.message。
 */
export type InitStage = 'det' | 'rec' | 'dict' | 'warmup';
export type InitDiag =
  | 'NO_WEBGPU'
  | 'GPU_SESSION_BUSY'
  | 'MODEL_FETCH_FAILED'
  | 'GPU_SESSION_CREATE_FAILED'
  | 'DICT_INVALID'
  | 'REC_NOT_FUSED'
  | 'GPU_WARMUP_FAILED'
  | 'UNKNOWN';

export class InitError extends Error {
  constructor(
    readonly stage: InitStage,
    readonly cause: unknown,
  ) {
    super(`init_${stage}`);
  }
}

export function classifyInitError(e: unknown): InitDiag {
  const stage = e instanceof InitError ? e.stage : null;
  const inner = e instanceof InitError ? e.cause : e;
  const msg = inner instanceof Error ? inner.message : String(inner);
  if (msg === 'no_webgpu') return 'NO_WEBGPU';
  if (/another WebGPU EP inference session is being created/i.test(msg)) return 'GPU_SESSION_BUSY';
  if (msg === 'rec_not_fused') return 'REC_NOT_FUSED';
  if (stage === 'dict' || msg === 'bad_dict') return 'DICT_INVALID';
  if (stage === 'warmup') return 'GPU_WARMUP_FAILED';
  if (/fetch|404|failed to load|network/i.test(msg)) return 'MODEL_FETCH_FAILED';
  if (stage === 'det' || stage === 'rec') return 'GPU_SESSION_CREATE_FAILED';
  return 'UNKNOWN';
}
