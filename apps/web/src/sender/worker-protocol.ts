import type { MaskPlanningError, RejectReason } from '@anon/privacy-core';
import type { MaskPaintViolation } from './sanitize';

/**
 * 被拒絕的幀是哪一層壞了（核心 v0.10 (c) 審查 12-16：MaskPlanningError 和 MaskPaintError 都有 NON_INTEGER_MASK，要分開記）。
 * 只有代碼，沒有文字或座標；主執行緒只拿來本機計數（local-telemetry.ts）。不改變幀的處理（照舊不放行）。
 */
export type RejectDetail = `plan:${MaskPlanningError['code']}` | `paint:${MaskPaintViolation}` | 'verify:PIXEL';
import type { InitDiag } from './init-diag';
import type { ModelCode, ModelOutcomeKind, ModelPath } from './semantic/plan';
import type { SemanticDiag } from './semantic/model';
import type { ProbeBoxInfo } from './mask-probe';
import type { GpuInfo } from './gpu-info';

/** 量測建置：遮罩的來源種類（rule：explain 規則；line：行片段候選；unreadable：讀不出字或預算遮蔽；model：語意模型；failclosed：模型沒有結果） */
/** unk：理由對應到 <unk> 的逐框 fail-closed（PM 12-16） */
/** 'notif'／'other' 只出現在 NOTEXT 量測建置（PM 12-17：真實通知的評分只分卡片和其他） */
export type MaskOrigin = 'rule' | 'line' | 'unreadable' | 'model' | 'failclosed' | 'unk' | 'notif' | 'other';
/**
 * 量測建置：probeBoxes 第 8 欄的每段一列（☆ 信心漂移調查，PM 12-17）：
 * [bw, nb, 批次序號, cacheHit 0/1, 信心, 快取鍵, 第一次辨識的幀序號, 逐分桶掃描（REC_BUCKETS 順序，-1 = 比自己窄）| null]；沒辨識到的段落為 null。
 */
export type ProbeSegRow = [number, number, number, 0 | 1, number, string, number, number[] | null] | null;
/** 量測建置：probeBoxes 的一列 [x, y, w, h, text, fontPx, confidence, 每段（ProbeSegRow[]）| null] */
export type ProbeBoxRow = [number, number, number, number, string, number, number, ProbeSegRow[] | null];

export type ToWorker =
  /** 建立 PP-OCR（WebGPU）並以 warmupWidth×warmupHeight 的 det 與所有 rec 分桶暖機 */
  | { type: 'init'; warmupWidth: number; warmupHeight: number }
  /** bitmap 已縮放成分析影格（ADR-004）；輸出影格 = 分析影格 */
  /** budgetMs：送出時剩下的 rec 預算（主執行緒依擷取時間計算；worker 以收到的時間起算，兩邊時鐘不必對齊） */
  /** modelBudgetMs：送出時剩下的語意模型預算（CONFIG.semanticDeadlineMs 起算；旗標關閉時不送） */
  | { type: 'frame'; frameId: string; bitmap: ImageBitmap; dpiScale: number; budgetMs?: number; modelBudgetMs?: number }
  /** 旗標開啟時，S2 在 OCR 就緒後送出：載入並驗證語意模型、暖機（ADR-013 補充 E） */
  | { type: 'init-semantic' }
  | { type: 'selftest'; dpiScale: number; runs: number };

