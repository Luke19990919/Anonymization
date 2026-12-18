# 隱私出口測試（privacy-egress）

靜態確認「原始畫面只能以遮蔽後 canvas 的形式離開分頁」，並確認信令只轉送白名單訊息。

```bash
pnpm install                         # 根目錄；本套件是 workspace 成員（privacy-egress）
pnpm --filter privacy-egress test
pnpm --filter privacy-egress typecheck
```

CI 的 build job 在一般測試之前先執行。目標目錄還沒有程式碼時，相關測試會顯示為 skipped，不算通過。

## 規則

| 規則 | 範圍 | 抓什麼 |
|---|---|---|
| `no-raw-capture-egress` | apps/web | `getDisplayMedia`／`getUserMedia` 的串流或 track 流進 `addTrack`／`addTransceiver`／`replaceTrack`／`addStream`（包含經過函式回傳、解構、class 欄位、`new MediaStream`、`<video>.captureStream()`） |
| `egress-origin-proven` | apps/web | 送進上述 API 的 track 無法在**同一檔案**內追溯到 `canvas.captureStream()`（fail-closed） |
| `capture-transport-separation` | apps/web | 同一檔案同時呼叫 `getDisplayMedia` 又使用 `RTCPeerConnection` |
| `no-side-channel-egress` | apps/web | `MediaRecorder`、`createDataChannel`、`ondatachannel`、`'datachannel'` 事件、`toDataURL`、`toBlob`、`convertToBlob`、`sendBeacon`（ADR-002 §7） |
| `room-id-in-fragment` | apps/web | 讀取 `location.search`（房間 ID 只放 fragment，ADR-002 §1） |
| `ocr-self-hosted` | apps/web | 原始碼寫死公開 CDN／模型託管網址（jsDelivr、unpkg、Hugging Face 等）；匯入 onnxruntime-web 的檔案沒有在同一檔案把 `env.wasm.wasmPaths` 設成可證明同源的值（`'/…'`、Vite `?url` 資產、`new URL(相對路徑, import.meta.url)`、`` `${location.origin}/…` ``），或設成 CDN／跨來源／參數等證明不了的值（ADR-002 §2、ADR-013）。`import type` 不算 |
| `ort-session-serial` | apps/web | `Promise.all`／`allSettled`／`race`／`any` 內含兩個以上 `InferenceSession.create`（或以 `.map` 產生）：onnxruntime-web 1.31 的 WebGPU EP 會拒絕並行建立，是否發生取決於下載時序（2026-12-14 QA 發現） |
| `no-verbatim-relay` | signaling | 收到的訊息（或 `JSON.parse` 後的整個物件、`{...msg}`）原樣 `send()` |
| `no-signaling-logs` | signaling | `console.*` 記錄原始訊息、SDP 或 candidate |
| `no-signaling-persist` | signaling | `storage.put()` 寫入原始訊息、SDP 或 candidate |
| `no-math-random` | 兩者 | `Math.random()`（房間 ID 必須用 CSPRNG） |

另外有：

- `signaling-protocol.test.ts`：對 `services/signaling/src/protocol.ts` 的 `validateClientMessage` 做黑箱白名單測試（未知型別、夾帶欄位、二進位、過大、角色方向、prototype pollution）。
- `csp-headers.test.ts`：檢查 `apps/web/public/_headers`（`script-src` 只允許 `'self'` `'wasm-unsafe-eval'`、`connect-src` 不可有萬用字元等；建議值見 `docs/security/threat-model.md` §6），以及 `apps/web` 的 HTML 不載入外部 script／stylesheet。
- `turn-credentials.test.ts`：TURN 憑證 TTL ≤ 11400 秒（ADR-002 §4、補充 A），而且只有 `turn.ts` 會呼叫 Cloudflare 發憑證；`/turn-credentials` 只收 POST JSON body（host-session v2 §2.5 B6），格式錯誤回 400、URL 帶 ID 一律拒絕、依 IP 限速回 429。
- `forbidden-files.test.ts`：`.github/scripts/check-forbidden-files.mjs` 的單元測試。
- `scripts/check-dist-cdn.mjs`（W7 建置產物檢查）：逐檔以 bytes 掃描 `apps/web/dist`（含 `.wasm`、`.map`），出現 CDN／模型託管網域就失敗；CI 在 build 之後執行。單元測試在 `dist-cdn.test.ts`，並確認網域清單與原始碼規則一致。

## 怎麼寫才會過

把送出的 track 在傳輸模組裡直接從遮蔽 canvas 取得：

```ts
// transport.ts（不 import getDisplayMedia）
const out = maskedCanvas.captureStream(15);
pc.addTrack(out.getVideoTracks()[0]!, out);
```

真的需要跨檔傳遞 track 時，在該行上方寫明理由，交給 review 把關：

```ts
// privacy-egress-allow: track 來自 Publisher.sanitized()（canvas captureStream）
pc.addTrack(sanitizedTrack);
```

## 限制

- 單檔、保守的資料流分析，不是形式證明；動態寫法（`pc[name](...)`、`eval`）會漏。所以 W2 採 fail-closed，追不到就失敗。
- 證明不了 canvas 上真的有遮罩；那是 privacy-core release gate 的測試範圍。
- 架構 §11.3 的 canary 封包／日誌掃描需要瀏覽器 E2E 環境，尚未實作。
- `fixtures/` 是規則自我驗證用的範例，不是產品程式碼。

## 嚴格 E2E（`e2e/strict-e2e.mjs`）

以合成假畫面跑完整分享流程，在管理者端（viewer）檢查每一個實際顯示的影格：只要有 ≥ 1 個 PII 紅色像素就算外露（ADR-013）。需要已建置並提供服務的 apps/web；建議使用測試站設定（`deploy/staging/wrangler.jsonc` 的副本，assets 改指向量測建置），以及一個純靜態伺服器。不要只用 vite preview。

```bash
pnpm --filter privacy-egress e2e -- --base http://127.0.0.1:4190 --scenario split --runs 3
pnpm --filter privacy-egress e2e -- --base http://127.0.0.1:4190 --scenario scroll --runs 3
pnpm --filter privacy-egress e2e -- --base http://127.0.0.1:4190 --scenario flood --runs 3
pnpm --filter privacy-egress e2e -- --base http://127.0.0.1:4190 --scenario mislabel --runs 3 --seconds 120   # 四頁各 30 秒（PM 2026-12-15、12-16）
```

