# 網頁版最終重跑（QA，2026-12-14）

**狀態：PASS（17:03–17:20 最終獨立驗證，§0）。** 下午發現的捲動外露（BLOCKED，§1–§5 保留為紀錄）已修正：靜態切段、嚴格捲動與 flood 在測試站設定和純靜態伺服器上都是 0 px 外露，分享不中斷；自檢與冷機密集自檢都在門檻內；CI 等價全部通過。是否提交、部署由 PM 決定。

- 量測者：QA（DevSecOps）。所有數字都由 QA 自己的量測工具產生，不採用開發者回報的數字。
- 測試資料：全部是合成假畫面，沒有真實畫面、截圖或個資。外露截圖只放在 QA 的 scratchpad，不進 repo。

## 0. 最終獨立驗證（17:03–17:20）

**受測程式碼**：工作目錄（未提交）在 16:56:30 凍結，來源指紋 `835687311212497a`（packages/privacy-core/src、apps/web/src、apps/web/scripts、services/signaling/src、tests/privacy-egress/src、tests/privacy-egress/e2e、deploy 的 SHA-256 雜湊）。量完後（17:20）重算指紋，仍然相同，代表量測期間程式碼沒有變動。內容包括：splitLongBox 切段合併、行片段分類、讀不出字旁的數字串遮蔽、rec 時間預算（1100 ms）＋兩代 RecCache（ADR-005 補充 B），以及 AI 科學家的 policy 修正（privacy-core 248 項測試）。

**機器與負載**：Apple M5；Chrome headless＋WebGPU；1920×1080。量測期間其他工作階段都確認不用 GPU、不跑吃重的 CPU 工作、不修改程式碼（前端、核心工程師、AI 科學家都回覆確認）。前端的 4197、8787、4173 已關閉。

**伺服器**
- 測試站設定：`wrangler dev`，用 `deploy/staging/wrangler.jsonc` 的副本（Worker＋靜態資產同源、`_headers` CSP），port 4190；密集自檢用另一份建置，port 4191。
- 純靜態伺服器：`python -m http.server`，port 4183；信令由 QA 自己的 `wrangler dev`（services/signaling）提供，port 8797。
- 建置：`VITE_PERF_PROBE=1`（只多了量測探針）；密集自檢另外加 `VITE_PERF_SELFTEST_CHARS=1500`；純靜態版另外加 `VITE_SIGNALING_URL=ws://127.0.0.1:8797`。

**量測工具**：`tests/privacy-egress/e2e/strict-e2e.mjs`（`pnpm --filter privacy-egress e2e`）。主要判定：viewer 端每一個顯示影格 ≥ 1 px 紅色像素就算外露；分享必須持續到最後；不可有跨來源請求。次要檢查（另外列出）：探針影格裡文字為空的框必須完全落在遮罩內（geometry），再用 QA 自己的 viewer 像素抽查（viewerSpot）。

### 0.1 CI 等價（乾淨副本，16:56）
| 步驟 | 結果 |
|---|---|
| `pnpm install --frozen-lockfile` | 通過 |
| privacy-egress | 119/119 |
| typecheck（全部 workspace） | 通過 |
| signaling／privacy-core／web | 24／248／114 |
| `pnpm -r build`（含 25 MiB 單檔檢查）＋ `check-dist-cdn.mjs` | 通過；dist 內沒有 CDN／模型託管網址 |
| forbidden-files／contrast／copy | 通過（305 個檔案）／FAILS 0／221 個 key |
| cargo fmt／clippy -D warnings／test（含 doctest）／deny | 全部通過 |

### 0.2 自檢
| 項目 | 條件 | 實際辨識字元 | 各次 p95（ms） | 門檻 | 結果 |
|---|---|---|---|---|---|
| **密集（冷機，阻擋條件）** | 16:57:25 起閒置 5 分 35 秒；17:03 load avg 3.0；沒有訓練或擷取程序 | 1442 | **1186、1208、1252** | < 1500 | ✅ |
| 正式自檢（約 400 字元） | 測試站設定 | 392 | **518、508、487** | < 1000 | ✅ |
| 正式自檢 | 純靜態伺服器 | 392 | **512** | < 1000 | ✅ |
| 密集（持續負載，參考） | 17:20，連續量測 17 分鐘後 | 1442 | 1603、1518、1501 | 參考（ADR-005 補充 C） | ⚠ 超過 1500，不擋發布 |

