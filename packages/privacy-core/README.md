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
| `src/geometry/` | 核心工程師 | `planMasks`、`expandRect`、`coverageBounds`、`pxPerPt` |
| `src/gate/` | 核心工程師 | 逐幀狀態機、`releaseGate`、`sweepOverdue`、連續拒絕終止判斷 |
| `src/recording/` | 核心工程師 | 錄影生命週期 reducer（§5.1／§5.2） |
| `src/router/` | 核心工程師 | risk-router `triage()`（L0–L3 分流，§4.1）與 `compareTiles()`（L1 逐 tile 完整像素比對） |
| `src/policy/` | AI 科學家 | `classify`、`REASON_CODES`、`PageContext`（目前是保守預設：全部 `unknown_sensitive`） |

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

## Release gate

只放行 `SANITIZED`（COMPLETE）且 `now − capturedAt ≤ deadlineMs`（預設 1500）的影格。若有提供版本，影格的幾何版本也必須與目前版本一致。檢查順序是：時鐘異常 → 逾期 → 版本 → 完整性。`RELEASED` 只能經 `releaseGate()` 產生。

`recordFrameOutcome` 的規則：連續拒絕達門檻（預設 30，暫定值，需校準）或出現 `fatal` 時就終止。終止狀態是黏著的，之後放行也不會恢復。

## 測試向量

`test-vectors/` 下的 JSON 是跨語言規格：

- `geometry/plan-masks.json`：期望值是手算的
- `gate/release-gate.json`
- `gate/termination.json`
- `recording/lifecycle.json`
- `risk-router/triage.json`（46 個手寫案例）、`risk-router/tiles.json`
- `geometry/plan-masks-random.json`、`risk-router/triage-random.json`：期望值由 TS 產生，Rust 逐筆比對，用 `pnpm vectors:update` 更新

Rust 版應該讀取同一批檔案，結果必須相同。TS 測試另外有隨機性質測試（決定性種子）和 7! 種事件交錯的競爭測試。