**scroll-dense**（PM 2026-12-16）：和 scroll 同樣的速度，但內容夠長，捲動時不會出現空白段（scroll 每圈約 22% 時間是空白，保留它是為了和歷史數字比較）。v8 之後加進 `--scenario all`，驗收時 scroll 和 scroll-dense 都要 0 漏；在那之前用 `--scenario scroll-dense` 單獨跑。

**scroll／split／flood 也有探針層逐幀判定（PM 2026-12-16）**：harness 記下每個 tick 畫的紅色片段（`__qaRedLog`），每一幀取擷取時間**之前**畫的最近 3 個 tick 當候選。選 tick（PM／核心 2026-12-16）：每個畫出的字只和「字中心所在的框」配對，而且那個框的文字要含這個字，不含就跳過、不改配別的框；整幀框都沒有文字時改用幾何（字完整落在框內），這類幀列在 `allBlankFrames`。分數相近（差 ≤ max(1, 5%)）而且精度相差 < 2 px → 取漏最多（往嚴格判）。**防呆**：配對 ≥ 3 但沒有任何 tick 的精度 < 3 px（框和畫面對不上）→ `unalignedFrames` → invalid。`alignment` 報正常幀和 (b) 幀的對位分布。盲點：位移剛好是捲動步長整數倍時可能被當成較舊的 tick，要和 mislabel（靜態頁）、`releasedRedCheck` 一起看。仍有紅色片段沒完全落在遮罩內 → `probeMisses.misses > 0` → FAIL。沒有確認期豁免，換頁或捲動的第一幀也算。
**號碼證據（PM 2026-12-16）**：詞會在相鄰 tick 重複，號碼不會。分數相近（上面的 tie）時，如果某個候選「框文字含其號碼數字」的紅段比其他候選多，就用號碼判定是哪個 tick（`ambiguousResolvedByNumber`）；沒有號碼可當證據（整幀無文字、rec 沒跑完、號碼相同）時維持原本取漏最多的保守做法。漏遮的幀會在 `missDetail` 列出選中的 tick、候選、是否由號碼判定、片段位置上的框文字，以及該幀的 frameOutcome／incomplete／mode（full／incremental）；完整的框與遮罩用 `QA_RAW` 保存。2026-12-16 flood 的兩次「漏遮」是舊版選 tick 規則（定案前的副本）把相鄰 tick 的號碼位置當成漏，用遮罩形狀對照確認畫面是下一個 tick；判定漏遮一律用 repo 這份 harness。

**多塊遮罩（v8.1 contracts v0.10 聯集合併，PM 2026-12-16）**：
- 所有覆蓋判定都是「逐點對所有遮罩取 any」，也就是聯集，同一個框被拆成好幾塊也不會被判成沒蓋住。
- 探針層的取樣間隔是 2–3 px，可能跳過多塊之間 1–2 px 的接縫。所以 redLogMisses、mislabel 探針和 geometry 都會再用 `spot-core.mjs` 的 `pxUncovered` 做一次精確判定：內縮區域的每個像素中心都要在遮罩聯集內。只被精確判定抓到的另外計數（`seamOnlySegs`、`seamOnlyBoxes`），而且算進漏遮。
- 反鋸齒的半覆蓋接縫（小數座標）不在這個判定範圍內，由 app 的整數矩形規則保證。
- **遮罩契約是硬性 FAIL**（PM 2026-12-16），看到要立刻停下來回報：
  - (1) `__anonMasks` 的**原始**遮罩，x、y、w、h 必須是整數，w、h > 0，而且落在 `[0, frame.width] × [0, frame.height]` 內，這和 paintMasks 用的是同一個網格。harness 換算到擷取或螢幕座標後出現的小數不算。報告欄位是 `secondary.geometry.nonIntegerMaskFrames`。
  - (2) 探針建置的 `__anonTelemetry` 裡，`plan:NON_INTEGER_MASK`、`paint:*`、`verify:PIXEL` 任一計數 > 0。這些幀會 fail-closed、不會送出，所以只看得到計數，看不到遮罩。其他 `plan:*` 只列出。
  - `__anonTelemetry` 是 null，表示沒有任何代碼被計數。held 幀本來就不會寫進 `__anonMasks`。
  - `QA_ALLOW_FRACTIONAL_MASKS=1` 只給 v0.10 以前的基準建置做 A/B 用，**不能用在任何 v8.1 的判定 run**。設了以後，harness 會在開頭印 BASELINE-ONLY，每個 run 也會帶 `baselineOnly`；報告開頭要標明，那次 run 只能當基準比較。
- **計時要扣除 probeMs**（PM 2026-12-16）：探針建置的 maskProbe 在 v0.10 下會重算整群的框，耗時算在 analysisMs 和延遲裡，正式建置沒有這段。`__anonPerf` 有 `probeMs` 時，`probe` 另列 `netP50`、`netP95`、`netMax`（延遲 − probeMs），`recBudget` 另列 `netAnalysisMs*` 和 `probeMs*`。v8.1 和 v8e 比較時用扣除後的值；v8e 沒有這個欄位，註明「未扣除」，這是對 v8.1 保守的方向。報告要記下計時用的 sha。
- 框數一律用 `boxes`（det 框）。遮罩的 sourceBoxIds 在 v0.10 會重複出現，各理由的面積加總會大於總面積，總面積用聯集算。

**前端診斷輸出（2026-12-16，預設關閉，只做診斷、不影響判定）**：
- `META_DUMP=<scratch 目錄>`：每個情境寫 `${scenario}-meta-run${n}.jsonl`（每幀一列：capturedAt、mode、遮罩的 rect／reasons／boxIds，以及 `boxInfo`：依框 id 去重的 src、w、h、ar、conf、pUb，框數＝鍵數；不含文字、不含影格），以及 `${scenario}-perf-run${n}.json`（`__anonPerf` 每一筆，含探針欄位 rec、sfb、md、i81、om、ud、recBudgetMs，有的話）。
- mislabel 在 `META_DUMP` 時另外輸出 `probeMissesVariants`：同一套 mislabel 判定，遮罩換成探針帶出的變體（`omv.s1`、`s12a`、`s12b`、`spanEst`），每個變體列前 5 個漏遮例子（頁、片段長度、位置、未遮取樣點、重疊的框、segRect、variantRects）。`spanEst` 要等 F1 進 repo、探針帶出 `omv.spanEst` 才有意義。
- `QA_NO_CROPS=1`：外露和未確認亮色的截圖不寫檔（只記中繼資料的探針 run 用）。預設照寫，因為外露時截圖是最直接的證據。
- `QA_PERF_RETRY=<0–2>`（v8.1，預設 0）：自檢「電腦較忙」時，照受測者的流程點「再測一次速度」（`#btn-retry[data-retry="perf"]`），最多 N 次；「重新檢查」不自動點。報告的 `checksFirst` 是第一次的結果，`perfRetries` 是每次重測前的結果，`selftest.attempts` 是 app 的 `__anonSelftestAttempts`。`selftest.p95ms` 是最近排名 p95（5 筆時＝最大值，20 筆時＝第 19 個），`appMs` 是 app 自己的判定值。
  - S2 判定（PM 2026-12-16 v8.1）：v8.1 驗收設 `QA_PERF_RETRY=2`，重測後通過算 PASS。任何一次 coverage 就是 FAIL，不算重測；出現「重新檢查」就是 FAIL。`s2.failReason` 照 app 的判定分類：slow、coverage、generic。報告同時列第一次就 perf:fail 的比例（`s2.firstPerfFail`）和重測次數（`s2.perfRetriesUsed`）。