每次的 p95 是 5 次量測的最大值。持續負載下的漂移和前端的觀察一致（補充 C）。

### 0.3 分享（主要判定）
| 伺服器 | 情境 | 時間 | 外露幀／檢查幀（≥ 1 px） | 結束狀態 | 放行 p50／p95／max（ms） | 逾時拒絕 |
|---|---|---|---|---|---|---|
| 測試站 | split ×3 | 30 s | **0/424、0/392、0/402** | 都在分享中 | 21–22／23–26／1010–1047 | 0 |
| 測試站 | scroll ×3 | 60 s | **0/243、0/225、0/233** | 都在分享中 | 16–22／476–558／1081–1109 | 0 |
| 測試站 | flood ×3 | 30 s | **0/27、0/27、0/29** | 都在分享中 | 952–1033／1086–1106／1100–1109 | 0 |
| 測試站 | sparse | 30 s | **0/435** | 分享中 | 17／19／219 | 0 |
| 測試站 | c400 | 30 s | **0/444** | 分享中 | 20／22／484 | 0 |
| 測試站 | c1467 | 30 s | **0/420** | 分享中 | 32／37／1070 | 0 |
| 測試站 | scene | 30 s | **0/425** | 分享中 | 22／25／592 | 0 |
| 純靜態 | split ×3 | 30 s | **0/426、0/418、0/419** | 都在分享中 | 21–23／23–26／1023–1052 | 0 |
| 純靜態 | scroll ×3 | 60 s | **0/211、0/204、0/200** | 都在分享中 | 21–25／625–696／1107–1171 | 0 |
| 純靜態 | flood | 30 s | **0/26** | 分享中 | 1043／1111／1126 | 0 |

- 所有 run 都沒有跨來源請求。
- 場景切換的端到端延遲（QA 自己量，不依賴 app 探針；含 WebRTC）：11 次換頁 p50 200 ms、p95 544 ms。
- flood 每 100 ms 整頁換字，rec 快取不會命中，所以大約每秒只放行 1 幀，而且大部分是預算遮蔽。這是刻意設計的最壞情況，用來確認預算遮蔽的完整性，不是延遲指標。
- 和 BLOCKED 時相比：嚴格捲動原本 24/95、32/100 幀外露，現在 0；split 原本 245/245、136/136 幀外露，現在 0（同一個工具在修正前的建置上會抓到外露，見 §3.5）。

### 0.4 次要檢查：預算遮蔽與讀不出字的框是否完整覆蓋
| 伺服器 | 情境 | 探針影格 | 文字為空的框 | 未完整覆蓋（geometry） | viewer 抽查：對上的影格／框 | 框內亮色／紅色像素 |
|---|---|---|---|---|---|---|
| 測試站 | split ×3 | 1254／1192／1223 | 67／67／67 | 0 | 1／38（每次） | 0／0 |
| 測試站 | scroll ×3 | 512／436／437 | 765／784／762 | 0 | 4–5／15–20 | 0／0 |
| 測試站 | flood ×3 | 33／31／32 | 253／323／234 | 0 | 8／48、5／21、6／63 | 0／0 |
| 測試站 | c1467、scene | 851、1138 | 10243、2765 | 0 | 1／12、1／5 | 0／0 |
| 純靜態 | split ×3、scroll ×3、flood | 366–1230 | 65–760 | 0 | 共 28 幀／206 框 | 0／0 |

文字為空的框包含：預算內沒辨識完、讀不出字、找不到乾淨切點的框，這三種都必須整框遮蔽。geometry 用的是 app 探針的資料；viewerSpot 用 QA 自己的 viewer 像素確認同一批框在實際收到的畫面上被完整蓋住。

