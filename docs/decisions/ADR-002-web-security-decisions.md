# ADR-002：網頁版安全決策（威脅模型 §5 待決事項）

狀態：已採用（PM，2026-12-14），依據 docs/security/threat-model.md

1. **Room ID 放在 URL fragment**（`view.html#room=...`）：fragment 不會送到伺服器，也不進 Referer，所以不會出現在日誌裡。信令 WebSocket 連線才帶 roomId。
2. **OCR 的 WASM、worker 和語言模型一律同源自架**（放在 `apps/web/public/ocr/`，由建置腳本從 node_modules 複製）。CSP 的 script-src 不允許 CDN。`.traineddata` 在建置時複製，不提交進 repo。
3. **首頁提示**：建議使用無擴充功能的視窗（無痕或另開設定檔），因為瀏覽器擴充可以讀取分頁內容。
4. **/turn-credentials**：只對格式正確的 roomId 發放，依 IP 限速。TTL 原為 600 秒，2026-12-17 改為 11400 秒（見補充 A）。
5. **CSP connect-src** 只允許固定的信令網域（同源或指定的 Worker 自訂網域），不可用 `*.workers.dev` 萬用字元。
6. **媒體出口**：只有 `pipeline.output`（遮蔽後 canvas 的 captureStream）能進 RTCPeerConnection。擷取和傳輸分成兩個模組，由 privacy-egress 靜態規則強制檢查。
7. **不使用 RTCDataChannel**：控制訊息（停止、終止、心跳）一律走信令 WebSocket，避免出現任意位元組通道。

## 補充 A：TURN 憑證有效期改為 11400 秒（PM，2026-12-17）

- **問題**：
  - 一次分享最長 3 小時，但 TURN 憑證只有 600 秒。
  - 瀏覽器在通話中更新 TURN allocation（約每 10 分鐘）時，用的是建立連線時拿到的那組憑證。現在沒有中途換憑證的機制（renegotiation 時 `setConfiguration`）。
  - 所以走中繼的連線（受測者或管理者在對稱型 NAT、公司網路後面）大約在 10–20 分鐘後會斷掉。這是前端 12-17 從程式和文件推論的，還沒實測，前端已提議做 25 分鐘的純中繼實測。
- **依據**：Cloudflare Realtime TURN 的文件建議 ttl 大於預期最長的通話。
- **決定**：
  - `TURN_TTL_SECONDS` 改為 11400，也就是 3 小時分享上限加 10 分鐘餘裕。
  - roomId 格式檢查、POST JSON body、依 IP 限速都不變。
- **風險和對策**：
  - 拿到憑證的人可以把它當免費中繼使用，時間比原本長。媒體本來就是 DTLS-SRTP 加密，所以影響的是費用，不是畫面內容。
  - 現在的 staging 只有擁有者能用（Cloudflare Access）。
  - host session（B1，網頁版 v1）會加上兩項：
    1. 每個 session 最多發 10 次 sender 憑證；
    2. session 變成 used 或到期時，用 Cloudflare 的 revoke API 撤銷這個 session 發出的所有憑證。
  - 費用的後備是帳號層級的預算告警（2026-12-17 設定：任何用量費用 ≥ 1 美元就寄信給帳號擁有者，每天計算一次；Cloudflare 沒有專門針對 TURN 的告警，所以最慢可能晚大約一天才發現）。