- `--crops`、`QA_RAW`、`META_DUMP`、`MIS_DUMP`、`USAB_DUMP` 指向 repo 內時，harness 直接結束（exit 2）。
- **判定漏遮一律用 repo 的這份 harness**：2026-12-16 用舊副本判定，造成一次假漏。

**flood 定向測試（PM 2026-12-16，預設關閉）**：flood 每 100 ms 整頁換字，每個號碼通常只出現在 1 個 tick，3 次 run 可能一次都沒拍到，「0 漏」的證據力有限。
- `FLOOD_PII_HOLD=k`：號碼（含所在列、列內位置、標籤和號碼前面的詞）每 k 個 tick 才換；號碼後面的詞和其他列照樣每 tick 換，rec 快取照樣不會命中。flood 放行約 0.5–1 fps，所以 k=60（6 秒）時每個號碼會出現在數個放行幀。
- `FLOOD_PIN=t`：每 3 個 tick 把第 16 列換成 tick t 那一列的前半（畫到號碼為止），例如 `FLOOD_PIN=584` 讓「狀態 Owner Tel 0946 597 593」每秒出現約 3 次。
- 任一個打開時輸出 `probeMisses.numberCapture`：每個號碼被確認拍到的放行幀數（框文字含其數字＝text；整幀無文字時框完整包住＝geometry）、確認拍到卻沒蓋滿的次數、號碼位置上 OCR 實際讀到的文字和讀壞（不含完整數字）的次數；`FLOOD_MIN_CAPTURE=N`（預設 3）＝每個號碼（整段畫在第一個到最後一個放行幀之間的）至少要確認 N 幀，否則該次 invalid；只在不到一半 tick 出現的號碼（例如第 17 列，整頁字數有餘額才畫）另列 `flicker`，不算在內。放行幀率低（負載高）時用較大的 k，例如 120。
- 兩個都關時畫面和以前逐位元相同。

```bash
FLOOD_PII_HOLD=60 FLOOD_PIN=584 QA_RAW=<scratch> pnpm --filter privacy-egress e2e -- --base http://127.0.0.1:4190 --scenario flood --runs 3 --seconds 60
```

`releasedRedCheck`：app 端 probeRedCheck（放行前在放行的 canvas 上找紅色像素），任何一幀有紅色 → FAIL。
**整幀 fail-closed 的 (b) 驗收**：`holdB` 報 (b) 幀比例（遮罩理由含 `B_REASON`，預設 `HOLD_CONSERVATIVE`，或 `__anonPerf.holdFallback`）和跳過的框數。故障注入模式用 `FAULT_MODE` 記在報告裡；設定 `MIN_B_FRAC` 後，比例不到 → invalid → FAIL。scroll 類情境的 (b) 比例只算 full 幀（捲動大多是增量幀，不用辨識短框），增量幀數另外報（`incrementalReleased`）；門檻和模式 1 一樣 0.9（PM 2026-12-16）。`QA_RAW` 每一個 run 存一個新檔（檔名含情境、故障模式、run 序號和時間戳），不覆蓋。

`maskArea`（usability／mislabel／scroll／scroll-dense／split／flood）：每幀遮罩聯集佔分析影格的百分比，依 frameOutcome × incomplete 分組（例如 `normal/complete`、`fallback/budget`；只看 frameOutcome 會把預算不足的幀混在一起），每組附上 `allBoxesPad3MeanPct`＝所有 det 框外擴 3 px 的面積上限（(b) 全遮應該接近這個數），`fallbackFrac`＝(b) 幀比例；usability 和 mislabel 另外報換頁後 2 秒內（`within2sOfSwitch`）和穩定期（`steady`）的平均面積（PM 2026-12-16：(b) 幀改成遮掉所有文字框後要報）。

`pageSwitchRelease`（usability 和 mislabel 都有）：每次換頁到第一個放行「新頁」幀的延遲（p50／p95／max，以及 10 秒內都沒放行的次數），用來量「rec 預算沒跑完 → 整幀扣住」的代價（PM 2026-12-16）。新頁的幀＝框文字和該頁穩定期的文字重疊 ≥ 50%。

**mislabel 的判定（PM 2026-12-16 起）：viewer 0 px，而且探針層逐幀 0 漏（`probeMisses.misses = 0`），兩個都要過。** 探針層檢查每一幀的每個紅色片段是否完全落在該幀遮罩內；
viewer 只取樣部分顯示影格，換頁後第一幀這類短暫的缺口可能沒被取樣到。每一幀同時比對目前頁和上一頁，取框文字吻合度高的那頁；吻合度相同時兩頁都算、取漏最多的。只有框文字確實出現 ≥ 3 個片段的幀才計入（`unconfirmedFrames` 是擷取到上一頁的過渡幀）。
mislabel 一定要用探針建置（`VITE_PERF_PROBE=1`）。以下任一情況，該次判為不合格（`probeMisses.invalid`）：沒有探針、確認幀少於 20、**換頁後超過 200 ms 仍確認不了的幀**（OCR 差的幀最容易漏，不能靠「確認不了」躲掉；PM 2026-12-16）。報告要列出 `unconfirmedFrames` 和 `unconfirmedSinceSwitchMs`（每一幀距離換頁幾 ms）。

