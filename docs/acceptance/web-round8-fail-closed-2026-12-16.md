# 第八輪：整幀 fail-closed 的 (b) 驗收（QA，2026-12-16）

> **狀態**：條件 1（故障注入下探針層 0 漏）已經由核心簽核；「(b) 全遮」建置已經由 PM 接受（15:2x）。
> **不含**：第 3 頁的 tsai.jh（v8.1，依 PM 裁定在 v8 驗收時排除）；v8 的嚴格 E2E 和三方 bench（排在 17:30 之後）。
> 所有量測只用合成假資料。crops 和 raw 只放在 scratch，本報告只列路徑和數字，不附任何影像。

## 0. 量測條件

| 時段 | 建置 | 電源／負載 | 備註 |
|---|---|---|---|
| 14:21–14:44 | repo 14:19 版（樹指紋 e418ab36c88092cb），scratch 裡的 dist：norm、short、rand、half、prod | AC 80%，load 4–22 | **AI 科學家的 CPU 批次實際上在跑**（他說已暫停，但暫停沒有生效，14:58:08 才停）。這一段的時間類數字（自檢、延遲、hold 比例）不當定論；正確性的判定不受影響。 |
| 14:51–14:57 | 同上（建置之後 app 原始碼 0 個檔案變動） | AC 80%，load 6–22 | 14:52–14:58 有 1～2 個額外的 CPU process。只判正確性；負載只會讓 rec 更常跑不完、更常走 (b)，等於加大壓力。 |
| 15:07–15:10 | 同上 | AC 80%，load 3.5–13 | CPU 乾淨 |
| 15:12–15:23 | repo 15:11 版「(b) 全遮」（樹指紋 aeeb295be3de21e6），dist：norm、prod | AC 80%，load 2.8–7.2 | CPU 乾淨（AI 科學家的批次已確認是 T 狀態） |

- **正式 dist（兩次建置都是）**：check-dist-probe、licenses、asset sizes 都通過；`REC_FAULT|rec_fault|halfbudget|random30|VITE_PERF|HOLD_MS` 0 命中。
- **自檢**：前端在 CPU 乾淨的情況下做了 A/B（短框優先 vs 最寬優先，各 10 個 session × 5 次），20 個 session 都沒有 perf:fail，最大值 781／844 ms，尖峰也沒有固定在某一次；短框優先每次自檢約多 15 ms。14:2x 那次 1077 ms 是批次負載造成的。15:12 之後的 7 個 session 都是 ok，最大 699 ms。

## 1. harness 的改動（tests/privacy-egress，尚未 commit）

1. **探針層逐幀判定成為正式條件**（scroll、scroll-dense、split、flood、mislabel），和 viewer 端 0 px 並列。
2. **scroll 系列選 tick 的規則**（PM／核心 2026-12-16 定案）：
   - 候選是擷取時間**之前**畫的最近 3 個 tick；
   - 每個畫出的字只和「字中心所在的框」配對，而且那個框的文字要含這個字；不含就跳過，不改配別的框；
   - 整幀框都沒有文字時，改用幾何判斷（字要完整落在框內），這類幀列在 `allBlankFrames`，附逐 tick 的結果；
   - 分數相近（差 ≤ max(1, 5%)）而且精度相差 < 2 px 時，取漏最多的那個。
3. **防止選錯 tick 藏住真的錯位**：只要有一幀配對 ≥ 3、但沒有任何 tick 的精度 < 3 px，就判 `unalignedFrames` → invalid。
   - 驗證方式：用 raw 把框和遮罩一起位移 4、10、14 px，都會被抓到（判漏或判 unaligned）。
   - **盲點**：位移剛好是捲動步長（6.5 px）的整數倍、而且方向一致時，可能被當成較舊的 tick。這要靠 mislabel（靜態頁）和 `releasedRedCheck` 來補。
4. **`releasedRedCheck`**：直接讀 app 端的 probeRedCheck（放行前在放行的 canvas 上找紅色像素），任何一幀有紅色就 FAIL。
5. **`holdB`**：(b) 比例的門檻 `MIN_B_FRAC`（short ≥ 0.9、random30 ≥ 0.5）；scroll 系列只算 full 幀。
6. **`maskArea`**：
   - 每幀遮罩聯集的面積，依 frameOutcome × incomplete 分組；
   - 每組附上「所有 det 框外擴 3 px」的面積上限；
   - usability 和 mislabel 另外報換頁後 2 秒內和穩定期的面積。
7. `QA_RAW` 存每次的原始資料（檔名不覆蓋）；`MIS_PAGES`；`scroll-dense` 情境（v8 驗收之後才併入 `--scenario all`）。
8. privacy-egress 的 vitest 125/125、tsc、`node --check` 都通過（15:26）。

## 2. 故障注入（T_hold=0）——條件 1