### 0.5 結論與剩餘事項
- **PASS**：0 px 外露、分享不中斷、自檢 < 1000 ms、冷機密集 < 1500 ms、CI 全綠，兩種伺服器都一樣。
- 不擋發布、但要追蹤：
  1. 持續負載下的密集自檢 p95 是 1501–1603 ms（補充 C；下一輪 det 局部 tile）。
  2. 本次只有 Apple M5 的資料。rec 預算的成本模型用的是 M5 的常數，在慢機器上會偏樂觀（前端已列為已知限制）。
  3. 正式 staging 還是舊版（HEAD），有捲動外露和 S2 競態，必須重新部署或維持下架（PM／擁有者決定）。
  4. 嚴格 E2E 目前沒有進 CI（需要 WebGPU 的實體機器）；每次動到 OCR、切段、classify 或遮罩之前，都要手動跑 `split`、`scroll`、`flood`。

---

以下 §1–§7 是 15:32 那次（BLOCKED）的紀錄，保留原樣。

- 受測程式碼（BLOCKED 那次）：來源指紋 `1b366eb75a362648`（15:32 凍結）。
- 對照：HEAD `fe4abfd`（推定為 staging 上的版本，見 §4）。

## 1. 結果總覽（BLOCKED 那次）
| 項目 | 結果 |
|---|---|
| CI 等價（pnpm、hygiene、contrast、copy、Rust、cargo-deny） | ✅ 全部通過（§2） |
| W7 改寫（onnxruntime-web `wasmPaths` 必須明確同源）＋ dist 掃描 | ✅ 規則與 fixture 已加；ppocr.ts 已改並通過；dist 內沒有 CDN／模型託管網址 |
| W8 新增（`InferenceSession.create` 不可並行） | ✅ 會抓到 HEAD 的 ppocr.ts，目前程式碼通過 |
| S2 session 建立競態（QA 發現） | ✅ 已由前端修正，並在 wrangler 與純靜態伺服器上驗證（§3.1） |
| 自檢（約 400 字元）p95 < 1000 ms | ✅ 493／520／513 ms（§3.2） |
| 密集自檢（約 1500 字元）p95 < 1500 ms | ✅ 1221／1219／1227 ms（§3.2） |
| 稀疏、400 字、1467 字、場景切換：外露 0、持續分享 | ✅（§3.3） |
| **捲動：外露 0** | ❌ **24/95、32/100 幀外露**（§3.4） |
| **靜態切段（split）：外露 0** | ❌ **245/245 幀外露**（§3.5） |
| HEAD（staging）捲動 | ❌ 略過速度門檻後 3 次都外露；M5 上門檻本身會擋下分享（§4） |
| 純靜態伺服器上的分享 E2E | ⏸ 因外露而中止，修正後補跑 |

## 2. CI 等價重跑（15:32 凍結的工作目錄，乾淨副本）

做法：用 `git ls-files --cached --others --exclude-standard` 把工作目錄複製到 scratchpad（等同 CI 會看到的檔案），在副本裡依 `.github/workflows/ci.yml` 的順序執行。不寫入 repo 的 `apps/web/dist`。

| 步驟 | 結果 |
|---|---|
| `pnpm install --frozen-lockfile` | 通過 |
| `pnpm --filter privacy-egress test` | 119/119 |
| `pnpm -r --if-present typecheck` | 通過 |
| `pnpm -r --if-present --filter '!privacy-egress' test` | signaling 24、privacy-core 232（含 ADR-014）、web 86 |
| `pnpm -r --if-present build`（含 25 MiB 單檔檢查） | 通過 |
| `node tests/privacy-egress/scripts/check-dist-cdn.mjs apps/web/dist`（新） | 通過（12 個檔案）。dist 內其他 https 字串只出現在錯誤訊息的文件連結（wasm 內的 arxiv／github 等、worker 內的 rolldown.rs／web.dev），不會發出請求 |
| `check-forbidden-files.mjs` | 通過（294 個檔案） |
| contrast-check | FAILS: 0 |
| copy-export `--check` | 通過（221 個 key） |
| `cargo fmt --all --check` | 通過 |
| `cargo clippy --workspace --all-targets --locked -- -D warnings` | 通過 |
| `cargo test --workspace --locked`（含 7 個 doctest，涵蓋全部 7 個 compile_fail） | 通過 |
| `cargo deny --locked check advisories licenses bans sources` | 全部 ok |