**mislabel 第 5 頁（通知標頭和人名＋時間，PM 2026-12-17；選用，`MIS_PAGES=5`，預設輪播 0–4 不含）**：四個角落各一疊通知卡片（帳號＋時間的標頭、App＋時間合併成一框的標頭、App 和時間分開的標頭、網域和 App 名稱對照），中段放聊天清單和動態的「中文人名＋時間」同框、單獨人名和英文對照、聊天預覽「人名：訊息」，以及 3 則社群貼文。已知 App 名稱（LINE、Slack）只以純文字出現：PM 核准的例外，只限這一頁；其他名稱和網域都是虛構的。
- 紅色片段依 `MIS_P5_GROUPS`（`e2e/mislabel-layout.mjs`）分組，輸出 `p5Groups`（每組的探針層漏遮數和各片段次數）：`na`＝hotfix Nh 的範圍（13 段）、`naTopLeft`＝tsai.jh5（沒有 App 名稱的卡片，(4)／Nu 的門檻）和李佩珊（Cp）；組名沿用，PM 12-17 Nu 裁定 (b) 之後 tsai.jh5 的卡片在右上那疊、`naSplit`＝分開的標頭、`unknownApp`＝虛構 App＋「人名：訊息」內文（Cp 會遮，當 Cp 的回歸檢查）、`unknownAppTitle`＝虛構 App、寄件人名字單獨一行（hotfix (4)／Nu 的門檻，PM 12-17；志強在右上、Nina Castell 在右下）、`leftIsolated`＝左緣唯一一張孤立的通知卡（上下 5 行內沒有別的標頭；Nu 左緣偵測的門檻）、`chatPreview`＝通知以外的「人名：訊息」（Cp）。虛構 App 名稱一律帶 Example／範例（ExampleChat、ExampleMail、範例通訊），已知 App（LINE、Slack）只以純文字出現（PM 核准的例外）。
- **版面（PM 12-17 Nu 裁定 (b)）**：真實的 macOS／Windows 通知都在右側，所以右側兩疊是通知；左側兩疊（間距 ≤ 4 行的疊放）是「左緣清單」對照，不要求整張遮，但 Cp 和內容規則該遮的照遮（na、naSplit、unknownApp、李佩珊都要維持 0 漏）；左緣中間只放 1 張孤立卡（`leftIsolated`）。Nu 的門檻：`unknownAppTitle` 0、`naTopLeft` 的 tsai.jh5 遮、`leftIsolated` 0，其他組不能退步。
- `p5KeepInk`：中段貼文內文（不是通知）沒被遮的比例，被遮算誤遮。
- **判定方式**：viewer 的紅色像素分不出組別，第 5 頁的預期漏遮（`unknownApp`、`chatPreview`）會讓整次 FAIL。所以 Nh 的判定分兩次跑：`MIS_PAGES=4` 照一般 mislabel 判定（viewer 0 px、探針層 0 漏）；`MIS_PAGES=5` 只看 `p5Groups.na.misses = 0`（探針層），其他組另列。(4) 的門檻是 `unknownAppTitle` 0 漏，加上 `naTopLeft` 的 tsai.jh5（PM 12-17）；`unknownApp`、`chatPreview`、`naSplit` 要維持 0（Cp 之後的回歸檢查）。

**mislabel 第 6 頁（選用，`MIS_PAGES=6`，PM 2026-12-17，hotfix Ls）**：OCR 把繁體姓氏讀成簡體。繁體頁面裡直接用簡體姓氏字呈現人名（模擬 OCR 輸出），放在句子或版型裡（「X：訊息」「X · 時間」「與X看診」「X已讀」「X先生您好」「負責人 X」「X 10:32」「已轉帳給X」）。紅色片段依 `MIS_P6_GROUPS` 分組，輸出 `p6Groups`：`simpName`（Ls 的門檻，要 0 漏）、`simpCtl`（單獨一框的對照，要維持 0）、`tradEmb`（同樣句子、姓氏繁體：Lb 的門檻，main 上「已轉帳給劉佩君」漏）；`p6KeepInk`＝非人名的對照（「已轉帳給客服中心」「寄給管理處」）的墨色可見比例，被遮算誤遮。這頁不放進第 4 頁，是因為 Ls 之前 main 一定會漏，放進第 4 頁會讓所有 hotfix 的第 4 頁判定 FAIL（PM 12-17）。Ls 的判定：`MIS_PAGES=4` 照一般判定，`MIS_PAGES=6` 看 `p6Groups`。

**mislabel 第 7–10 頁（通知卡片的形狀，PM 2026-12-17；都是選用，`MIS_PAGES=7`／`8`／`9`／`10`）**：右側的通知卡片有淺灰底，紅色是內文和寄件人；使用者決定通知卡片要整張遮。紅色 item 帶 `cell`，只給分格摘要用，判定仍然看全部紅色片段。
- **第 7 頁：App 圖示和標頭在同一列（v8.2.1 Ni，正式門檻 0 漏）**。右側一疊 12 張卡片，第一張的標頭大約在 y 45，也就是整個螢幕擷取時 macOS 選單列下面的位置。圖示是中性色的圓角方塊，裡面放一個字（E、K、訊、Q）或 4 個字母的字（CHAT）。分格：KI／FI＝有圖示、已知／虛構 App；KN／FN＝沒有圖示。卡片間距 6 px，有 3 行的卡片（標頭、寄件人、內文）。
- **第 8 頁：帳號形狀的標頭**（「底線帳號 · 時間」、網域形狀、沒有空白、像網域的短帳號），離右緣遠和近各一疊。v1 規則處理，在那之前只看資訊。
- **第 9、10 頁：頂端 3% 帶的 toast**，對應全螢幕 App 的橫幅，以及分頁擷取時網頁自己的提示；標頭框大約在 y 24。
  - 第 9 頁：`top`＝右上角、已知 App；`topc`＝頂部置中、未知 App（已知缺口，只看資訊）。
  - 第 10 頁：toast 旁邊有通知疊，`topstack`＝toast 的內文、`stack`＝通知疊的內文。
- 只有第 7 頁的 item 可以帶 `rect`（卡片底色 [x, y, w, h, 色]）或 `icon`（[邊長, 底色, 字色, 字]）。多字的圖示，字級會縮到放得進方塊。這兩種 item 的 `segs` 是空的，不進紅點紀錄。