- **使用條件**（QA 核准 threat-model 修改時附的兩個條件）：
  1. 在 B1 的每個 session 發放上限和結束時撤銷上線之前，11400 秒的 TTL 只能用在有 Cloudflare Access 保護的 staging，不能開放給公開或外部受測者。理由：B1 之前 `/turn-credentials` 只檢查 roomId 格式，任何人自己編一個 32 碼 hex 的 roomId，就能拿到 3 小時的中繼憑證。
     - **狀態（2026-12-17）**：B1 已經實作這兩項（feat/host-session 0d57028）。**B1 部署到 staging，而且 QA 確認以下兩點以後，這個條件才成立：**
       - （a）staging 上的 Worker 和 feat/host-session 的建置逐檔相同（sha256）；每個工作階段的上限（sender 10、viewer 20，超過回 429），以及 created、used 狀態回 403，已經用同一份建置在本機 wrangler dev 實測過。
       - （b）staging 上至少有一個工作階段結束時，Worker log 裡看得到撤銷呼叫成功（Cloudflare 回 2xx）。只有單元測試不算。
       - 憑證只發給存在的工作階段：viewer 要帶正確的 hostKey；sender 在 checked 時發（不用 secret），joined、sharing 時要帶正確的 resumeSecret（PM 12-18）；created、used 一律 403。
         - 取捨（PM 12-18）：checked 時拿到轉寄連結的人可以用掉 sender 的 10 張額度，但他本來就能以 sender 身分搶先加入、拿走整個工作階段。受測者加入以後，轉寄連結的人既加入不了（4409），也拿不到 TURN 憑證。
       - 每個工作階段 sender 最多 10 張、viewer 最多 20 張，超過回 429。
       - 工作階段變成 used 或到期時，撤銷它發出的所有憑證。撤銷失敗先每 60 秒重試，最多 3 次；還失敗就改成每 30 分鐘重試一次，直到最後一張憑證的 TTL（發出時間 + 11400 秒）過了為止。
     - **狀態（2026-12-18）**：B1＋B2 已部署到有 Cloudflare Access 保護的 staging（main 7de23df，Worker Version c485269e，含 `turn_revoke_ok`）。（a）已完成：staging 的建置（dist 19 個檔）和 Worker bundle（sha256 3c77e897…）都和 QA 用 7de23df 重建的結果逐位元組相同；每個工作階段的上限（sender 10、viewer 20，超過回 429），以及 created、used 狀態回 403，已在本機 wrangler dev 實測，12/12 通過。（b）還沒驗證：等使用者測試時用 wrangler tail 看撤銷成功的那一行（`turn_revoke_ok`，credentials ≥ 1）。（b）確認以前，這個條件還不算成立，11400 秒的 TTL 仍然只能用在有 Access 保護的 staging。
     - 撤銷的事件各記一行 JSON，不含任何 ID 或憑證內容：
       - 撤銷成功（2026-12-18 加上，給上面的（b）驗證用）：`{"event":"turn_revoke_ok","credentials":<Cloudflare 回 2xx 的張數>}`。每次撤銷呼叫有成功的就記一行；回 404（已經過期或撤銷過）的另外記 `"gone":<張數>`，不算進 credentials；待撤銷清單的重試成功時加上 `"attempt":<第幾次，第一次撤銷 = 1>`。（b）看 credentials ≥ 1 的那一行；
       - 快速重試 3 次都失敗：`{"event":"turn_revoke_gave_up","retries":3,"credentials":<張數>}`（每份待撤銷清單只記一次）；
       - 之後某次 30 分鐘重試全部成功：`{"event":"turn_revoke_recovered","credentials":<張數>}`；
       - 重試到 TTL 還沒成功：`{"event":"turn_revoke_expired","credentials":<張數>}`，此後不再呼叫 Cloudflare。
       因為 §1 關閉了 observability，這些只出現在即時日誌（wrangler tail 或 dashboard 的 Live），不會儲存，也不能觸發告警。要告警得另外開 Workers Logs、Logpush 或 Tail Worker：Workers Logs 會存請求 URL（含 /session/<id>），和 §1 衝突。後備是帳號層級的預算告警（2026-12-17 設定：任何用量費用 ≥ 1 美元就寄信給帳號擁有者，每天計算一次；Cloudflare 沒有專門針對 TURN 的告警，所以最慢可能晚大約一天才發現）。
     - **放棄以後的處理方式（使用者 2026-12-17 決定）**：只改程式，不新增帳號資源（不用 Tail Worker、Analytics Engine）。DO 在放棄快速重試以後，每 30 分鐘再補撤銷一次，直到最後一張憑證的 TTL 到期為止。效果：Cloudflare 的撤銷 API 只要在 TTL 之前恢復，沒撤銷到的憑證最晚在恢復後 30 分鐘內撤銷；一直沒恢復的，憑證在 TTL 自己失效。
  2. B1 開放給外部受測者之前，**如果使用者核准一把測試用的 TURN key 或 Access service token**，就做一次 25 分鐘的純中繼實測。600 秒如果不會斷，就改回短的 TTL，加上通話中換憑證的機制。沒有核准的話，照 Cloudflare 的建議維持長 TTL，搭配撤銷。
     - **狀態（2026-12-17）**：使用者已核准測試用的 TURN key（測試前才建立、測完立刻刪除）。A 組 TTL 11400 必跑：純中繼 25 分鐘不能斷。B 組 TTL 600 只是診斷，時間夠才跑，判斷規則同上。計畫在 QA 那邊。

