# ADR-012：只限授權者登入的 Cloudflare 測試站

狀態：已採用（**使用者決定**，2026-12-14；部分取代 ADR-006 §2）

1. **部署一個測試站**，讓使用者能從不同裝置、不同網路測試。這是測試站，不是正式對外開放；正式公開仍依 ADR-006 §2，等完整改善後再開放。
2. **同源部署**：一個 Worker（`anonymization-staging`，設定在 `deploy/staging/wrangler.jsonc`）同時提供 apps/web 靜態檔與信令，CSP `connect-src 'self'` 不需要放寬。
3. **Cloudflare Access 門禁**：只有使用者指定的 email 可以進入。**門禁建立並驗證之前，workers.dev 網址保持關閉**（`workers_dev: false`），所以不會有任何一刻公開暴露。
4. **建立 Cloudflare Realtime TURN 金鑰**，以 Worker secret 保存（不寫進 repo），提高跨網路連線成功率。TURN 只中繼已遮蔽、已加密的媒體。
5. 測試站一樣顯示試用版橫幅，自檢與 release gate 規則不放寬。

## 補充 A（2026-12-14）：roomId 不得進入 Workers 日誌

前端指出：信令 WebSocket 的路徑 `/room/<roomId>` 含有 roomId，開啟 observability 時，請求 URL 會被記錄下來，違反 ADR-002 §1。

1. **測試站先關閉 observability**（`"observability": { "enabled": false }`），不記錄 invocation logs。
2. **正式公開之前**，WebSocket 必須改成固定路徑 `/room`，roomId 放在 join 訊息或 `Sec-WebSocket-Protocol` 標頭（契約變更，屆時另立版本）。改完之後才能重新開啟 observability。
3. 部署時，`ALLOWED_ORIGINS` 必須填入測試站的完整 origin（https、不加結尾斜線），否則同源的 WebSocket 和 POST 都會回 403。
   - **補充（2026-12-17）**：測試站的 origin 不再寫進 repo。這個 repo 是公開的，而 origin 從 Round 2 起就寫在 `deploy/staging/wrangler.jsonc` 裡，所以舊的 commit 歷史還查得到；使用者決定暫時不更換 workers.dev 子網域。現在 `wrangler.jsonc` 裡是對不上任何網站的佔位值 `https://set-at-deploy.invalid`，部署時用 `--var ALLOWED_ORIGINS:<測試站 origin>` 傳入，origin 只存在部署者本機、不在 repo 裡的檔案中。忘了傳 `--var` 時會一律回 403，不會變成全部放行（空字串才是全部放行）。