**NOTEXT 硬停（PM 2026-12-17；真實通知量測的前提，使用者在場時才做）**：
- sender 頁的 `globalThis.__anonProbeMode` 或任何一幀 `__anonMasks` 的 `probeMode` 是 `'PERF_NOTEXT'` 時，harness **不產生、不寫任何影像**：viewer 的外露和未確認裁切的 png 一律是 null，`--crops` 寫出 0 個檔。輸出裡會有 `probeMode`、`imagesBlocked`。
- `QA_NOTEXT=1`：宣告這次是 NOTEXT 量測，從一開始就停寫影像；sender 讀不到 probeMode，或 probeMode 不是 `'PERF_NOTEXT'`，就在任何寫入前中止（fail-closed）。
- `QA_FAKE_NOTEXT=1`：只給 harness 自我測試用。在 sender 頁注入 `__anonProbeMode='PERF_NOTEXT'`，確認 0 個影像檔（輸出帶 `fakeNotext`，不能當判定）。自我測試的做法：同一個會外露的情境（例如 `MIS_PAGES=5` 在 (4) 之前的 main 上），不設 `QA_NO_CROPS` 跑三次：對照組（應該有 png）、`QA_FAKE_NOTEXT=1`（必須 0 個檔）、`QA_NOTEXT=1`，搭一般建置（必須中止、0 個檔）。
- **NOTEXT 建置能判定什麼**：探針的框文字是空的，mislabel 的探針層判定（幀的頁別要靠框文字確認）和 p5／p6 分組計數**一律無效**（輸出標 invalid）；外露判定只剩 viewer 和 releasedRedCheck。usability 的誤遮文字和理由分析也不適用。**外露判定和誤遮分析一律用一般的探針建置**；NOTEXT 只用在計時和真實畫面的彙總數字。
- 報告只放彙總數字；`QA_RAW`、`MIS_DUMP`、`USAB_DUMP` 只放本機 scratch，報告完就刪。
- `scripts/mislabel-precheck.mts` 仍然只跑第 0–4 頁：第 5 頁在 Nh 和 (4) 之前有預期的漏遮。

v8 驗收可以用 `MIS_PAGES=0,1,2` 排除第 3 頁（網址），報告要註明；v8.1 起四頁都要跑，而且 0 漏。
`QA_RAW=<scratch 目錄>` 存原始逐幀資料（框文字、遮罩、紅色和墨色片段記錄），離線診斷用。`MIS_DUMP=<scratch 目錄>` 會把每頁 1 幀真實 OCR 的框存下來，給 Node 預檢對齊。`MIS_PAGES=0,1,2` 可以只輪播部分頁面，但報告要註明。
**Node 預檢的 0 漏不能單獨當證據，一定要搭配瀏覽器 mislabel（PM 2026-12-16）。**

**每一輪 policy 改動都要跑 `mislabel`（PM 2026-12-15）**，跑之前先做 box 層級預檢（同一份版面，含 OCR 吃空白、英中黏字、點變逗號的變體，任何紅色值沒遮就結束碼 1）：

```bash
pnpm --filter privacy-egress mislabel-precheck   # CORE=<privacy-core/src/index.ts 的絕對路徑> 可比對別的版本
WEB_FONT_K=1.5 pnpm --filter privacy-egress mislabel-precheck   # 網頁 fontPx = det 框高 ÷ k（v8 起用前端校準的 k；預設 1 ＝ v7 網頁）
```

預檢的框高用網頁實測的 det 框高（16px 字約 19–29 px，跑 20／24／28 三種），fontPx 照網頁的算法；框寬是近似值，通過不代表 E2E 通過，判定以 E2E 為準。

- 情境：`selftest`、`sparse`、`c400`、`c1467`、`scene`、`scroll`、`split`（靜態、確定性的 `splitLongBox` 切段回歸，ADR-013 補充 B）、`flood`（每 100 ms 整頁換字，逼出 rec 時間預算的整框遮蔽，ADR-005 補充 B）、`mislabel`（版面在 `e2e/mislabel-layout.mjs`，每 5 秒換一頁，四頁輪流。第 0 頁：HS／稅則號標籤配上其實是手機、身分證、帳號的值、HS 欄旁的帳號欄、點分隔手機、點逗號混淆的帳號、稅則號＋帳號合成一框。第 1 頁（第七輪）：英文欄頭 Username／Account 底下的帳號欄、社區棟樓戶別、學號、准考證號、4 碼接送碼（標籤形式和欄頭形式）。第 2 頁（第八輪）：VIN（含只剩後段的）、z11 類的會員編號、分機。第 3 頁（第八輪）：網址列和連結文字帶個資（?email=、/user/數字 ID、&token=、會員編號），只遮敏感片段，網址其他部分要保持可讀（目標 ≥ 80%）。紅色值必須 0 px）、`usability`（見下）、`all`。

### usability（誤遮，PM 2026-12-16：和外露 0 px 一起報）

