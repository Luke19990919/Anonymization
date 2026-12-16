# @anon/privacy-core

這是網頁版與桌面版共用的隱私核心，同時是 Rust 實作的參考規格。純 TypeScript（strict、ESM），不依賴 DOM，可以在 Web Worker 和 Node 執行。

```bash
pnpm build      # tsc → dist/
pnpm test       # vitest
pnpm typecheck
```

| 模組 | 擁有者 | 內容 |
|---|---|---|
| `src/types.ts` | 核心工程師 | contracts §2 型別、`CATEGORIES`、`FRAME_STATES`、`FrameSize` |
| `src/geometry/` | 核心工程師 | `planMasks`、`resolveSourceRegion`、`resolveInkSourceRegion`、`refineToInk`、`resolveSpanCut`、`toLuma`、`expandRect`、`coverageBounds`、`pxPerPt` |
| `src/gate/` | 核心工程師 | 逐幀狀態機、`releaseGate`、`sweepOverdue`、連續拒絕終止判斷 |
| `src/recording/` | 核心工程師 | 錄影生命週期 reducer（§5.1／§5.2） |
| `src/router/` | 核心工程師 | risk-router `triage()`（L0–L3 分流，§4.1）與 `compareTiles()`（L1 逐 tile 完整像素比對） |
| `src/policy/` | AI 科學家 | `classify`、`REASON_CODES`、`PageContext`（目前是保守預設：全部 `unknown_sensitive`） |
| `src/model/` | 核心工程師 | 語意模型和規則的版本綁定：`verifyModelBinding`、`encodeReasonIds`、`requiredReasonCodes`、`RULES_FINGERPRINT`（自動產生）、`SEMANTIC_REASONS`（ADR-013 補充 E、ADR-015） |

子路徑匯出：`@anon/privacy-core/geometry`、`/gate`、`/recording`、`/router`、`/policy`，以及測試向量 `/test-vectors/*`。

## 與 contracts.md §2 的差異（已核准，見 contracts §4 v0.2）

1. `planMasks(boxes, cands, dpiScale, frame)` 多了必要參數 `frame: {width, height}`，用來把遮罩夾在影格邊界內。
2. `MaskRect` 另加 `sourceBoxIds[]` 與 `categories[]`，記錄合併遮罩的全部來源；`sourceBoxId`、`category` 取第一個。
3. `FrameState` 另加 `CACHE_VALID`、`SAFE`（architecture §4）。
4. `PageContext` 定義在 `src/policy/context.ts`。

## 遮罩幾何規格

- 外擴量 pad = 1pt = `dpiScale × 96/72` 實體像素，每側各外擴一次。
- 保守取整：`floor(x−pad)`、`floor(y−pad)`、`ceil(x+w+pad)`、`ceil(y+h+pad)`。與整數相差 ≤ 1e-9 的值先吸附到該整數。
- 保證：每側外擴 e 滿足 `pad ≤ e < pad + 1px`。`dpiScale` 必須在 [0.75, 8]，所以 pad ≥ 1px，e < 2pt，不會變成每側 2pt。
- 先夾在影格內，丟棄面積為 0 的遮罩，再把有正面積重疊的遮罩反覆合併成外接矩形（只碰邊不合併）。
- 輸出依 (y, x, sourceBoxId) 排序。
- 候選找不到 box 時丟出 `UnlocatableCandidateError`，呼叫端應拒絕該影格。
- span（contracts v0.5）：候選帶 `span`（UTF-16 `[start, end)`），而且文字框的 `chars` 完整覆蓋這段範圍時，只遮「和 span 有交集的字元框」的外接矩形；跨邊界的字素叢集會整個納入。
  - 以下情況一律退回遮整個框，不丟錯：span 不合法、沒有 `chars`、`chars` 有不合法元素、`chars` 有缺口。可以用 `resolveSourceRegion()` 查實際遮的區域和退回原因。
  - 性質測試的完整覆蓋與尺寸上限，都以「候選解析後的來源區域」為準。

## 墨水校正（contracts v0.8、ADR-010）

OCR 框可能比實際字形偏移半個字寬（tesseract 實測約 8px），所以遮罩的基準改成**實際墨水**，不是 OCR 框。管線順序：OCR → 合併行內片段 → `refineToInk` → classify → `planMasks(..., { luma })`。

- `refineToInk(rect, luma, frame, opts)` → `{ rect, status: 'OK' | 'INK_UNRESOLVED' }`
  - `luma`：分析影格的灰階（`Uint8Array`，長度 width × height）。
  - 背景值 = 「OCR 框外擴 L 的視窗」中框外像素的灰階眾數（同票取較小值）；|luma − 背景| > 門檻就算墨水。
  - 從整數化的 OCR 框四邊往外推，直到每一邊外側都有**連續 G 條**背景。只往外擴，不往內縮。
  - 擴超過上限 L → `INK_UNRESOLVED`，`rect` = OCR 框加上 L（保守遮蔽，計入誤遮）。
  - 預設值（**全部暫定**，由 AI 科學家用像素外露指標校準）：門檻 `INK_THRESHOLD_DEFAULT = 24`、L = 1 倍行高（`ceil(h)`）、G = `ceil(行高 / 4)`。
  - **G 為什麼不是 1px**：同一個詞的字間縫隙常只有 1–2px，中文字筆畫之間也有橫向空白。G = 1 時，OCR 框邊緣只要落在字間縫隙，擴張就會停下，前一個字會整個外露（向量 `gap_1px_rule_would_stop_inside_word`）。
