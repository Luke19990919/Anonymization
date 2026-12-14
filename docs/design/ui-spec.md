# UI 規格：網頁版受測者控制頁與管理者觀看頁

版本：0.2｜日期：2026-12-14｜負責：UI／UX 設計師｜狀態：§9 已由 PM 裁定（ADR-003），文案已輸出為 JSON

依據：`docs/brief.md`、`docs/decisions/ADR-001-web-edition-on-cloudflare.md`、`ADR-002-web-security-decisions.md`（§3）、`ADR-003-web-ux-decisions.md`、`ADR-004-web-display-support.md`、`ADR-011-web-scroll-and-scene-change.md`（§3、補充 A）、`ADR-013-web-ocr-engine-and-semantic-model.md`（§2、§4）、`docs/architecture/architecture-v0.2.md`（§1、§4、§5.3）、`docs/architecture/contracts.md`。

樣式檔：`apps/web/src/styles/tokens.css`、`apps/web/src/styles/base.css`
元件預覽：`docs/design/preview.html`（用瀏覽器直接開啟，可切換淺色和深色）
對比驗證：`docs/design/contrast-report.md`

---

## 0. 設計目標與原則

**目標：讓受測者放心。** 受測者要在 10 秒內理解三件事：

1. 原始畫面只在自己電腦的這個分頁裡處理，不會上傳，也不會存檔。
2. 管理者只看得到遮蔽後的畫面，而且不是每樣東西都會被遮蔽（一般頁面內容與操作，管理者看得到）。
3. 隨時可以停止，而且停止或出錯時，系統會選擇「不送出」，而不是「冒險送出」。

| 原則 | 做法 |
|---|---|
| 說清楚邊界，不誇大 | 用「原始畫面不離開這台電腦」這類架構上做得到的說法。不說「100% 安全」或「完全匿名」。試用版限制要寫在首屏，不藏在細節裡（ADR-001 決定第 4 點）。 |
| 沒有預覽、沒有覆核 | 受測者頁**不顯示任何畫面縮圖或預覽**（架構 §1），只顯示權限、連線、處理狀態、停止與錯誤。要說明為什麼不需要逐一確認。 |
| 停止永遠最容易 | 分享中，「停止分享」是畫面上最大、最醒目的按鈕，且不需要二次確認。 |
| 出錯時偏向保護 | 異常文案的主詞是「為保護你的隱私，分享已停止」，不責怪使用者，也不暗示資料已外洩。 |
| 不假稱做過不存在的事 | 網頁版第一版沒有錄影，所以顯示「本次未啟用錄影」，不顯示「錄影已銷毀」（架構 §5.3）。 |
| 繁中為主、英文為輔 | 每段文案都有中英兩行：中文是主行，英文用 `.en` 以較小、較淡的字放在下一行。 |

---

## 1. 資訊架構

```
受測者頁 /（page--sender）
  S1 隱私揭露 → S2 環境自檢 → S3 選擇分享螢幕 → S4 本機準備 → S5 分享中
                                                                   ├→ S6 已停止（受測者停止／瀏覽器停止共用／管理者離開）
                                                                   ├→ S7 異常終止（privacy_failure）
                                                                   └→ S8 連線中斷
  S6／S7／S8 的「開始新的分享」一律回到 S2（自檢成功才能開始新分享，架構 §5.3）

管理者頁 /view#<roomId>（page--viewer），單一畫面，靠 .stage[data-state] 切換
  waiting（含 connecting）→ live ⇄ stale（畫面更新延遲，ADR-011 §3）
                               ├→ ended（user_stop）
                               ├→ terminated（privacy_failure）
                               └→ lost（心跳逾時／peer-left 但沒有收到 terminate）
  錯誤（連結無效、分享不存在、已有人觀看、瀏覽器不支援）：使用 waiting 的版面，換掉 overlay 文案
```

上方的路由只是建議，以前端實作為準。

---

## 2. 共用版面

### 2.1 頁首與試用版橫幅

所有畫面固定顯示以下兩塊：

```
┌──────────────────────────────────────────────────────────┐
│ [盾牌] 畫面去識別化  試用版                        .topbar │
├──────────────────────────────────────────────────────────┤
│ ⚠ 試用版：遮蔽尚未通過正式隱私驗收……              .banner │
└──────────────────────────────────────────────────────────┘
```

- `.topbar__brand`：產品名稱。`.topbar__badge`：`<span class="status" data-tone="warning">試用版</span>`
- `.banner[data-tone="warning"]`：受測者頁與管理者頁的文案不同（見 §5 `common.*`）。
- 橫幅不可關閉。正式驗收前不移除（ADR-001 表格「正式隱私驗收：不宣稱通過」）。

### 2.2 受測者頁版面

- 單欄，最大寬度 `--content-max`（46rem），置中。
- 每個畫面都是 `section.screen`，用 `hidden` 切換，結構如下：

```html
<section class="screen" data-screen="sharing" aria-labelledby="sharing-title" hidden>
  <ol class="steps" aria-label="步驟">…</ol>
  <header class="screen__header">
    <h1 class="screen__title" id="sharing-title" tabindex="-1">
      分享中<span class="en" lang="en">Sharing</span>
    </h1>
    <p class="screen__lead">…</p>
  </header>
  <div class="screen__body">…</div>
  <div class="screen__actions">…</div>
</section>
```

- `.steps` 只在 S1–S5 顯示，共 4 步：「了解處理方式」「環境檢查」「選擇螢幕」「分享」。S4 和 S5 都屬於第 4 步。

### 2.3 管理者頁版面

```
┌ .topbar ─────────────────────────────────────────────────┐
├ .banner ─────────────────────────────────────────────────┤
│ .viewer                                                  │
│ ┌ .stage[data-state] ──────────────────────────────────┐ │
│ │ [已遮蔽畫面 · 約延遲 1–2 秒] .stage__badge            │ │
│ │                                                      │ │
│ │              video.stage__video                      │ │
│ │                 或 .stage__overlay（等待／結束訊息）  │ │
│ │        stale：整個畫面壓暗＋警示外框；>5 秒再加     │ │
│ │        置中的 .stage__stale 說明                     │ │
│ └──────────────────────────────────────────────────────┘ │
│ .viewer__meta：[● 觀看中] 已觀看 12:34 · 觀看須知連結     │
└──────────────────────────────────────────────────────────┘
```

- `.stage` 的背景固定為深色（`--stage-bg`），和主題無關，讓遮蔽後的畫面邊界清楚。
- `.stage__badge` 在 `live`／`stale` 狀態下常駐，提醒觀看者「這是遮蔽後的畫面」。
- 前端在 `terminated`／`lost` 狀態下會**把 video 從 DOM 移除**。CSS 雖然也會把它藏起來，但那只是第二道保險。移除 video 前要先把 `srcObject` 設為 `null`，並對所有 track 呼叫 `stop()`。

---

## 3. 受測者流程（逐畫面）

> 文案的完整中英對照與 key 在 §5。本節說明版面、元件和行為。

### S1 隱私揭露 `data-screen="disclosure"`

**目的**：在要求任何權限之前，先講清楚資料怎麼流動、會遮蔽什麼，以及有哪些限制。

| 區塊 | 元件 | 內容 |
|---|---|---|
| 標題與導言 | `.screen__header` | `sender.disclosure.title` / `.lead` |
| 資料流示意 | `figure.boundary` | 三個區：你的電腦（主色實線框，內含灰條與遮罩塊）→ 連線服務（虛線框，「只傳連線資訊」）→ 管理者（灰條與遮罩塊）。圖說用 `sender.disclosure.diagram.caption`。**不放任何字或數字的假資料**（見 §7）。 |
| 五項承諾 | `ul.promise` | `sender.disclosure.promise.1`–`5` |
| 試用版限制 | `.alert[data-tone="warning"]` | `sender.disclosure.limits.*`，條列 4 點 |
| 擴充功能建議 | `.alert[data-tone="info"]` | `sender.disclosure.extensions.title` / `.text`（ADR-002 §3）。放在限制提示下方；是建議，不是阻擋條件。 |
| 同意 | `label.consent` | `sender.disclosure.consent` |
| 行動 | `.btn.btn--primary` | `sender.disclosure.cta`。未勾選同意前設 `disabled`。 |

**行為**：
- 不自動要求任何權限，也不在這一步載入模型（避免受測者還沒同意就先產生網路請求）。
- 示意圖要放在承諾清單上方，因為圖比文字更快讓人看懂「原始畫面留在左邊的框裡」。

### S2 環境自檢 `data-screen="selfcheck"`

**目的**：在碰到受測者的螢幕前，先確認這台電腦能在時限內完成遮蔽（架構 §4.2：「能力不足不進入分享」）。

元件：`ul.checklist`，共 5 項，依序執行。每項 `data-state` 的變化是 `pending → running → pass|fail`。

| # | key | 檢查內容（建議實作） |
|---|---|---|
| 1 | `sender.selfcheck.browser` | `getDisplayMedia`、`captureStream`、`RTCPeerConnection`、Web Worker；另外確認是已驗證頁面縮放偵測的瀏覽器（目前只有 Chromium，見下方） |
| 2 | `sender.selfcheck.compute` | WebGPU（ADR-013 §2：**沒有 WebGPU 就擋下**；WASM 只作開發備援，正式版不走這條路） |
| 3 | `sender.selfcheck.model` | 下載 OCR／規則程式到本機並暖機 |
| 4 | `sender.selfcheck.perf` | 用**內建合成測試畫面**（不讀受測者螢幕）跑完整遮蔽，量 p95 |
| 5 | `sender.selfcheck.network` | 連上信令服務並取得 TURN 憑證 |