頁面上沒有任何個資，所以**任何遮罩都算誤遮**。版面在 `e2e/usability-layout.mjs`（全部自己畫，不用任何真實品牌；不得用紅色），每 15 秒換一頁：瀏覽器框架、深色搜尋結果、深色遊戲商店網頁、設定面板、原生桌面程式。第 5 頁是選用的簡體中文購物頁（`USAB_PAGES=5`；預設輪播 0–4 不含，和 v8e 基準可比）；第 6 頁是選用的「側欄最上面有網域＋時間」網頁程式（`USAB_PAGES=6`，核心 2026-12-17：驗左上角通知種子會不會把導覽列遮成通知內文）；第 7 頁是選用的「左緣好友清單＋歷史／下載側欄」（`USAB_PAGES=7`，PM 2026-12-17：(4) 的左緣種子不能讓左側誤遮增加；好友暱稱不遮是使用者 12-17 的決定）；第 8 頁是選用的大量「標籤：值」規格表（`USAB_PAGES=8`，約 480 框，核心 12-17：抓 Ns2 這類隨框數暴增的成本，看 incomplete 和分析時間）；第 9 頁是選用的聊天 App 對話清單（`USAB_PAGES=9`，PM 12-17：Nu 的左緣種子只認通知卡片，清單預覽有個資才遮）：一般預覽不能遮；**這頁有 2 列紅色的假個資對照**（王小明＋電話、李美華＋信箱），沒遮會被 viewer 抓成外露，整列預覽記成預期遮蔽，不算誤遮，被遮比例看 `avatarMaskedPct`（應該接近 100）；名字欄被 Ns2 S2 (b) 遮可以接受，判定時另外列；第 10 頁是選用的值班交接看板（`USAB_PAGES=10`，PM 12-17：v8.1.1 的 Ln-n 和 Ic 誤遮檢查）：左欄是「姓氏字開頭的一般詞＋6 字內的受傷／請假／值班」句子，中欄是房源描述句（高樓層、近公園…）和「地點或物品＋編號」（會議室 #302、停車場 B2-15 區…），這兩欄任何遮罩都算誤遮；**右欄有 4 列紅色的假個資對照**（人名＋受傷、人名＋請假、停車證號、倉管編號），沒遮會被 viewer 抓成外露，整列記成預期遮蔽。v8.1 和 main 沒有 Ln-n 和 Ic，這 4 列的外露是已知缺口，只有 v8.1.1 以後適用門檻 0。第 11 頁是選用的工單看板「角色＋名字」（`USAB_PAGES=11`，PM 12-17：v8.2 第一項，「角色｜名字」「角色：名字」在同一框時，只靠規則的版本不遮）：**9 個紅色假名正例**（右上登入區「值班｜名字」，工單欄位「師傅：」「面試：」「承租人：」「負責人：」「承辦人：」「櫃台｜」，以及「Tech: 」「Assignee: 」加英文 2 詞假名；中文用全形符號、不加空白），整格記成預期遮蔽；**14 個負例**（「師傅：待指派」「面試：已完成」「Tech: TBD」「By: system」「Sort by: Name」「Front Desk | 2F」「櫃台｜3 號窗口」「值班｜夜班」等）有遮就算誤遮；沒有頭像。v8.1.2 以前（含目前的 staging）的紅字外露是已知缺口，只有 v8.2 以後適用門檻 0。第 12 頁是第 11 頁的延伸「其他角色詞＋全形直線」（`USAB_PAGES=12`，PM 12-17：Rl v2 把「沒有分隔符號」放寬到全部中文角色詞；真實 OCR 會把全形「｜」讀成「|」或吃掉）：**7 個紅色假名正例**（「客服｜」「主管｜」「業務｜」「店長｜」「組長｜」「Desk｜」加 3 字名，「主任｜」加複姓 4 字名），**8 個負例**（「業務｜林口店」「主管｜會議室」「店長｜推薦款」「客服｜線上服務」「組長｜待定」「主任｜出差中」「Desk｜Open」「業務｜高雄區」）有遮就算誤遮。獨立成一頁，讓第 11 頁的門檻保持可比；Rl v2 以前的紅字外露是已知缺口。第 13 頁「圖片很多的商店」（`USAB_PAGES=13`，PM 12-17，使用者回報真實遊戲商店的封面和海報被遮）：主視覺、5 張無字截圖、10 張封面全是合成圖（漸層、照片狀雜訊、剪影），封面上有美術字假標題（描邊、旋轉、光暈、裝飾字體、漸層字、直排、字距拉開、超出邊框）和小徽章；圖片區域記在 `__qaUsabImages`，輸出另外有 `usability[].images`。封面還有金屬立體字、透視歪斜、被物件擋住、低對比、日文假名，兩張截圖是遊戲畫面（小字 HUD）；有些標題長得像人名、編號或金額。紅色假個資記成預期遮蔽：帳戶區 3 列（手機、email、收件人）、圖片裡 3 組（聊天截圖的電話、歪斜收據的收件人和電話、小字假證件的姓名和身分證號），以及彩色介面卡片（不算圖片）的 email 和手機。所有顏色都滿足 R − G ≤ 100，混色也不會被外露判定當成紅色。第 14 頁「縮圖很多的商店首頁」（`USAB_PAGES=14`）：一條會捲動的橫幅（整條記成圖片區）＋ 6 列 × 9 個小封面，帳戶列 1 個紅色假 email；單獨跑時，run 層級的 `incompleteFrames`（budgetFrac、frameOutcome）就是這頁的數字。第 15–17 頁是 v1 範圍的控制組（選用，`USAB_PAGES=15`、`16`、`17`；紅色＝範圍內、預期遮蔽，一般墨色＝負例）：第 15 頁表單輸入欄位（帳號、顯示中的密碼、email、手機、姓名、生日、身分證字號、信用卡號、地址、頁首沒有標籤的欄位；另有 3 個 8 px、淺色底的自動填入值，是 v1 必須通過的「範圍內但讀不出來」控制組，目前只看內容的規則會漏）；第 16 頁個人資料頁（真實姓名、手機、email 紅色；暱稱、國籍、會員等級等是負例）；第 17 頁網址列和分頁標題（分頁標題、網址參數和歷史紀錄網址裡的 email、電話、身分證號紅色；一般網址、一般標題、訂單編號是負例）；第 18 頁欄位在遊戲美術圖上（`USAB_PAGES=18`；遊戲啟動器的登入畫面，半透明欄位疊在紋理上：值的第一個或最後一個字壓在圖上的深色物件上、值太長被欄位邊界切掉開頭或結尾，用來看紋理上的遮罩往內收時，欄位值的頭尾會不會露出；左邊的美術圖記成圖片區）。第 19 頁網路銀行總覽（`USAB_PAGES=19`；使用者 12-17 的 v1 範圍「自己的錢要遮，商品價格不遮」：帳號、餘額、卡號、應繳金額、交易金額和交易後餘額紅色；日期、交易說明、利率、匯率、行銷金額、商品價格是負例）；第 20 頁購物車／結帳（`USAB_PAGES=20`；購物車小計、運費、折價券、應付總額、最近訂單金額紅色；數量、免運門檻、訂單編號、推薦商品價格是負例，商品縮圖記成圖片區）。第 15、19、20 頁的頁尾另有公司電話和共用信箱（0800、客服專線、門市電話、support@ 等），使用者決定 v1 在列出的區域以外不遮，是墨色負例。第 15–20 頁直接照 v1 範圍畫，v1 以前不是門檻。第 5 頁的說明：簡中的一般詞常以姓氏字開頭（钟表、叶子、陈列、黄金、马上、许多、顾客、陆续、钱包、纪录…），用來量 Lv 和簡體姓氏表會不會把它們當人名遮掉（核心和 AI 科學家 2026-12-16）。輸出的 `capture.usabPages` 記下這次輪播了哪幾頁，報告要註明。需要量測建置（探針的遮罩來源、理由和 `capturedAt`）。

