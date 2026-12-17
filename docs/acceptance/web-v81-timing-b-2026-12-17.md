# v8.1 計時時段 (b)：自檢第一次是否含暖機、dense 自檢（QA，2026-12-17）

## 條件

- **v8.1**：repo ec35c52（量測開始時的 HEAD；PM 通知的 3e6423e 之後只多了 docs），建置內容＝698c7c7（apps/、packages/、services/ 相同；含止血 A 81fd78d，不含 Lg、Lv，PM 裁定）。量測建置 `VITE_PERF_PROBE=1`；dense 再加 `VITE_PERF_SELFTEST_CHARS=1500`。
- **v8e 基準**：r14 的量測建置（樹指紋 58d21a647f559837），沒有扣除 probe。
- harness：strict-e2e.mjs（sha256 9f1ecd53…），`--scenario selftest`，`QA_NO_CROPS=1`。v8.1 用 `QA_PERF_RETRY=2`，v8e 沒有重試按鈕。
- 機器狀態：
  - 訓練已停：00:43 寫出 main-drop 的 result.json，00:45 logo-z12 寫完 checkpoint 後停止。ps 確認沒有 train_page.py。
  - AI 科學家的 3 個 CPU 工作狀態是 T。
  - 前端沒有在跑；接 AC 電源，電量 80%。
  - load 2.3–4.4。Cursor 開著（renderer 約 60% CPU）。
- 時間：① 00:46–00:47，② 00:47–00:49。

## ① 自檢（約 400 字）：v8.1 和 v8e 交錯 ABAB，各 5 次

| | p95（5 次，ms） | 中位數 | 第一次自檢 |
|---|---|---|---|
| v8.1 | 503、515、526、529、532 | **526** | **5/5 pass**，沒有用到重試 |
| v8e | 500、508、521、523、526 | **521** | 5/5 pass |

- 差 +5 ms，在雜訊範圍內。
- **暖機約 30 ms**：每次自檢第 1 輪比後面平均多 30 ms 左右，來自 classify 的第一次呼叫（24–43 ms，之後 1–4 ms）。recModel 穩定在 341–362 ms。
- **結論**：12-16 20:58 那次第一次自檢 slow 3/3（1054–1206 ms）是在訓練進行中量的，原因是 **GPU 搶用，不是暖機**。PM 裁定 ④（暖機修正）不做。

## ② dense 自檢（1442 字）：冷啟動，v8.1 和 v8e 交錯各 3 次

| | p95（3 次，ms） | 中位數 |
|---|---|---|
| v8.1 | 1252、1287、1363 | **1287** |
| v8e | 1369、1496、1566 | **1496** |

- v8.1 **快約 210 ms（−14%）**。
- v8.1 dense 三次都是 perf:fail，重試 2 次仍然 slow。這是預期的：dense 是量測用建置，字數超過門檻設計的約 400 字。
- 主要成本是 recModel（1048–1180 ms）。classify 第 1 輪 33–77 ms，之後 5–15 ms。

## 同一時段的其他量測（摘要，詳見各自報告）

- **前端 ③**：切批開／關 A/B，00:49–00:57，建置 803a115。
  - 6 輪都是 strict-e2e OK，0 外露像素。
  - 切批開讓預算不足而整框遮的框數中位數從 141 降到 74，放行延遲 netP95 差 +11 ms，在雜訊內。前端建議維持切批開。
- **④**：不做（PM 裁定，依 ① 的結論）。
- **AI 科學家 ⑤**：延到 hotfix Nh 之後（PM 裁定）。

## 原始資料

QA scratch r17：selftest-item1.jsonl、selftest-item2.jsonl，以及 prep.log（sha、電源、load、top CPU）。截圖和逐幀資料都不進 repo。