**行為**：
- 進入 S2 就自動開始，不用再按一次。
- 每項結果都要有文字（`.checklist__detail`），不能只靠勾勾或顏色表示。
- 任一項失敗就停在該項，後面各項維持 `pending`。這時 `.screen__actions` 顯示 `sender.selfcheck.retry`，加上對應的失敗說明。
- 全部通過後，自動把焦點移到「下一步」按鈕，但不自動跳頁，讓受測者自己確認。
- 效能測試的門檻由核心工程師和 AI 科學家決定，UI 只顯示「通過／不足」和實測值。
- **第 1 項有兩種失敗**，文案不同：
  - 缺少必要 API → `sender.selfcheck.browser.fail`，顯示重試。
  - API 都有，但頁面縮放偵測在這個瀏覽器還沒驗證（目前是非 Chromium，即 `isChromium()` 為 false，例如 Firefox、Safari）→ `sender.selfcheck.browser.fail.unverified`，**不顯示重試**（重試結果不會變）。理由：ADR-004 補充 A 規定偵測不可靠就擋下；在 S2 就說明真正原因，比到 S3 才顯示「請重設縮放」誠實，受測者也不會白白走完後面的檢查。
  - S3 的 pageZoom 檢查仍保留，作為最後一道防線。
- **第 2 項有兩種失敗**：
  - 沒有 WebGPU（`navigator.gpu` 不存在，或 `requestAdapter()` 回傳 null）→ `.checklist__detail` 用 `sender.selfcheck.gpu.fail`，checklist 下方加一則 `.alert[data-tone="warning"]`，版面同 S3「螢幕規格錯誤的版面」（title、body、`<strong>` fix、`<ol>` fix.1–3、`.fine-print` note），文案 `sender.selfcheck.gpu.fail.*`。**不顯示重試**：開啟硬體加速後要重新啟動瀏覽器，重試不會改變結果。
  - 有 WebGPU，但初始化或執行時失敗 → `sender.selfcheck.compute.fail`，顯示重試。
  - ADR-013 §4：Windows、Intel 內顯、Safari 都還沒驗證，所以文案不宣稱「這些電腦支援」，只寫可以嘗試的做法，並在 note 說明試用版只在部分電腦上驗證過。

### S3 選擇分享螢幕 `data-screen="select"`

分兩步，用編號卡片呈現：

1. **把連結傳給管理者**：`.card` 內放 `.copyfield`。按下複製後，按鈕文字改成「已複製」，2 秒後還原；同時用 `role="status"` 朗讀「已複製連結」。
2. **選擇整個螢幕**：說明文字加上 `.btn.btn--primary`「選擇螢幕」。

**呼叫 `getDisplayMedia` 的建議參數**（給前端參考）：`video: { displaySurface: 'monitor' }`、`audio: false`、`selfBrowserSurface: 'exclude'`、`surfaceSwitching: 'exclude'`、`monitorTypeSurfaces: 'include'`。

**結果處理**：

| 情況 | UI |
|---|---|
| 使用者取消或拒絕 | 在按鈕上方加一則 `.alert[data-tone="info"]`：`sender.select.error.cancelled`。不算錯誤，可以直接再按。 |
| 選了視窗或分頁（`displaySurface !== 'monitor'`） | 立即對該 track 呼叫 `stop()`，不做任何處理。加 `.alert[data-tone="warning"]`：`sender.select.error.wrongSurface`。 |
| 頁面縮放不是 100%，或無法可靠判斷（ADR-004 補充 A，容許 ±3%） | **最先檢查**，因為縮放不對時 dpr 不可信，後面兩項都不能判斷。立即 `stop()`。同樣的版面，文案 `sender.select.error.pageZoom.*`，不顯示 `.detail`。偵測結果不可靠（例如側邊欄或 DevTools 讓比例失真）也一律用這則，不放行。 |
| 文字太小（ADR-004：`s × dpr < 1.0`） | 立即 `stop()`，不做降解析度。加 `.alert[data-tone="warning"]`，結構見下方「螢幕規格錯誤的版面」，文案 `sender.select.error.display.*`。 |
| 無法確認螢幕（ADR-004：`round(screen.width × dpr)` 和擷取寬度 W 相差超過 2%，例如分享了另一個螢幕或有多個螢幕） | 立即 `stop()`。同樣的版面，文案 `sender.select.error.multiDisplay.*`。 |
| 成功 | 進 S4 |

**螢幕規格錯誤的版面**（兩種錯誤共用）：

```html
<div class="alert" data-tone="warning" role="alert">
  <svg class="icon" aria-hidden="true">…</svg>
  <p class="alert__title">{…title}</p>
  <div class="alert__body stack" style="--stack-gap: var(--space-2)">
    <p>{…body}</p>
    <p><strong>{…fix}</strong></p>
    <ol>{…fix.1}、{…fix.2}（和 how-to）</ol>
    <p class="fine-print">{…detail}</p>   <!-- 只有 display 有 -->
  </div>
</div>
```

- `{requiredScale}`：讓 `s × dpr ≥ 1.0` 所需的最小縮放。計算方式：`1 / s` 換成百分比後，往上取到作業系統提供的級距（125、150、175、200、225、250、300），例如 4K 得到 200，2560×1440 得到 150。調整縮放不會改變擷取的實體像素，所以 `s` 不變，只有 dpr 改變。
- `{scale}`：目前的縮放，即 `round(dpr × 100)`。
- how-to 依作業系統只顯示一則（`navigator.userAgentData?.platform`，取不到時改看 `navigator.platform`）。無法判斷時兩則都顯示。
- 這兩種錯誤都不是受測者的錯，也沒有送出任何畫面，所以 tone 用 `warning`，不用 `danger`。

### S4 本機準備 `data-screen="preparing"`

**目的**：讓受測者知道選完螢幕不等於已經在播出。準備完成前，什麼畫面都不會送出。

- `ul.checklist`，共 3 項：`sender.preparing.warmup`（用實際螢幕暖機）、`sender.preparing.viewer`（等管理者加入，同時再顯示一次邀請連結）、`sender.preparing.connect`（建立加密連線）。
- 導言 `sender.preparing.lead`：「準備完成前，不會送出任何畫面。」
- `.btn.btn--secondary`「取消」：停止擷取，回到 S3。

**首幀寬限（ADR-011 補充 A）**：
- 第一張畫面要整頁辨識，可能要好幾秒。這段時間 `sender.preparing.warmup` 維持 `data-state="running"`，`.checklist__detail` 顯示 `sender.preparing.warmup.running`，說明可能要一點時間、最多約 15 秒、這段時間不會送出任何畫面。
- 不顯示倒數或進度條：時間長短取決於畫面內容，倒數只會讓受測者焦慮；文案只給上限。
- 首幀超過 15 秒仍未完成 → 停止擷取，進入 S7，導言和原因換成 `sender.terminated.lead.firstFrameTimeout`、`sender.terminated.reason.firstFrameTimeout`（「這台電腦處理速度不足」，沿用自檢 `perf.fail` 的說法），建議沿用 `sender.terminated.tip`。這時一張畫面都還沒送出，所以送出 `terminate{reason:"performance_insufficient"}`（contracts v0.9），不是 `privacy_failure`。
- 寬限只在 S4。開始送畫面後就回到原本的 StallGuard 規則，分享途中換頁不給寬限。

### S5 分享中 `data-screen="sharing"`

這是受測者停留最久的畫面，但他多半會切到別的視窗去操作受測產品，所以：

- **分頁標題**要反映狀態（見 §5 `title.*`），讓受測者從分頁列就能看到目前狀態。
- 版面從上到下：

```
[● 分享中]  .status.status--hero[data-tone="success"][data-live="true"]
管理者看到的是遮蔽後的畫面，大約比你的操作晚 1–2 秒。

┌ .hud ───────────────────────────────────────────────┐
│ 遮蔽處理      在這台電腦上進行  [本機]               │
│ 送出延遲      ▓▓▓▓▓░░░░░  約 0.9 秒   .meter        │
│ 畫面放行      正常：送出的畫面都已完成遮蔽           │
│ 連線          管理者已連線                           │
│ 已分享時間    12:34                                  │
└─────────────────────────────────────────────────────┘

[ ■ 停止分享 ]   .btn.btn--stop.btn--block
請保持這個分頁開啟；關閉分頁也會結束分享。你可以切換到其他視窗繼續測試。
```

**放行狀態**（`.hud` 的「畫面放行」列，以及外層 `.status` 的 tone）。門檻依 ADR-003 第 5 點（暫定，待原型校準），以 capture→release 延遲的滑動視窗 p95 判定：

| 狀態 | 條件 | tone | 膠囊文字 key | 說明文字 key |
|---|---|---|---|---|
| normal | p95 ≤ 1000 ms | success | `sender.sharing.releaseShort.normal` | `sender.sharing.release.normal` |
| slow | p95 > 1000 ms | warning | `sender.sharing.releaseShort.slow` | `sender.sharing.release.slow` |
| critical | p95 > 1300 ms，或連續拒絕 ≥ 10 幀 | danger | `sender.sharing.releaseShort.critical` | `sender.sharing.release.critical` |
| （終止） | 觸及 release gate 終止條件：deadline 1500 ms、連續拒絕 30 幀或 fatal | — | — | → S7 `sender.terminated.*` |

- 從較差狀態回到較佳狀態時，要連續 3 秒符合較佳條件才切換，避免在門檻附近閃爍。惡化時立即切換。
- 狀態改變時，分頁標題同步更新：`slow` 和 `critical` 都用 `title.sender.slow`。
- 外層主狀態 `.status--hero` 一律維持「分享中」（tone 跟隨放行狀態），讓受測者清楚分享仍在進行。

**延遲條**：`.meter` 的 `--value` = 實際 p95 秒數 ÷ 2，並加上 `role="meter"`、`aria-valuemin="0"`、`aria-valuemax="2"`、`aria-valuetext`（`sender.sharing.hud.latency.value`）。`data-tone` 和放行狀態同步：≤ 1.0 秒用 `success`，> 1.0 秒用 `warning`，> 1.3 秒用 `danger`。

