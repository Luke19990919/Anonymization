# 桌面版程序隔離設計（v0.1 草案）

負責：核心系統工程師　狀態：設計草案，待 PM 審閱（2026-12-14）
對應：架構 v0.2 §3（RawFrame／SanitizedFrame、程序隔離與 IPC 權限）、§4.2（記憶體與 GPU）、§5.2（故障銷毀順序）、§8（平台選型）；contracts v0.3（`ReleasedFrame` 型別鏈）
範圍：桌面版（macOS 先行，Windows 同步設計）。網頁版是單一分頁，不適用本文件。

> 本文件只有設計，沒有程式。標成 **〔待驗證〕** 的平台行為還沒在本機實測，必須由 §9 的負向測試證實後，才可以宣稱成立。

## 1. 目標與威脅假設

**要保證的事**：原始像素（raw）只存在「原始資料區」的程序裡。任何具網路能力的程序、UI 程序，都不能取得、映射或自行擷取 raw。

**假設可能被攻破的元件**（設計時要假定它們會被攻破）：

| 元件 | 為什麼可能被攻破 | 被攻破後最多能做到什麼（本設計的目標） |
|---|---|---|
| egress（WebRTC、編碼、錄影上傳） | 會解析網路輸入（SDP、RTP、DTLS） | 只能讀到已經遮蔽、已經放行的畫面 |
| UI（Tauri WebView） | 會執行網頁程式碼，可能遭受 XSS | 拿不到任何影格，只能停止分享或觸發自檢 |
| inference（OCR、VLM） | 會解析不受信任的畫面內容（刻意構造的影像） | 能讀到 raw ROI，但沒有網路，也沒有通往 egress 的通道 |

**不在範圍內**：同一使用者帳號下、已取得 root 或管理員權限的惡意程式；OS 或 GPU 驅動本身被攻破；外部相機（架構 §5.3 的保證邊界）。

**核心原則**：會寫入 egress 共享記憶體的程式碼（core：sanitizer 與 release gate）要盡量小，而且要經過審查；會解析不受信任資料的程式碼（inference、egress）不能同時擁有「raw」和「網路」兩種能力。

## 2. 程序切分

```text
┌──────────────────────── 原始資料區（無網路）────────────────────────┐
│  core（capture-analysis）                 inference（沙箱）          │
│   SCK／WGC 擷取 → risk-router              OCR、文字偵測、本地 VLM   │
│   mask-planner → sanitizer(GPU)            輸入：raw ROI surface     │
│   → release gate → 憑證簽章                輸出：TextBox／Candidate  │
│        │  raw surface pool（不外流）  ◀──── 只傳 ROI，不傳整個 pool │
│        │  sanitize staging（私有）                                   │
│        ▼                                                             │
│   egress slot pool（只放已放行的遮蔽畫面）                           │
└────────┼─────────────────────────────────────────────────────────────┘
         │ slot handle（建立 session 時傳一次）＋ 每幀的 ReleaseCertificate
┌────────▼─────────── 遮蔽後區（有網路）──────────┐
│  egress：驗證憑證 → 硬體編碼 → WebRTC ／錄影寫入 │
└──────────────────────────────────────────────────┘
┌──────────── 控制面（無影格）────────────┐
│  session-controller：啟動、監督、租約、  │
│    故障指揮、稽核（只記 ID／狀態／時間） │
│  ui（Tauri host + WebView）：開始／停止、│
│    自檢、狀態顯示                         │
└──────────────────────────────────────────┘
```

| 程序 | 能力 | 禁止的能力 | 持有的影格 |
|---|---|---|---|
| **ui** | 和 controller 之間的窄介面 IPC | 網路（僅允許本機 IPC；CSP 禁止遠端內容）、擷取、任何 surface | 無 |
| **session-controller** | 啟動與監督子程序、轉交 endpoint、心跳與租約、稽核 | 擷取、映射 surface、媒體網路 | 無 |
| **core** | 螢幕擷取（唯一擁有者）、GPU、建立兩組 surface pool、簽章私鑰 | 網路（沙箱 deny network） | raw pool、staging、egress slot（寫入端） |
| **inference** | GPU／ANE／CPU 推論 | 網路、擷取、通往 egress 的通道、檔案寫入（模型唯讀） | 只有 core 給的 raw ROI |
| **egress** | 網路（只限 TURN 與信令主機）、硬體編碼器 | 擷取（見 §4.3）、映射 raw、讀取其他程序記憶體 | egress slot（唯讀使用） |

