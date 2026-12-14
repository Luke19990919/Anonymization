import type { RejectReason } from '@anon/privacy-core';
import type { InitDiag } from './init-diag';

export type ToWorker =
  /** 建立 PP-OCR（WebGPU）並以 warmupWidth×warmupHeight 的 det 與所有 rec 分桶暖機 */
  | { type: 'init'; warmupWidth: number; warmupHeight: number }
  /** bitmap 已縮放成分析影格（ADR-004）；輸出影格 = 分析影格 */
  /** budgetMs：送出時剩下的 rec 預算（主執行緒依擷取時間計算；worker 以收到的時間起算，兩邊時鐘不必對齊） */
  | { type: 'frame'; frameId: string; bitmap: ImageBitmap; dpiScale: number; budgetMs?: number }
  | { type: 'selftest'; dpiScale: number; runs: number };

/** 回傳內容只含計數與狀態碼，不含 OCR 文字。 */
export type FromWorker =
  | { type: 'ready'; warmupMs: number }
  /** no_webgpu：沒有 WebGPU（不可重試）；gpu_init_failed：建立 session 或暖機失敗（可重試） */
  | { type: 'init-error'; code: 'no_webgpu' | 'gpu_init_failed'; /** 診斷代碼（init-diag.ts），不含畫面內容 */ diag: InitDiag }
  | {
      type: 'sanitized';
      frameId: string;
      bitmap: ImageBitmap;
      width: number;
      height: number;
      analysisMs: number;
      /** full：本幀跑了 det（rec 只跑變動的框）；incremental：整幀未變，沿用上一幀的文字框 */
      mode: 'full' | 'incremental';
      /** 重跑 rec 的框佔本幀文字框的比例 */
      ocrRowFraction: number;
      /** 讀不出字（空字串或信心 < 0.6）而以 unknown_sensitive 整框遮蔽的框數（REC_UNREADABLE） */
      unreadableBoxes: number;
      /** rec 時間預算內來不及辨識、以 unknown_sensitive 整框遮蔽的 det 框數（ADR-005 補充 B；已含在 unreadableBoxes 內） */
      budgetMaskedBoxes: number;
      /** 本幀的 det 框數（預算遮蔽比例的分母） */
      boxes: number;
      /** 只在 mode=full 時存在：中位片段框高（px），行數 < 8 時為 null（ADR-013 §7） */
      medianBoxH?: number | null;
      /** 只在量測建置（VITE_PERF_PROBE=1）存在：遮罩座標，用於覆蓋率除錯 */
      probeMasks?: number[][];
      /** 只在量測建置存在：文字框與辨識結果（合成畫面除錯用） */
      probeBoxes?: (number | string)[][];
    }
  | { type: 'rejected'; frameId: string; reason: RejectReason; fatal: boolean }
  | { type: 'selftest-result'; ok: boolean; code: string; ms: number; /** 自檢畫面的非空白字元數（ADR-005 補充 A：380–440） */ words: number; targets: number; runsMs?: number[]; unreadableBoxes?: number; probeTiming?: Record<string, number>; probeBoxes?: (number | string)[][] };
