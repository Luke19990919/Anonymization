# 主持人先建立工作階段：signaling 契約草案 v2（第八輪，待核心工程師複審、PM 裁定）

- 作者：前端。v1 寫於 2026-12-16；v2 同日改寫，納入核心工程師的三輪 review（A1–E；第二輪：offer 也轉 sharing、sender 的 TURN 憑證、CORS preflight；第三輪：連線半斷時取代舊連線、休眠時保留 join 標記、分享中到期、舊連結等不到主持人），以及 PM 的兩項裁定（所有結束路徑都要 terminate；「used」從第一個遮蔽後影格放行起算）。
- 依據：
  - ui-spec v0.3 §4A（H1–H3、E0）與 §4A.6 的 C1–C7；
  - ADR-002：Room ID 放在 fragment、connect-src、不用 DataChannel、控制訊息走信令；
  - ADR-003 §4：一個連結一位觀看者；
  - contracts.md §3。
- 狀態：**PM 2026-12-16 核准**，見 §6 的裁定。狀態機、DO 相容性和憑證做法經核心工程師 review 通過，包含連線半斷時取代舊連線的修正。依 PM 排序，在語意模型之後實作。依 PM 排序，在語意模型接入之後才實作。

## 1. 現況

- 受測者（sender）在 S2 自己產生 128-bit 的 roomId，再把 `view.html#room=…` 傳給管理者。
- 信令 Worker 的 `/room/:id?role=` 用 `idFromName(roomId)` 取得 Durable Object（DO）。第一次連線就隱含建立房間。房間沒有伺服器端狀態，只有連線。
- `/turn-credentials` 只檢查 roomId 的格式。
- 角色占用時用 4409 關閉。

## 2. 提案

### 2.1 角色不變

WebSocket 的角色仍是 `sender`（受測者，送出遮蔽後的畫面）和 `viewer`（主持人）。主持人頁 `/host` 在 H3 以 viewer 身分加入。**媒體流向不變**。訊息白名單只改 `join` 的欄位（§2.5）。

### 2.2 工作階段端點（C1）

都在信令 Worker 上。CORS 和 Origin 檢查照現有的 `ALLOWED_ORIGINS`。

| 端點 | 呼叫者 | 內容 | 回應 |
|---|---|---|---|
| `POST /session` | 主持人頁（H1 選完產品類型後） | `{ domain }`，只接受設定檔裡白名單內的代碼 | `201 { sessionId, hostKey, expiresAt }`；超過限速回 `429` |
| `POST /session/:id/checked` | 主持人頁（H2d 確認後） | `{ hostKey, fingerprint }` | `204`；hostKey 錯誤回 `403`；狀態不對回 `409`；不存在或已到期回 `404` |
| `GET /session/:id` | 受測者頁（E0） | — | `{ state, domain, fingerprint? }`；不存在或已到期回 `404` |

- `sessionId` 和 `hostKey` 都是伺服器用 `crypto.getRandomValues` 產生的 128-bit 值。sessionId 沿用 roomId 的格式 `^[0-9a-f]{32}$`。
- DO 仍用 `idFromName(sessionId)`，**同一個 DO 同時是工作階段和房間**。
- **限速（B10）**：`POST /session` 依 IP 套用 `SESSION_RATE_LIMITER`。這是新的 Workers Rate Limiting binding，做法比照 `TURN_RATE_LIMITER`，暫定每分鐘 10 次。Origin 檢查擋不住非瀏覽器的請求，所以要靠限速。主持人身分驗證（Access）仍列在 §6 待決 2。
- **查詢不建立狀態（C12）**：`GET /session/:id` 碰到隨機的 id 時，會建立空的 DO，但不寫入任何 storage，所以成本可以忽略。只有 `POST /session` 會寫入 state。

### 2.3 伺服器端狀態與狀態機

DO storage 只存下列欄位，**沒有任何個資、畫面內容、IP 或使用者識別**：

| 欄位 | 內容 |
|---|---|
| `state` | `created`、`checked`、`joined`、`sharing` 或 `used` |
| `domain` | 產品類型代碼 |
| `fingerprint` | C4 指紋（§2.7） |
| `hostKeyHash` | sha256(hostKey) |
| `resumeHash` | sha256(resumeSecret)，sender 第一次 join 時寫入 |
| `expiresAt`、`deleteAt` | 時間戳 |