**分享中的縮放監測**（ADR-004 補充 A）：視窗 resize 或 dpr 改變時重新判定縮放和 `s × dpr`。不再符合時，依 release gate 終止分享 → S7，導言用 `sender.terminated.lead.displayChanged`，原因用 `sender.terminated.reason.displayChanged`，提示用 `sender.terminated.tip.displayChanged`。送給管理者的 terminate 原因是 `privacy_failure`，所以管理者端顯示的是一般的異常終止文案。為了事先預防，HUD 下方的提示文字加上 `sender.sharing.keepZoom`。

**不做的事**：
- 不顯示螢幕預覽或縮圖，也不顯示遮罩數量、遮了哪些類別（避免受測者以為要自己覆核，也避免在本機 UI 重述敏感內容）。
- 不用瀏覽器通知（Notification API）提醒狀態：跳出的通知本身也會被分享出去。
- 「停止分享」不跳確認對話框。

### S6 已停止 `data-screen="stopped"`

觸發：受測者按「停止分享」、按瀏覽器的「停止共用」（track `ended`），或管理者離開（`peer-left`）。三者共用同一個畫面，只有導言不同（`sender.stopped.lead.*`）。

- 標題：`sender.stopped.title`
- `.card.card--emphasis`：本次結果，三行：
  - 原始畫面沒有離開你的電腦
  - 尚未送出的畫面已從記憶體清除
  - 本次未啟用錄影
- 行動：`.btn--primary`「開始新的分享」（回到 S2），`.btn--secondary`「關閉這個分頁」（呼叫 `window.close()`，失敗時改為提示文字）。

### S7 異常終止 `data-screen="terminated"`

觸發：隱私管線失敗或逾時，前端送出 `terminate{reason:"privacy_failure"}`。**還沒送出任何畫面**就結束（首幀逾時、暖機失敗）時改送 `performance_insufficient`（contracts v0.9）；只要送出過任何一幀，一律用 `privacy_failure`。受測者端 S7 的版面相同，只換導言和原因。

- 用 `role="alert"`，標題取得焦點。
- 標題：`sender.terminated.title`「為保護你的隱私，分享已自動停止」
- 導言：`sender.terminated.lead`，說明系統選擇停止，而不是送出可能沒遮好的畫面。因頁面縮放或螢幕設定改變而終止時，改用 `sender.terminated.lead.displayChanged`；首幀逾時（S4，15 秒）時改用 `sender.terminated.lead.firstFrameTimeout`；執行期字太小（ADR-013 §7：行數 ≥ 8 時，OCR 片段框高中位數 < 17 px，連續 2 次整頁分析）時改用 `sender.terminated.lead.smallText`、`.reason.smallText`、`.tip.smallText`，管理者端照契約收到 `privacy_failure`。
- `.alert[data-tone="warning"]`：原因 `sender.terminated.reason.*`，只寫類別，不寫技術細節。
- `.card.card--emphasis`：同 S6 的三行，但第二行改成「尚未送出的畫面已全部銷毀」。
- 下一步說明：`sender.terminated.next`，提示要重新自檢；`sender.terminated.tip` 建議關閉耗效能的程式。因縮放改變而終止時，改用 `sender.terminated.tip.displayChanged`。
- 行動：`.btn--primary`「重新檢查並分享」→ S2。
- **語氣**：不用紅色大標，標題用一般文字色，提示框用 warning，不用 danger。受測者沒有做錯事，也沒有資料外洩。

### S8 連線中斷 `data-screen="lost"`

- 標題：`sender.lost.title`。導言要說明不會自動重新連線，以及原因。
- 本次結果卡與 S6 相同。行動：「重新檢查並分享」→ S2。

### 受測者端錯誤總表

| 代碼 | 出現位置 | 呈現方式 | 文案 key |
|---|---|---|---|
| `browser_unsupported` | S2 #1 | checklist fail + 重試 | `sender.selfcheck.browser.fail` |
| `browser_unverified` | S2 #1 | checklist fail，不顯示重試 | `sender.selfcheck.browser.fail.unverified` |
| `webgpu_unavailable` | S2 #2 | checklist fail＋warning alert，不顯示重試 | `sender.selfcheck.gpu.fail`、`sender.selfcheck.gpu.fail.*` |
| `compute_unavailable` | S2 #2 | checklist fail＋重試 | `sender.selfcheck.compute.fail` |
| `first_frame_timeout` | S4 | → S7（處理速度不足） | `sender.terminated.{lead,reason}.firstFrameTimeout` |
| `small_text` | S5 | → S7（ADR-013 §7） | `sender.terminated.{lead,reason,tip}.smallText` |
| `model_load_failed` | S2 #3 | checklist fail + 重試 | `sender.selfcheck.model.fail` |
| `perf_insufficient` | S2 #4 | checklist fail | `sender.selfcheck.perf.fail` |
| `signaling_unreachable` | S2 #5 | checklist fail + 重試 | `sender.selfcheck.network.fail` |
| `picker_cancelled` | S3 | alert info | `sender.select.error.cancelled` |
| `wrong_surface` | S3 | alert warning | `sender.select.error.wrongSurface` |
| `page_zoom` | S3 | alert warning | `sender.select.error.pageZoom.*` |
| `display_unsupported` | S3 | alert warning | `sender.select.error.display.*` |
| `multi_display` | S3 | alert warning | `sender.select.error.multiDisplay.*` |
| `viewer_timeout` | S4 | alert info（繼續等待或取消） | `sender.preparing.error.viewerTimeout` |
| `user_stop` / `browser_stop` / `peer_left` | S5 | → S6 | `sender.stopped.lead.*` |
| `privacy_failure` | S5 / S4 | → S7 | `sender.terminated.*` |
| `display_changed`（分享中縮放或 dpr 改變，送出 `privacy_failure`） | S5 | → S7 | `sender.terminated.lead.displayChanged`、`.reason.displayChanged`、`.tip.displayChanged` |
| `connection_lost` | S5 | → S8 | `sender.lost.*` |

---

## 4. 管理者流程

管理者頁只有一個畫面，`.stage` 的 `data-state` 決定 overlay 內容與 video 是否存在。

| data-state | video | overlay | badge | live region | 文案 |
|---|---|---|---|---|---|
| `waiting` | 無 | 轉圈圖示 + 等待說明 | 隱藏 | status（polite） | `viewer.waiting.*`／`viewer.connecting.*` |
| `live` | 有 | 隱藏 | 顯示 | status：「已開始觀看」 | `viewer.live.*` |
| `stale` | 有，**壓暗** | 隱藏；延遲 > 5 秒才顯示置中的 `.stage__stale` | 顯示，換成延遲文案 | 進入時 polite 朗讀一次（有頻率上限） | `viewer.stale.*` |
| `ended` | 移除 | 結束說明 | 隱藏 | status | `viewer.ended.*` |
| `terminated` | **立即移除，含最後一幀** | 異常終止說明 + 錄影狀態 | 隱藏 | **alert（assertive）** | `viewer.terminated.*` |
| `terminated`（`performance_insufficient`） | 移除（照理不存在） | 處理速度不足說明 + 錄影狀態 | 隱藏 | alert（assertive） | `viewer.terminated.performance.*` |
| `lost` | **立即移除，含最後一幀** | 連線中斷說明 | 隱藏 | alert | `viewer.lost.*` |

### 等待（waiting）

- overlay：`.spinner`、標題 `viewer.waiting.title`、說明 `viewer.waiting.body`。
- 正在連信令時用 `viewer.connecting.title`。
- **受測者端準備中**（ADR-011 補充 A 的首幀寬限）：已收到受測者的心跳，但 `lastReleaseAgeMs = -1`（還沒放行過任何畫面），而且還沒有 video 時，overlay 改成 `viewer.preparing.title`／`viewer.preparing.body`，保留轉圈圖示。仍是 `data-state="waiting"`，不需要新 CSS。首幀逾時後，管理者端收到 `terminate{reason:"performance_insufficient"}`，見下方「處理速度不足而結束」。
- `.stage` 下方是 `.card`「觀看須知」（`viewer.guide.*`），共 4 點：看到的是遮蔽後畫面、灰色方塊代表遮蔽、畫面約延遲 1–2 秒、更新變慢的原因，再加一行請勿截圖或錄影。等待時展開；觀看時收進 `.viewer__meta` 的連結（用 `<details>` 即可）。

### 觀看（live）

- badge：`viewer.live.badge`「已遮蔽畫面 · 約延遲 1–2 秒」
- `.viewer__meta`：`.status[data-tone="success"][data-live="true"]`「觀看中」，加上已觀看時間。

### 畫面更新延遲（stale）：ADR-011 §3

捲動或換頁時，受測者端可能一段時間沒有影格放行，video 會停在最後一張已放行的畫面。**舊畫面不能看起來像即時畫面**，所以這時要明確標示。這個狀態只在管理者端；受測者端不需要。取代舊版的 `slow`（`viewer.slow.notice` 已刪除）。

**依據**：受測者端每秒送的心跳 `lastReleaseAgeMs`（contracts v0.4）。

**估算延遲**：管理者端每 250 ms 計算一次
`age = 最近一次心跳的 lastReleaseAgeMs + (現在 − 收到那次心跳的時間)`。
這樣兩次心跳之間延遲也會持續增加，不用等下一次心跳才發現。`lastReleaseAgeMs = -1`（還沒放行過）一律視為 stale。

| 規則 | 值 | 理由 |
|---|---|---|
| 進入 stale | `age > 1500 ms`，**立即**切換，不淡入 | 1500 ms 是 release deadline；超過就代表畫面確實舊了。寧可誤標延遲，不可把舊畫面當即時畫面 |
| 離開 stale | 最近一次心跳回報 `≤ 1000 ms`，**而且** stale 已持續 ≥ 2000 ms | 遲滯區間（1000–1500 ms）加最短顯示時間，避免捲動時忽明忽暗；離開比進入慢只會多標示一下，不會有風險 |
| 第二段說明 | `age > 5000 ms` 時顯示 `.stage__stale`（移除 `hidden`），**同一段 stale 期間不再收起** | 短暫捲動只需要壓暗和徽章，不擋住畫面中央；久了才需要解釋原因 |
| 優先順序 | `terminate`、`peer-left`、心跳逾時（5 秒）照原規則**立即**進入 terminated／ended／lost，覆蓋 stale | stale 只是標示，不改變終止規則 |

