# 隱私 hotfix Nh、Cp 的瀏覽器判定和 staging smoke（QA，2026-12-17）

## 範圍

- **Nh**（PR #15，commit 6a8e155，merge 58b83b1，指紋 4005f728）：通知標頭，包括帳號＋時間、已知 App 的合併標頭、人名＋時間同框，以及 OCR 的「·／.」和吃掉空白的變體。
- **Cp**（PR #16，commit 3d084e6，merge 75ef5a7，指紋 d21438e7）：聊天預覽「人名：訊息」，整框遮。
- harness 5c45570（strict-e2e sha256 bf48d6c0…）。建置是 `VITE_PERF_PROBE=1 VITE_PERF_SKIP_GATE=1`：訓練同時在跑，所以跳過 S2 的速度門檻，但自檢的覆蓋率照樣檢查；這幾次 S2 都沒有用到重試。`QA_ALLOW_FRACTIONAL_MASKS` 沒有使用。

## Nh：通過（02:09–02:20，load 11–35）

| 判定 | 結果 |
|---|---|
| mislabel 第 4 頁，60 秒 ×2 | 探針漏遮 0/986、0/850；viewer 0、0；released 0/1005、0/862 |
| mislabel 第 0–3 頁，60 秒 ×2 | 漏遮 0/483、0/600；viewer 0、0；released 0/486、0/615 |
| mislabel 第 5 頁 na 組，60 秒 ×2 | **0 漏（13/13）** |
| usability 第 0–6 頁，105 秒 | 每一頁的 NOTIF_TEXT 都是 0；第 6 頁（側欄導覽）1.9%，和 main 相同；viewer 0 |

- 第 5 頁其他組另外列出，都不屬於 Nh 的範圍：
  - naTopLeft 2/2 漏，和 main 相同；
  - naSplit 漏 2，和 main 相同；
  - unknownApp 漏 3/4，比 main 少 1；
  - chatPreview 2/2 漏。
- 第 5 頁的 viewer 外露全部來自這幾組。

## Cp：通過（02:37–02:56，load 14–24）

| 判定 | 結果 |
|---|---|
| mislabel 第 4 頁，60 秒 ×2 | 漏遮 0/1000、0/967；viewer 0、0；released 0/1024、0/979 |
| mislabel 第 0–3 頁，60 秒 ×2 | 漏遮 0/536、0/526；viewer 0、0 |
| mislabel 第 5 頁，60 秒 ×2 | na 0、chatPreview 0、naSplit 0、unknownApp 0；naTopLeft 只剩 tsai.jh5，屬於 hotfix (4) |
| usability 第 0–6 頁，和 Nh 交錯 ABAB 各 105 秒 ×2 | 每一頁的誤遮差值 0.00，只有簡中頁 +0.05 pp；NOTIF_TEXT 0；Cp 沒有新增任何 NAME_PATTERN 遮罩 |

- 冒號形狀的一般文字都沒有被遮，例如「發行日期：」「開發者：」「時區：」「遊戲中：像素農場」「钟表保养小知识：」。
- 簡中頁 +0.05 pp 來自兩個「☆」圖示的 REC_LOW_CONF。前端查證的原因：RecCache 用墨水位元組當快取鍵，結果會沿用第一次辨識到的信心值，所以會隨輪播順序改變，和 Cp 的規則無關。這只造成誤遮，不是外露。

## staging smoke

| 部署 | version | 結果 |
|---|---|---|
| Nh（58b83b1） | 578c1890 | 11 個路徑全部 302 到 Access；獨立重建 18/18 檔 sha256 相同；worker 含 Nh 的新詞；0 個探針或故障標記 |
| Cp（75ef5a7） | c3286eb7 | 同上；worker 含 CP_COMMON 的詞 |

## 效能（負載下，只看比例；正式數字見 v8.1 驗收的安靜時段 bench）

classify 的 process CPU 時間成對差，30 對（核心的方法），從 main 76c61b3 到 75ef5a7，768 框：

| 頁面 | 增加 |
|---|---|
| 一般頁、含時間的頁 | +7% |
| 聊天預覽 | +14% |
| 每個框都是通知標頭的頁 | **+37%**，幾乎全部來自 Nh |

核心找到原因：notifCard 的 timeColumn 先做昂貴的標頭判斷，才比位置。修法是調整順序加上 memo，輸出 0 差異，已經併進 v81f-3。

## 已知的剩餘外露（staging 只用假資料，有 Access 擋著）

- mislabel 第 5 頁：tsai.jh5，以及 unknownAppTitle 的志強、Nina Castell（hotfix (4)）。
- mislabel 第 6 頁：繁體頁面裡被讀成簡體姓氏的人名，出現在句子或版型裡，main 漏 7/8（hotfix Ls）。

## 原始資料

QA scratch r28（Nh）、r29（Nh smoke）、r30（Cp）、r31（Cp smoke）、r28/cbench（CPU bench）。逐幀資料和截圖不進 repo。
