# ADR-002：網頁版安全決策（威脅模型 §5 待決事項）

狀態：已採用（PM，2026-12-14），依據 docs/security/threat-model.md

1. **Room ID 放在 URL fragment**（`view.html#room=...`）：fragment 不會送到伺服器，也不進 Referer，所以不會出現在日誌裡。信令 WebSocket 連線才帶 roomId。
2. **OCR 的 WASM、worker 和語言模型一律同源自架**（放在 `apps/web/public/ocr/`，由建置腳本從 node_modules 複製）。CSP 的 script-src 不允許 CDN。`.traineddata` 在建置時複製，不提交進 repo。
3. **首頁提示**：建議使用無擴充功能的視窗（無痕或另開設定檔），因為瀏覽器擴充可以讀取分頁內容。
4. **/turn-credentials**：只對格式正確的 roomId 發放，TTL 600 秒，依 IP 限速。
5. **CSP connect-src** 只允許固定的信令網域（同源或指定的 Worker 自訂網域），不可用 `*.workers.dev` 萬用字元。
6. **媒體出口**：只有 `pipeline.output`（遮蔽後 canvas 的 captureStream）能進 RTCPeerConnection。擷取和傳輸分成兩個模組，由 privacy-egress 靜態規則強制檢查。
7. **不使用 RTCDataChannel**：控制訊息（停止、終止、心跳）一律走信令 WebSocket，避免出現任意位元組通道。