**畫面處理**（CSS 已提供，JS 只切 `data-state` 和 `hidden`）：
- `.stage[data-state="stale"]`：video 保留，`::after` 疊上 `--stage-scrim`（約 62% 黑）把畫面壓暗，並加 3 px 的 `--stage-warning` 內框。
- `.stage__badge`：邊框和圖示改成警示色，文字換成 `viewer.stale.badge`（`{seconds}` = `floor(age / 1000)`，每秒更新）。圖示建議改用時鐘 `#i-clock`（見 preview.html 的 symbol）。
- `.stage__stale`（> 5 秒）：時鐘圖示＋`viewer.stale.title`＋`viewer.stale.body`。
- `.viewer__meta` 的 `.status`：改成 `data-tone="warning"`、`data-live="false"`（停止脈動），文字 `viewer.stale.status`。恢復時改回 `success`／`true`／`viewer.live.status`。
- `document.title` **不改**：捲動時分頁標題會一直跳，干擾大於幫助。
- 恢復時 scrim 以 `--duration-base` 淡出；`prefers-reduced-motion` 時直接消失。

**無障礙**：
- 徽章每秒變動，**不放進 live region**。`.viewer__meta .status` 也**不要**帶 `role="status"`，否則每次切換都會被朗讀；所有朗讀走同一個 polite 區域。
- 進入 stale 時朗讀 `viewer.stale.announce`，**每 30 秒最多一次**（捲動時會反覆進出）。
- 恢復時只有在這段 stale 曾顯示第二段說明（> 5 秒）時，才朗讀 `viewer.stale.recovered`。

### 異常終止（terminated）：架構 §5.3

收到 `terminate{reason:"privacy_failure"}` 時，**同一個 tick 內**依序：
1. 拿掉 video 的 `srcObject`、停止 track、把 video 從 DOM 移除。
2. 把 `.stage` 設為 `data-state="terminated"`。
3. 把焦點移到 overlay 標題，並用 `role="alert"` 朗讀。

overlay 內容：
- 標題：`viewer.terminated.title`「分享因隱私處理異常而結束」（文字與契約一致，不可更改）
- 說明：`viewer.terminated.body`
- 錄影狀態列（`.result__row`），網頁版第一版固定顯示 `viewer.recording.none`「本次未啟用錄影」
  - 桌面版或日後有錄影時，依序顯示 `viewer.recording.destroying`（附轉圈圖示）→ `viewer.recording.destroyed`；如果是 `DESTRUCTION_PENDING`，顯示 `viewer.recording.pending`。確認完成前，不可顯示「已銷毀」。
- 下一步：`viewer.terminated.next`。**不自動重新連線**，也不提供「重新連線」按鈕。
- 提醒：`viewer.terminated.copies`

### 處理速度不足而結束（performance_insufficient）：contracts v0.9

- 觸發：`terminate{reason:"performance_insufficient"}`，只會在受測者端**還沒送出任何畫面**時出現（首幀逾時、暖機失敗）。
- 處理步驟和 terminated 相同：同一個 tick 內移除 video（照理還沒有，但仍照做）、設 `data-state="terminated"`、焦點移到標題並用 `role="alert"` 朗讀。
- overlay 換成 `viewer.terminated.performance.title`、`.body`、`.next`，加上錄影狀態列（`viewer.recording.none`）。**不顯示** `viewer.terminated.copies`，因為沒有送出過畫面，不會有截圖或錄影需要刪除。
- 不自動重新連線，也不提供重新連線按鈕。
- 語氣：不是隱私事故，也沒有資料送出，所以文案只陳述原因和下一步。

### 連線中斷（lost）

- 觸發：心跳逾時，或收到 `peer-left` 前沒收到 `terminate`。
- 與 terminated 一樣立即移除畫面；overlay 用 `viewer.lost.*`，加上錄影狀態列。

### 正常結束（ended）

- 觸發：`terminate{reason:"user_stop"}`，包含受測者用瀏覽器停止共用的情況（已和前端確認）。
- overlay：`viewer.ended.*`，加上錄影狀態列。

### 管理者端錯誤

都使用 `waiting` 的版面，換掉 overlay 的標題與說明，不顯示轉圈圖示：

| 代碼 | 文案 key |
|---|---|
| `invalid_link` | `viewer.error.invalidLink` |
| `room_not_found` | `viewer.error.notFound` |
| `room_occupied` | `viewer.error.occupied` |
| `browser_unsupported` | `viewer.error.browser` |
| `signaling_unreachable` | `viewer.error.network` |

---

## 5. 文案表（繁中主、英文輔）

標記方式：`<元素>中文<span class="en" lang="en">English</span></元素>`。按鈕內英文用 `.en.en--inline` 或 `.btn--stack`。`{}` 是插值。

**本節是文案的唯一來源。** `apps/web/src/copy/zh-TW.json` 和 `en.json` 由本節表格產生，請不要直接改 JSON：

```bash
python3 -I docs/design/tools/copy-export.py          # 從 ui-spec.md 重新產生兩個 JSON
python3 -I docs/design/tools/copy-export.py --check  # 只檢查 JSON 是否和 ui-spec 一致（CI 用，不一致時 exit 1）
```

- JSON 是**扁平**的：key 就是本節的完整 key（例如 `"sender.sharing.title"`），不做巢狀。因為有些 key 同時是另一個 key 的前綴（例如 `sender.selfcheck.browser` 和 `sender.selfcheck.browser.pass`），巢狀結構放不下。
- 表格裡以 `.` 開頭的 key，要接上該小節標題的前綴（例如 §5.7 的 `.title` → `sender.sharing.title`）。
- 插值用 `{name}`，中英文的插值名稱必須相同，產生器會檢查。

### 5.1 共用 `common.*`

| key | 繁中 | English |
|---|---|---|
| `common.brand` | 畫面去識別化 | Screen De-identification |
| `common.badge` | 試用版 | Preview |
| `common.banner.sender` | 試用版：遮蔽尚未通過正式隱私驗收，可能會漏遮。請使用測試帳號或假資料，不要顯示真實的餘額或證件號碼。 | Preview build: masking has not passed formal privacy validation and may miss items. Please use test accounts or dummy data. |
| `common.banner.viewer` | 試用版：遮蔽尚未通過正式隱私驗收，可能會漏遮。請勿截圖、錄影或轉傳畫面。 | Preview build: masking has not passed formal privacy validation. Do not capture, record or forward the screen. |
| `common.steps.1` | 了解處理方式 | How it works |
| `common.steps.2` | 環境檢查 | System check |
| `common.steps.3` | 選擇螢幕 | Choose screen |
| `common.steps.4` | 分享 | Share |

### 5.2 分頁標題 `title.*`

| key | 繁中 | English |
|---|---|---|
| `title.sender.idle` | 畫面去識別化（試用版） | Screen De-identification (Preview) |
| `title.sender.sharing` | ● 分享中・畫面去識別化 | ● Sharing · Screen De-identification |
| `title.sender.slow` | ⚠ 處理較慢・分享中 | ⚠ Slower · Sharing |
| `title.sender.stopped` | 已停止分享・畫面去識別化 | Sharing stopped · Screen De-identification |
| `title.sender.terminated` | ⚠ 分享已自動停止・畫面去識別化 | ⚠ Sharing stopped automatically · Screen De-identification |
| `title.viewer.waiting` | 等待分享・畫面去識別化 | Waiting · Screen De-identification |
| `title.viewer.live` | ● 觀看中・畫面去識別化 | ● Watching · Screen De-identification |
| `title.viewer.ended` | 分享已結束・畫面去識別化 | Session ended · Screen De-identification |

### 5.3 S1 隱私揭露 `sender.disclosure.*`

