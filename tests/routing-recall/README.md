# 召回率評測（tests/routing-recall）

依 architecture-v0.2 §11.2 的定義，評測 `packages/privacy-core/src/policy` 的 `classify()`。

```bash
# 在專案根目錄執行。資料集不存在時會自動以固定 seed 產生（CI 從零開始也能跑）
pnpm exec tsx tests/routing-recall/eval.ts --all          # 只有 dev；holdout-A/B 已退役，要加 --rescore-retired
pnpm exec tsx tests/routing-recall/eval.ts --all --strict   # 任一門檻未達時 exit 1
```

輸出：stdout 是 Markdown 報告；`out/<資料集>.report.md` 與 `out/<資料集>.metrics.json`。

## 指標

| 指標 | 定義 |
|---|---|
| 逐類召回率 | 被遮的敏感方框 ÷ 敏感方框總數；依真值 kind 分類。無標籤餘額、通知另列 |
| 場景零外露率 | 場景內同類敏感方框全部遮住的比例。以場景為獨立單位，附單側 95% Clopper–Pearson 下界 |
| 一般金額保留率 | 沒被遮的 other_amount ÷ 全部 other_amount（目標 100%） |
| App 圖示保留率 | 圖示沒有和任何遮罩重疊的比例。遮罩由核心的 `planMasks()` 產生，含每側 1pt 外擴 |
| 誤遮率 | 被遮的非敏感方框 ÷ 非敏感方框（optional 不計），另報面積比例 |
| UNKNOWN 比例 | 「語意不明、預設遮蔽」的遮罩占比。依 §6，這類遮罩須在期限內消歧，否則拒絕放行 |

評測單位是 OCR 方框：政策只要輸出該方框的 Candidate，就算完整覆蓋。遮罩幾何由核心模組另外驗收。

## 注意

- `holdout-c.json` 已**凍結**，語意模型完成前不評測；eval 預設拒絕，要加 `--unfreeze` 才會跑。`--all` 不含它。
- holdout-B 已用過一次，不再當獨立驗收集，也不得依它調參（PM 決定，2026-12-14）。

- 這只是合成資料上的結果，**不代表正式驗收**。§11.1 要求獨立標註的真實版型、凍結的 holdout，以及逐幀真值。
- 同一場景內的實例彼此相關，所以信賴下界以場景為單位計算。
- `out/holdout.blind-run1.*` 是 holdout-A 第一次（調參前）的盲測紀錄；`out/holdout-b.blind.*` 是 holdout-B 唯一一次盲測的紀錄。
