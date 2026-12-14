# Rust crates（桌面版核心）

這些 crate 是從 `packages/privacy-core`（TypeScript 參考實作）移植過來的。兩邊共用 `packages/privacy-core/test-vectors/*.json`，行為必須一致。

```bash
source ~/.cargo/env
cargo test --workspace
cargo clippy --workspace --all-targets
```

| crate | 內容 |
|---|---|
| `frame-contracts` | contracts §2 型別，以及 `RawFrame`／`SanitizedFrame`／`MaskPlan`／`sanitize()` |
| `mask-planner` | `plan_masks`、`expand_rect`、`coverage_bounds`、`px_per_pt` |
| `release-gate` | 逐幀狀態機、`release_gate`、`release` → `ReleasedFrame`、`sweep_overdue`、終止判斷 |
| `recording-lifecycle` | 錄影生命週期 reducer（§5.1／§5.2） |
| `risk-router` | `triage()`（L0–L3 分流，§4.1）、`compare_tiles()`；`TriageRoute` 可轉成 `release_gate::TriageOutcome` |

## 型別層級的保證（架構 §3）

- `RawFrame` 和 `SanitizedFrame` 是不同型別，欄位都是私有的。
- `RawFrame` 只能經 `from_capture()`（會驗證緩衝長度）建立。它不能 Clone、不能序列化，Debug 不會印出像素，Drop 時會把緩衝清零。
- `SanitizedFrame` 只能由 `sanitize(raw, &plan)` 產生。這個函式會消耗 `RawFrame`，把像素複製到獨立的輸出緩衝，再用不透明色填滿遮罩。frame_id 或幾何版本不符、遮罩不是影格內的整數矩形時，會直接拒絕。
- `ReleasedFrame` 只能由 `release_gate::release()` 在通過 gate 後產生。媒體出口應該只接受 `ReleasedFrame`。
- 上面這些限制都用 `compile_fail` doctest 鎖住，也已人工確認編譯錯誤是 E0451（私有欄位）／E0308（型別不符、不可 Clone）。

## 跨語言一致性

- `geometry/plan-masks-random.json` 的期望值由 TS 實作產生（`pnpm vectors:update`），Rust 端逐筆比對。內容是 300 組隨機案例，包含小數座標、超出影格的框和合併情況。
- 浮點運算順序和 TS 相同：`dpiScale * 96 / 72`。字串排序用 UTF-16 code unit 順序（`js_str_cmp`），和 JS 的預設排序一致。
- 時間用 `f64` 毫秒，和 TS 的 number 一致。

## 保證邊界

- 清零是盡力而為：OS swap、GPU 驅動副本等不在控制範圍內（見架構 §4.2）。
- `RawFrame::from_capture` 是公開的，因為擷取端需要用它建立影格。真正的隔離還要靠程序隔離與 IPC 權限（架構 §3），不能只靠型別。