| key | 繁中 | English |
|---|---|---|
| `.title` | 開始前，先說明你的畫面會怎麼被處理 | Before you start: how your screen is handled |
| `.lead` | 遮蔽在你這台電腦的瀏覽器裡完成，原始畫面不會離開你的電腦。管理者只會收到遮蔽後的畫面。 | Masking happens inside this browser on your computer. Your original screen never leaves it; the facilitator only receives the masked version. |
| `.diagram.local` | 你的電腦 | Your computer |
| `.diagram.local.note` | 在這裡完成遮蔽 | Masked here |
| `.diagram.cloud` | 連線服務 | Relay service |
| `.diagram.cloud.note` | 只傳連線資訊與加密後的遮蔽畫面 | Connection info and encrypted masked video only |
| `.diagram.viewer` | 管理者 | Facilitator |
| `.diagram.viewer.note` | 只看得到遮蔽後的畫面 | Sees masked video only |
| `.diagram.caption` | 原始畫面只在「你的電腦」框內處理。灰色方塊代表遮罩。 | Your original screen is processed only inside "Your computer". Grey blocks represent masks. |
| `.promise.1.title` | 原始畫面不離開這台電腦 | Your original screen stays on this computer |
| `.promise.1.text` | 畫面只在這個分頁的記憶體中處理，不上傳、不存檔。關閉分頁後就會清除。 | It is processed only in this tab's memory: never uploaded, never saved, and cleared when the tab closes. |
| `.promise.2.title` | 只送出已完成遮蔽的畫面 | Only masked frames are sent |
| `.promise.2.text` | 每一張畫面都要先通過遮蔽檢查才會送出。來不及處理的畫面直接捨棄，不會送出。 | Every frame must pass the masking check before it is sent. Frames that can't be processed in time are discarded, not sent. |
| `.promise.3.title` | 會被遮蔽的內容 | What gets masked |
| `.promise.3.text` | 個人資料欄位（例如姓名、身分證字號、電話、Email、地址）、帳號與密碼欄、帳戶餘額，以及通知的訊息內容（保留 App 圖示）。 | Personal-data fields (name, ID number, phone, email, address), account and password fields, account balances, and notification text (app icons stay visible). |
| `.promise.4.title` | 管理者看得到的內容 | What the facilitator can see |
| `.promise.4.text` | 你的操作、一般頁面內容和一般金額（例如商品價格）不會被遮蔽，這樣管理者才能引導測試。 | Your actions, general page content and ordinary amounts (e.g. prices) stay visible so the facilitator can guide the session. |
| `.promise.5.title` | 不錄影，隨時可以停止 | No recording, stop any time |
| `.promise.5.text` | 試用版不提供錄影。按「停止分享」或瀏覽器的「停止共用」，分享就會立即結束。 | This preview does not record. Press "Stop sharing" or the browser's own stop button to end immediately. |
| `.limits.title` | 試用版的限制 | Preview limitations |
| `.limits.1` | 遮蔽尚未通過正式驗收，可能會漏遮。請使用測試帳號或假資料。 | Masking is not yet formally validated and may miss items. Use test accounts or dummy data. |
| `.limits.2` | 網頁版無法讀取其他 App 的欄位資訊，只能依畫面上的文字判斷，準確度低於桌面版。 | The web version can't read other apps' field information and relies on on-screen text only, so it is less accurate than the desktop app. |
| `.limits.3` | 分享期間沒有畫面預覽。系統會自動遮蔽，你不需要逐一確認。 | There's no preview while sharing. Masking is automatic; you don't need to review anything. |
| `.limits.4` | 管理者如果用其他方式（例如用手機拍攝）記錄畫面，本工具無法收回。 | If the facilitator records the screen by other means (e.g. a phone camera), this tool cannot retract it. |
| `.extensions.title` | 建議使用沒有擴充功能的視窗 | Use a window without extensions |
| `.extensions.text` | 瀏覽器擴充功能可以讀取分頁內容。建議開一個無痕視窗（並確認擴充功能沒有在無痕模式中啟用），或另開一個沒有安裝擴充功能的瀏覽器設定檔，再開啟這個頁面。 | Browser extensions can read the contents of a tab. Open this page in a private window (with extensions disabled there) or in a separate browser profile with no extensions installed. |
| `.consent` | 我已了解畫面的處理方式與試用版的限制 | I understand how my screen is processed and the limits of this preview |
| `.cta` | 開始環境檢查 | Start system check |

### 5.4 S2 環境自檢 `sender.selfcheck.*`

| key | 繁中 | English |
|---|---|---|
| `.title` | 檢查這台電腦能否安全分享 | Checking that this computer can share safely |
| `.lead` | 我們會用內建的測試畫面試跑一次遮蔽，不會讀取你的螢幕。大約需要 30 秒。 | We run masking on a built-in test image. Your screen is not read. Takes about 30 seconds. |
| `.browser` | 瀏覽器支援螢幕分享 | Browser supports screen sharing |
| `.browser.pass` | 支援 | Supported |
| `.browser.fail` | 這個瀏覽器無法使用。請改用最新版的 Chrome 或 Edge。 | This browser isn't supported. Please use the latest Chrome or Edge. |
| `.browser.fail.unverified` | 試用版目前只支援 Chromium 系的瀏覽器（例如 Chrome、Edge）。分享前必須檢查頁面縮放與螢幕設定，才能確保畫面上的字都能被遮到；這項檢查在其他瀏覽器上還無法可靠進行，所以這個瀏覽器暫時無法分享。這不代表你的電腦有問題。請改用最新版的 Chrome 或 Edge 開啟這個頁面。 | The preview currently supports Chromium-based browsers only (such as Chrome or Edge). Before sharing it must check page zoom and display settings so that every piece of on-screen text can be masked, and that check can't yet run reliably in other browsers, so sharing isn't available here. Nothing is wrong with your computer. Please open this page in the latest Chrome or Edge. |
| `.compute` | GPU 加速 | GPU acceleration |
| `.compute.pass.gpu` | 可以使用 GPU 加速 | GPU acceleration available |
| `.compute.pass.cpu` | 使用 CPU 處理（開發用，正式版不會出現） | Using CPU (development only) |
| `.compute.fail` | GPU 加速啟動失敗，請重試。 | GPU acceleration failed to start. Please try again. |
| `.gpu.fail` | 無法使用 GPU 加速（WebGPU） | GPU acceleration (WebGPU) isn't available |
| `.gpu.fail.title` | 需要瀏覽器的 GPU 加速才能分享 | Sharing needs your browser's GPU acceleration |
| `.gpu.fail.body` | 試用版要用瀏覽器的 GPU 加速（WebGPU）在你的電腦上辨識畫面文字，才能及時遮住個資。這台電腦或瀏覽器目前無法使用，所以不會開始分享，也沒有讀取你的螢幕。 | The preview uses your browser's GPU acceleration (WebGPU) to read on-screen text on this computer fast enough to mask personal data. It isn't available on this computer or browser, so sharing won't start and your screen hasn't been read. |
| `.gpu.fail.fix` | 可以依序試試： | Try these in order: |
| `.gpu.fail.fix.1` | 把 Chrome 或 Edge 更新到最新版，然後重新啟動瀏覽器。 | Update Chrome or Edge to the latest version, then restart the browser. |
| `.gpu.fail.fix.2` | 確認硬體加速已開啟：打開瀏覽器設定，搜尋「圖形加速」，開啟相關選項後重新啟動瀏覽器，再開啟這個頁面。 | Make sure hardware acceleration is on: open browser settings, search for "graphics acceleration", turn it on, restart the browser and reopen this page. |
| `.gpu.fail.fix.3` | 如果是公司或學校管理的電腦，GPU 加速可能被關閉，請洽 IT 人員，或改用另一台電腦。 | On a work- or school-managed computer, GPU acceleration may be turned off. Ask your IT team or use another computer. |
| `.gpu.fail.note` | 試用版目前只在部分電腦上驗證過，不保證每台電腦都能使用。這不代表你的電腦有問題。 | The preview has only been checked on some computers, so not every computer can use it. Nothing is wrong with yours. |
| `.model` | 下載遮蔽程式到本機 | Loading the masking engine |
| `.model.running` | 只會下載程式，不會上傳任何資料。 | Download only; nothing is uploaded. |
| `.model.pass` | 已就緒 | Ready |
| `.model.fail` | 下載失敗，請檢查網路後重試。 | Download failed. Check your connection and try again. |
| `.perf` | 遮蔽速度測試 | Masking speed test |
| `.perf.running` | 用測試畫面試跑遮蔽… | Running masking on a test image… |
| `.perf.pass` | 通過（約 {seconds} 秒完成一張畫面） | Passed (about {seconds}s per frame) |
| `.perf.fail` | 處理速度不足。為了避免送出沒遮好的畫面，這台電腦目前無法開始分享。可以先關閉其他程式再試一次。 | Too slow. To avoid sending unmasked frames, sharing can't start on this computer. Close other apps and try again. |
| `.network` | 連線服務 | Relay service |
| `.network.running` | 連線服務只傳遞連線資訊，不經手原始畫面。 | The relay only carries connection info, never your original screen. |
| `.network.pass` | 已連線 | Connected |
| `.network.fail` | 無法連線，請檢查網路後重試。 | Can't connect. Check your network and try again. |
| `.status.pending` | 等待中 | Waiting |
| `.status.running` | 檢查中… | Checking… |
| `.next` | 下一步：選擇要分享的螢幕 | Next: choose a screen |
| `.retry` | 重新檢查 | Check again |

### 5.5 S3 選擇分享螢幕 `sender.select.*`