狀態必須放在 storage，不能只放在記憶體（C13）：DO 休眠後記憶體會清空。現有的 `limiters` 只放在記憶體，休眠時重置是可以接受的。

**狀態轉移**

| 狀態 | 事件 | 結果 |
|---|---|---|
| — | `POST /session` | `created`。alarm 設在 `expiresAt`（建立後 2 小時）。 |
| `created`、`checked` | `POST /checked`（hostKey 正確） | `checked`。重複送出時，用新的指紋覆蓋。其他狀態回 `409`（A4）。 |
| `checked` | sender join（帶 resumeHash） | `joined`。存入 resumeHash。 |
| `joined` | sender 斷線，還沒放行過任何影格 | 回到 `checked`，不設 alarm（PM：還沒開始分享就離開不算 used）。下一個進來的 sender 會用新的 resumeHash 覆蓋。 |
| `joined` | 收到 `lastReleaseAgeMs ≥ 0` 的 heartbeat，**或** sender 的第一個 `offer`，以先到者為準（§2.4） | `sharing`。**expiresAt 重設為從這一刻起 3 小時**（PM：硬上限，不再延長），alarm 也跟著改。 |
| `sharing` | sender 斷線 | 維持 `sharing`。alarm 設在 now + `RESUME_GRACE_MS`。 |
| `sharing`（sender 不在線） | sender join，帶 resumeSecret，而且 sha256 比對成功 | 維持 `sharing`。刪除重連 alarm，改回 `expiresAt` 的 alarm。 |
| `sharing` | 重連 alarm 觸發 | `used`。 |
| `joined`、`sharing` | sender 送出 `terminate`（任何理由） | 立即轉成 `used`，不等 alarm。 |
| 任何狀態 | 到了 `expiresAt` | 刪除，關閉所有連線（分享中也一樣，見 §6 裁定 3）。`sharing` 時到期，sender 和 viewer 都以 **`4411`（time_limit）** 關閉（§6 裁定 7）；其他狀態照舊以 `4404` 關閉。 |
| `used` | — | `deleteAt = now + 10 min`，alarm 改設在 deleteAt。viewer 先收到 `peer-left`，接著以 `4410` 關閉（A4：不保留到刪除；主持人頁顯示「本次測試已結束」）。 |

- **alarm（A2、A3）**：每個 DO 只有一個 alarm。設定值一律是「最近的到期點」，也就是 `min(expiresAt, deleteAt, 重連期限)` 中有效的那一個。
  - alarm 觸發時，handler 依目前時間判斷要做什麼：轉成 `used`，或是 `storage.deleteAll()` 並關閉所有連線。
  - **每個請求和每則訊息都要先檢查 `expiresAt`**，不能只靠 alarm。alarm 可能延遲或重試。這樣發現 `sharing` 已到期時，一樣以 `4411` 關閉連線，再刪除。
- **原子性（A4）**：從「讀取 state」到「寫入新 state」之間，不能有其他 `await`，只能是 storage 讀取和寫入本身。DO 的 input gate 會在 storage 操作期間擋住其他事件，所以兩個 sender 同時進來時，只有一個能成功。這點會寫在程式註解裡。
- **用過的連結（C7）**：狀態一旦離開 `joined`、進入 `sharing`，就只有持有 resumeSecret 的那位受測者能重連。其他人一律不能再用這個連結。到期時間仍然有效。

### 2.4 「已放行」怎麼讓 DO 知道（PM 裁定 2）

DO 看不到媒體。現有的 heartbeat 已經帶 `lastReleaseAgeMs`，`-1` 表示還沒放行過任何影格，所以不需要新增訊息型別。

- DO 在 `joined` 狀態收到下列任一個訊息，就轉成 `sharing`，以先到者為準：
  - 第一個 `lastReleaseAgeMs ≥ 0` 的 heartbeat；
  - sender 的第一個 `offer`。
- 收到 offer 也轉成 `sharing`（核心 review）：這樣 DO 就不必依賴受測者端「offer 之前一定先放行過一幀」的順序。
  - 將來如果有人把 offer 提前，例如 track 先加上去、影格後到，heartbeat 帶的會是 -1，但 offer 本身就會讓 DO 轉成 `sharing`。
  - 這比 PM 的定義（從第一個放行的影格起算）稍微保守，但方向一致：只會讓連結提早作廢，不會讓它被重複使用。