## 補充 B：TURN 改用 Metered（PM，2026-12-30；使用者核准）

- **問題**：staging 的 `POST /turn-credentials` 回 200 但 `turn:false`、只有 STUN。原因是帳號沒有 Cloudflare Realtime 的訂閱，使用者不打算訂閱。
- **決定**：外部 TURN 服務改用 Metered（TURN Trial，每月 500 MB，不綁卡）。Cloudflare 的路徑保留：
  - 兩個 Worker 祕密 `METERED_DOMAIN`、`METERED_SECRET_KEY` 都有，而且 `METERED_DOMAIN` 是單層的 `<app>.metered.live` 主機名（不含 scheme、路徑、port）→ 用 Metered；
  - 否則維持原本的 Cloudflare 路徑（`TURN_KEY_ID`、`TURN_KEY_API_TOKEN`）；都沒有就只回 STUN。
  - 主機名要驗證，是為了避免設定錯誤時把 secretKey 送到別的主機。
- **Metered 看得到什麼**：和 Cloudflare TURN 一樣，中繼業者看得到兩端的 IP 位址、連線時間和流量大小，**看不到畫面內容**：媒體是瀏覽器之間的 DTLS-SRTP 端到端加密，中繼只轉送加密後的封包。建立憑證時送出的 label 是固定字串（`anonymization-session`），不含工作階段 ID 或任何識別。
- **每個工作階段一張、兩端共用**：Metered 的新憑證最多要 2 分鐘才生效，所以不能等連線時才建立。
  - 建立時點：主持人 `POST /session/:id/checked` 成功（created→checked）時建立；失敗不影響 204，第一次 `/turn-credentials` 時再補建。不在 `POST /session` 時建立，因為未完成設定的工作階段不該用掉額度；checked 要帶 hostKey，而且同一個工作階段只會建一張，重複呼叫不會多建。
  - 濫用面：建立工作階段本來就依 IP 限速（每分鐘 10 次），每個工作階段最多一張 Metered 憑證。發放條件（hostKey、resumeSecret、張數上限、IP 限速）不變，每次發放只用該憑證的 apiKey 向 Metered 取 iceServers，不建立新憑證。
  - **有效期**：Metered 到期是硬切，通話中也會斷，所以有效期要涵蓋工作階段最晚可能的結束時間：還沒分享時 = 當時的 expiresAt（建立後 2 小時）+ 分享上限 3 小時 + 10 分鐘，正常是 5 小時 10 分；分享中才補建時 = expiresAt（已經是硬上限）+ 10 分鐘。
- **回應（前端 12-30 談定）**：`{ iceServers, turn, ttl?, turnReadyInMs? }`。
  - `turn` 只有在 iceServers 裡真的有 `turn:`／`turns:` 而且帶帳密時才是 true。
  - `turnReadyInMs`：還要多久才生效（整數、0–120000，用伺服器時鐘算，已經生效就省略）。前端在第一次連上之前，ICE 第一次失敗而且還在等待時間內 → 等到生效，重拿一次再連。
  - 張數上限改回 `429 {"error":"capped"}`（IP 限速維持 `rate_limited`）；另一個請求正在建立憑證的極短競態回 `503 {"error":"unavailable"}`。
- **撤銷**：工作階段變成 used 或到期刪除時，用 `DELETE /api/v1/turn/credential`（body `{username}`）撤銷。Metered 找不到憑證時回 400，當成已經撤銷（gone）。其他失敗的重試方式和補充 A 相同（60 秒 ×3，之後每 30 分鐘，直到憑證過期）。撤銷事件的日誌格式不變。
- **祕密**：secretKey 只能放在 query string，所以任何錯誤、日誌、回應都不帶 Metered 的 URL；網路錯誤的錯誤物件直接丟掉。apiKey（以憑證為範圍）和 secretKey 都不回給前端；apiKey 只存在工作階段的 DO storage，工作階段結束時刪除。
- **已知限制**：
  - 500 MB 額度用完時 Metered 會停用憑證。如果這時 Metered 的 iceServers API 照樣回清單（文件沒有寫），伺服器會回 `turn:true`，但中繼實際上連不上。前端會在 ICE 失敗後重試一次，還失敗就判定成沒有中繼；伺服器端沒有預先偵測額度用完。
  - Workers 的自動追蹤或日誌功能如果開啟，可能記錄子請求的 URL（含 secretKey）。§1 已經關閉 observability，開啟前要重新檢查。