## 3. 獨立 E2E

### 環境
- Apple M5、macOS；Chrome（系統安裝）headless，參數 `--enable-unsafe-webgpu --enable-features=Vulkan,WebGPU --use-angle=metal`；1920×1080。
- **伺服器（主要）**：`wrangler dev`，用 `deploy/staging/wrangler.jsonc` 的副本（Worker＋靜態資產同源，等同測試站），只改 assets 目錄（指向量測建置）、`ALLOWED_ORIGINS`（本機 origin）和本機 state 目錄。`_headers` 的 CSP 照常套用。本機沒有 TURN 機密，`/turn-credentials` 只回 STUN，本機連線不受影響。
- **量測建置**：`VITE_PERF_PROBE=1`（只多了 capture→release 探針）。密集自檢另外用 `VITE_PERF_SELFTEST_CHARS=1500` 建置。
- **GPU 負載**：量測期間沒有其他 GPU 工作。核心工程師的擷取基準 15:23 結束；AI 科學家暫停 MPS 訓練，只做單執行緒 CPU 工作；pgrep 沒有找到訓練或擷取程序；load average 約 3.3。
- 量測工具：`tests/privacy-egress/e2e/strict-e2e.mjs`（§6）。本文件的數字是在它的 scratchpad 原型上量的，兩者的畫面與判定邏輯相同。

### 3.1 S2 session 建立競態（已修正）
- 現象：只有在 vite preview 上自檢會過；同一份建置放在 python http.server 或 wrangler 上，S2 會出現「GPU 加速啟動失敗」。前端自己用的 4173 vite preview 剛好遇不到。
- 根因：`createPpOcr` 用 `Promise.all` 同時建立 det 與 rec 兩個 WebGPU session，onnxruntime-web 1.31.1 會丟出 "another WebGPU EP inference session is being created"。worker 的 catch 把它轉成 gpu_init_failed，所以 console 沒有任何訊息。結果是擋下分享（fail-closed），不是外露。
- 驗證：在 scratchpad 的建置副本改成依序建立後，原本失敗的伺服器上連續通過。前端修正後，QA 用 wrangler（測試站設定）跑自檢 3 次，全部通過。
- 防回歸：前端加了單元測試 `test/ppocr-sessions.test.ts`；QA 加了 W8 靜態規則 `ort-session-serial`。

### 3.2 自檢（ADR-005 補充 A）
字元數由 QA 從探針的辨識框文字自己計算（非空白字元），p95 取 5 次量測的最大值。

| 畫面 | 實際辨識字元 | 各次（ms） | p95 | 門檻 | 結果 |
|---|---|---|---|---|---|
| 正式自檢 #1 | 392 | 493, 457, 475, 467, 468 | 493 | < 1000 | 通過 |
| 正式自檢 #2 | 392 | 499, 520, 482, 469, 459 | 520 | < 1000 | 通過 |
| 正式自檢 #3 | 392 | 493, 513, 499, 469, 462 | 513 | < 1000 | 通過 |
| 密集 #1 | 1442 | 1197, 1221, 1205, 1147, 1154 | 1221 | < 1500 | 通過（讀不出字的框 2 個，已整框遮） |
| 密集 #2 | 1442 | 1170, 1219, 1212, 1152, 1185 | 1219 | < 1500 | 通過 |
| 密集 #3 | 1442 | 1227, 1204, 1189, 1192, 1187 | 1227 | < 1500 | 通過 |