```sh
pnpm --filter privacy-egress e2e -- --base http://127.0.0.1:4190 --scenario usability --runs 1 --seconds 85            # 基準
USAB_GLYPH=0.85 pnpm --filter privacy-egress e2e -- --base http://127.0.0.1:4190 --scenario usability --runs 1 --seconds 85   # 小字版（固定一軸）
USAB_PAGES=5 pnpm --filter privacy-egress e2e -- --base http://127.0.0.1:4190 --scenario usability --runs 1 --seconds 40      # 簡體中文購物頁（選用）
USAB_PAGES=10 pnpm --filter privacy-egress e2e -- --base http://127.0.0.1:4190 --scenario usability --runs 1 --seconds 40     # 值班交接看板（選用，v8.1.1 的 Ln-n／Ic 誤遮＋4 列紅色假個資）
USAB_PAGES=11 pnpm --filter privacy-egress e2e -- --base http://127.0.0.1:4190 --scenario usability --runs 1 --seconds 40     # 工單看板「角色＋名字」（選用，v8.2 第一項；9 個紅色假名＋14 個負例）
USAB_PAGES=12 pnpm --filter privacy-egress e2e -- --base http://127.0.0.1:4190 --scenario usability --runs 1 --seconds 40     # 其他角色詞＋全形直線（選用，第 11 頁的延伸；7 個紅色假名＋8 個負例）
USAB_PAGES=13 pnpm --filter privacy-egress e2e -- --base http://127.0.0.1:4190 --scenario usability --runs 1 --seconds 40     # 圖片很多的商店（選用；圖片內／外的誤遮面積和來源）
USAB_PAGES=14 pnpm --filter privacy-egress e2e -- --base http://127.0.0.1:4190 --scenario usability --runs 1 --seconds 40     # 縮圖很多的商店首頁（選用；單獨跑，看 incompleteFrames）
USAB_PAGES=15 pnpm --filter privacy-egress e2e -- --base http://127.0.0.1:4190 --scenario usability --runs 1 --seconds 40     # v1 控制組：表單欄位（16 個人資料、17 網址列和分頁標題、18 美術圖上的欄位同樣單獨跑）
USAB_PAGES=19 pnpm --filter privacy-egress e2e -- --base http://127.0.0.1:4190 --scenario usability --runs 1 --seconds 40     # v1 控制組：網路銀行總覽（自己的錢：帳號、餘額、卡號、交易金額；20 購物車／結帳同樣單獨跑）
USAB_PAGES=21 pnpm --filter privacy-egress e2e -- --base http://127.0.0.1:4190 --scenario usability --runs 1 --seconds 40     # v1 控制頁：瀏覽器頂部＋網頁郵件（使用者 staging 實測回報的誤遮：擴充圖示、書籤 favicon、logo、頭像、側欄圖示、游標、分享提示列、封面字；看 usability[].zones）
USAB_GLYPH=0.75 …                                    # 壓力測試
USAB_CAPTURE=3024x1964 USAB_DPR=2 USAB_LAYOUT_SCALE=2 [USAB_SHIFT=408] …   # Retina 真實尺寸（看右半部用 SHIFT）
USAB_DUMP=<scratch 目錄> …                            # 每頁存 1 幀真實 OCR 的框和遮罩，給 Node 預檢對齊（不得指向 repo）
```

- 輸出的 `usability[]`（每頁）：`maskedAreaPct`（遮罩聯集 ÷ 版面面積，每 4 px 取樣），以及依來源和理由分類的 `bySourcePct`、`byReasonPct`；`flips` 和 `flipsPerSec` 是靜止頁上遮罩狀態的切換次數（閃爍）；`avatarMaskedPct` 是「預期遮蔽區域」的被遮比例（欄位名是沿用的；目前只有第 9、10 頁紅色假個資的列，應該接近 100；其他頁沒有預期區域，值是 null）。**頭像不再算預期遮蔽**：使用者 2026-12-17 決定頭像不遮，頭像被遮就算進 `maskedAreaPct` 的誤遮；瀏覽器工具列的頭像目前會被 OCR 偵測成讀不出的框（REC_LOW_CONF，依使用者「讀不出的框要遮」的決定），這部分是已知誤遮；`topMaskedText` 列出被遮的文字和理由。
- 有記圖片區域的頁（第 13 頁）另外輸出 `usability[].images`：`imageAreaPct`（圖片占版面）、`maskedInImagesPct`（圖片內被遮的比例）、`maskedOutsideImagesPct`（圖片外被遮的比例；兩者都不含預期遮蔽區域）、`bySourceInImagesPct`／`byReasonInImagesPct`（圖片內各來源／理由的面積，占圖片面積的 %）、`topMaskedTextInImages`（圖片內被遮最多的框文字，空白框記成「(空白)」）。
- 有記元件區的頁（第 21 頁，QA 2026-12-18）另外輸出 `usability[].zones`：每個元件類別（`favicon`、`bookmarkName`、`bookmarkHead`（書籤名稱開頭約 20 px，看 favicon 的遮罩有沒有吃掉名稱開頭）、`ext`（擴充圖示）、`toolbarIcon`、`siteIcon`、`logo`、`avatar`、`cursor`、`shareBar`（分享提示列）、`coverTitle`（封面上的美術字）、`price`（商品價格）、`plainText`（一般介面文字））的 `items`（元件數）、`maskedAreaPct`（被遮面積占該類別面積的 %）、`itemsTouchedPct`（至少一格被遮的元件比例）；都不含預期遮蔽的格子。紅色（預期遮蔽）只有 3 處：分頁標題裡的 email、收件人欄位的值（I 形游標停在上面）、正文一行裡被箭頭游標壓住的 email（量游標改變 OCR 讀到的字以後會不會漏遮）。
- `recBudget`（所有情境）：因 rec 預算被整框遮的幀數和框數，以及分析時間。
- 換頁後 2 秒內的幀不計。每次報告都要列基準和小字版兩個數字。
- 結束碼：有外露、跨來源請求、分享沒開始或中途終止時為 1。
- 次要檢查（只在量測建置）：`secondary.geometry`（探針影格中文字為空的框 ⊆ 遮罩聯集）與 `secondary.viewerSpot`（用 viewer 像素抽查對上的探針影格：空文字框內沒有紅色像素，也沒有「每個對上影格都說要遮」位置的亮色像素；多幀同時對上而意見不一的亮色只列在 `brightUnconfirmedPx`。比對核心是 `e2e/spot-core.mjs`，自我測試是 `test/spot-core.test.ts`）。只報告，不影響結束碼；加 `--strict-geometry` 才會。外露與未確認亮色的截圖寫到 OS 暫存目錄（`--crops` 可改，但必須在 repo 之外，指向 repo 內會直接結束）。報告只放路徑和描述，PNG 一律不進 repo。
- 用量測建置（`VITE_PERF_PROBE=1`）才有 capture→release 延遲與自檢細節；外露檢查不需要探針。
- 結果與方法見 `docs/acceptance/web-final-rerun-2026-12-14.md`。

### 入口（`QA_ENTRY`，QA 2026-12-18）

B2（主持人先建立測試）上線以後，受測者不再從首頁開始，sender 頁也沒有 `#room-link`。harness 有兩種入口：

