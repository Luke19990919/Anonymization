# ADR-007：桌面版程序隔離

狀態：已採用（PM，2026-12-14），依據 docs/architecture/desktop-process-isolation.md v0.1

1. **讓 egress 無法自行擷取螢幕（macOS）：兩種方法都用。**
   - (b) Seatbelt 封鎖 replayd、WindowServer 等擷取相關的 mach service，這是主要防線，只用公開機制。
   - (a) 放棄 responsibility（私有 SPI），作為縱深防禦。私有 SPI 可能隨 macOS 版本失效，所以每個支援的 OS 版本都要重新驗證，失效時不能讓 (b) 失去作用。
   - 真正的閘門是**啟動負向自檢 N2**：egress 嘗試擷取，必須失敗，才能開始分享。自檢失敗就不能分享。
2. **inference（OCR／VLM）在第一版就獨立成程序**：沒有網路、沒有 egress 通道、沙箱化。它解析不受信任的像素，是最大的攻擊面。
3. **暫定數值**（待原型校準，校準後凍結，不可在執行期自動放寬）：egress slot 4 個；租約每 250 ms 發放、TTL 1 s；交接預算 100 ms；銷毀期限 100 ms／500 ms。
4. **Tauri UI 不提供任何畫面預覽**，包括遮蔽後的預覽，與 brief「受測者不能預覽覆核」一致。日後要加，需另立決策。
5. ReleaseCertificate v1 與 `crates/egress-contracts` 依提案進入實作；簽章依賴需先完成授權與維護狀態審查。