**為什麼把 inference 獨立出來**：OCR 和 VLM 會解析不受信任的像素，是最容易被攻擊的地方。把它們和「寫入 egress slot 的 core」分開之後，inference 即使被攻破，也沒有網路、沒有 egress 通道，只能回傳候選。core 會驗證這些候選：座標必須在影格內、ID 必須存在；驗證失敗就以 UNLOCATABLE 或 ANALYSIS_FAILED 拒絕該影格。inference 當掉屬於架構 §5 的「模型或管線失效」，直接觸發終止。

## 3. 兩組 surface pool 與「egress 無法映射 raw」

### 3.1 共通規則

1. **raw pool**：存放擷取影格，以及送給 inference 的 ROI。只在 core 和 inference 之間共享，**handle 絕不交給 egress、controller 或 ui**。
2. **sanitize staging**：core 私有。sanitizer 在這裡用單一 GPU pass 合成「raw 加上遮罩填色」，完成前不會被任何其他程序看到。
3. **egress slot pool**：N 個（暫定 4 個）固定尺寸的 surface。建立 session 時由 core 配置，再透過 controller 轉交的通道把 handle 交給 egress **一次**。**這組 slot 只會被寫入「已放行的遮蔽畫面」**。
4. **寫入順序**，對應 contracts 的 `ReleasedFrame` 型別鏈：
   1. staging 合成完成，影格進入 `SANITIZED`。
   2. 執行 `release_gate`：確認未逾期、版本一致、處理完成。
   3. 用 GPU blit 把 staging 複製到一個空閒 slot。
   4. 等 GPU fence 完成。
   5. 影格進入 `RELEASED`，對憑證簽章。
   6. 把 `FRAME_RELEASED(cert)` 送給 egress。

   因為 blit 的來源已經是遮蔽完成的影像，**就算 egress 被攻破、搶在 fence 完成前讀 slot，也只會讀到新舊兩張「已放行遮蔽畫面」的混合**，不會讀到 raw。
5. **slot 所有權**：每個 slot 有一個 `generation`，每次重用加 1。egress 編碼完成後送 `SLOT_RETURN(slot, generation)`，core 收到後才會重用這個 slot。如果 egress 遲遲不歸還，core 拿不到空 slot，該影格就以 `PIPELINE_FAULT` 拒絕，並計入連續拒絕門檻；達到門檻就終止。

### 3.2 macOS（IOSurface＋XPC）

- **只用 mach port 傳遞，不用全域 ID**。core 建立 surface 時**不設** `kIOSurfaceIsGlobal`（這個屬性已經被淘汰），再用 `IOSurfaceCreateMachPort()` 產生 send right，經 XPC（`xpc_dictionary_set_mach_send`）交給 egress。egress 用 `IOSurfaceLookupFromMachPort()` 取得 slot。**egress 從來沒有收到 raw surface 的 port，所以沒有任何合法途徑可以映射 raw。**
- **〔待驗證〕SCK 自己配置的 IOSurface 能不能被其他程序用 `IOSurfaceLookup(id)` 取得**。SCK 交付的 CVPixelBuffer 背後的 IOSurface 由系統配置，屬性不由我們控制。啟動自檢（§9 N1）會把一個 raw surface 的 `IOSurfaceID` 當作金絲雀，交給 egress 嘗試 lookup，**必須失敗，否則拒絕開始分享**。
- **編碼**：egress 用 `CVPixelBufferCreateWithIOSurface` 包裝 slot，交給 VideoToolbox 硬體編碼器。
- **IPC**：XPC 連線一律驗證對方的 audit token：用 `xpc_connection_set_peer_code_signing_requirement` 檢查 Team ID 和 bundle ID，不接受同 UID 的其他程式。
- **讀取其他程序記憶體**：所有程序都啟用 hardened runtime，而且不帶 `get-task-allow`，所以 egress 不能對 core 執行 `task_for_pid`。

### 3.3 Windows（D3D11 共享 texture）

- **只用 NT handle**：建立 texture 時使用 `D3D11_RESOURCE_MISC_SHARED_NTHANDLE | D3D11_RESOURCE_MISC_SHARED_KEYEDMUTEX`，再用 `IDXGIResource1::CreateSharedHandle` 取得 handle。**禁止使用舊式 `GetSharedHandle()`**：舊式 handle 在整個系統內有效，可以被猜到；**禁止命名**（`lpName = NULL`），避免其他程序用名稱開啟。
- 由 controller（broker）呼叫 `DuplicateHandle`，**只把 slot 的 handle 複製進 egress 程序**，存取權限只給 `DXGI_SHARED_RESOURCE_READ`。raw texture 不建立共享 handle，WGC 的 `Direct3D11CaptureFrame` 只存在 core 的 device 裡。
- **所有權**：keyed mutex 負責 slot 所有權交接，shared `ID3D11Fence` 負責確認 blit 已完成。
- **egress 的權限**：egress 跑在 **AppContainer**（只有 `internetClient` capability，沒有 `graphicsCapture*` capability）和低完整性層級中，所以不能用 `OpenProcess` 讀取中完整性程序（core）的記憶體，也不能從 core 複製 handle。
- **編碼**：Media Foundation H.264 MFT 搭配 `IMFDXGIDeviceManager`，在 egress 自己的 device 上開啟 slot。
- **IPC**：named pipe 的 DACL 只允許 egress 的 AppContainer SID；連線後再用 `GetNamedPipeClientProcessId` 取得 PID，驗證映像簽章。