| key | 繁中 | English |
|---|---|---|
| `.title` | 選擇要分享的螢幕 | Choose the screen to share |
| `.step1.title` | 1. 把這個連結傳給管理者 | 1. Send this link to the facilitator |
| `.step1.note` | 這個連結只能用在這次分享，分享結束後就會失效。 | This link works for this session only and expires when sharing ends. |
| `.copy` | 複製連結 | Copy link |
| `.copied` | 已複製 | Copied |
| `.copied.announce` | 已複製邀請連結 | Invite link copied |
| `.step2.title` | 2. 選擇「整個螢幕」 | 2. Choose "Entire screen" |
| `.step2.text` | 按下按鈕後，瀏覽器會請你選擇要分享的內容。請選「整個螢幕」，不要選單一視窗或分頁，這樣跳出的通知才會一起被遮蔽。如果你有多個螢幕，請選這個瀏覽器視窗所在的那一個。不需要分享音訊。 | Your browser will ask what to share. Choose "Entire screen", not a window or tab, so pop-up notifications are masked too. If you have several screens, pick the one this browser window is on. Audio is not needed. |
| `.cta` | 選擇螢幕 | Choose screen |
| `.error.cancelled` | 你取消了選擇。準備好之後，再按一次「選擇螢幕」。 | You cancelled. Press "Choose screen" when you're ready. |
| `.error.wrongSurface` | 你選的是單一視窗或分頁，已取消，沒有送出任何畫面。請改選「整個螢幕」。 | You picked a window or tab, so it was cancelled and nothing was sent. Please choose "Entire screen". |
| `.error.pageZoom.title` | 請先把這個頁面的縮放重設為 100% | Please reset this page's zoom to 100% |
| `.error.pageZoom.body` | 為了確認螢幕上的字夠大、能被正確遮蔽，這個頁面必須維持 100% 縮放。目前的頁面縮放不是 100%，或系統無法確認，所以已取消分享，沒有送出任何畫面。 | To confirm that on-screen text is large enough to mask correctly, this page must stay at 100% zoom. The zoom isn't 100% or couldn't be confirmed, so sharing was cancelled and nothing was sent. |
| `.error.pageZoom.fix` | 請這樣做，再按一次「選擇螢幕」： | Do this, then press "Choose screen" again: |
| `.error.pageZoom.fix.1` | 把頁面縮放重設為 100%：Windows 按 Ctrl + 0，macOS 按 ⌘ Command + 0。 | Reset page zoom to 100%: press Ctrl + 0 on Windows or ⌘ Command + 0 on macOS. |
| `.error.pageZoom.fix.2` | 如果已經是 100% 還看到這則訊息，請關閉瀏覽器側邊欄和開發者工具，並把視窗放到最大後再試一次。 | If zoom is already 100% and you still see this, close any browser side panel and developer tools, maximise the window, and try again. |
| `.error.pageZoom.note` | 分享期間請不要縮放這個頁面。縮放一改變，為了保護你的隱私，分享就會自動結束。 | Don't zoom this page while sharing. If the zoom changes, sharing ends automatically to protect your privacy. |
| `.error.display.title` | 這個螢幕的文字太小，無法可靠辨識 | Text on this screen is too small to recognise reliably |
| `.error.display.body` | 為了確保個資能被正確遮蔽，系統必須看得清楚螢幕上最小的字。以這個螢幕目前的設定，文字在分析時太小，所以已取消分享，沒有送出任何畫面。 | To mask personal data correctly, the system has to read the smallest text on screen. With this screen's current settings that text is too small, so sharing was cancelled and nothing was sent. |
| `.error.display.fix` | 可以用下面任一種方式調整，再按一次「選擇螢幕」： | Try one of these, then press "Choose screen" again: |
| `.error.display.fix.1` | 把這個螢幕的顯示縮放調到 {requiredScale}% 以上。 | Set this screen's display scaling to {requiredScale}% or higher. |
| `.error.display.fix.2` | 改用 1920×1080 的螢幕（縮放 100% 即可）。 | Use a 1920×1080 screen (100% scaling is fine). |
| `.error.display.howto.windows` | Windows：設定 → 系統 → 顯示器 →「縮放」。 | Windows: Settings → System → Display → Scale. |
| `.error.display.howto.mac` | macOS：系統設定 → 顯示器，選擇較大的文字（或「預設」以上的選項）。 | macOS: System Settings → Displays, choose larger text (Default or larger). |
| `.error.display.detail` | 目前螢幕：{width}×{height}，縮放 {scale}% | Current screen: {width}×{height} at {scale}% |
| `.error.multiDisplay.title` | 無法確認你分享的是哪一個螢幕 | We couldn't confirm which screen you shared |
| `.error.multiDisplay.body` | 試用版只支援分享一個螢幕，而且必須是這個瀏覽器視窗所在的螢幕。你選的螢幕和這個視窗所在的螢幕看起來不同，所以已取消分享，沒有送出任何畫面。 | The preview supports sharing one screen only: the one this browser window is on. The screen you picked looks different, so sharing was cancelled and nothing was sent. |
| `.error.multiDisplay.fix` | 可以這樣做，再按一次「選擇螢幕」： | Try this, then press "Choose screen" again: |
| `.error.multiDisplay.fix.1` | 把這個瀏覽器視窗移到要測試的螢幕上，然後選擇那個螢幕。 | Move this browser window to the screen you'll test on, then choose that screen. |
| `.error.multiDisplay.fix.2` | 或在測試期間中斷其他螢幕的連線，只留下一個螢幕。 | Or disconnect the other screens for the session, keeping just one. |

### 5.6 S4 本機準備 `sender.preparing.*`

| key | 繁中 | English |
|---|---|---|
| `.title` | 正在本機準備遮蔽 | Preparing masking on this computer |
| `.lead` | 準備完成前，不會送出任何畫面。 | Nothing is sent until preparation is complete. |
| `.warmup` | 在你的螢幕上暖機 | Warming up on your screen |
| `.warmup.note` | 這一步只在本機進行 | This happens on this computer only |
| `.warmup.running` | 第一次辨識整個螢幕需要一點時間，最多約 15 秒。這段時間不會送出任何畫面。 | Reading your whole screen the first time takes a moment, up to about 15 seconds. Nothing is sent meanwhile. |
| `.viewer` | 等待管理者加入 | Waiting for the facilitator |
| `.viewer.pass` | 管理者已加入 | Facilitator joined |
| `.warmup.pass` | 暖機完成 | Warm-up complete |
| `.connect` | 建立加密連線 | Creating encrypted connection |
| `.connect.pass` | 已建立加密連線 | Encrypted connection ready |
| `.cancel` | 取消 | Cancel |
| `.error.viewerTimeout` | 管理者還沒加入。你可以繼續等待，或先取消。 | The facilitator hasn't joined yet. Keep waiting or cancel. |

### 5.7 S5 分享中 `sender.sharing.*`

| key | 繁中 | English |
|---|---|---|
| `.title` | 分享中 | Sharing |
| `.lead` | 管理者看到的是遮蔽後的畫面，大約比你的操作晚 1–2 秒。 | The facilitator sees a masked view, about 1–2 seconds behind you. |
| `.hud.processing` | 遮蔽處理 | Masking |
| `.hud.processing.value` | 在這台電腦上進行 | On this computer |
| `.hud.latency` | 送出延遲 | Delay |
| `.hud.latency.value` | 約 {seconds} 秒 | About {seconds}s |
| `.hud.release` | 畫面放行 | Frame release |
| `.releaseShort.normal` | 正常 | Normal |
| `.releaseShort.slow` | 處理較慢 | Slower |
| `.releaseShort.critical` | 即將自動停止 | About to stop |
| `.release.normal` | 正常：送出的畫面都已完成遮蔽 | Normal: every frame sent has been masked |
| `.release.slow` | 處理較慢：畫面送出的時間變長，管理者那邊會比較延遲或不流暢。來不及遮蔽的畫面會直接捨棄，不會送出。 | Slower: frames take longer to send, so the facilitator's view may lag or stutter. Frames that can't be masked in time are discarded, never sent. |
| `.release.critical` | 處理持續落後：如果無法改善，系統會自動停止分享，以保護你的隱私。可以試著關閉其他耗用效能的程式。 | Falling behind: if this continues, sharing will stop automatically to protect your privacy. Try closing other heavy apps. |
| `.hud.connection` | 連線 | Connection |
| `.hud.connection.value` | 管理者已連線 | Facilitator connected |
| `.hud.elapsed` | 已分享時間 | Time shared |
| `.stop` | 停止分享 | Stop sharing |
| `.keepOpen` | 請保持這個分頁開啟；關閉分頁也會結束分享。你可以切換到其他視窗繼續測試。 | Keep this tab open. Closing it also ends sharing. You can switch to other windows. |
| `.keepZoom` | 分享期間請不要縮放這個頁面，也不要把這個視窗移到其他螢幕，否則分享會自動結束。 | While sharing, don't zoom this page or move this window to another screen, or sharing will end automatically. |

### 5.8 S6 已停止 `sender.stopped.*`

| key | 繁中 | English |
|---|---|---|
| `.title` | 分享已結束 | Sharing has ended |
| `.lead.user` | 管理者已無法再看到你的畫面。 | The facilitator can no longer see your screen. |
| `.lead.browser` | 你已用瀏覽器停止共用，分享已結束。管理者已無法再看到你的畫面。 | You stopped sharing from the browser. The facilitator can no longer see your screen. |
| `.lead.peerLeft` | 管理者已離開，分享已結束。 | The facilitator left, so sharing has ended. |
| `.summary.title` | 本次結果 | This session |
| `.summary.local` | 原始畫面沒有離開你的電腦 | Your original screen never left this computer |
| `.summary.cleared` | 尚未送出的畫面已從記憶體清除 | Unsent frames have been cleared from memory |
| `.summary.noRecording` | 本次未啟用錄影 | Recording was not enabled for this session |
| `.again` | 開始新的分享 | Start a new session |
| `.close` | 關閉這個分頁 | Close this tab |
| `.closeFallback` | 現在可以直接關閉這個分頁。 | You can close this tab now. |

### 5.9 S7 異常終止 `sender.terminated.*`

| key | 繁中 | English |
|---|---|---|
| `.title` | 為保護你的隱私，分享已自動停止 | Sharing stopped automatically to protect your privacy |
| `.lead` | 本機的遮蔽處理沒能在時限內安全完成，所以系統停止了分享，而不是送出可能沒遮好的畫面。 | Masking on this computer couldn't finish safely in time, so sharing was stopped instead of sending frames that might not be masked. |
| `.reason.label` | 原因 | Reason |
| `.reason.timeout` | 遮蔽處理逾時 | Masking took too long |
| `.reason.engine` | 遮蔽程式發生錯誤 | The masking engine hit an error |
| `.reason.gpu` | 本機運算發生錯誤 | A local processing error occurred |
| `.reason.capture` | 螢幕擷取中斷 | Screen capture was interrupted |
| `.reason.unknown` | 無法確定畫面已安全遮蔽 | Masking could not be confirmed |
| `.reason.displayChanged` | 頁面縮放或螢幕設定改變了 | Page zoom or display settings changed |
| `.reason.firstFrameTimeout` | 這台電腦處理速度不足 | This computer isn't fast enough |
| `.reason.smallText` | 畫面上的字太小 | On-screen text became too small |
| `.lead.smallText` | 分享途中，畫面上的字變得太小，系統無法確定每個字都能被正確辨識和遮蔽，所以停止了分享，而不是送出可能沒遮好的畫面。 | During sharing, on-screen text became too small for the system to be sure every word could be read and masked, so it stopped sharing instead of sending frames that might not be masked. |
| `.tip.smallText` | 常見原因是切換到字很小的 App 或視窗。重新分享前，可以在要測試的 App 或網頁裡把字放大（Windows 按 Ctrl + 加號，macOS 按 ⌘ Command + 加號；請不要縮放這個分享頁面），或在系統設定裡把顯示縮放調大。分享期間盡量不要切換到字很小的視窗。 | This usually happens after switching to an app or window with very small text. Before sharing again, enlarge the text in the app or site you're testing (Ctrl + plus on Windows, ⌘ Command + plus on macOS; don't zoom this sharing page), or increase display scaling in system settings. Avoid switching to windows with tiny text while sharing. |
| `.lead.firstFrameTimeout` | 第一次辨識你的螢幕超過 15 秒仍未完成，這台電腦的處理速度不足以安全遮蔽，所以分享沒有開始。沒有送出任何畫面。 | Reading your screen the first time took more than 15 seconds, so this computer isn't fast enough to mask safely and sharing didn't start. Nothing was sent. |
| `.lead.displayChanged` | 分享途中，這個頁面的縮放或螢幕設定改變了。系統無法再確認螢幕上的字夠大、能被正確遮蔽，所以停止了分享，而不是送出可能沒遮好的畫面。 | Page zoom or display settings changed while sharing. The system could no longer confirm that on-screen text was large enough to mask correctly, so it stopped sharing instead of sending frames that might not be masked. |
| `.summary.destroyed` | 尚未送出的畫面已全部銷毀 | All unsent frames have been destroyed |
| `.next` | 如果要再試一次，需要重新完成環境檢查。 | To try again, run the system check first. |
| `.tip` | 關閉其他耗用效能的程式（例如影片或遊戲），可能會有幫助。 | Closing other heavy apps (video, games) may help. |
| `.tip.displayChanged` | 重新分享前，請把頁面縮放重設為 100%（Windows 按 Ctrl + 0，macOS 按 ⌘ Command + 0），並讓這個視窗留在要測試的螢幕上。分享期間不要再縮放或移動到其他螢幕。 | Before sharing again, reset page zoom to 100% (Ctrl + 0 on Windows, ⌘ Command + 0 on macOS) and keep this window on the screen you'll test. Don't zoom or move it to another screen while sharing. |
| `.again` | 重新檢查並分享 | Check again and share |