| 模式 | scroll：探針層漏／紅色檢查／fallback 對位 < 3 px／(b) 比例（full 幀） | mislabel：探針層漏（第 3 頁除外）／(b) 比例 | split | flood |
|---|---|---|---|---|
| short | 0／0／74/74／0.914 | 0／1.0（第 3 頁也是 0） | 0/208，(b) 1.0 | **0 px、0 漏、紅色 0、沒有終止，(b) 1.0（63/63），對位 63/63** |
| random30 | 0／0／77/77／0.939（allBlank 6 幀，都用幾何判給 tick 0，0 漏） | 0／1.0（第 3 頁 1 幀） | 0/200，(b) 1.0 | – |
| halfbudget | 0／0／49/49／0.516 | 0／0.026（第 3 頁 314 幀） | 0/1091，(b) 0.009 | – |

- **兩種獨立方法逐幀一致**：app 的紅色檢查和 harness 的逐幀判定都是 1/1、314/314，而且都在同一個 tsai.jh 區塊 [274,301,314,315]。
- **保留的舊 raw 用新規則重算**：scroll 系列全部 0 漏，fallback 對位 75/75、77/77、4/4、56/56。
- **正式 T_hold 的對照**：
  - n-scroll2 重算 0 漏（94/94）；
  - 新 harness 實跑 scroll：0/184 px、0/352 漏；
  - scroll-dense 0 漏；
  - n-mislabel2 的 731 漏全部是「p3 tsai.jh」，第 0–2 頁 0 漏，確認不了的幀 0。

## 3. 「(b) 全遮」建置在正常模式（正式 T_hold）下的表現——PM 已接受

| 情境 | viewer | 探針層 | (b) 比例 | (b) 幀面積 | 一般幀面積 | 上限（(b)／一般） |
|---|---|---|---|---|---|---|
| scroll-dense | 0/57 | 0/55 | 4/55 = 0.073 | 83.8% | 84.6% | 80.3%／80.1% |
| flood | 0/38 | 0/50 | 9/50 = 0.18 | 36.0% | 32.4% | 32.7%／32.7% |
| scroll | 0/237 | 0/432 | 4/432 = 0.009 | 60.5% | 5.1% | 57.7%／4.7% |
| split | 0/935 | 0/2400 | 0 | – | 57.8% | 57.7% |
| mislabel（4 頁） | 第 3 頁之外 0 | 1167，全部是 p3 tsai.jh | 0（扣住 1 幀） | – | 16.3% | 21.6% |
| usability 基準／0.85 | 0/1174、0/1171 | – | 0／0 | – | 2.2%／3.3% | – |

- 所有 (b) 幀都是 `incomplete=budget`，一般幀全部是完整的。
- (b) 幀的面積只比上限多約 3 個百分點：確實是全遮，而且沒有多遮框以外的區域。
- **usability**：
  - 每頁的面積和 14:2x 那次完全相同：基準 0.9／0.6／6.3／1.0／2.0，0.85 是 4.7／2.2／10.1／1.4／2.9；
  - 閃爍 0；換頁 2 秒內的面積等於穩定期（2.3%／3.3%）；
  - 換頁後第一張完整幀的時間 p50 約 530 ms，最大 555 ms。
- **mislabel**：換頁後第一張完整幀的時間 p50 1041 ms，最大 1116 ms（24/24 都是第一張就完整）；第 3 頁的 URL 墨色可見 29.1%（v8.1 的目標是 ≥ 80%）。
- **PM 列進 v8.1 的事**：scroll 每 60 秒約 4 幀從 5% 跳到 60%（使用者會看到「閃一下」），要靠 rec 預算和 rec 品質的調查讓 (b) 比例下降。

## 4. 還沒做的事（17:30 之後）

1. AI 科學家的 v8e 進 repo、新指紋發出之後：mislabel 4 頁（tsai.jh 0 漏、URL 墨色 ≥ 80%、沒有退步），以及 usability 基準和 0.85。
2. v8 嚴格 E2E（`--scenario all` 加上 scroll-dense），密集冷機自檢第二次，三方 bench（v6／v7／v8），約 110 分鐘。
3. 驗收時要接 AC 電源（15:26 的時候是電池放電中）；換回 AC 之前的數字，沒有標註的一律不算。
4. CI 等價：看 PR 上真正的 CI（PM 15:3x 裁定），不在 scratch 重現。

## 5. 原始資料（QA 的 scratchpad，不在 repo）

- QA scratchpad 的 `r12/`：
  - 故障注入的結果：`g-*.jsonl`（raw 在 `raw3/`）；
  - flood 和 scroll：`h-*.jsonl`（raw 在 `raw4/`）；
  - 重算用的腳本：`offline3.mjs`、`guardtest.mjs`、`mislabel-recompute.mjs`。
- QA scratchpad 的 `r13/`：
  - 「(b) 全遮」建置的結果：`m-*.jsonl`（raw 在 `raw/`）；
  - 面積重分組的腳本：`regroup.mjs`。