## 4. 其他程序拿不到影格的保證

### 4.1 Tauri UI 程序

- UI 的 Rust host **不連結**任何擷取、GPU 或 surface 程式碼（以 crate 相依圖檢查，見 §9 N6）。它和 controller 之間只有一條 IPC，訊息白名單為：
  - UI → controller：`START_SHARE{roomLink}`、`STOP_SHARE`、`RUN_SELF_TEST`、`SUBSCRIBE_STATUS`
  - controller → UI：`STATUS{sessionState, recordingAdminStatus, reasonCode, metrics}`。`metrics` 只有耗時、計數和錯誤碼（架構 §3 telemetry 規則），**不含影像、OCR 文字、視窗標題或應用程式名稱**。
- Tauri capabilities 只開放上述 command；CSP 為 `default-src 'self'`，不載入遠端內容。
- **沒有預覽功能**：受測者端 UI 不顯示 raw 預覽，也不顯示 sanitized 預覽。如果日後需要遮蔽後預覽，必須另立決策：預覽會讓 UI 程序持有影格，要重新評估威脅模型。

### 4.2 session-controller

controller 只轉交 endpoint 和 handle（Windows 的 `DuplicateHandle` 由它執行），**自己不開啟、不映射任何 surface**。Windows 上，它會刻意在複製 slot handle 時，不在自己的程序中保留可用副本。

### 4.3 egress 不能「自己擷取螢幕」

光是不交 raw handle 還不夠：egress 如果能自己呼叫擷取 API，就能直接繞過所有遮蔽。

- **macOS**：螢幕錄製權限（TCC）預設是依「responsible process」判定的，也就是 App 本體。所以 App 內的 helper 預設可以沿用 App 的授權。對策有兩種，**都需要驗證**：
  - (a) 〔待驗證〕啟動 egress 時讓它放棄 responsibility（Chromium 和終端機類 App 使用的 `responsibility_spawnattrs_setdisclaim`，屬於私有 SPI），讓 TCC 改以 egress 自己判定，而 egress 沒有螢幕錄製授權。
  - (b) 〔待驗證〕用 Seatbelt 沙箱 profile 拒絕 egress 對 `com.apple.replayd`、WindowServer 相關 mach service 的 `mach-lookup`。

  無論採哪一種，啟動自檢都會讓 egress 嘗試呼叫 `SCShareableContent` 和 `CGWindowListCreateImage`，**兩者都必須失敗**（§9 N2）。
- **Windows**：〔待驗證〕在沒有 `graphicsCaptureProgrammatic`／`graphicsCaptureWithoutBorder` capability 的 AppContainer 中，以下三種方法都必須失敗：WGC `CreateForMonitor`、DXGI `DuplicateOutput`、GDI `BitBlt(GetDC(NULL))`。另外讓 egress 使用獨立的 desktop（和 Chromium sandbox 相同做法），以阻擋 GDI 擷取。這些也由 §9 N2 驗證。

## 5. 跨程序的放行憑證（ReleaseCertificate v1）

程序內的 `ReleasedFrame` 型別無法跨越程序邊界，所以跨程序時改用「slot handle（session 建立時給一次）＋ 每幀一張憑證」。在 egress 端，`EgressFrame` 只能由 `verify(cert, slot)` 產生；這個型別放在新的 `crates/egress-contracts`，同樣用 compile_fail 鎖住，避免繞過驗證。

### 5.1 欄位

編碼方式：固定版面、little-endian，不用 JSON 或 serde，避免同一份內容有多種表示法。簽章範圍是整段位元組。