（`.summary.local` 和 `.summary.noRecording` 沿用 S6。）

### 5.10 S8 連線中斷 `sender.lost.*`

| key | 繁中 | English |
|---|---|---|
| `.title` | 連線中斷，分享已結束 | Connection lost; sharing has ended |
| `.lead` | 網路連線中斷了。為了安全，系統不會自動重新連線。 | The connection dropped. For safety, it won't reconnect automatically. |
| `.again` | 重新檢查並分享 | Check again and share |

### 5.11 管理者頁 `viewer.*`

| key | 繁中 | English |
|---|---|---|
| `.connecting.title` | 正在連線… | Connecting… |
| `.waiting.title` | 等待受測者開始分享 | Waiting for the participant to start sharing |
| `.waiting.body` | 受測者完成環境檢查並選好螢幕後，畫面就會自動出現。 | The screen will appear once the participant finishes the system check and picks a screen. |
| `.preparing.title` | 受測者電腦正在準備遮蔽 | The participant's computer is preparing masking |
| `.preparing.body` | 第一次處理整個螢幕需要一點時間，最多約 15 秒。準備完成前不會送出任何畫面，完成後畫面會自動出現。 | Processing the whole screen the first time takes a moment, up to about 15 seconds. Nothing is sent until it's ready; the screen then appears automatically. |
| `.guide.title` | 觀看須知 | Before you watch |
| `.guide.1` | 你看到的是受測者電腦上已經遮蔽過的畫面，原始畫面不會傳到你這裡。 | You see a view that was masked on the participant's computer; the original screen never reaches you. |
| `.guide.2` | 灰色方塊是遮罩，蓋住了個人資料欄位、帳號密碼、餘額與通知內容。 | Grey blocks are masks covering personal fields, credentials, balances and notification text. |
| `.guide.3` | 畫面大約比受測者的操作晚 1–2 秒。受測者捲動或換頁時，畫面可能暫停更新，這是為了不送出沒遮好的畫面；這時畫面會變暗，並標示「畫面暫停更新」。 | The view runs about 1–2 seconds behind. While the participant scrolls or switches pages, updates may pause so unmasked frames are never sent; the view then dims and shows "Paused". |
| `.guide.4` | 請勿截圖、錄影或轉傳畫面。 | Please don't capture, record or forward the screen. |
| `.live.badge` | 已遮蔽畫面 · 約延遲 1–2 秒 | Masked view · ~1–2 s delay |
| `.live.status` | 觀看中 | Watching |
| `.live.announce` | 已開始觀看受測者的遮蔽後畫面 | Now viewing the participant's masked screen |
| `.live.elapsed` | 已觀看 {elapsed} | Watched {elapsed} |
| `.stale.badge` | 畫面暫停更新 · {seconds} 秒前 | Paused · updated {seconds}s ago |
| `.stale.status` | 畫面延遲中 | View delayed |
| `.stale.title` | 畫面更新延遲 | Screen updates delayed |
| `.stale.body` | 你看到的不是即時畫面。受測者電腦正在處理畫面變化（例如捲動或換頁），處理完會自動恢復，不需要任何操作。如果一直沒有恢復，系統會為了安全自動結束分享。 | This isn't the live screen. The participant's computer is processing a change such as scrolling or a page switch, and the view resumes on its own. If it can't catch up, sharing ends automatically for safety. |
| `.stale.announce` | 畫面更新延遲，目前看到的不是即時畫面。 | Updates delayed; this isn't the live screen. |
| `.stale.recovered` | 畫面已恢復即時更新。 | The view is live again. |
| `.ended.title` | 受測者已結束分享 | The participant ended sharing |
| `.ended.body` | 本次分享已正常結束，畫面已移除。 | This session ended normally and the view has been removed. |
| `.terminated.title` | 分享因隱私處理異常而結束 | Sharing ended due to a privacy-processing error |
| `.terminated.body` | 受測者電腦上的遮蔽處理無法安全完成，系統已自動停止分享並移除畫面。 | Masking on the participant's computer couldn't complete safely, so sharing was stopped and the view removed. |
| `.terminated.next` | 這個頁面不會自動重新連線。如需繼續，請受測者重新完成環境檢查後，開始新的分享。 | This page won't reconnect automatically. To continue, the participant must rerun the system check and start a new session. |
| `.terminated.copies` | 如果你在分享期間另外截圖或錄影，請依專案規範刪除。 | If you captured or recorded anything separately, delete it according to project policy. |
| `.terminated.performance.title` | 受測者電腦處理速度不足，未送出任何畫面 | The participant's computer was too slow; no screen was sent |
| `.terminated.performance.body` | 受測者電腦無法在時限內完成第一次遮蔽處理，所以分享在開始前就結束了。你這裡沒有收到任何畫面。 | The participant's computer couldn't finish masking the first screen in time, so sharing ended before it started. You haven't received any screen. |
| `.terminated.performance.next` | 這個頁面不會自動重新連線。可以請受測者關閉其他耗用效能的程式，重新完成環境檢查後開始新的分享，或改用另一台電腦。 | This page won't reconnect automatically. Ask the participant to close other heavy apps, rerun the system check and start a new session, or use another computer. |
| `.lost.title` | 連線中斷，畫面已移除 | Connection lost; view removed |
| `.lost.body` | 與受測者的連線中斷。為了安全，系統不會自動重新連線，也不會保留最後一個畫面。 | The connection to the participant dropped. For safety, it won't reconnect or keep the last frame. |
| `.recording.none` | 本次未啟用錄影 | Recording was not enabled for this session |
| `.recording.destroying` | 本次錄影已作廢，正在銷毀 | This recording has been voided and is being destroyed |
| `.recording.destroyed` | 本次錄影已銷毀 | This recording has been destroyed |
| `.recording.pending` | 銷毀尚未完成：所有存取已封鎖，系統會持續重試 | Destruction pending: all access is blocked and the system keeps retrying |
| `.error.invalidLink` | 這個連結無效。請向受測者確認連結是否完整。 | This link is invalid. Check with the participant that it's complete. |
| `.error.notFound` | 這個分享已結束或不存在。 | This session has ended or doesn't exist. |
| `.error.occupied` | 這個分享已經有人在觀看。 | Someone is already watching this session. |
| `.error.browser` | 這個瀏覽器無法觀看。請改用最新版的 Chrome、Edge、Safari 或 Firefox。 | This browser can't play the session. Use the latest Chrome, Edge, Safari or Firefox. |
| `.error.network` | 無法連線到服務，請稍後再試。 | Can't reach the service. Please try again later. |

> 網頁版第一版只會用到 `.recording.none`。`.destroying`／`.destroyed`／`.pending` 是給桌面版或日後啟用錄影時用的（架構 §5.2–5.3），先放在這裡，讓兩版文案一致。

---

### 5.12 無障礙標籤 `a11y.*`

不會顯示在畫面上，但報讀器會讀到（`aria-label`、`aria-valuetext`、`role="status"` 的朗讀文字）。

| key | 繁中 | English |
|---|---|---|
| `.steps` | 步驟 | Steps |
| `.inviteLink` | 邀請連結 | Invite link |
| `.latencyMeter` | 送出延遲 | Send delay |
| `.viewerVideo` | 受測者的遮蔽後畫面 | The participant's masked screen |
| `.stepOf` | 第 {current} 步，共 {total} 步 | Step {current} of {total} |
| `.checkPass` | {label}：通過 | {label}: passed |
| `.checkFail` | {label}：未通過 | {label}: failed |
| `.theme` | 切換深色或淺色主題 | Toggle dark or light theme |

---

## 6. 視覺系統摘要

細節以 `tokens.css` 為準。

| 類別 | 規則 |
|---|---|
| 主色 | 深青色 `--color-primary`。語意是「留在你的電腦」，只用在本機保護、主要行動和完成狀態。 |
| 色調 | `data-tone`：`neutral`、`info`、`success`、`warning`、`danger`、`local`（本機，主色）。 |
| 停止 | `--color-stop`（紅），只用在「停止分享」，其他地方不使用。 |
| 遮罩色 | `--mask-fill: #3d434c`：不透明、單色、不隨主題改變。建議 canvas 合成時使用這個顏色，讓示意圖與實際畫面一致。最後由核心工程師決定。 |
| 字體 | 系統字為主，CJK fallback 依序為 PingFang TC、Noto Sans TC、Microsoft JhengHei，避免落到簡中字型。 |
| 字級 | 內文 16px，中文最小 14px；13px 只用在英文輔助行。中文內文行高 1.65。 |
| 間距 | 以 4px 為基準（`--space-1`～`--space-8`）。 |
| 主題 | 跟隨系統 `prefers-color-scheme`；`<html data-theme="light|dark">` 可以強制指定。管理者觀看區固定深色。 |
| 動態 | 只有轉圈圖示和分享中的脈動點。`prefers-reduced-motion` 開啟時，轉場歸零，脈動點停止，轉圈圖示大幅放慢（仍保留「進行中」的意思）。 |