- **送出時機（必要）**：受測者頁在 `maybeConnect()` 建立 WebRTC offer **之前**，同步送出一則 heartbeat。到這個時候，release gate 已經放行過第一張影格，viewer 也已經加入。
  - heartbeat 和 offer 走同一條 WebSocket，依序送達，DO 也依序處理。所以**任何一張影格到達 viewer 之前，DO 一定已經轉成 `sharing`**。
  - 空窗的上限是 0 張影格到達 viewer。如果在送出 heartbeat 和送出 offer 之間斷線，DO 可能還停在 `joined`，但這時 offer 還沒送出，viewer 不可能收到任何影格。所以回到 `checked`、讓連結可以重新使用是正確的。
- 現有每秒一次的週期 heartbeat 不變。
- 這個定義會稍微偏保守：本機放行了、但 WebRTC 還沒連上就斷線，也會算成已開始分享，因為 heartbeat 在 offer 之前就送了。這個方向只會讓連結提早作廢，不會讓它被重複使用。

### 2.5 加入的條件與憑證（A1、B6–B9）

**憑證不放在 URL（B7）**：`/room/:id?role=` 的 URL 可能出現在 Cloudflare 的請求紀錄裡，而且瀏覽器的 WebSocket 不能設 header。所以 hostKey 和 resumeSecret 都放在**第一則 `join` 訊息**裡。DO 在收到合法的 join 之前，不轉送也不接受其他訊息；5 s 內沒有收到 join 就關閉連線。
- **休眠**：「這條連線送過合法的 join 了沒」要用 `serializeAttachment` 存在連線上，例如 `{ role, joined: true }`，不能只放在記憶體。
  - 5 s 的 join 逾時用 `setTimeout`：計時期間 DO 不會休眠。
  - 休眠喚醒後，沒有 `joined` 標記的連線，收到第一則非 join 的訊息就直接以 `1008` 關閉。

`join` 的白名單欄位改成：

```ts
type JoinMsg =
  | { type: 'join'; role: 'viewer'; hostKey: string }                              // 32 hex
  | { type: 'join'; role: 'sender'; resumeHash: string; resumeSecret?: string };   // resumeHash 64 hex；resumeSecret 32 hex，只在重連時帶
```

- 轉送給對方的 join 會重新序列化成 `{ type: 'join', role }`，**憑證永遠不會轉送出去**。

**viewer 的加入條件**

| 檢查 | 結果 |
|---|---|
| 不存在或已到期 | `4404` |
| sha256(hostKey) 和 hostKeyHash 不同 | `4403`（新增） |
| 狀態是 `used` | `4410` |
| 狀態是 `created`、`checked`、`joined` 或 `sharing`，沒有 viewer 在線 | 接受 |
| 同上，但已經有 viewer 在線 | hostKey 已經驗證成功，所以**取代**舊的 viewer：舊連線以 `4000`（replaced）關閉，接受新的。持有 hostKey 的就是同一位主持人，所以不違反「一個連結一位觀看者」 |

**sender 的加入條件**

| 狀態 | 結果 |
|---|---|
| 不存在或已到期 | `4404` |
| `created` | `4412`（not_checked） |
| `checked` | 接受，存入 resumeHash，轉成 `joined` |
| `joined`，帶 resumeSecret，而且 sha256 和 resumeHash 相同 | **取代**：舊的 sender 連線（如果還在）以 `4000` 關閉，接受新的 |
| `joined`，沒帶 secret 或 secret 錯誤 | `4409` |
| `sharing`，帶 resumeSecret，而且 sha256 和 resumeHash 相同 | 接受（重連）。舊的 sender 連線如果還在，以 `4000` 關閉並**取代**；重連 alarm 如果有設，就刪除 |
| `sharing`，沒帶 secret 或 secret 錯誤 | `4410` |
| `used` | `4410` |

- **連線半斷（核心 review）**：網路突然斷掉時（切換 Wi-Fi、筆電闔上），DO 端的舊 WebSocket 可能很久都不會觸發 `webSocketClose`。所以憑證比對成功時，一律關閉舊的同角色連線，改接受新的。否則帶著正確憑證的重連，會被自己的舊連線擋下；sharing 時回的 4410 還是永久作廢。
  - 舊連線被 `4000` 關閉時，DO 不會對它觸發「sender 斷線」的轉移：關閉前先把它的 attachment 標成 `replaced`，`webSocketClose` 看到這個標記就忽略。
  - 對方不會收到 `peer-left`，改收到新的 `join`。