- `resolveSpanCut(box, luma, frame, approxX, side)`：在校正後的框內，以 OCR 字元框推估的切點為中心、半徑 1 倍行高，找**整個框高都是背景、寬度 ≥ G** 的直條縫隙。取最寬的一條；同寬時取安全側（`start` 取最左、`end` 取最右），切點放在**縫隙靠值的那一緣**（`start` = 縫隙終點、`end` = 縫隙起點；ADR-010 補充 A）。縫隙已驗證為背景，planMasks 再外擴 1pt，所以仍完整覆蓋值，切點側相對值墨水也 < 2pt。找不到就回傳 `null`。
- `toLuma(pixels, w, h, 'RGBA' | 'BGRA')`：產生 `luma` 的標準方法。`(77R + 150G + 29B) >> 8`（BT.601 整數係數，無條件捨去），不看 alpha；輸入必須緊密排列、長度剛好 w×h×4。TS 與 Rust 共用 `geometry/luma.json`，這份向量由獨立的 Python 實作產生。
- `planMasks(boxes, cands, dpiScale, frame, ink?)`：
  - 有 `ink` 時，沒有 `inkStatus` 的框會先自動校正；已有 `inkStatus` 的框直接使用 `rect`。
  - span 只遮值，必須同時滿足：有 `ink`、校正結果 OK、字元幾何合法，而且每個需要的切點都找到縫隙。否則遮整個（校正後的）框。退回原因新增 `NO_INK_EVIDENCE`、`INK_UNRESOLVED`、`NO_BACKGROUND_GAP`，可用 `resolveInkSourceRegion()` 查詢。
  - **行為變更**：沒有 `ink` 時，span 一律遮整個框。只靠 OCR 字元框決定切點，正是 ADR-010 的漏遮來源。

## 模型和規則的版本綁定（ADR-014 §15、ADR-013 補充 E）

- **規則指紋**（PM 2026-12-16 裁定 (b)）：`explain()`／`classify()` 的 **import 閉包**，從 `src/policy/classify.ts` 出發，跟著所有相對路徑的 import（含 `import type`）走，也就是模型的 rule／rid 特徵實際用到的程式。閉包裡出現非相對路徑的 import、動態 import，或指到 `src/` 以外，腳本直接報錯。路徑相對於 `src/`，依字典序排序；每個檔案一行 `<sha256>  <路徑>`，和 `sha256sum` 的格式相同；指紋是所有行的 sha256（演算法 `sha256-closure-v1`）。產生的檔案列出閉包裡的每一個檔案。
  - `pnpm fingerprint`：重新產生 `src/model/rulesFingerprint.generated.ts`。**改完 policy/ 一定要跑**，否則 `tests/model-binding.test.ts` 會失敗。
  - `pnpm fingerprint:check`：只做比對，不一致時失敗。
  - `node scripts/gen-rules-fingerprint.mjs --json`：輸出指紋，產生 manifest 時用，不要另外重新實作。
- **執行期驗證** `verifyModelBinding(manifest, { model, tokenizer }, { features, preprocess })`，以下任一項不符就回傳型別化的錯誤碼，呼叫端改走 ADR-015：
  - 規則指紋、`reasons.ts` 的 sha256；
  - 理由代碼的涵蓋：每個 `REASON_CODES` 和 `KEEP_REASONS` 的值，都必須在 `reasonVocab` 或 `untrainedReasons`（明確對應到 `<unk>`）其中之一；
  - 特徵版本；
  - 前處理（`preprocess`）：`fontPxScale`（網頁端的 det 框高 ÷ k）數值必須相同；`digest`（前端的 PREPROCESS_FINGERPRINT）目前兩邊都有才比對，開旗標之前改成必填（`PREPROCESS_DIGEST_REQUIRED`，ADR-013 補充 E）。不一致時回 `PREPROCESS_MISMATCH`；
  - 模型檔和 vocab 檔的大小與 sha256。
- `encodeReasonIds` 遇到不認得的理由就回傳錯誤，不會默默落到 `<unk>`。
- 本輪不允許「規則改了，只驗證對應關係、不重新訓練」（PM 2026-12-16）。

## Release gate

只放行 `SANITIZED`（COMPLETE）且 `now − capturedAt ≤ deadlineMs`（預設 1500）的影格。若有提供版本，影格的幾何版本也必須與目前版本一致。檢查順序是：時鐘異常 → 逾期 → 版本 → 完整性。`RELEASED` 只能經 `releaseGate()` 產生。

`recordFrameOutcome` 的規則：連續拒絕達門檻（預設 30，暫定值，需校準）或出現 `fatal` 時就終止。終止狀態是黏著的，之後放行也不會恢復。

## 測試向量

`test-vectors/` 下的 JSON 是跨語言規格：

- `geometry/plan-masks.json`：期望值是手算的（v0.8 起不帶灰階影像，5 個 span 案例改為遮整框）
- `geometry/luma.json`：toLuma，由獨立 Python 實作產生（0、255、無條件捨去邊界、alpha、RGBA／BGRA）
- `geometry/ink-refine.json`：墨水校正，期望值是手算的（refine 21、span 切點 7、planMasks 端到端 4）。場景以「背景值 + 依序填色的矩形」描述，兩邊各自渲染
- `gate/release-gate.json`
- `gate/termination.json`
- `recording/lifecycle.json`
- `risk-router/triage.json`（46 個手寫案例）、`risk-router/tiles.json`
- `geometry/plan-masks-random.json`、`geometry/ink-refine-random.json`（refine 300、span planMasks 150）、`risk-router/triage-random.json`：期望值由 TS 產生，Rust 逐筆比對，用 `pnpm vectors:update` 更新

Rust 版應該讀取同一批檔案，結果必須相同。TS 測試另外有隨機性質測試（決定性種子）和 7! 種事件交錯的競爭測試。