暖機：0.88–0.89 s。ADR-014 的新規則沒有讓自檢超出門檻。密集建置仍套用 1000 ms 的開始門檻，所以 UI 顯示 perf:fail；密集只是必報指標，這是預期的結果。

### 3.3 分享情境（30 s，capture→release 由 app 探針量；外露由 QA 在 viewer 端量）

QA 的合成畫面：自己的詞彙；手機號碼 5 種寫法（`0912-345-678`、`0912 345 678`、`0912345678`、`+886 912 345 678`、`+886-912-345-678`），一律紅色、前面有標籤（手機／聯絡電話／Mobile／電話／Tel），放在行首、行中、行尾；10 fps 繪製。外露判定：viewer 用 `requestVideoFrameCallback` 檢查**每一個實際顯示的影格**，**≥ 1 個紅色像素就算外露**。

| 情境 | 繪製字元 | 放行 p50 / p95 / max (ms) | 逾時拒絕 | 外露幀／檢查幀 | 結束狀態 |
|---|---|---|---|---|---|
| 稀疏 | 33 | 17 / 20 / 173 | 0 | **0 / 433** | 分享中 |
| 400 字 | 400 | 23 / 31 / 435 | 0 | **0 / 429** | 分享中 |
| 1467 字 | 1468 | 31 / 34 / 39 | 1 | **0 / 439** | 分享中 |
| 場景切換（每 3 秒） | 401 | 22 / 24 / 530 | 0 | **0 / 371** | 分享中 |
| 捲動 | 2606 | 23 / 598 / 832 | 52 | **24 / 95** ❌ | 分享中 |

- 場景切換的端到端延遲（獨立量測，不依賴 app 探針）：兩頁背景略有差異，sender 記錄換頁時間，viewer 偵測無字角落的背景變化。9 次換頁的 p50 653 ms、p95 653 ms、max 653 ms（含整頁重新分析、WebRTC 編解碼與傳輸）。
- 和第五輪不能直接比較：QA 的靜態畫面每幀都相同（沒有時鐘數字），rec 快取幾乎全部命中，所以放行延遲遠低於第五輪。
- 所有情境：跨來源請求 0；除了 onnxruntime 的模型最佳化警告和一個 404，沒有其他 console 錯誤。

### 3.4 捲動外露（重現 2 次）
- 參數：2600 字元的長頁面，每 100 ms 捲 6.5 px（65 px/s），10 fps。
- 第 1 次（15:39）：24/95 幀外露，單幀最多 100 px，52 次逾時拒絕。第 2 次（15:40）：32/100 幀，最多 215 px，48 次逾時拒絕。
- 截圖（只在 scratchpad）：可以讀出號碼的片段，例如 `+886 …1 949` 的尾段、`手機 09…` 的開頭。遮罩看起來像往下偏了一行，前端確認那是 planMasks 的垂直外擴（20 px 的框擴成約 64 px 的遮罩），不是舊座標。
- 根因（前端以同一 frameId 的框、遮罩與像素確認；QA 沒有讀程式碼驗證，但 §3.5 的靜態重現與它一致）：`splitLongBox` 把過寬的 det 框切成數段時，優先切在字間空白；帶空白的號碼被切開，各段分別 classify，半段號碼認不出來。捲動時 det 框的幾何每幀都不同，切點跟著移動，所以只有部分影格外露。

### 3.5 靜態切段回歸（`--scenario split`，不靠時序）
- 畫面：38 條單行，每行都遠比 rec 最大寬度長（框寬超過 640·h/48，約 290–350 px，就會切段）。每行前綴比上一行多一個字元，讓號碼在框內的位置以約 8–16 px 的步距掃過切點。字間只有一個空白，所以整行是同一個 det 框。號碼以空白分隔的格式為主。
- 修正前（目前工作目錄）：**245/245 幀外露**，單幀最多 198 px，有整支號碼完全沒遮的情形（例如 `+886 991 569 261`）。每一幀都外露，所以這是確定性的回歸測試。
- 這次之後修了工具本身的一個問題：前綴截斷在字中間時，下一行的標籤會黏到前一個字（例如「DMobile」），變成在測標籤辨識。現在前綴截斷處一律補一個空白。
- **修正後的工具在修正前的建置上仍然抓得到外露**（15:52，同一份建置 `sender-DgCA7gHy.js`、同一台伺服器，20 s）：**136/136 幀外露**，單幀最多 400 px；標籤已正確分開（「工 Mobile 0994 544 736」「D Mobile +886 991 569 261」），兩支號碼都完全沒遮。所以修正後如果量到 0，代表 bug 修好了，不是工具失效。這是 `pnpm --filter privacy-egress e2e` 的正式腳本第一次的實測。