- **雜湊比對（B8）**：先 sha256，再用 `crypto.subtle.timingSafeEqual` 比較兩個 32 bytes 的雜湊。128-bit 的隨機值不需要慢雜湊。
- **TURN 憑證（B6）**：`/turn-credentials` 改成 `POST`，body 帶 `{ sessionId, role, hostKey?, resumeSecret? }`。
  - viewer 必須通過 hostKey 驗證。
  - sender：`checked`、`joined` 時照常發放。`sharing` 時必須帶 resumeSecret，而且比對成功，否則任何拿到連結的人都能在分享中拿到 TURN 憑證。`created`、`used` 時拒發。
  - 憑證一樣不放在 URL query。
- **CORS preflight**：`POST /session`、`POST /session/:id/checked`、`POST /turn-credentials` 都帶 JSON body，瀏覽器會先送 `OPTIONS`。三個端點都要處理 `OPTIONS`，回應 `Access-Control-Allow-Origin`（只回允許的 Origin）、`Allow-Methods: POST`、`Allow-Headers: content-type`。正式回應也要帶 CORS header。
- **resumeSecret**：受測者頁在 S2 產生 128-bit 的值，只存在分頁記憶體。分頁重新整理或關閉後就沒了，這時視同斷線，到期後轉成 `used`。
- **主持人分頁重新整理（B9，PM 裁定 4）**：**先嘗試恢復**。
  - hostKey 和 sessionId 存在 `sessionStorage`：只在這個分頁有效，關掉分頁就消失。sessionStorage 只放這兩個值，不放其他東西。
  - 重新整理後，先查詢 `GET /session/:id`，再帶 hostKey 以 viewer 身分重新加入。舊的 viewer 連線如果還在，會被取代（4000）。
  - sessionStorage 沒有值，或工作階段已失效（`404`、`4403`、`4410`），才重建工作階段。
  - 主持人結束測試或工作階段轉成 `used` 時，清除 sessionStorage。

### 2.6 連結（C2、C3）

`<origin>/#s=<sessionId>&d=<domain>&c=1`

- 全部放在 fragment，不會送到伺服器，也不會出現在 Referer（ADR-002 §1）。
- `d` 和 `c` **只給 E0 的 UX 用**。遮蔽流程（pipeline、worker、classify、模型）不讀這兩個值。E0 的判斷以 `GET /session/:id` 的伺服器狀態為準，所以竄改 `d` 或 `c` 都不會改變任何遮蔽結果。
- 主持人的觀看端由 `/host` 自己持有 sessionId 和 hostKey，不再需要 `view.html#room=` 連結。

### 2.7 遮蔽程式指紋（C4、D14、D15）

```
fingerprint = sha256_hex( UTF-8( JSON.stringify([
  "anon-fp-v1",
  rulesDigest,                 // RULES_FINGERPRINT.digest（64 hex）
  modelSha256 ?? "none",       // 鎖檔的模型 sha256；旗標關閉時是 "none"
  threshold === null ? "none" : threshold.toFixed(6),   // 固定 6 位小數的字串
  uncertainPolicy,             // 字串
  buildId                      // Vite 建置 id（define 注入）
]) ) )
```

- 用 JSON 陣列避免直接串接時的歧義，各欄位也都是固定格式的字串。實作時加上測試向量，至少三組：旗標關閉、旗標開啟，以及只有 threshold 不同。
- 這只是**部署一致性的 UX 關卡**，不是安全邊界。受測者端的遮蔽永遠用它自己載入的規則和模型，S2 的 verifyModelBinding 照常執行。
- 主持人頁在 H2d 送出指紋；受測者頁在 E0 用自己算出的值比對，不同就停在 `.versionChanged`。

### 2.8 不改的事

- 除了上述端點，不新增任何對外資料流。端點只收發 ID、產品類型代碼、指紋、雜湊和時間。
- 不記錄 sessionId、hostKey、resumeSecret 或 SDP。現有的 Worker 沒有 console.log，新程式碼也一樣。
- 不用 DataChannel；控制訊息照舊走信令 WebSocket。
- H2 的畫面和分析結果只存在主持人分頁的記憶體裡（C6），**不經過信令**。

## 3. 和現有 DO 房間的相容性（C11）

