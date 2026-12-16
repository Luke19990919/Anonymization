# 色彩對比驗證報告

產生日期：2026-12-14（更新：加入主持人端 H2 結果圖 4 組，共 83 組）｜來源：`apps/web/src/styles/tokens.css`｜標準：WCAG 2.2 AA（文字 4.5:1；UI 元件／圖示／焦點框 3:1）

驗證方式：用 WCAG 相對亮度公式計算每一組前景和背景，並檢查 `prefers-color-scheme: dark` 區塊是否與 `[data-theme="dark"]` 區塊完全一致。改 token 後請重跑：`python3 -I docs/design/tools/contrast-check.py apps/web/src/styles/tokens.css`（有任何 FAIL 時 exit code 為 1，可接進 CI）。標「參考值」的組合不是 WCAG 要求，只用來確認遮罩塊能和周圍區分。

| 主題 | 前景 | 背景 | 比值 | 門檻 | 結果 | 用途 |
|---|---|---|---:|---:|---|---|
| light | `--color-text` #161a20 | `--color-bg` #f6f7f9 | 16.29 | 4.5 | PASS | 內文 / 頁面底 |
| light | `--color-text` #161a20 | `--color-surface` #ffffff | 17.46 | 4.5 | PASS | 內文 / 卡片 |
| light | `--color-text` #161a20 | `--color-surface-2` #eef1f4 | 15.40 | 4.5 | PASS | 內文 / 次層底 |
| light | `--color-text-muted` #4b5563 | `--color-bg` #f6f7f9 | 7.05 | 4.5 | PASS | 次要文字 / 頁面底 |
| light | `--color-text-muted` #4b5563 | `--color-surface` #ffffff | 7.56 | 4.5 | PASS | 次要文字 / 卡片 |
| light | `--color-text-muted` #4b5563 | `--color-surface-2` #eef1f4 | 6.67 | 4.5 | PASS | 次要文字 / 次層底 |
| light | `--color-on-primary` #ffffff | `--color-primary` #0a6b66 | 6.35 | 4.5 | PASS | 主要按鈕文字 |
| light | `--color-on-primary` #ffffff | `--color-primary-hover` #08524e | 9.02 | 4.5 | PASS | 主要按鈕 hover |
| light | `--color-primary` #0a6b66 | `--color-surface` #ffffff | 6.35 | 4.5 | PASS | 連結文字 / 卡片 |
| light | `--color-primary` #0a6b66 | `--color-bg` #f6f7f9 | 5.92 | 4.5 | PASS | 連結文字 / 頁面底 |
| light | `--color-on-primary-soft` #064541 | `--color-primary-soft` #e3f3f1 | 9.49 | 4.5 | PASS | 本機保護區塊文字 |
| light | `--color-on-stop` #ffffff | `--color-stop` #b42318 | 6.57 | 4.5 | PASS | 停止分享按鈕 |
| light | `--color-on-stop` #ffffff | `--color-stop-hover` #8e1b12 | 9.07 | 4.5 | PASS | 停止分享 hover |
| light | `--color-stop` #b42318 | `--color-surface` #ffffff | 6.57 | 3.0 | PASS | 停止按鈕邊界 / 卡片 |
| light | `--color-success` #1c7a3e | `--color-surface` #ffffff | 5.38 | 4.5 | PASS | 成功文字 / 卡片 |
| light | `--color-warning` #8a5a00 | `--color-surface` #ffffff | 5.93 | 4.5 | PASS | 警示文字 / 卡片 |
| light | `--color-danger` #b42318 | `--color-surface` #ffffff | 6.57 | 4.5 | PASS | 危險文字 / 卡片 |
| light | `--color-info` #1f5fb8 | `--color-surface` #ffffff | 6.20 | 4.5 | PASS | 資訊文字 / 卡片 |
| light | `--color-on-success-soft` #145c2e | `--color-success-soft` #e6f4ea | 7.11 | 4.5 | PASS | 成功提示框 |
| light | `--color-on-warning-soft` #6b4500 | `--color-warning-soft` #fff4d6 | 7.74 | 4.5 | PASS | 警示提示框 |
| light | `--color-on-danger-soft` #8e1b12 | `--color-danger-soft` #fdecea | 7.93 | 4.5 | PASS | 危險提示框 |
| light | `--color-on-info-soft` #174a8f | `--color-info-soft` #e7f0fc | 7.57 | 4.5 | PASS | 資訊提示框 |
| light | `--color-text-muted` #4b5563 | `--color-warning-soft` #fff4d6 | 6.90 | 4.5 | PASS | 次要文字 / 警示提示框 |
| light | `--color-text-muted` #4b5563 | `--color-info-soft` #e7f0fc | 6.57 | 4.5 | PASS | 次要文字 / 資訊提示框 |
| light | `--color-text-muted` #4b5563 | `--color-danger-soft` #fdecea | 6.61 | 4.5 | PASS | 次要文字 / 危險提示框 |
| light | `--color-text-muted` #4b5563 | `--color-success-soft` #e6f4ea | 6.66 | 4.5 | PASS | 次要文字 / 成功提示框 |
| light | `--color-success` #1c7a3e | `--color-success-soft` #e6f4ea | 4.74 | 3.0 | PASS | 成功圖示 / 提示框 |
| light | `--color-warning` #8a5a00 | `--color-warning-soft` #fff4d6 | 5.41 | 3.0 | PASS | 警示圖示 / 提示框 |
| light | `--color-danger` #b42318 | `--color-danger-soft` #fdecea | 5.75 | 3.0 | PASS | 危險圖示 / 提示框 |
| light | `--color-info` #1f5fb8 | `--color-info-soft` #e7f0fc | 5.39 | 3.0 | PASS | 資訊圖示 / 提示框 |
| light | `--color-border-strong` #737d8a | `--color-surface` #ffffff | 4.18 | 3.0 | PASS | 輸入框邊界 / 卡片 |
| light | `--color-border-strong` #737d8a | `--color-bg` #f6f7f9 | 3.90 | 3.0 | PASS | 輸入框邊界 / 頁面底 |
| light | `--color-focus` #1f5fd1 | `--color-surface` #ffffff | 5.81 | 3.0 | PASS | 焦點框 / 卡片 |
| light | `--color-focus` #1f5fd1 | `--color-bg` #f6f7f9 | 5.42 | 3.0 | PASS | 焦點框 / 頁面底 |
| light | `--color-primary` #0a6b66 | `--color-bg` #f6f7f9 | 5.92 | 3.0 | PASS | checkbox 勾選 / 頁面底 |
| light | `--color-mask-chip` #3d434c | `--color-surface` #ffffff | 9.97 | 3.0 | PASS | 示意圖遮罩塊 / 卡片 |
| light | `--color-mask-chip` #3d434c | `--color-skeleton` #c3cad3 | 6.04 | 1.4 | PASS | 遮罩塊與灰條可區分（參考值） |
| dark | `--color-text` #e7ebf0 | `--color-bg` #0e1116 | 15.80 | 4.5 | PASS | 內文 / 頁面底 |
| dark | `--color-text` #e7ebf0 | `--color-surface` #171b21 | 14.43 | 4.5 | PASS | 內文 / 卡片 |
| dark | `--color-text` #e7ebf0 | `--color-surface-2` #1f252d | 12.89 | 4.5 | PASS | 內文 / 次層底 |
| dark | `--color-text-muted` #a4aebb | `--color-bg` #0e1116 | 8.42 | 4.5 | PASS | 次要文字 / 頁面底 |
| dark | `--color-text-muted` #a4aebb | `--color-surface` #171b21 | 7.69 | 4.5 | PASS | 次要文字 / 卡片 |
| dark | `--color-text-muted` #a4aebb | `--color-surface-2` #1f252d | 6.87 | 4.5 | PASS | 次要文字 / 次層底 |
| dark | `--color-on-primary` #04201e | `--color-primary` #4fc3b8 | 7.99 | 4.5 | PASS | 主要按鈕文字 |
| dark | `--color-on-primary` #04201e | `--color-primary-hover` #6ed3c9 | 9.61 | 4.5 | PASS | 主要按鈕 hover |
| dark | `--color-primary` #4fc3b8 | `--color-surface` #171b21 | 8.09 | 4.5 | PASS | 連結文字 / 卡片 |
| dark | `--color-primary` #4fc3b8 | `--color-bg` #0e1116 | 8.85 | 4.5 | PASS | 連結文字 / 頁面底 |
| dark | `--color-on-primary-soft` #9fe6de | `--color-primary-soft` #10302e | 10.00 | 4.5 | PASS | 本機保護區塊文字 |
| dark | `--color-on-stop` #ffffff | `--color-stop` #d8382d | 4.64 | 4.5 | PASS | 停止分享按鈕 |
| dark | `--color-on-stop` #ffffff | `--color-stop-hover` #b8281e | 6.25 | 4.5 | PASS | 停止分享 hover |
| dark | `--color-stop` #d8382d | `--color-surface` #171b21 | 3.72 | 3.0 | PASS | 停止按鈕邊界 / 卡片 |
| dark | `--color-success` #5cc98a | `--color-surface` #171b21 | 8.37 | 4.5 | PASS | 成功文字 / 卡片 |
| dark | `--color-warning` #f2b84b | `--color-surface` #171b21 | 9.66 | 4.5 | PASS | 警示文字 / 卡片 |
| dark | `--color-danger` #ff7a6e | `--color-surface` #171b21 | 6.80 | 4.5 | PASS | 危險文字 / 卡片 |
| dark | `--color-info` #79a8f5 | `--color-surface` #171b21 | 7.19 | 4.5 | PASS | 資訊文字 / 卡片 |
| dark | `--color-on-success-soft` #a6e8c0 | `--color-success-soft` #12291c | 10.98 | 4.5 | PASS | 成功提示框 |
| dark | `--color-on-warning-soft` #f7d48c | `--color-warning-soft` #2e2410 | 10.72 | 4.5 | PASS | 警示提示框 |
| dark | `--color-on-danger-soft` #ffb4ab | `--color-danger-soft` #33150f | 9.86 | 4.5 | PASS | 危險提示框 |
| dark | `--color-on-info-soft` #b5cefa | `--color-info-soft` #13233d | 9.86 | 4.5 | PASS | 資訊提示框 |
| dark | `--color-text-muted` #a4aebb | `--color-warning-soft` #2e2410 | 6.80 | 4.5 | PASS | 次要文字 / 警示提示框 |
| dark | `--color-text-muted` #a4aebb | `--color-info-soft` #13233d | 7.00 | 4.5 | PASS | 次要文字 / 資訊提示框 |
| dark | `--color-text-muted` #a4aebb | `--color-danger-soft` #33150f | 7.45 | 4.5 | PASS | 次要文字 / 危險提示框 |
| dark | `--color-text-muted` #a4aebb | `--color-success-soft` #12291c | 6.88 | 4.5 | PASS | 次要文字 / 成功提示框 |
| dark | `--color-success` #5cc98a | `--color-success-soft` #12291c | 7.48 | 3.0 | PASS | 成功圖示 / 提示框 |
| dark | `--color-warning` #f2b84b | `--color-warning-soft` #2e2410 | 8.53 | 3.0 | PASS | 警示圖示 / 提示框 |
| dark | `--color-danger` #ff7a6e | `--color-danger-soft` #33150f | 6.58 | 3.0 | PASS | 危險圖示 / 提示框 |
| dark | `--color-info` #79a8f5 | `--color-info-soft` #13233d | 6.54 | 3.0 | PASS | 資訊圖示 / 提示框 |
| dark | `--color-border-strong` #6f7a88 | `--color-surface` #171b21 | 3.96 | 3.0 | PASS | 輸入框邊界 / 卡片 |
| dark | `--color-border-strong` #6f7a88 | `--color-bg` #0e1116 | 4.34 | 3.0 | PASS | 輸入框邊界 / 頁面底 |
| dark | `--color-focus` #7fb0ff | `--color-surface` #171b21 | 7.86 | 3.0 | PASS | 焦點框 / 卡片 |
| dark | `--color-focus` #7fb0ff | `--color-bg` #0e1116 | 8.61 | 3.0 | PASS | 焦點框 / 頁面底 |
| dark | `--color-primary` #4fc3b8 | `--color-bg` #0e1116 | 8.85 | 3.0 | PASS | checkbox 勾選 / 頁面底 |
| dark | `--color-mask-chip` #6f7a88 | `--color-surface` #171b21 | 3.96 | 3.0 | PASS | 示意圖遮罩塊 / 卡片 |
| dark | `--color-mask-chip` #6f7a88 | `--color-skeleton` #3a434f | 2.30 | 1.4 | PASS | 遮罩塊與灰條可區分（參考值） |
| both | `--stage-text` #e7ebf0 | `--stage-bg` #0b0d10 | 16.25 | 4.5 | PASS | 觀看區文字 |
| both | `--stage-text-muted` #a4aebb | `--stage-bg` #0b0d10 | 8.66 | 4.5 | PASS | 觀看區次要文字 |
| both | `--mask-fill` #3d434c | `--stage-bg` #0b0d10 | 1.95 | 1.5 | PASS | 遮罩可與黑底區分（參考值） |
| both | `--stage-warning` #f5b83d | `--stage-bg` #0b0d10 | 10.94 | 3.0 | PASS | 畫面更新延遲：外框／圖示／徽章邊框 |
| both | `--overlay-uncertain` #f5b83d | `--overlay-halo` #0b0d10 | 10.94 | 3.0 | PASS | 檢查結果圖：不確定框 / 深色外框 |
| both | `--overlay-leak` #ff6b5e | `--overlay-halo` #0b0d10 | 6.96 | 3.0 | PASS | 檢查結果圖：漏遮標記 / 深色外框 |
| both | `--overlay-target` #e7ebf0 | `--overlay-halo` #0b0d10 | 16.25 | 3.0 | PASS | 檢查結果圖：可點選文字 hover／focus / 深色外框 |
| both | `--overlay-tag-text` #ffffff | `--overlay-halo` #0b0d10 | 19.46 | 4.5 | PASS | 檢查結果圖：編號標籤文字 |
| both | `--stage-text-muted` #a4aebb | `--stage-badge-bg-worst` #37393b | 5.16 | 4.5 | PASS | 延遲說明內文 / 徽章底疊在全白影格上（最差情況） |

FAILS: 0