---

## 7. 示意圖規則（不可被誤認為真實個資）

1. **不放任何文字或數字的假資料**：不畫假姓名、假身分證字號、假帳號、假金額（包括 `NT$ 1,234`、`A123456789`、`0912-xxx-xxx` 這類格式）。這些格式被截圖轉傳後，很容易被誤認為真實個資，或被 OCR 測試當成真值。
2. 一般文字一律用 `.skeleton` 灰條表示，遮罩用 `.mask-chip` 實心塊表示。遮罩塊只比灰條略高（每側 1px），呼應「精準遮蔽」。
3. 不使用真實產品、銀行、券商或社群 App 的畫面、Logo 或圖示。通知示意如果需要「App 圖示」，用無意義的幾何形狀（圓角方塊）。
4. 不使用照片或人像頭像，人物一律用中性幾何形狀表示。
5. 預覽頁與文件中的截圖只能截 UI 元件本身，不能截到測試中的真實畫面。

---

## 8. 無障礙（WCAG 2.2 AA）

| 項目 | 規則 |
|---|---|
| 對比 | 所有文字 ≥ 4.5:1；UI 元件邊界、焦點框和圖示 ≥ 3:1。兩個主題加觀看區共 79 組，全部通過（含 stale 警示色與徽章底疊在全白影格上的最差情況），見 `contrast-report.md`。 |
| 不只靠顏色 | 每個狀態都有文字；checklist 同時有圖示形狀（✓、!）與文字；`.status` 有點和文字。 |
| 焦點 | `:focus-visible` 為 3px 外框加 2px 間距。切換畫面時，把焦點移到 `.screen__title`（`tabindex="-1"`）。 |
| 即時朗讀 | 一般狀態放在 `role="status"`；S7 與管理者的 `terminated`／`lost` 用 `role="alert"`；延遲數字**不要**放進 live region（每秒更新會干擾報讀）。 |
| 點擊目標 | ≥ 44×44px（`--target-min`）；停止按鈕 ≥ 56px 高。 |
| 鍵盤 | 所有操作都可以用 Tab、Enter、Space 完成。同意勾選可以點整列 `label.consent`。 |
| 語言 | `<html lang="zh-Hant-TW">`；英文片段加 `lang="en"`，讓報讀器切換發音。 |
| 縮放 | 放大到 200% 時沒有水平捲動（單欄版面），寬度 ≤ 40rem 時 HUD 和示意圖改成直式。 |
| 動態 | 遵守 `prefers-reduced-motion`。 |
| 媒體 | `video.stage__video` 加 `aria-label="受測者的遮蔽後畫面"`，並設 `muted`、`playsinline`、`autoplay`，不提供下載或畫中畫（`disablepictureinpicture`、`controlslist="nodownload"`）。 |

---

## 9. 已裁定事項（ADR-003、ADR-004，2026-12-14）

| # | 議題 | 裁定 | 本規格對應 |
|---|---|---|---|
| 1 | 試用版橫幅「請使用測試帳號或假資料」 | 保留，直到正式隱私驗收通過才移除 | §2.1、`common.banner.*` |
| 2 | 瀏覽器「停止共用」（track ended） | 網頁版視為 `user_stop`：受測者端顯示「已停止分享」，管理者端顯示正常結束。桌面版 OS 權限撤回仍屬重大故障。 | S6 `sender.stopped.lead.browser`、管理者 `ended` |
| 3 | 管理者中途離開（`peer-left`） | 受測者端立即結束分享，不等待、不重連；再分享要重新自檢並產生新連結 | S6 `sender.stopped.lead.peerLeft` |
| 4 | 房間規則 | 一個連結只允許一位觀看者，每次分享都產生新連結 | `sender.select.step1.note`、`viewer.error.occupied` |
| 5 | 放行狀態門檻（暫定） | normal p95 ≤ 1000 ms；slow > 1000 ms；critical > 1300 ms 或連續拒絕 ≥ 10 幀；終止：deadline 1500 ms、連續拒絕 30 幀或 fatal | S5 放行狀態表 |
| 6 | 文案格式 | 設計師提供 `apps/web/src/copy/zh-TW.json`、`en.json` | §5 |
| 7 | 螢幕規格（ADR-004） | 以「分析時字形不小於 1080p、100% 基準」判定（`s × dpr ≥ 1.0`），不寫死解析度；Retina Mac、4K 200% 支援；2560×1440 100%、4K 150%、多螢幕擋下；一律不做降解析度。補充 A：頁面縮放必須是 100%（±3%），無法可靠判斷也擋下；分享中縮放或 dpr 改變就重新判定，不符合即終止。執行期最低字高檢查列為待驗證。 | S3 結果處理、S5 縮放監測、`sender.select.error.pageZoom.*`、`.display.*`、`.multiDisplay.*`、`sender.terminated.*.displayChanged` |
| 8 | 畫面更新延遲（ADR-011 §3） | 捲動或換頁時沒有影格放行，不送凍結或黑畫面；管理者端依心跳的 `lastReleaseAgeMs` 標示延遲，不能讓舊畫面看起來像即時畫面。設計：> 1500 ms 立即進入，≤ 1000 ms 且至少顯示 2 秒才離開，> 5 秒加置中說明 | §4 stale、`viewer.stale.*` |
| 9 | OCR 引擎與首幀寬限（ADR-013 §2、§4；ADR-011 補充 A） | 沒有 WebGPU 就在 S2 擋下，不宣稱 Windows、Intel 內顯、Safari 支援；首幀只在 S4 給最多 15 秒寬限，管理者端顯示「準備中」，逾時以「處理速度不足」結束，`terminate.reason = performance_insufficient`（contracts v0.9；送出過任何一幀就一律 `privacy_failure`） | S2 第 2 項、`sender.selfcheck.gpu.fail.*`、S4 首幀寬限、`sender.preparing.warmup.running`、`sender.terminated.*.firstFrameTimeout`、`viewer.preparing.*`、`viewer.terminated.performance.*` |

仍待實測：支援的瀏覽器清單。受測者端：Chrome 已實測頁面縮放偵測（`docs/architecture/web-zoom-findings.md`），Edge 預期相同但未實測；Firefox、Safari 在 S2 以 `sender.selfcheck.browser.fail.unverified` 擋下，實測通過後再放行並移除這則文案的適用範圍。管理者端暫定 Chrome／Edge／Safari／Firefox，以前端實測為準。

---

## 10. Class／屬性索引（與前端的約定）

前端已同意（2026-12-13）：JS 只切換 `hidden`、`data-state`、`data-tone`、`aria-current`、`aria-busy` 和 `--value`，不另外加狀態 class。前端自己的 CSS 不放在 `src/styles/`。

| 區塊 | class | 狀態屬性 |
|---|---|---|
| 頁面 | `.page`、`.page--sender`、`.page--viewer` | `html[data-theme]`（選用） |
| 頁首 | `.topbar`、`.topbar__brand`、`.topbar__badge` | |
| 橫幅 | `.banner` | `data-tone` |
| 畫面 | `.screen`、`.screen__header`、`.screen__title`、`.screen__lead`、`.screen__body`、`.screen__actions` | `hidden`、`data-screen`（只用來辨識，CSS 不依賴） |
| 文字 | `.en`、`.en--inline`、`.muted`、`.fine-print` | |
| 排版工具 | `.stack`（`--stack-gap`）、`.cluster`（`--cluster-gap`）、`.visually-hidden`、`.icon`、`.spinner` | |
| 卡片 | `.card`、`.card--emphasis`、`.card__title` | |
| 按鈕 | `.btn`、`.btn--primary`、`.btn--secondary`、`.btn--stop`、`.btn--block`、`.btn--stack` | `disabled`、`aria-disabled`、`aria-busy` |
| 提示 | `.alert`、`.alert__title`、`.alert__body` | `data-tone` |
| 狀態膠囊 | `.status`、`.status--hero`、`.status__dot` | `data-tone`、`data-live="true"` |
| 步驟 | `.steps`、`.steps__item` | `aria-current="step"`、`data-state="done"` |
| 自檢 | `.checklist`、`.checklist__item`、`.checklist__label`、`.checklist__detail` | `data-state="pending|running|pass|fail"` |
| 承諾 | `.promise`、`.promise__item`、`.promise__icon`、`.promise__title`、`.promise__text` | `data-tone`（加在 icon 上） |
| 表單 | `.field`、`.field__label`、`.input`、`.consent`、`.copyfield`、`.copyfield__input`、`.copyfield__btn` | |
| HUD | `.hud`、`.hud__row`、`.hud__label`、`.hud__value`、`.meter` | `data-tone`、`style="--value:0–1"` |
| 示意圖 | `.boundary`、`.boundary__zone`、`.boundary__label`、`.boundary__note`、`.boundary__screen`、`.boundary__line`、`.boundary__arrow`、`.boundary__caption`、`.skeleton`、`.mask-chip` | `data-zone="local|cloud|viewer"`、`style="--w:0–1"` |
| 觀看 | `.viewer`、`.viewer__meta`、`.stage`、`.stage__video`、`.stage__badge`、`.stage__overlay`、`.stage__overlay-title`、`.stage__stale`、`.stage__stale-title`、`.stage__stale-body`、`.result`、`.result__row` | `.stage[data-state="waiting|live|stale|ended|terminated|lost"]`、`.stage__stale[hidden]` |

`data-tone` 的值：`neutral`、`info`、`success`、`warning`、`danger`、`local`。

HTML 範例請看 `docs/design/preview.html`。