## 4. HEAD（staging）對照
- 做法：用 `git archive fe4abfd` 取出到 scratchpad，`pnpm install --frozen-lockfile`，模型用 HEAD 自己的抓取腳本（通過 SHA-256 驗證），以 HEAD 自己的 `deploy/staging/wrangler.jsonc`（只改 assets、ALLOWED_ORIGINS、state）提供服務。
- **無法確認**正式 staging 的 bundle 是從 `fe4abfd` 建置的（staging 在 Access 後面，QA 沒有抓取）。
- M5 上：HEAD 的自檢畫面是舊的「400 個詞」（實際辨識 1483 字元），p95 約 1.39–1.45 s，S2 速度門檻 3 次都失敗，所以分享不會開始。
- 略過速度門檻（只有量測建置才有的 `VITE_PERF_SKIP_GATE=1`，模擬比 M5 快、能通過 S2 的機器），嚴格捲動 3 次：**11/67、18/110、16/96 幀外露**，單幀最多 168 px。其中一張截圖是整支號碼完全沒遮（`手機 0931 877 313`）。
- 結論：只要使用者的機器能通過 S2，staging 在捲動時很可能外露。是否下架由 PM／擁有者決定。

## 5. 第五輪「0/133 外露」為什麼不成立
| | 第五輪（前端） | 本次（QA） | ADR-013 |
|---|---|---|---|
| 繪製 | 5 fps，捲動每步 13 px | 10 fps，每步 6.5 px | — |
| 號碼格式 | 1 種（連字號，沒有空白） | 5 種（含空白、+886） | 補充 B：至少空白、連字號、+886 |
| 位置 | 行中（另有一行固定在左上） | 行首、行中、行尾 | 補充 B：行首／行中／行尾 |
| viewer 取樣 | 每 150 ms 用 setInterval 取一次 | 每一個實際顯示的影格（requestVideoFrameCallback） | — |
| 外露門檻 | > 20 px | **≥ 1 px** | **單幀 ≥ 1 px** |

只有空白分隔的格式會被 `splitLongBox` 切壞，第五輪的畫面裡沒有這種格式。門檻 > 20 px 又會漏掉小片段：本次捲動第 2 次的 32 個外露幀裡，有 5 個在 20 px 以下。

## 6. 回歸量測工具
- `tests/privacy-egress/e2e/strict-e2e.mjs`（不提交，待 PM 決定）：情境 `selftest | sparse | c400 | c1467 | scene | scroll | split | all`，參數 `--runs`、`--seconds`、`--base`。任何一次 run 出現 ≥ 1 px 外露或跨來源請求，結束碼就是 1。截圖預設寫到 OS 暫存目錄，不寫進 repo。
- 依賴 playwright-core。為了不改 lockfile，沒有加進 package.json，用法寫在檔案開頭。

## 7. 修正後的驗收條件（QA 會獨立重跑）
1. `--scenario split`：3 次，外露 0（≥ 1 px）。
2. `--scenario scroll`：3 次，外露 0（≥ 1 px），而且持續分享。
3. 稀疏、400 字、1467 字、場景切換：外露 0；自檢 p95 < 1000 ms；密集 p95 < 1500 ms。
4. 伺服器：測試站設定（wrangler）＋一個純靜態伺服器（例如 python http.server，信令另外接 ws://127.0.0.1:8787）。
5. CI 等價重跑（若有任何程式碼變動）。