## 補充 C：建立工作階段要主持人通行碼（PM，2026-12-30；使用者同意）

- **問題**：站台已經不用登入（沒有 Access），任何人都能 `POST /session` 建立工作階段，再拿 TURN 憑證、用掉 Metered 的額度（每月 500 MB）。
- **決定**：
  - `POST /session` 的 body 改成 `{ domain, passcode }`。通行碼是 Worker 祕密 `HOST_PASSCODE`，由使用者自己用 `wrangler secret put HOST_PASSCODE` 設定，不寫在任何設定檔、dist 或 `VITE_*` 變數裡。
  - 受測者端完全不變：`/checked`、`GET /session/:id`、`/turn-credentials`、`/room` 都不用通行碼，因為它們本來就要帶 sessionId 加 hostKey 或 resumeSecret，只有建立得了工作階段的人拿得到。
  - **長度**：去掉前後空白後 16–128 字元才算設定。建議用產生器做 ≥ 20 字元的隨機字串，例如 `openssl rand -base64 18`。真正擋住猜測的是長度，限速只是第二層。
  - **沒設定就 fail-closed**：沒設、太短或太長，`POST /session` 一律回 `503 {"error":"not_configured"}`，任何人都建不了。程式不判斷是不是 staging，只看祕密。
    - 唯一的例外是 `ALLOW_OPEN_SESSIONS="1"`，而且沒設通行碼：只給本機 `wrangler dev`（放在不提交的 `.dev.vars`）和測試用。privacy-egress 檢查任何 wrangler 設定檔都不能有它。
    - **注意**：太短的通行碼和沒設定的回應一樣都是 503，主持人頁只會顯示「服務尚未設定」，不會說明原因。部署的人要自己確認長度（見下面的部署步驟）。
  - **錯誤**：通行碼錯或沒帶都回 `401 {"error":"unauthorized"}`，body 相同。用 401 是為了和 403（forbidden_origin、hostKey 錯誤）分開。
  - **比對**：兩邊先做 sha256，再做等長比較（`hashEquals` → `crypto.subtle.timingSafeEqual`），所以時間和通行碼的長度、內容都無關。
  - **限速**：原本的 `SESSION_RATE_LIMITER`（每個 IP 每分鐘 10 次）保留，另外加 `PASSCODE_RATE_LIMITER`（namespace 1003，每個 IP 每 60 秒 5 次）。需要通行碼時每個請求都計一次，不論對錯：Rate Limiting binding 沒有「只查不計」的 API，每次都計也不會洩漏對錯。這是 Worker 設定，不是帳號層級的變更。
  - **日誌**：不記錄通行碼，也不記錄答錯次數。
  - **前端**：主持人頁 H1 用 `<form>` 加 `type="password"`、`autocomplete="current-password"` 的欄位，再加一個隱藏的 username 欄位。**網站本身不記住通行碼**（不用 localStorage、sessionStorage、cookie），交給瀏覽器的密碼管理器。理由：
    1. 通行碼比 hostKey 更長效（可以一直建工作階段），v1 的 hostKey 都只放在分頁記憶體；
    2. 共用電腦上，下一個使用者可以直接用 localStorage 裡的值，密碼管理器則要經過作業系統帳號或主密碼；
    3. 擴充功能和 XSS 讀得到 localStorage。
- **部署順序**：使用者要**先**設好 `HOST_PASSCODE`（`wrangler secret put HOST_PASSCODE --config deploy/staging/wrangler.jsonc`，16–128 字元），**再**部署這一版。順序反過來的話，部署後到設好祕密之前，主持人自己也建不了測試（503）。換通行碼時，已經建立的工作階段（包括正在分享的）不受影響。
- **剩餘風險**：
  - 拿到通行碼的人仍然可以建立工作階段、用掉 TURN 額度，只受限速保護；
  - Rate Limiting binding 以機房為單位、是近似值，分散式的猜測擋不住，要靠通行碼長度；
  - 通行碼外洩時，只能用換新祕密的方式撤銷。