- DO class 和 binding（`ROOMS`）不變。新的狀態存在同一個 DO 的 storage，不需要 migration。
- **舊流程在預設下就會被拒絕**：舊的房間沒有 storage，新的檢查找不到 state，就會回 `4404`。停用舊流程不需要多寫程式。
- 不做過渡期（PM 裁定 1）：舊流程在同一個部署就停用，不加 `LEGACY_ROOMS`。
- 受測者端：
  - 刪除 S3「把連結傳給管理者」這一步，S2 不再產生 roomId（ui-spec §4A，刪除後通知設計師）；
  - S2 改成讀取 fragment 的 sessionId，產生 resumeSecret；
  - E0 在 S1 之前查詢 `GET /session/:id`。

## 4. worker 的生命週期（PM 裁定 1，已經實作）

所有結束路徑都會 `worker.terminate()`。檢查由 `apps/web/test/worker-lifecycle.test.ts` 負責。

| 結束路徑 | 怎麼結束 worker |
|---|---|
| 分享中：使用者停止、privacy_failure、performance_insufficient、斷線、取消準備 | 都經過 `stopAll()`，它會呼叫 `pipeline.stop()`（裡面是 `worker.terminate()`）和 `worker?.terminate()` |
| pipeline 內部的 fatal：worker error、裝置遺失、持續失敗、逾時、來源結束 | `fatal()` 會先呼叫 `stop()`，再呼叫 `onFatal`，接著走 `endSession` |
| S2：任何一項失敗、版本不一致擋下、重試 | `dropWorker()` |
| 分頁關閉（pagehide） | 分享中走 `endSession`；S2、S3 時走 `dropWorker()` |
| worker 啟動失敗 | `startAnalysisWorker` 的 catch 會呼叫 `terminate` |

## 5. 測試（signaling 單元測試和 QA 的 E2E）

- **狀態機**：
  - `joined` 時斷線，回到 `checked`，重新進入成功；
  - `sharing` 時用正確的 resumeSecret 重連成功；
  - 用錯誤的 secret 或沒有 secret，以 `4410` 拒絕；
  - grace 期間有第二個 sender 搶入，以 `4410` 拒絕；
  - 兩個 sender 同時 join，只有一個成功；
  - 連線半斷：舊連線沒關，帶正確 resumeSecret 的 sender，或帶正確 hostKey 的 viewer 重新加入，結果成功，舊連線以 `4000` 關閉；舊連線之後的 close 不觸發斷線轉移；
  - joined 時，沒帶 secret 的第二個 sender 以 `4409` 拒絕；
  - 休眠喚醒後，沒有 joined 標記的連線送出非 join 訊息，以 `1008` 關閉；
  - alarm 轉成 `used`；`used` 之後 10 分鐘刪除；到期之後回 `404`；
  - `POST /checked` 在 `joined` 或 `sharing` 時回 `409`；
  - `created` 時 sender 加入，以 `4412` 拒絕；
  - `sharing` 到期（alarm 觸發，或 alarm 還沒觸發但訊息先到）：sender 和 viewer 都以 `4411` 關閉；`joined` 等其他狀態到期仍以 `4404` 關閉。
- **放行**：
  - 第一次放行時，heartbeat 在 offer 之前送出；
  - DO 要在收到 `lastReleaseAgeMs ≥ 0` 之後才轉成 `sharing`，收到 `-1` 不轉；
  - 只收到 offer（heartbeat 一直是 -1）也會轉成 `sharing`。
- **viewer 驗證**：沒有 hostKey 或 hostKey 錯誤，以 `4403` 拒絕；TURN 憑證的 viewer 端也要驗證。
- **sender 的 TURN 憑證**：`sharing` 時沒帶或帶錯 resumeSecret，就拒發。
- **CORS**：三個 POST 端點的 `OPTIONS` preflight 都正確回應；不允許的 Origin 不回 `Allow-Origin`。
- **憑證不外洩**：轉送出去的 join 不含 hostKey 和 resumeSecret；URL 不含任何憑證；程式碼沒有任何 log。
- **限速**：`POST /session` 超過限制回 `429`。
- **指紋**：測試向量（§2.7）。
- **E2E**：
  - 竄改連結（C3）：改掉 `d` 和 `c` 之後，遮蔽結果逐位元組相同；
  - 用過的連結停在 `.expired`；沒有檢查過的工作階段停在 `.notReady`；指紋不同停在 `.versionChanged`；
  - 分享到期：受測者頁收到 `4411` 進 S6，導言是 `sender.stopped.lead.timeLimit`，不進 S8；主持人頁到期前 10 分鐘出現提示，到期後進 ended（`viewer.ended.timeLimit.*`），不進 lost。