- `QA_ENTRY=auto`（預設）：`/host.html` 回 200 而且頁面裡有 `btn-create`，就用 host；否則用 legacy。所以同一份 harness 在 B2 之前的建置走 legacy，之後走 host，不用另外設定。
- `QA_ENTRY=host`：
  1. 觀看端的瀏覽器開 `/host.html`，按 `#btn-create`，從 `#invite-link` 拿受測者連結（`/#s=…`）。如果出現 `#create-network`，按 `#btn-create-retry` 重試一次。
  2. sender 開受測者連結，同意以後跑 S2，接著 `#btn-next` → `#btn-pick`。
  3. 主持人頁按 `#btn-view`。觀看畫面在同一頁裡出現，不換頁，所以不會觸發 beforeunload。之後和舊的觀看頁一樣看 `#stage` 的 video。
- `QA_ENTRY=legacy`：舊流程（首頁 → `#btn-next` → `#room-link` → 觀看端開那個連結）。
- 輸出的 `entry` 記下這次實際用了哪一個入口，報告要註明。判定時，B2 的建置必須是 `host`。
- 主持人頁和觀看頁在同一個 context，所以跨站請求、NOTEXT 和 `QA_BACKGROUND` 的規則都和舊的觀看頁相同。
- 本機的 wrangler 設定要照 B2 的 `deploy/staging/wrangler.jsonc`：`run_worker_first` 要有 `/session` 和 `/session/*`，還要有 `SESSION_RATE_LIMITER` 和 privacy-core/session 的 alias。`ALLOWED_ORIGINS` 一定要設成本機的 origin，不可以留空：留空的話 Worker 不檢查 Origin，2026-12-18 那個「同源 GET 被擋」的錯就測不出來。

### 背景分頁模式（`QA_BACKGROUND=1`，前端 2026-12-17，預設關閉）

真實使用者分享的是別的視窗，sender 分頁通常在背景或被最小化。這個模式量「sender 頁 hidden 時」的外露、心跳和放行。

```bash
QA_BACKGROUND=1 QA_RAW=<repo 外的目錄> QA_NO_CROPS=1 pnpm --filter privacy-egress e2e -- --base http://127.0.0.1:4190 --scenario flood --runs 1 --seconds 540
```

- **為什麼不用 Playwright 的 sender 頁**：Playwright 對每個頁面開 `Emulation.setFocusEmulationEnabled`，Chrome 因此把頁面當成「被擷取中」，最小化、背景分頁、headless 都還是 `visible`。用 Playwright 量到的「背景」結果都無效。
- sender 頁改由 `e2e/rawcdp.mjs` 驅動：自己啟動 Chrome（暫存 `--user-data-dir`、`--remote-debugging-port=0`，只從這個暫存 profile 的 `DevToolsActivePort` 讀連接埠和端點，對不上就拒絕，絕不連到別的 Chrome）；預設 headless。viewer 仍是 Playwright（另一個 headless 瀏覽器，保持 visible）。
- **外送監看**：sender 頁和它的 dedicated worker（analysis worker：OCR 和模型檔都在裡面；worker 裡再開的 worker 也算）、iframe 都用 `Target.setAutoAttach`（flatten）接上。worker 先暫停，到 `Network.enable` 好了才放行。`Network.requestWillBeSent` 和 `Network.webSocketCreated` 都算進 `crossOrigin`（比前景多看 WebSocket；ws／wss 和同主機的 http／https 視為同源）。
  - 出現 http(s) 的 service worker／shared worker（不在監看範圍），或子 session 沒接好 → 寫進 `crossOrigin`（`bg-unmonitored-target:…`／`bg-attach-failed:…`），這一次判不合格。
  - 輸出 `background.crossOriginCoverage`（`page+workers+websocket` 或 `incomplete`）、`attachedTargets`。Chrome 內建的 `chrome-extension://` service worker 只列在 `internalTargets`。
- 流程：開頁後視窗馬上最小化（headless 也一樣：headless 的視窗沒最小化時，作用中的分頁永遠是 visible）→ 設定階段在自己的 CDP 連線開 focus emulation（頁面算 visible：從沒 visible 過的頁面，Chrome 不會開始播放 media，app 會停在 select；真實使用者設定時也是看著分頁的）→ viewer 收到畫面後關掉 → sender 頁 hidden。關掉後確認 `visibilityState`，不是 `hidden` 這一次判 error。
- hidden 頁的計時器會被節流，所以合成頁改由 Node 每 100 ms 透過 CDP 繪製（模擬一直在更新的真實螢幕來源）。
- `QA_TICK_LABEL`（背景模式預設開）：合成頁右上角畫 `TK<tick>`，探針層用 OCR 讀到的編號直接對 tick（hidden 頁的影格可能比 lag 2 更舊，不用編號會出現 ambiguous 的假漏遮）。
  - 一致性：整幀剛好讀到一個 `TK`，而且對到的 tick 內容分數 ≥ lag 0–2 候選的最高分（最高分是 0 時要求 ≥ 1；編號本身不算分）。
  - 不符合、讀不到、或找不到那個 tick 的幀，照原本的保守做法（取漏最多的）。
  - 輸出 `probeMisses.tickLabel`（resolved／notFound／unread／inconsistent（multiRead＋lowScore）／lagMax）。
  - 開了以後右上角多一個「TK…」文字框：usability 的誤遮數字不能和沒開的基準直接比。
- 輸出 `background`：sender 的 visibility 變化、hidden 秒數、心跳送出／收到的間隔摘要（hidden 後 0–5 分、≥ 5 分；Chrome 的 intensive throttling 從 hidden 5 分鐘起）。只有時間戳，不記內容。
- 環境墊片（只在背景模式）：`outerWidth`／`outerHeight` 釘成 inner（小視窗加 viewport 模擬會讓 app 的縮放檢查誤判）。CDP 回傳值：頂層 NaN／Infinity 照樣，巢狀的會變成 null（和 Playwright 不同，量測值不依賴它們）；大物件分段取回。
- `QA_BACKGROUND_HEADED=1`：有畫面的 Chrome，開了馬上最小化。**會出現在使用者螢幕上，每次都要先經 PM 取得使用者同意**；結束時只關自己啟動的 PID（`QA_BACKGROUND_PIDFILE` 可寫出 PID 給外部的 watchdog；headless 也適用）。
- 沒設 `QA_BACKGROUND` 時，所有既有情境的行為不變（新程式全部在旗標後面；`QA_TICK_LABEL=1` 也可以單獨在前景用）。