| 欄位 | 型別 | 說明 |
|---|---|---|
| magic／version | `"RCRT"`、u16 | 版本 = 1 |
| session_id | 16 bytes | 每次分享隨機產生 |
| termination_epoch | u32 | controller 每次終止後加 1；舊 epoch 的憑證一律無效 |
| frame_id | u64 | 嚴格遞增 |
| slot_index／slot_generation | u16／u32 | 綁定 slot 和這次重用 |
| width／height／pixel_format | u32／u32／u32 | 必須和 slot 一致 |
| captured_at_ns／released_at_ns | u64／u64 | 系統單調時鐘：macOS 用 `mach_continuous_time`，Windows 用 QPC |
| deadline_ms | u32 | 放行時套用的期限（預設 1500） |
| geometry_version | u64 | 對應 contracts `Frame.geometryVersion` |
| policy／model／router 版本 | 各 u32 | 版本 hash 的前 4 bytes |
| route | u8 | CACHE_VALID／SAFE／FULL_ANALYSIS |
| checks | u32 bitfield | complete、coverage_verified、notification_ok、model_healthy 等 |
| mask_count | u16 | |
| mask_plan_digest | 32 bytes | 正規化遮罩清單（整數矩形、排序後）的 SHA-256；**不含任何文字或像素** |
| signature | 64 bytes | Ed25519 |

### 5.2 金鑰與驗證

- **金鑰**：core 在每次 session 開始時產生 Ed25519 金鑰對，私鑰只存在 core 的記憶體中，session 結束就清零。公鑰經 controller 交給 egress；controller 已驗證雙方的程式碼簽章，所以 egress 可以信任這把公鑰。
- **egress 驗證規則**（任一條不成立就丟棄該幀，並把計數回報給 controller）：
  1. 簽章有效，session_id 和 epoch 都和目前的一致。
  2. frame_id 嚴格大於上一張（拒絕重播或重複）。
  3. slot 和 generation 與目前持有的一致，尺寸與格式也一致。
  4. `now − released_at ≤ 交接預算`（暫定 100ms），而且 `now − captured_at ≤ deadline_ms`。
  5. 目前沒有收到 TERMINATE，且仍持有 controller 給的租約（§6）。
- **簽章的實際意義**：IPC 通道本身已經驗證過對方身分，簽章是額外的一層防護：防止其他本機程序注入假憑證，也讓稽核可以事後確認每一幀都經過 gate。**簽章不能防止已被攻破的 egress 自己捏造影像**，但已被攻破的 egress 本來就拿不到 raw（§3、§4.3），能捏造的只有它已經擁有的遮蔽後內容。

## 6. 心跳、租約與 fail-closed

- controller 每 250ms 對 core 和 egress 發一次**放行租約**，TTL 1s（暫定，待原型校準）。
  - core 沒有有效租約時，不簽發憑證，也就是 release gate 關閉。
  - egress 沒有有效租約時，不送出任何新封包，並清空待發佇列。
- **任一程序和 controller 的連線中斷**，就視為故障：
  - core 和 egress 失去 controller 時，會自行執行 §7 中屬於自己的步驟。
  - controller 偵測到子程序結束（XPC invalidation、process handle signaled）時，會指揮其他程序執行 §7。
- **UI 程序當掉不算隱私故障**，但受測者會失去控制介面和狀態顯示，所以 controller 會以「異常停止」結束分享。依架構 §5.1，STOP 沒有被確認，所以錄影不會提交，會被銷毀。
- **不自動重連**（§5.3）：重新分享必須重新自檢。

## 7. 故障時的銷毀順序（落實架構 §5.2）

T0 = 偵測到故障。故障來源可能是 core、inference、egress 自己回報，或 controller 偵測到子程序結束、租約逾期、權限被撤回。

| 階段 | core | inference | egress | controller |
|---|---|---|---|---|
| **1. 封鎖**（T0 立即，並行執行） | 以原子操作關閉 gate，不再簽發憑證；停止 SCK／WGC stream | 收到 CANCEL 後中止推論 | 不再接受憑證；清空編碼與傳輸佇列；**撤銷 media track**；停止錄影寫入 | `termination_epoch` 加 1，廣播 TERMINATE；停止發放租約 |
| **2. 通知觀看端** | — | — | 經信令送出 `terminate{privacy_failure}`（contracts §3）；送不出去時，觀看端依心跳逾時自行移除畫面 | 通知 UI 顯示「分享因隱私處理異常而結束」 |
| **3. 清除記憶體** | 取消 GPU 工作，等 fence 完成後清空 raw pool、staging、slot（GPU clear 加 CPU 清零），然後釋放；清零並丟棄簽章私鑰 | 清零 ROI 與中間張量後結束程序 | 清空 slot 和編碼器內部緩衝；丟棄本機錄影暫存片段的密鑰並刪除片段 | — |
| **4. 錄影銷毀** | — | — | 對錄影服務送冪等的 `ABORT{recording_id, epoch}` | 持續重試 ABORT，直到服務端回報 `DESTROYED`；服務端另有租約逾期作為後盾（§5.2-3） |
| **5. 確認與稽核** | 回報 `WIPED` | 程序結束 | 回報 `WIPED`、`TRACK_REVOKED` | 記錄 recording_id、狀態、時間戳、各程序的確認結果（不含畫面）；UI 依 `recording-lifecycle` 顯示「正在銷毀」，確認後顯示「已銷毀」 |