/** 回傳內容只含計數與狀態碼，不含 OCR 文字。 */
export type FromWorker =
  /** gpu：顯示卡診斷（gpu-info.ts），只顯示在受測者自己的 S2；不是畫面內容，也不送出 */
  | { type: 'ready'; warmupMs: number; gpu: GpuInfo | null }
  /** unbound：量測建置的 VITE_PERF_SEMANTIC_UNBOUND（只能量時間） */
  | { type: 'semantic-ready'; warmupMs: number; unbound?: boolean }
  /**
   * 語意模型的工作階段層級失敗。blocked = true：依 CONFIG.semanticSessionFailure = 'block' 擋下分享；
   * false：照常分享、每一幀 fail-closed。detail 是核心驗證器的代碼（例如 RULES_FINGERPRINT_MISMATCH），不含內容。
   */
  | { type: 'semantic-error'; diag: SemanticDiag; detail: string; blocked: boolean }
  /** 分享中的不可恢復錯誤（目前只有 WebGPU 裝置遺失）→ 主執行緒立即終止 */
  | { type: 'fatal'; diag: SemanticDiag }
  /**
   * 逾時後仍在跑的語意推論（ADR-015）：busy = true 表示有推論超出時限還在 GPU 上，false 表示它已結束。
   * 主執行緒據此在 stall guard 終止時記下 SEMANTIC_INFERENCE_OVERRUN（只在本機）。不含任何畫面內容。
   */
  | { type: 'semantic-inflight'; busy: boolean }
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
      /** rec 沒跑完（v8 阻擋項）：'budget' 有預算內沒送的段落；'nosplit' 只有找不到切點的框；null 完整。非 null 時遮罩已含保守遮蔽 (b) */
      incomplete: 'budget' | 'nosplit' | null;
      /** rec 沒有真的跑過的框數（REC_BUDGET＋REC_NO_SPLIT） */
      skippedBoxes: number;
      /**
       * (b) **真正多遮的框數**（PM 12-16 改成全遮之後）：(b) 幀的框數 − 原本就有整框候選的框（只有 span 的框算多遮）。
       * 注意：14:19 版的意義是「(b) 候選數（只含 (b1)／(b2) 選中的可讀框）」，和之前報告的數字不能直接比較。
       */
      conservativeBoxes: number;
      /** 本幀的 det 框數（預算遮蔽比例的分母） */
      boxes: number;
      /** 語意模型的路徑：off（旗標關閉）、model、truncated（超過 maxBoxes，方案 B）、failclosed */
      modelPath: ModelPath;
      /** 沒送進模型、以 fail-closed 處理的框數（方案 B）；0 = 沒有截斷 */
      modelTruncated: number;
      /** 截斷或單幀失敗的代碼（MODEL_TRUNCATED_768、MODEL_TIMEOUT…）；只有代碼，不含內容 */
      modelCode?: ModelCode;
      /** 只在量測建置存在：模型本身的結果（ADR-015 驗收） */
      modelOutcome?: ModelOutcomeKind;
      /** 只在量測建置存在：ADR-015 的累計真正失敗時間 F_now（ms） */
      escalateFailMs?: number;
      /** 量測建置：視窗內理由是 <unk> 的框數、其中逐框遮蔽的框數（PM 12-16） */
      unkBoxes?: number;
      unkMasked?: number;
      /** 只在 mode=full 時存在：中位片段框高（px），行數 < 8 時為 null（ADR-013 §7） */
      medianBoxH?: number | null;
      /** 只在量測建置（VITE_PERF_PROBE=1）存在：遮罩座標，用於覆蓋率除錯 */
      /** [x, y, w, h, 來源, 理由代碼, 逐框特徵]（後兩欄見 mask-probe.ts；不含文字） */
      probeMasks?: (number | MaskOrigin[] | string[] | ProbeBoxInfo[])[][];
      /** 只在量測建置存在：文字框與辨識結果 [x, y, w, h, text, fontPx, confidence, 每段]（合成畫面除錯、Node 預檢對齊；第 8 欄見 ProbeSegRow） */
      probeBoxes?: ProbeBoxRow[];
      /** 只在量測建置存在：'full' 或 'PERF_NOTEXT'（NOTEXT 子模式：probeBoxes 沒有文字和信心、probeMasks 沒有理由和特徵；harness 要硬停任何影像寫入） */
      probeMode?: 'full' | 'PERF_NOTEXT' | 'PERF_LIGHT';
      /** 只在量測建置存在：rec 的用量（recMs 實際耗時、segs 段數、skipped 預算內沒送的段數、leftMs 結束時剩餘預算；Infinity 預算為 -1） */
      probeRec?: { recMs: number; segs: number; skipped: number; leftMs: number };
      /** 只在量測建置存在：這一幀的探針耗時（ms，已含在 analysisMs 裡） */
      probeMs?: number;
      /** 只在量測建置存在：這一幀 classify、scope、主要 planMasks、卡片的耗時（ms）（QA 12-18） */
      probeStages?: { classify: number; scope: number; plan: number; cards: number };
      /** 只在量測建置存在：worker 收到這一幀、組好回傳訊息的時間（epoch ms；probe-timeline.ts） */
      probeClock?: import('./probe-timeline').ProbeClock;
      /** 只在量測建置存在：v1 範圍遮蔽的計數（區域數、放行原因、讀不出字的框留下／放行、卡片數；沒有文字） */
      probeScope?: import('./scope-v1').ScopeProbe;
      /** 只在量測建置存在：沒跑 rec 的框（切不開或預算內沒送），每框 [x, y, w, h, fontPx]（分析座標）；只有幾何，NOTEXT／LIGHT 也送 */
      probeSkipped?: number[][];
      /** 只在量測建置存在：輸入框外框（v1.8b），每框 [x, y, w, h, kind]（0 = 框線、1 = 填色；分析座標）＋錨點數、排除理由次數（沿用快取時 anchors = -1）；只有幾何 */
      probeInputRects?: { rects: number[][]; anchors: number; rejected: Partial<Record<import('./input-rects').InputRectReject, number>>; glyph?: number[][]; ink?: number[][]; inkAnchors?: number; inkRejected?: Partial<Record<import('./input-rects').InputRectReject, number>>; inkAborted?: boolean; ms?: number[]; per?: number[][]; locks?: { frame: number[]; rows: number[][] } };
      /** 只在量測建置存在：讀不出字的框被幾何放行的哪一條擋下（RELEASED = 放行），每條的框數 */
    }
  | { type: 'rejected'; frameId: string; reason: RejectReason; fatal: boolean; detail?: RejectDetail; probeClock?: import('./probe-timeline').ProbeClock }
  | {
      type: 'selftest-result';
      ok: boolean;
      code: string;
      ms: number;
      /** 自檢畫面的非空白字元數（ADR-005 補充 A：380–440） */
      words: number;
      targets: number;
      runsMs?: number[];
      unreadableBoxes?: number;
      /** 自檢畫面最後一次的 det 框數 */
      boxes?: number;
      /** 各次自檢的語意模型路徑或代碼（旗標關閉時為 ['off']） */
      modelPaths?: string[];
      probeTiming?: Record<string, number>;
      /** 只在量測建置存在：逐次的時間分解（det／rec／classify／model 等計數器在這一次的增量，ms 或次數） */
      probePerRun?: Record<string, number>[];
      probeBoxes?: ProbeBoxRow[];
    };