- **錄影的檢查清單**（ADR-016 草稿，r9 才實作；PM 2026-12-17 要求先寫進這裡）：
  - 結構測試：recorder（MediaRecorder 或 WebCodecs）的來源，**就是 transport 送給 WebRTC 的那一條 track**；不能用 `clone()`，也不能另外呼叫一次 `captureStream()`。
  - 結束的順序固定：recorder stop（等最後一次 dataavailable）→ `wipe()` → 最後一個 fragment 的時長補到 stop 時間，上傳並送 final。recorder 一定要在 `wipe()` 之前停止，不然可能錄進一張全遮色的影格；上傳用的是記憶體裡已經編碼好的資料，不用等它上傳完才 wipe。
  - 停住的空洞在錄影端、上傳之前補：只改 trun 裡的樣本時長，大小不變；不動像素，也不重送影格。不在 canvas 上自畫，所以「只畫放行影格」的不變條件維持原樣。
  - 發生故障時：不自畫，recorder 直接停止，記憶體裡的分段丟掉、不上傳，再送 ABORT。
  - 受測者端在 IndexedDB、OPFS、下載資料夾都沒有影片。

## 6. PM 裁定（2026-12-16）

1. **舊流程在同一個部署就停用**，不開 `LEGACY_ROOMS`。staging 只有假資料，沒有要過渡的使用者。§3 的過渡選項不實作。
2. **主持人身分驗證**：staging 整站已經有 Access，本輪不加。公開上線前要怎麼驗證主持人，由 PM 列進給使用者的待決清單。`POST /session` 照做依 IP 限速。
3. **時效**：工作階段 2 小時、`used` 之後 10 分鐘刪除、`RESUME_GRACE_MS` 30 s、`POST /session` 每分鐘 10 次。
   - 分享中到期選 (a)：進入 `sharing` 時，把 expiresAt 重設為從那一刻起 3 小時。這就是硬上限，不再延長。
   - 到期前 10 分鐘，主持人端要看到提示。DO 在 `sharing` 時把 expiresAt 放進 `GET /session/:id` 的回應，主持人頁自己計時。
   - 文案（設計師 12-16，ui-spec §4、§2.3）：`viewer.expiry.title`／`.body`，`{time}` 是 expiresAt 換算的本地 HH:MM，不做每秒倒數。到期後 `.stage` 進入 ended，用 `viewer.ended.timeLimit.title`／`.body`。
   - 主持人頁分辨到期和斷線：收到 `4411`，或連線在 expiresAt 前後 60 秒內關閉，都當成到期進入 ended，不進 lost。
4. **主持人分頁重新整理**：先嘗試恢復（hostKey 和 sessionId 存在 sessionStorage），失敗才重建，見 §2.5。
5. 受測者還沒開始分享就離開、之後重新進入：PM 確認符合裁定。
6. 舊連結等不到主持人：沿用 S4 的「等候觀看者」逾時提示。設計師已改寫 `sender.preparing.error.viewerTimeout`，key 和按鈕不變。
7. **分享到期的專用 close code（設計師提案，PM 12-16 核准）**：`sharing` 到了 expiresAt，DO 以 `4411`（time_limit）關閉 sender 和 viewer。
   - 受測者頁收到 `4411` 進 S6「分享已結束」，導言用 `sender.stopped.lead.timeLimit`，不進 S8「連線中斷」。其他 close code 的處理不變。
   - 主持人頁收到 `4411` 就進 ended（`viewer.ended.timeLimit.*`）。expiresAt 前後 60 秒內關閉的備援照舊保留（裁定 3），和 ui-spec §4A.8 一致。
   - 4411 只在 `sharing` 到期時使用。受測者在 grace 期間（不在線）遇到到期，就收不到 4411；之後重連會拿到 `4404`，照舊進 S8。
8. **主持人重新整理的畫面**（設計師 12-16，ui-spec §4A.8）：恢復成功時，用 polite 區域朗讀一次 `host.session.restored`。恢復失敗（`404`、`4403`、`4410`）而重建時，回到 H1，顯示 `host.session.rebuilt.title`／`.body`，選了產品類型就隱藏。H2 中途重新整理，從 H2a 重新開始（C6）。E0 對應以 ui-spec §4A.8 的表為準。