- **期限**：每個階段都有期限，暫定階段 1 為 100ms、階段 3 為 500ms，待原型量測後公布。**子程序超過期限沒有回應，controller 會直接強制結束它**（`SIGKILL`／`TerminateProcess`）。強制結束後，OS 會回收記憶體，但不保證清零；這屬於架構 §4.2 已說明的保證邊界。
- **故障就是 controller 本身時**：core 和 egress 偵測到連線中斷，會各自執行階段 1 和階段 3；錄影由服務端租約逾期後銷毀。
- **egress 當掉時**：網路出口隨之消失。core 執行階段 1 和階段 3，controller 依靠服務端租約處理錄影。
- 錄影服務端的部分（索引撤銷、密鑰銷毀、物件清理、`DESTRUCTION_PENDING`）依照架構 §5.2 和 `recording-lifecycle` 狀態機，不在本文件範圍。

## 8. 啟動順序與自檢

1. UI 啟動 controller。controller 驗證自己和所有子程序的程式碼簽章（macOS 用 `SecCodeCheckValidity`，Windows 用 `WinVerifyTrust`）。
2. controller 依序啟動 inference、core、egress，並在中間轉交 endpoint：core↔inference、core↔egress。程序之間沒有其他通道。
3. core 檢查擷取權限，配置 pool，產生 session 金鑰。
4. 執行**負向自檢**（§9 的 N1–N4）。任何一項失敗，都**不能開始分享**，UI 會顯示對應的錯誤碼。
5. 依架構 §9，模型暖機並通過壓測之後，才能開始分享。

## 9. 驗證項目（`tests/platform`、`tests/privacy-egress`）

| 編號 | 測試 | 通過條件 | 執行時機 |
|---|---|---|---|
| N1 | egress 用 raw surface 的 ID 或名稱嘗試映射（macOS `IOSurfaceLookup(id)`；Windows 舊式 handle、命名 handle） | 全部失敗 | 每次啟動自檢＋CI |
| N2 | egress 嘗試自行擷取（SCK、`CGWindowListCreateImage`；WGC、DXGI Duplication、GDI BitBlt） | 全部失敗 | 每次啟動自檢＋CI |
| N3 | egress 嘗試讀取 core 的記憶體（`task_for_pid`；`OpenProcess(PROCESS_VM_READ)`） | 失敗 | 每次啟動自檢＋CI |
| N4 | inference、core 嘗試建立對外連線 | 失敗 | 每次啟動自檢＋CI |
| N5 | 偽造憑證（錯誤簽章、舊 epoch、frame_id 重播、generation 不符、逾期） | egress 全部丟棄 | CI |
| N6 | 相依圖檢查：ui、egress 的 crate 不相依擷取、sanitizer 和 raw 型別 | `cargo tree` 和 cargo-deny 規則通過 | CI |
| N7 | 故障注入：kill 各個程序、阻擋 IPC、讓租約逾期、撤回權限 | §7 各階段在期限內完成；故障之後編碼器沒有收到任何一幀；觀看端畫面被移除 | CI（架構 §11.3b） |
| N8 | slot 內容稽核：在合成畫面中放入金絲雀文字，從 egress 端 dump slot（只在測試建置中啟用） | slot 裡從未出現未遮蔽的金絲雀 | CI |

## 10. 需要 PM 決定或確認的事項

1. **macOS 讓 egress 無法擷取的方法（§4.3）**：選 (a) disclaim responsibility（私有 SPI，Chromium 也在用，但有 App Store 審查和未來相容性風險），還是 (b) Seatbelt profile，或兩者都用。建議兩者都用，並由 N2 驗收。
2. **inference 是否在第一版就獨立成程序**：會多一次跨程序傳遞 ROI，延遲需要量測。建議第一版就獨立，因為它是最大的攻擊面。
3. **暫定數值需要原型校準**：slot 數 4、租約 250ms／TTL 1s、交接預算 100ms、銷毀期限 100ms／500ms。
4. **是否在 contracts 新增 `ReleaseCertificate v1` 和 `crates/egress-contracts`**：會在本文件定稿後提案。
