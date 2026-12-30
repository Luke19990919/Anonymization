# UI 規格：網頁版受測者控制頁與管理者觀看頁

版本：0.3｜日期：2026-12-16｜負責：UI／UX 設計師｜狀態：§9 為已裁定事項；§4A（主持人端，第八輪）的待定項見 §4A.7；文案已輸出為 JSON

依據：`docs/brief.md`、`docs/decisions/ADR-001-web-edition-on-cloudflare.md`、`ADR-002-web-security-decisions.md`（§3）、`ADR-003-web-ux-decisions.md`、`ADR-004-web-display-support.md`、`ADR-011-web-scroll-and-scene-change.md`（§3、補充 A）、`ADR-013-web-ocr-engine-and-semantic-model.md`（§2、§4）、`ADR-014-masking-scope-boundaries.md`（§13、§14）、`docs/architecture/architecture-v0.2.md`（§1、§4、§5.3）、`docs/architecture/contracts.md`。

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
| 繁中為主、英文為輔 | 每個 key 都有中英文（§5），但畫面上只有一部分顯示英文（PM 2026-12-18 裁定，和實作一致）。**中英並列**：頁面標題、導言、按鈕、卡片和 alert 的標題、承諾的標題、`.fine-print` 提醒、overlay 標題。中文是主行，英文用 `.en` 以較小、較淡的字放在下一行（按鈕內用 `.en--inline`）。**只顯示中文**：較長的內文和清單，例如承諾內文、觀看須知、限制清單、檢查清單、HUD 和狀態標籤、步驟列、stale 卡片、品牌和「試用版」標籤。個別元素用哪一種，以 HTML 的 `data-copy-en` 為準（`none` 就是只顯示中文）。英文仍然要完整寫在 §5，產生器會檢查。 |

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

主持人頁 /host（page--host）：H1 選擇產品類型 → H2 測試前檢查 → H3 邀請受測者 → 管理者頁（見 §4A）
  第八輪起由主持人建立工作階段；受測者只能從主持人的連結進入（受測者頁先做 E0 連結檢查）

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

**頁首和橫幅的堆疊（2026-12-16 修正，staging 發現橫幅被頁首蓋住）**

橫幅是隱私警示，**任何時候都要完整看得到**，不能被頁首或其他內容蓋住一部分。**PM 2026-12-16 裁定**：「完整看得到」是指不能被其他元素蓋住一部分、也不能讀不到，不要求永遠固定在畫面上。小視窗時隨頁面捲走可以接受，但進入每個畫面時都要捲回頂端、完整看得到。原本只有 `.topbar` 是 sticky，橫幅在一般文件流裡。前端實測：切換畫面時 `showScreen()` 把焦點移到標題，瀏覽器跟著捲動 23–151 px，橫幅就滑到頁首底下（1366×768 上半被蓋，正是 staging 看到的情況；1280×720、1024×640 整條被蓋）。使用者自己往下捲時也一樣。受測者頁、主持人頁、觀看頁都有這個問題。

```html
<div class="masthead">
  <header class="topbar">…</header>
  <div class="banner" data-tone="warning">…</div>
</div>
<main>…</main>
```

| 規則 | 說明 |
|---|---|
| 頁首和橫幅是同一塊 | 包在 `.masthead` 裡，一起 sticky。`.topbar` 自己**不再** sticky，橫幅不會捲到頁首底下 |
| 只在夠大的視窗 sticky | 寬 ≥ 48rem **而且**高 ≥ 40rem 時才 sticky（桌面實測固定區 124 px，在 640 高的視窗約佔 19%）。視窗較小或放大很多倍時改成一般文件流（手機實測會佔 203 px，約 24%），避免頁首佔掉大半畫面、遮住鍵盤焦點（WCAG 2.4.11）。一般文件流時，頁首和橫幅一起捲走，**不會只被蓋住一部分**：看得到的時候一定是完整的 |
| 焦點不被遮住 | sticky 時，`html` 設 `scroll-padding-top: var(--masthead-reserve)`（10rem = 160 px。前端 Playwright 實測：sticky 時大多是 124 px，首頁在 768×800 時橫幅多換一行，變成 147 px；再加上焦點框的外框和間距。**不為了版面縮短橫幅文字**，隱私警示的內容優先。主持人頁的橫幅文字較長，做好後要再量一次），焦點元素捲進畫面時會停在頁首下方 |
| 堆疊順序 | `.masthead` 的 z-index 是 `--z-masthead`（30），高於所有內容。`.stage` 加上 `isolation: isolate`，裡面 overlay 和 badge 的 z-index 只在 stage 內比較，捲動時不會蓋過頁首 |
| **切換畫面時捲回頂端** | `showScreen()` 先 `window.scrollTo(0, 0)`，再用 `focus({ preventScroll: true })` 把焦點移到標題。這樣不論視窗大小、有沒有 sticky，每個畫面一開始都看得到完整的橫幅（前端） |
| 間距 | `.masthead` 下方直接接 `main`，不加額外的外距。橫幅的下框線（`--tone-fg`）就是分隔線 |
| 三個頁面都一樣 | 受測者頁、主持人頁、管理者觀看頁都用 `.masthead` |

QA 驗收：
- 在 S2 捲到底再進 S3，橫幅的中英文兩行都完整看得到。
- 在各畫面捲到底，橫幅仍然完整，沒有被蓋住一部分。
- 觀看頁捲動時，`.stage` 的 badge 和 overlay 不會蓋到橫幅上。
- 前端的 Playwright 測試：1366×768、1280×720、1024×640、390×844，以及 S1 → S2、捲到底的情況下，橫幅文字取 9 個點，`elementFromPoint` 都要落在橫幅上。
- 縮放 200% 和 400% 時，Tab 到的元素都不會被頁首遮住。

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
- 實作只放一份 `ol.steps`，位置在 `main` 底下、所有 `.screen` 之外（跟著畫面切換，其他時候 `hidden`），不是像上面的結構那樣放在每個 `.screen` 裡。CSS 用 `main > .steps` 給它和 `.screen` 相同的欄寬與左右留白；`.steps` 顯示時，後面的 `.screen` 縮小上方留白。兩種放法看起來相同（v8.1 修正：原本步驟列貼齊視窗左緣）。
- 焦點捲進畫面時，下方保留 `--space-6`（`html { scroll-padding-bottom }`），最下方的按鈕不要貼齊視窗下緣。

### 2.3 管理者頁版面

```
┌ .topbar ─────────────────────────────────────────────────┐
├ .banner ─────────────────────────────────────────────────┤
│ .viewer                                                  │
│ ┌ .stage-bar：[已遮蔽畫面 · 約延遲 1–2 秒] .stage__badge ┐ │
│ ├ .stage[data-state] ──────────────────────────────────┤ │
│ │                                                      │ │
│ │              video.stage__video                      │ │
│ │                 或 .stage__overlay（等待／結束訊息）  │ │
│ │        stale：整個畫面壓暗＋警示外框                 │ │
│ └──────────────────────────────────────────────────────┘ │
│ .stage__stale（stale > 5 秒才出現，在影片下方）          │
│ .viewer__meta：[● 觀看中] 已觀看 12:34 · 觀看須知連結     │
└──────────────────────────────────────────────────────────┘
```

- `.stage` 的背景固定為深色（`--stage-bg`），和主題無關，讓遮蔽後的畫面邊界清楚。
- **影片區域內不放任何 UI**（PM 2026-12-16；staging 截圖中，徽章疊在影片左上角，蓋住了受測者的分頁列）。`live`、`stale` 時，`.stage` 裡只有 `video.stage__video`。唯一的例外是 stale 的壓暗 `.stage::after`：它對整個畫面做視覺處理，`pointer-events: none`，不遮任何區域。`waiting`、`ended`、`terminated`、`lost` 時沒有影片，overlay 照舊放在 `.stage` 裡。
- `.stage__badge` 在 `.stage` 正上方的深色條 `.stage-bar` 裡，和 `.stage` 接成一體，只在 `live`／`stale` 狀態下顯示（CSS 用 `.viewer:has(.stage[data-state=…])` 判斷，JS 不用改），提醒觀看者「這是遮蔽後的畫面」。`.stage-bar` 高度固定一行，影片位置不會跳動。
- `.stage__stale` 放在 `.stage` 正下方、`.viewer__meta` 前面。class 名稱 `.stage__badge`、`.stage__stale` 保留不改（前端用 id 操作）。
- `video.stage__video` 絕對定位填滿 `.stage`，用 `object-fit: contain` 顯示整張畫面（比例不同時留黑邊），**分享畫面不能被切掉任何一部分**。`live`、`stale` 時 `.stage` 四角都是直角，圓角會切掉影片四角的像素。
- QA／前端驗收：`live`、`stale` 時，影片矩形內取 9 個點（含四角），`elementFromPoint` 都只能拿到 `video`；`.stage-bar` 在影片上方、不重疊；video 的框不超出 `.stage`（容許 1 px）。
- 分享到期前 10 分鐘，`.stage` 上方（`.viewer` 的第一個子元素）出現一則 `.alert[data-tone="warning"]`，平常是 `hidden`。不疊在畫面上，不遮住受測者的畫面（§4「分享時間上限」）。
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

元件：`ul.checklist`，共 5 項（模型旗標開啟時 6 項，見 3b），依序執行。每項 `data-state` 的變化是 `pending → running → pass|fail`。

| # | key | 檢查內容（建議實作） |
|---|---|---|
| 1 | `sender.selfcheck.browser` | `getDisplayMedia`、`captureStream`、`RTCPeerConnection`、Web Worker；另外確認是已驗證頁面縮放偵測的瀏覽器（目前只有 Chromium，見下方） |
| 2 | `sender.selfcheck.compute` | WebGPU（ADR-013 §2：**沒有 WebGPU 就擋下**；WASM 只作開發備援，正式版不走這條路） |
| 3 | `sender.selfcheck.model` | 把 OCR／規則程式載入瀏覽器分頁並暖機（只在記憶體裡，不會產生下載檔案） |
| 3b | `sender.selfcheck.semantic` | **只在模型旗標開啟時出現**（`[data-check="semantic"]`）：把語意判斷模型載入瀏覽器分頁，並在 WebGPU 上建立工作階段，檢查模型和規則版本一致（§M.10 第 4 項） |
| 4 | `sender.selfcheck.perf` | 用**內建合成測試畫面**（不讀受測者螢幕）跑完整遮蔽，量 p95 |
| 5 | `sender.selfcheck.network` | 連上信令服務並取得 TURN 憑證 |

**行為**：
- 進入 S2 就自動開始，不用再按一次。
- 每項結果都要有文字（`.checklist__detail`），不能只靠勾勾或顏色表示。
- 報讀器（v8.1；所有 `ul.checklist` 都適用：S2、S4 本機準備、主持人端 H2）：狀態圖示是裝飾，CSS 給它空的替代文字（`content: "!" / ""`），不會被念成「驚嘆號」。`pass`、`fail` 時，在 `.checklist__label` 後面放 `span.visually-hidden.checklist__status`，文字用 `a11y.checkPass`／`a11y.checkFail`（「{label}：通過／未通過」），同時把可見的 `.checklist__label` 設成 `aria-hidden="true"`，避免重複朗讀。`pending`、`running` 時，清空 `.checklist__status`，並移除 label 的 `aria-hidden`。
- 任一項失敗就停在該項，後面各項維持 `pending`。這時 `.screen__actions` 顯示 `sender.selfcheck.retry`，加上對應的失敗說明。
- 全部通過後，自動把焦點移到「下一步」按鈕，但不自動跳頁，讓受測者自己確認。
- **第 5 項拿不到備用連線路線（2026-12-30，PM 裁定）**：信令連上了，但拿不到 TURN 憑證。
  - 拿憑證遇到暫時錯誤時，前端會重試（最多 3 次，總共約 10 秒內）。running 超過 2 秒，就把 `.checklist__detail` 換成 `sender.selfcheck.network.relayWait`。只換一次，不倒數。
  - 最後還是拿不到：`data-state="warn"`（第三種狀態，**不是** `pass`）。`.checklist__detail` 用 `.network.noRelay`；報讀用 `a11y.checkWarn`（「{label}：注意」），規則和 pass、fail 相同（label 設 `aria-hidden`）。不能顯示或讀成「通過」：這次的問題就是自檢顯示通過、實際卻連不上，讓使用者白試好幾次。
  - 圖示和 fail＋warning 的外觀一樣（琥珀色驚嘆號），說明文字用一般文字色。CSS 在 `base.css` 的 `.checklist__item[data-state="warn"]`，不用 inline style（CSP 不允許）。
  - checklist 下方加 `.alert[data-tone="warning"][role="status"]`，放在 `#selfcheck-alert-slot`：title `.network.noRelay.title`、body `.network.noRelay.body`。
  - 「下一步」照常可以按，焦點移過去，並加 `aria-describedby` 指向提示的標題和內文。旁邊同時顯示次要按鈕「重新檢查」（沿用 `#btn-retry` 和 `.retry`）。
  - 復原方式不寫「關閉分頁重來」：同樣的網路重開一次還是連不上（PM 12-30）。
- 效能測試的門檻由核心工程師和 AI 科學家決定，UI 只顯示「通過／不足」和實測值。
- **第 1 項有兩種失敗**，文案不同：
  - 缺少必要 API → `sender.selfcheck.browser.fail`，顯示重試。
  - API 都有，但頁面縮放偵測在這個瀏覽器還沒驗證（目前是非 Chromium，即 `isChromium()` 為 false，例如 Firefox、Safari）→ `sender.selfcheck.browser.fail.unverified`，**不顯示重試**（重試結果不會變）。理由：ADR-004 補充 A 規定偵測不可靠就擋下；在 S2 就說明真正原因，比到 S3 才顯示「請重設縮放」誠實，受測者也不會白白走完後面的檢查。
  - S3 的 pageZoom 檢查仍保留，作為最後一道防線。
- **第 2 項有兩種失敗**：
  - 沒有 WebGPU（`navigator.gpu` 不存在，或 `requestAdapter()` 回傳 null）→ `.checklist__detail` 用 `sender.selfcheck.gpu.fail`，checklist 下方加一則 `.alert[data-tone="warning"]`，版面同 S3「螢幕規格錯誤的版面」（title、body、`<strong>` fix、`<ol>` fix.1–3、`.fine-print` note），文案 `sender.selfcheck.gpu.fail.*`。**不顯示重試**：開啟硬體加速後要重新啟動瀏覽器，重試不會改變結果。
  - 有 WebGPU，但初始化或執行時失敗 → `sender.selfcheck.compute.fail`，顯示重試。
  - ADR-013 §4：Windows、Intel 內顯、Safari 都還沒驗證，所以文案不宣稱「這些電腦支援」，只寫可以嘗試的做法，並在 note 說明試用版只在部分電腦上驗證過。
- **第 3b 項（語意判斷模型）的失敗**：
  - 載入或建立工作階段失敗（`SEMANTIC_LOAD_FAILED`）→ `sender.selfcheck.semantic.fail.load`，顯示重試。
  - 模型和規則版本不一致（`SEMANTIC_VERSION_MISMATCH`）→ `.checklist__detail` 用 `sender.selfcheck.semantic.fail.mismatch`，checklist 下方加一則 `.alert[data-tone="warning"]`，版面同「沒有 WebGPU」：`sender.selfcheck.semantic.fail.mismatch.title`、`.body`、`<strong>` `.fix`、`.fine-print` `.note`。**不顯示重試按鈕**。文案建議受測者重新整理頁面一次（部署更新期間，瀏覽器快取可能拿到新舊混合的檔案），還是一樣就聯絡管理者。
  - 分享中裝置遺失（`SEMANTIC_DEVICE_LOST`）：照現有規則以 `privacy_failure` 終止，進入 S7，原因用既有的 `sender.terminated.reason.gpu`（「本機運算發生錯誤」）和預設的 tip。不另外寫文案：對受測者來說，它就是 GPU 出錯。
  - **降級模式（待 ADR-015 裁定）**：如果改成「模型失敗時照常分享，沒命中規則的內容一律遮住（fail-closed）」，那麼：第 3b 項不再擋下，改成 `data-state="pass"` 加上 `sender.selfcheck.semantic.degraded`；S5 顯示 `.alert[data-tone="info"]` `sender.sharing.degraded.title`／`.text`；管理者端在 `.viewer__meta` 顯示 `viewer.degraded.notice`（需要一個訊號，例如心跳加欄位，屬於契約變更）。版本不一致是否也降級，由 ADR-015 決定；在那之前一律擋下。
- **第 4 項（速度測試）的三種結果**（v8.1，PM 2026-12-16 核准）：速度不夠和遮蔽沒遮好是兩回事，文案必須分開。只有遮蔽確實完整時，才可以說「測試畫面都有完整遮住」。
  - **覆蓋失敗**（測試畫面上有合成個資沒被遮住，`!r.ok`）→ `sender.selfcheck.perf.fail.coverage`，加現行的「重新檢查」（`sender.selfcheck.retry`）。**不顯示「再測一次」**：覆蓋是安全條件，只要有一次失敗就直接結束，不重試。
  - **覆蓋通過、速度不夠**（電腦可能暫時比較忙）→ 進入「電腦較忙」：
    - 第 4 項 `data-state="fail"`，再加 `data-tone="warning"`；`.checklist__detail` 用 `sender.selfcheck.perf.busy`（`{seconds}` 是這次量到的值）。**語意上仍然是「沒有通過」**：`data-state` 維持 `fail`，所以量測判定不變；報讀器讀到「遮蔽速度測試：未通過」（`a11y.checkFail`）。`data-tone="warning"` 只改外觀：圖示由紅色改成琥珀色（`--color-warning` 對 `--color-warning-soft` 和 `--color-surface` 都 ≥ 3:1），說明文字改用一般文字色，不用紅字。因為這不是錯誤，紅色會讓受測者以為遮蔽出了問題。`setCheck` 每次都刪掉 `data-tone`，重測或改成其他狀態時就恢復。
    - checklist 下方加 `.alert[data-tone="info"][role="status"]`，放在 `#selfcheck-alert-slot`，版面同「沒有 WebGPU」：title `.perf.busy.title`、body `.perf.busy.body`、`<strong>` `.perf.busy.fix`、`<ol>` `.perf.busy.fix.1`–`.fix.3`、`.fine-print` `.perf.busy.remaining`（`{count}` 是剩下的次數）。用 info 不用 warning：這不是錯誤，是請受測者幫忙。
    - `.screen__actions` 只顯示「再測一次」（`sender.selfcheck.perf.busy.retry`），並把焦點移過去。**不同時顯示「重新檢查」**，避免兩顆意思相近的按鈕並排。用新按鈕，或沿用 `#btn-retry` 但換文字和行為，由前端決定。按鈕要加 `aria-describedby`，指向提示的標題和 `.remaining`（給這兩個元素 id）。原因：提示和內容是同時插入頁面的，有些螢幕報讀器不會朗讀這種新出現的 `role="status"`；焦點移到按鈕時，報讀器會連同說明一起讀出。回到「重新檢查」時，要移除這個 `aria-describedby`。
    - 按「再測一次」**只重跑第 4 項**：保留已載入的 worker，不呼叫 `dropWorker()`；第 1–3 項維持 `pass`，第 5 項維持 `pending`。重跑時，第 4 項回到 `running`，提示移除，按鈕隱藏，焦點移到第 4 項（`tabindex="-1"`）。
    - **最多重試 2 次**，所以速度測試最多跑 3 次。一次速度測試指的是一整輪的速度判定：採用序列檢定的話，就是整輪序列檢定。
  - **第 3 次還是速度不夠** → 最終失敗，照現行流程：第 4 項 `fail`，文案 `sender.selfcheck.perf.fail.slow`，`.screen__actions` 顯示「重新檢查」（重跑全部檢查）。**按「重新檢查」時，重試次數歸零**，因為受測者可能剛關掉其他程式或重新啟動瀏覽器。
  - **顯示卡和速度（回報用，2026-12-19，前端 gpu-diag-design.md）**：速度不夠的兩種結果（`perf.busy` 和最後的 `perf.fail.slow`）都在第 4 項的 `.checklist__detail` 下面加一行 `.fine-print`：`sender.selfcheck.perf.gpu`，中英並列（§0，和停止畫面的診斷行相同）。
    - `{gpu}`：ORT 實際使用的那張卡的 `adapterInfo.vendor` 和 `architecture`，中間一個空格（例如 `nvidia ampere`）；`architecture` 是空字串時只放 vendor（例如 `intel`，只有廠商也有參考價值，前端 12-19 確認）。照瀏覽器給的小寫原文顯示，兩種語言都不翻譯。`{seconds}` 和 `perf.busy` 的算法相同（p95 ÷ 1000，一位小數）。
    - 拿不到顯示卡資訊（舊版瀏覽器沒有 `adapterInfo`，或 `vendor` 是空字串）時**整行不顯示**。通過、覆蓋失敗、其他例外時也不顯示。
    - 用途：受測者回報「速度沒過」時，管理者能分辨是不是內顯或比較舊的顯示卡。開頭「如果管理者問起」和診斷行的說明一致，讓受測者知道這行是給人看的，不用自己處理。
    - 隱私：只顯示在受測者自己的畫面，不送出、不記錄（只在 worker 和主執行緒之間傳）。vendor 和 architecture 是任何網頁都拿得到的資訊。
    - 不放進任何 `role="alert"` 或 `role="status"`，不主動朗讀。
    - 不加「到 chrome://flags 打開 force-high-performance-gpu」的建議：我們分不出內顯或獨顯，只能寫成條件句；改的是受測者整個瀏覽器的設定，而且要重開 Chrome。需要時由管理者看了這行再口頭建議。
  - **其他例外**（例如自檢途中 worker 出錯）→ `sender.selfcheck.perf.fail`，加「重新檢查」。這句文案不說原因，也不宣稱遮蔽結果，所以前端如果漏接了上面的分支，最差也只會顯示它，不會說錯。
  - 文案原則：不寫「遮蔽可能不完整」或「避免送出沒遮好的畫面」；說「較忙」時加「可能」，因為電腦也可能真的比較慢；不寫門檻數字，因為門檻在設定裡，寫進文案會和設定不同步。
  - 主持人端 H2 的自檢沿用第 1–4 項，這個流程和文案同樣適用。
- 主持人端 H2a 的自檢同樣包含第 3b 項（模型旗標開啟時）。

### S3 選擇分享螢幕 `data-screen="select"`

只有一步（第 1 步「把連結傳給管理者」已隨 B2 刪除，主持人建立工作階段，見 §4A.4）：

- **選擇整個螢幕**：說明文字加上 `.btn.btn--primary`「選擇螢幕」。
- **勿擾提醒（2026-12-19，PM P1）**：在 `sender.select.step2.title` 下面、說明文字上面，放一則 `.alert[data-tone="info"]`：title `sender.select.dnd.title`、body `.dnd.body`，下面一個 `ul` 列 `.dnd.howto.windows`、`.dnd.howto.mac`。
  - 一律顯示，**不偵測作業系統**，兩行都列；不是勾選項，也不擋「選擇螢幕」（網頁讀不到系統的勿擾狀態）。
  - 不加 `role="alert"`／`role="status"`：進入 S3 時它就在頁面上，不是新出現的訊息。「選擇螢幕」按鈕加 `aria-describedby`，指向這則提醒的標題（給標題一個 id），報讀器停在按鈕上時也會讀到。
  - 用 info 不用 warning：warning 在 S3 留給「已取消分享」的錯誤，提醒和錯誤要一眼分得出來。錯誤出現時，提醒照樣留在原位。
  - 原因：QA 12-19 用 Windows 11 風格的合成通知頁（harness 44–48）量線上 v1.7c.1，應遮 36 行裡有 17 行每一幀都沒遮，11 張卡片只有 2 張整張遮滿。核心修好以前，請受測者先打開勿擾。說法上不寫「通知一定會被遮」；S1 `promise.3.text`、管理者端 `viewer.guide.2` 的通知那一項也加了「目前不是每一則都遮得住」，`step2.text` 拿掉了說通知會跟著一起遮的那半句。
  - 怎麼打開只寫一行：Windows 寫設定的路徑（Windows 11 叫勿擾，Windows 10 叫專注輔助），macOS 寫控制中心的專注模式。不叫受測者改瀏覽器設定。
  - 核心修好、QA 量過以後，由 PM 決定要不要保留這則提醒（保留也沒有壞處），以及通知那一項的限定要不要拿掉。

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
- 預防提示 `sender.sharing.keepVisible`（2026-12-19）：導言下方、checklist 上方，一般內文 `<p>`，和 S5 共用同一個 key。準備時受測者正看著這個頁面，是說這件事最好的時機；開始測試以後，他多半不會再看這個分頁。分享頁在背景分頁、被縮到最小或被完全蓋住時，瀏覽器會放慢處理（見 S5「處理跟不上時暫停傳送」）。macOS 的 Chrome 會把完全被蓋住的視窗當成隱藏，所以文案要求「露出一部分」，不只是「獨立視窗」。
- `.btn.btn--secondary`「取消」：停止擷取，回到 S3。
- **建立加密連線的重試和等待（2026-12-30）**：`sender.preparing.connect` 維持 `running`，只換 `.checklist__detail`，每次只換一次，不倒數，報讀器不會一直重複朗讀。
  - 第一次 ICE 失敗、用新的連線資訊重建一次時：`sender.preparing.connect.retrying`。
  - 等新的備用路線憑證生效時（最長約 2 分鐘）：`sender.preparing.connect.relayWait`。
  - 重建後還是失敗才進 S8。分享開始以後斷線不重試，照樣立即結束（fail-closed）。

**首幀寬限（ADR-011 補充 A）**：
- 第一張畫面要整頁辨識，可能要好幾秒。這段時間 `sender.preparing.warmup` 維持 `data-state="running"`，`.checklist__detail` 顯示 `sender.preparing.warmup.running`，說明可能要一點時間、最多約 15 秒、這段時間不會送出任何畫面。
- 不顯示倒數或進度條：時間長短取決於畫面內容，倒數只會讓受測者焦慮；文案只給上限。
- 首幀超過 15 秒仍未完成 → 停止擷取，進入 S7，導言和原因換成 `sender.terminated.lead.firstFrameTimeout`、`sender.terminated.reason.firstFrameTimeout`（「這台電腦處理速度不足」，沿用自檢 `perf.fail.slow` 的說法），建議沿用 `sender.terminated.tip`。這時一張畫面都還沒送出，所以送出 `terminate{reason:"performance_insufficient"}`（contracts v0.9），不是 `privacy_failure`。
- 15 秒**只算分頁可見的時間**（PM 2026-12-19）：分頁在背景（`document.hidden`）時不計時。還沒送出過任何畫面，所以 S4 沒有「處理跟不上」的暫停狀態，也不顯示 busy 的提示；預防靠上面的 `keepVisible`。
- 寬限只在 S4。開始送畫面後就回到原本的 StallGuard 規則，分享途中換頁不給寬限。

**S4 期間字太小（2026-12-18，前端 diff 12 的回饋）**：還沒開始送畫面就符合暫停條件時（見 S5「字太小時暫停傳送」）：
- 受測者端也顯示 S5 的同一則提示：`.alert[data-tone="warning"][role="status"]`，`sender.sharing.smallText.title`、`.text`，放在 checklist 下方、「取消」上方（和 S2 的提示一樣放在 checklist 下面）。恢復時加回 `hidden`。不加 key。
- checklist 不變：還在等的那一項維持 `running`，說明交給提示。分頁標題換成 `title.sender.paused`，恢復後換回 `title.sender.idle`（S4 沒有自己的標題）。
- 管理者端照 §4「字太小暫停」顯示暫停說明，取代「準備中」。
- 首幀寬限**不會因為暫停而到期**（前端 2026-12-18 確認）：15 秒是每一次分析的卡死監視（ADR-011 補充 A），不是從 S4 開始算的總時間。暫停時每一幀照常分析，worker 照常回覆，所以不會逾時，也不會累計成拒絕。只有 worker 一次卡住超過 15 秒才會進入 S7，原因和暫停無關。
- 暫停時進入 S5：S4 的提示收起，S5 的提示在下一次狀態更新時打開。提示只在狀態改變時更新，不會被重複朗讀。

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
請保持這個分頁開啟；關閉分頁也會結束分享。
建議把這個分頁拖出來成為獨立視窗，讓它在螢幕上露出一部分。……（keepVisible）
```

**放行狀態**（`.hud` 的「畫面放行」列，以及外層 `.status` 的 tone）。門檻依 ADR-003 第 5 點（暫定，待原型校準），以 capture→release 延遲的滑動視窗 p95 判定：

| 狀態 | 條件 | tone | 膠囊文字 key | 說明文字 key |
|---|---|---|---|---|
| normal | p95 ≤ 1300 ms | success | `sender.sharing.releaseShort.normal` | `sender.sharing.release.normal` |
| slow | p95 > 1300 ms | warning | `sender.sharing.releaseShort.slow` | `sender.sharing.release.slow` |
| critical | p95 > 1500 ms，或連續拒絕 ≥ 10 幀 | danger | `sender.sharing.releaseShort.critical` | `sender.sharing.release.critical` |
| （暫停：busy） | 期限拒絕（擷取後 1500 ms 還沒處理完）接著連續 30 個時槽，約擷取後 2.5 秒。門檻和原本的終止相同，2026-12-19 起改成暫停 | warning | `sender.sharing.releaseShort.paused` | 提示 `sender.sharing.busy.*`（見下方「處理跟不上時暫停傳送」） |
| （終止） | 非期限類的連續拒絕 30 幀（驗證失敗、繪製錯誤、分析失敗）、fatal 拒絕、worker 15 秒沒有回應、擷取或引擎錯誤 | — | — | → S7 `sender.terminated.*` |

- 從較差狀態回到較佳狀態時，要連續 3 秒符合較佳條件才切換，避免在門檻附近閃爍。惡化時立即切換。
- 狀態改變時，分頁標題同步更新：`slow` 和 `critical` 都用 `title.sender.slow`。
- **字太小時暫停傳送**（2026-12-18 使用者決定：不終止，改成暫停；ADR-013 §7 修訂）：
  - 送出端：中位框高低於基準的整頁分析一律不放行；連續 2 次低於基準就暫停，輸出畫布改成單色全遮（`CONFIG.maskColor`）；連續 3 次正常就自動恢復，恢復後的第一張影格照常通過所有放行閘門。狀態機見 ADR-013 §7。
  - 畫面：header 下方、HUD 上方加 `.alert[data-tone="warning"][role="status"]`（`sender.sharing.smallText.title`、`.text`；S5 沒有 `.screen__body`，這是內容最上面的位置），恢復時加回 `hidden`。用 warning，是因為受測者要做一件事；不用 danger，因為受測者沒做錯事，也沒有任何外洩。
  - HUD「畫面放行」的值換成 `sender.sharing.releaseShort.paused`，「送出延遲」顯示「—」。HUD 的長說明（`#hud-release-long`）暫停時留空，說明交給上面的提示：不留空白高度，也不更新它，避免報讀器念出空的內容。外層 `.status--hero` 照舊是「分享中」，tone 用 warning。
  - 分頁標題換成 `title.sender.paused`（整個換掉，和 `title.sender.slow` 一樣）。恢復後回到依放行狀態決定的標題。
  - 受測者多半看著被分享的視窗，不會看著這個分頁，所以主要靠管理者看到暫停說明後口頭提醒（§4「字太小暫停」）。這裡的提示和分頁標題只是補強。
  - 內文提醒「不要縮放這個分享頁面」：受測者停在這個分頁按 Ctrl + 加號，縮放的是分享頁本身，會觸發 displayChanged 而終止（S7）。
- **處理跟不上時暫停傳送**（busy；2026-12-19 PM 裁定：只是慢不終止，改成暫停；ADR-010 §6 修訂，前端 busy-pause-design.md）：
  - 起因：使用者 12-19 在真實網站測試時，分享頁在背景分頁，處理跟不上，分享被終止。
  - 進入：期限拒絕（擷取後 1500 ms 還沒處理完）接著連續 30 個時槽，約擷取後 2.5 秒，門檻和原本的終止相同。分頁變成 hidden 本身不會觸發，只有真的處理不及才會。進入時輸出畫布填滿單色一次，暫停期間照常擷取和分析，但不放行；心跳帶 `withheld: 'busy'`。
  - 恢復：連續 3 幀準時處理完（擷取後 1.5 秒內）才恢復。防來回切換（前端 v1.7c）：恢復後 10 秒內又暫停，下次恢復需要的次數加倍，最多 12 次；恢復後超過 10 秒才再暫停，次數回到 3。第 3 幀（或加倍後的最後一幀）準時處理完時恢復，這一幀照常通過 release gate 和驗證。
  - 沒有時間上限：暫停期間沒有送出任何畫面，整場分享仍有 3 小時上限，受測者隨時可以停止。
  - 照舊終止的：非期限類的連續拒絕 30 幀、fatal 拒絕、worker 15 秒沒有回應、擷取或引擎錯誤、displayChanged（見放行狀態表）。
  - 畫面：和字太小暫停同一個位置和樣式（`#share-busy`：header 下方、HUD 上方，`.alert[data-tone="warning"][role="status"]`），文案 `sender.sharing.busy.title`、`.text`。HUD 也一樣：「畫面放行」換成 `releaseShort.paused`，「送出延遲」顯示「—」，`#hud-release-long` 留空。
  - 分頁標題換成 `title.sender.busy`，恢復後回到依放行狀態決定的標題。分享頁在背景分頁時，分頁列上的標題是受測者唯一可能看到的東西，所以標題直接說要做什麼；前半段「⏸ 已暫停傳送」就算被截斷也看得到。
  - 和字太小暫停同時成立時：要兩者都沒有暫停才放行；提示、分頁標題和心跳都以 **smallText 優先**（PM 已核准，前端設計 §2）。字太小的判斷用的是分析結果的框高，和是否在背景無關。
  - 預防：`keepOpen` 那一行後面加 `sender.sharing.keepVisible`（`.fine-print`），S4 也顯示同一句。`keepOpen` 拿掉了原本「可以切換到其他視窗」的那半句：切到同一個視窗的別的分頁，或讓別的視窗完全蓋住分享頁，都會造成暫停。
  - `releaseShort.critical`、`release.critical` 改成「可能暫停」：只是慢的話，最多就是暫停，不會終止。
- 外層主狀態 `.status--hero` 一律維持「分享中」（tone 跟隨放行狀態），讓受測者清楚分享仍在進行。

**延遲條**：`.meter` 的 `--value` = 實際 p95 秒數 ÷ 2，並加上 `role="meter"`、`aria-valuemin="0"`、`aria-valuemax="2"`、`aria-valuetext`（`sender.sharing.hud.latency.value`）。`data-tone` 和放行狀態同步，用上面放行狀態表的 tone 欄：normal 用 `success`，slow 用 `warning`，critical 用 `danger`，暫停用 `warning`。門檻只寫在放行狀態表，這裡不重複寫數字。

**分享中的縮放監測**（ADR-004 補充 A）：視窗 resize 或 dpr 改變時重新判定縮放和 `s × dpr`。不再符合時，依 release gate 終止分享 → S7，導言用 `sender.terminated.lead.displayChanged`，原因用 `sender.terminated.reason.displayChanged`，提示用 `sender.terminated.tip.displayChanged`。送給管理者的 terminate 原因是 `privacy_failure`，所以管理者端顯示的是一般的異常終止文案。為了事先預防，HUD 下方的提示文字加上 `sender.sharing.keepZoom`。

**不做的事**：
- 不顯示螢幕預覽或縮圖，也不顯示遮罩數量、遮了哪些類別（避免受測者以為要自己覆核，也避免在本機 UI 重述敏感內容）。
- 不用瀏覽器通知（Notification API）提醒狀態：跳出的通知本身也會被分享出去。
- 「停止分享」不跳確認對話框。

### S6 已停止 `data-screen="stopped"`

觸發：受測者按「停止分享」、按瀏覽器的「停止共用」（track `ended`），或管理者離開（`peer-left`）。三者共用同一個畫面，只有導言不同（`sender.stopped.lead.*`）。分享到達 3 小時上限時也用這個畫面，導言是 `.lead.timeLimit`（DO 到期時以 `4411` 關閉 sender，見 §4A.8）。

- 標題：`sender.stopped.title`
- `.card.card--emphasis`：本次結果，三行：
  - 原始畫面沒有離開你的電腦
  - 尚未送出的畫面已從記憶體清除
  - 本次未啟用錄影
- 下一步說明：`sender.newLink.text`（`<p>` 一般內文，中英並列），放在本次結果卡片下方、動作區上方。
- 行動：只有 `.btn--secondary`「關閉這個分頁」（`sender.stopped.close`；呼叫 `window.close()`，失敗時在同一個畫面顯示 `sender.stopped.closeFallback`）。
  - **不提供「開始新的分享」**（2026-12-18，A 版）：每個連結只能用在一次測試，分享過的測試在 E0 一定會被判定失效，所以這個按鈕永遠不會成功。S7、S8 也一樣。
- **結束畫面不被蓋掉**（S6、S7、S8 都適用）：進入結束畫面之後，再收到的信令關閉（例如 4404、4410）都不換畫面，也不跳到 E0。受測者要能留在原本的畫面上，看說明和診斷行。

### S7 異常終止 `data-screen="terminated"`

觸發：隱私管線失敗或逾時，前端送出 `terminate{reason:"privacy_failure"}`。**還沒送出任何畫面**就結束（首幀逾時、暖機失敗）時改送 `performance_insufficient`（contracts v0.9）；只要送出過任何一幀，一律用 `privacy_failure`。受測者端 S7 的版面相同，只換導言和原因。

- 朗讀（2026-12-18 修訂）：
  - `role="alert"` 放在原因和提示所在的 `.alert[data-tone="warning"]`，**不放在整個 section**。
  - 標題取得焦點（`tabindex="-1"`），h1 加 `aria-describedby` 指向導言，所以進入畫面時會唸出：標題、導言，以及 alert 裡的原因和提示。
  - 本次結果卡片、診斷行和按鈕不會被自動朗讀，受測者可以自己往下讀。
  - 原本整個 section 都是 alert，進入時會把所有內容一次唸完，包括診斷數字，太長也會嚇到人。
- 標題：`sender.terminated.title`「為保護你的隱私，分享已自動停止」
- 導言：`sender.terminated.lead`，說明系統選擇停止，而不是送出可能沒遮好的畫面。因頁面縮放或螢幕設定改變而終止時，改用 `sender.terminated.lead.displayChanged`；首幀逾時（S4，15 秒）時改用 `sender.terminated.lead.firstFrameTimeout`。執行期字太小（ADR-013 §7）**不再終止**，改成在 S5 暫停傳送（2026-12-18，見 S5）。
- `.alert[data-tone="warning"]`：原因 `sender.terminated.reason.*`，只寫類別，不寫技術細節。
- `.card.card--emphasis`：同 S6 的三行，但第二行改成「尚未送出的畫面已全部銷毀」。
- 下一步說明：`sender.newLink.text`（`<p>` 一般內文，中英並列），放在本次結果卡片下方、診斷行上方，不放進 alert。`sender.terminated.tip` 建議關閉耗效能的程式，下次用新的連結時一樣有用。因縮放改變而終止時，改用 `sender.terminated.tip.displayChanged`。
- 行動：只有 `.btn--secondary`「關閉這個分頁」，同 S6。不提供「重新檢查並分享」，理由同 S6。
- **診斷行**（PM 2026-12-18）：受測者可以把這行唸給管理者聽，用來分辨原因，例如頁面在背景被瀏覽器節流、電腦太忙、網路問題。
  - 位置：`sender.terminated.tip` 下方、按鈕上方，兩行 `.fine-print`：`sender.diag.label`，再來是 `sender.diag.line`。中英並列（§0）。
  - **放在任何 `role="alert"` 的元素外面**，進入畫面時不朗讀這些數字。要在 S7、S8 顯示之前就把數字填好，不要在畫面出現後才更新內容。
  - **顯示條件**：worker 至少回傳過一次分析結果才顯示；沒有的話，兩行整組都不出現。所以首幀逾時不會顯示。
  - 數字（前端 2026-12-18；都是整數毫秒，只存在記憶體，只顯示在畫面上，不送出、不寫入 storage）：
    - 以「停止那一刻還在處理的那一幀」為準。停止時沒有任何一幀在處理，就用最後一個完成的幀。
    - `captureMs`：那一幀從擷取到縮好影像花的時間。停止時還在縮圖的話，就算到停止為止。
    - `analysisMs`：最近一次 worker 實際回報的分析時間（OCR 加遮蔽判斷），代表平常分析要多久。
    - `waitMs`：那一幀的總時間減掉 `captureMs` 和 `analysisMs`，最小為 0。也就是 worker 以外的時間：排隊、交回主執行緒，或分析比平常慢的部分。不用 `lastReleaseAgeMs`：因逾時停止時，它的值一定約 2.5 秒，看不出原因。
    - `{page}`：停止那一刻是 hidden，或停止前 5 秒內曾經 hidden，就用 `.page.back`，否則用 `.page.front`。
  - 給管理者看的數字對照，放在主持人說明文件，不放在畫面上。
- **語氣**：不用紅色大標，標題用一般文字色，提示框用 warning，不用 danger。受測者沒有做錯事，也沒有資料外洩。

### S8 連線中斷 `data-screen="lost"`

- 標題：`sender.lost.title`。導言要說明不會自動重新連線，以及原因。
- 本次結果卡與 S6 相同。下一步說明 `sender.newLink.text` 放在卡片下方、診斷行上方。行動：只有「關閉這個分頁」，同 S6。
- **診斷行**：和 S7 相同（位置在本次結果卡片下方、按鈕上方，條件和數字的定義也相同）。網路斷線時數字也無害，還能幫忙分辨是網路問題，還是電腦太忙（PM 2026-12-18）。
- **技術代碼（2026-12-30）**：診斷行下面（沒有診斷行時就放在卡片下方、按鈕上方），兩行 `.fine-print`：`sender.lost.code.label`（中英並列），再來是代碼本身（`<code>`，只出現一次，不翻譯）。
  - 放在任何 `role="alert"` 的元素外面，進畫面前就填好。只顯示在本機，不送出，也不寫進紀錄。
  - 代碼是固定的英文代碼：`ice_failed`、`ice_timeout`、`answer_failed`、`start_failed`、`connect_failed`、`sig_close_<WebSocket 關閉碼>`；拿不到備用路線時後面接 `+no_relay`。不含 IP、網址、ID 或其他數值。
  - 拿不到代碼時，兩行都不出現。說明寫在代碼自己的那一行，所以不依賴 `sender.diag.label`（那一句寫的是「這行只有處理時間」，不適合放在代碼上面）。

### 受測者端錯誤總表

| 代碼 | 出現位置 | 呈現方式 | 文案 key |
|---|---|---|---|
| `browser_unsupported` | S2 #1 | checklist fail + 重試 | `sender.selfcheck.browser.fail` |
| `browser_unverified` | S2 #1 | checklist fail，不顯示重試 | `sender.selfcheck.browser.fail.unverified` |
| `webgpu_unavailable` | S2 #2 | checklist fail＋warning alert，不顯示重試 | `sender.selfcheck.gpu.fail`、`sender.selfcheck.gpu.fail.*` |
| `compute_unavailable` | S2 #2 | checklist fail＋重試 | `sender.selfcheck.compute.fail` |
| `first_frame_timeout` | S4 | → S7（處理速度不足；15 秒只算分頁可見的時間） | `sender.terminated.{lead,reason}.firstFrameTimeout` |
| `small_text` | S5 | 暫停傳送，不終止（ADR-013 §7 修訂，2026-12-18） | `sender.sharing.smallText.*`；管理者端 `viewer.smallText.*` |
| `busy`（處理跟不上：期限拒絕連續 30 個時槽） | S5 | 暫停傳送，不終止（2026-12-19） | `sender.sharing.busy.*`；管理者端 `viewer.busy.*` |
| `model_load_failed` | S2 #3 | checklist fail + 重試 | `sender.selfcheck.model.fail` |
| `SEMANTIC_LOAD_FAILED` | S2 #3b | checklist fail + 重試 | `sender.selfcheck.semantic.fail.load` |
| `SEMANTIC_VERSION_MISMATCH` | S2 #3b | checklist fail＋warning alert，不顯示重試 | `sender.selfcheck.semantic.fail.mismatch`、`.fail.mismatch.*` |
| `SEMANTIC_DEVICE_LOST` | S4／S5 | → S7（privacy_failure） | `sender.terminated.reason.gpu` |
| `perf_busy`（v8.1；覆蓋通過、速度不夠） | S2 #4 | checklist fail＋info alert＋「再測一次」，最多 2 次 | `sender.selfcheck.perf.busy`、`.perf.busy.*`、`.perf.gpu` |
| `perf_insufficient`（重試 2 次後仍然不夠） | S2 #4 | checklist fail + 重新檢查 | `sender.selfcheck.perf.fail.slow`、`.perf.gpu` |
| `selftest_coverage_failed`（測試畫面沒遮好） | S2 #4 | checklist fail + 重新檢查，不給「再測一次」 | `sender.selfcheck.perf.fail.coverage` |
| 自檢途中的其他例外 | S2 #4 | checklist fail + 重新檢查 | `sender.selfcheck.perf.fail` |
| `signaling_unreachable` | S2 #5 | checklist fail + 重試 | `sender.selfcheck.network.fail` |
| `relay_unavailable`（2026-12-30） | S2 #5 | checklist **warn**＋warning alert，可以繼續，也可以重新檢查 | `sender.selfcheck.network.noRelay`、`.noRelay.title`、`.noRelay.body`、`a11y.checkWarn` |
| `picker_cancelled` | S3 | alert info | `sender.select.error.cancelled` |
| `wrong_surface` | S3 | alert warning | `sender.select.error.wrongSurface` |
| `page_zoom` | S3 | alert warning | `sender.select.error.pageZoom.*` |
| `display_unsupported` | S3 | alert warning | `sender.select.error.display.*` |
| `multi_display` | S3 | alert warning | `sender.select.error.multiDisplay.*` |
| `viewer_timeout` | S4 | alert info（繼續等待或取消） | `sender.preparing.error.viewerTimeout` |
| `user_stop` / `browser_stop` / `peer_left` | S5 | → S6 | `sender.stopped.lead.*` |
| 到達 3 小時上限（close code `4411`） | S5 | → S6 | `sender.stopped.lead.timeLimit` |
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
| `stale` | 有，**壓暗** | 隱藏；延遲 > 5 秒才在影片下方顯示 `.stage__stale` | 顯示，換成延遲文案 | 進入時 polite 朗讀一次（有頻率上限） | `viewer.stale.*` |
| `paused`（字太小、處理跟不上） | 保留，但送出端輸出的是單色全遮；**不壓暗** | 置中的暫停說明（`#i-pause`、標題、內文），不用 `role="alert"` | 顯示，換成暫停文案 | 進入時 polite 朗讀（每 30 秒最多一次）；恢復時朗讀一次 | `viewer.smallText.*`、`viewer.busy.*` |
| `ended` | 移除 | 結束說明 | 隱藏 | status | `viewer.ended.*` |
| `ended`（到達 3 小時上限） | 移除 | 時間上限說明 + 錄影狀態 | 隱藏 | status | `viewer.ended.timeLimit.*` |
| `terminated` | **立即移除，含最後一幀** | 異常終止說明 + 錄影狀態 | 隱藏 | **alert（assertive）** | `viewer.terminated.*` |
| `terminated`（`performance_insufficient`） | 移除（照理不存在） | 處理速度不足說明 + 錄影狀態 | 隱藏 | alert（assertive） | `viewer.terminated.performance.*` |
| `lost` | **立即移除，含最後一幀** | 連線中斷說明 | 隱藏 | alert | `viewer.lost.*` |
| `replaced`（close code `4000`） | **立即移除，含最後一幀** | 在另一個分頁開啟的說明（v1 沒有按鈕，見 §4A.8） | 隱藏 | status（polite） | `viewer.replaced.*` |

### 等待（waiting）

- overlay：`.spinner`、標題 `viewer.waiting.title`、說明 `viewer.waiting.body`。
- 正在連信令時用 `viewer.connecting.title`。
- **等待備用連線路線（2026-12-30）**：受測者端在重試或等待備用路線，或者管理者端自己拿憑證重試超過 2 秒時，overlay 的內文用 `viewer.relayWait`，標題維持原樣。不寫時間長短：管理者端可能要等到 2 分鐘。
- **連線中斷的技術代碼（2026-12-30，PM 確認）**：`viewer.lost.*` 下方加 `.fine-print` `viewer.lost.code.label`，再加代碼（`<code>`）。代碼：`ice_failed`、`offer_failed`、`hb_timeout`、`sig_close_<關閉碼>`，可以接 `+no_relay`。規則和受測者端相同：只在本機顯示，拿不到代碼就不出現。
- **受測者端準備中**（ADR-011 補充 A 的首幀寬限）：已收到受測者的心跳，但 `lastReleaseAgeMs = -1`（還沒放行過任何畫面），而且還沒有 video 時，overlay 改成 `viewer.preparing.title`／`viewer.preparing.body`，保留轉圈圖示。仍是 `data-state="waiting"`，不需要新 CSS。首幀逾時後，管理者端收到 `terminate{reason:"performance_insufficient"}`，見下方「處理速度不足而結束」。
- `.stage` 下方是 `.card`「觀看須知」（`viewer.guide.*`），順序是 1、2、3、5、6、4：
  - 看到的是遮蔽後畫面（`.1`）；
  - 灰色方塊是遮罩，以及遮哪些內容（`.2`）；
  - 畫面約延遲 1–2 秒，以及更新暫停的原因（`.3`）；
  - 可能多遮（`.5`）；
  - 測試結束前不要重新整理或關閉分頁（`.6`，v1）；
  - 最後是請勿截圖或錄影（`.4`）。
  等待時展開；觀看時收合（用 `<details>` 即可）。

### 觀看（live）

- badge：`viewer.live.badge`「已遮蔽畫面 · 約延遲 1–2 秒」
- `.viewer__meta`：`.status[data-tone="success"][data-live="true"]`「觀看中」，加上已觀看時間。

### 畫面更新延遲（stale）：ADR-011 §3

捲動或換頁時，受測者端可能一段時間沒有影格放行，video 會停在最後一張已放行的畫面。**舊畫面不能看起來像即時畫面**，所以這時要明確標示。這個狀態只在管理者端；受測者端不需要。取代舊版的 `slow`（`viewer.slow.notice` 已刪除）。

**依據**：受測者端每秒送的心跳 `lastReleaseAgeMs`（contracts v0.4）。

**估算延遲**：管理者端每 250 ms 計算一次
`age = 最近一次心跳的 lastReleaseAgeMs + max(0, (現在 − 收到那次心跳的時間) − 1000)`。
心跳每秒一次，所以只把心跳晚到的部分算進去：下一次心跳該到卻沒到時，延遲才開始往上加，不用等下一次心跳才發現。（2026-12-19 修正：原本的公式把正常的 1 秒心跳間隔也算進去，QA 量到背景分頁放行 p95 約 850 ms、畫面一直在更新，管理者端卻約每 3 秒在即時和延遲之間來回切。進入門檻 1500 ms 和離開規則不變。）`lastReleaseAgeMs = -1`（還沒放行過）一律視為 stale。

| 規則 | 值 | 理由 |
|---|---|---|
| 進入 stale | `age > 1500 ms`，**立即**切換，不淡入 | 1500 ms 是 release deadline；超過就代表畫面確實舊了。寧可誤標延遲，不可把舊畫面當即時畫面 |
| 離開 stale | 最近一次心跳回報 `≤ 1000 ms`，**而且** stale 已持續 ≥ 2000 ms | 遲滯區間（1000–1500 ms）加最短顯示時間，避免捲動時忽明忽暗；離開比進入慢只會多標示一下，不會有風險 |
| 第二段說明 | `age > 5000 ms` 時顯示 `.stage__stale`（移除 `hidden`），**同一段 stale 期間不再收起** | 短暫捲動只需要壓暗和徽章，不擋住畫面中央；久了才需要解釋原因 |
| 優先順序 | `terminate`、`peer-left`、心跳逾時（5 秒）照原規則**立即**進入 terminated／ended／lost，覆蓋 stale | stale 只是標示，不改變終止規則 |

**畫面處理**（CSS 已提供，JS 只切 `data-state` 和 `hidden`）：
- `.stage[data-state="stale"]`：video 保留，`::after` 疊上 `--stage-scrim`（約 62% 黑）把畫面壓暗，並加 3 px 的 `--stage-warning` 內框。
- `.stage__badge`：邊框和圖示改成警示色，文字換成 `viewer.stale.badge`（`{seconds}` = `floor(age / 1000)`，每秒更新）。圖示建議改用時鐘 `#i-clock`（見 preview.html 的 symbol）。
- `.stage__stale`（> 5 秒）：時鐘圖示＋`viewer.stale.title`＋`viewer.stale.body`，放在影片正下方的深色卡片（警示色左框），不疊在影片上。
- `.viewer__meta` 的 `.status`：改成 `data-tone="warning"`、`data-live="false"`（停止脈動），文字 `viewer.stale.status`。恢復時改回 `success`／`true`／`viewer.live.status`。
- `document.title` **不改**：捲動時分頁標題會一直跳，干擾大於幫助。
- 恢復時 scrim 以 `--duration-base` 淡出；`prefers-reduced-motion` 時直接消失。

**無障礙**：
- 徽章每秒變動，**不放進 live region**。`.viewer__meta .status` 也**不要**帶 `role="status"`，否則每次切換都會被朗讀；所有朗讀走同一個 polite 區域。
- 進入 stale 時朗讀 `viewer.stale.announce`，**每 30 秒最多一次**（捲動時會反覆進出）。
- 恢復時只有在這段 stale 曾顯示第二段說明（> 5 秒）時，才朗讀 `viewer.stale.recovered`。

### 字太小暫停（smallText）：ADR-013 §7（2026-12-18）

受測者畫面上的字太小時，送出端暫停傳送（見 S5），輸出改成單色全遮，心跳帶上 `withheld: 'smallText'`（host-session-contract §2.4；名稱由前端 12-18 定，避開 pipeline 的 hold (a) 和連結重用 B 的 DO 狀態 `paused`）。管理者端據此顯示暫停說明。畫面狀態仍叫 `paused`：B 的 DO 狀態不會出現在 `.stage` 上。

| 規則 | 值 | 理由 |
|---|---|---|
| 進入 | 收到帶 `withheld` 的心跳，**立即**切換到 `.stage[data-state="paused"]` | 管理者要馬上去提醒受測者，所以不像 stale 等 5 秒才說明 |
| 離開 | 收到不帶 `withheld` 的心跳，回到 live，之後照 stale 的規則 | 送出端帶這個欄位到恢復後第一張放行影格為止，所以恢復時不會先閃一下 stale |
| 優先順序 | `terminate`、`peer-left`、心跳逾時 > **字太小暫停** > stale | 暫停期間 StaleTracker 照常計算，但不顯示 |

**畫面處理**：
- `.stage[data-state="paused"]`：video 保留，送出端畫的是單色全遮，所以**不壓暗，也不加內框**。上面疊 `.stage__overlay`，和 waiting 一樣置中：`#i-pause` 圖示、`viewer.smallText.title`（中英並列，§0 overlay 標題）、`viewer.smallText.body`（只顯示中文）。
  - 這是「影片區域內不放任何 UI」的例外。那條規則是為了不蓋住受測者的畫面內容；暫停時畫面上沒有內容可蓋。恢復時 overlay 立即移除。
- `.stage__badge`：警示色，`#i-pause` 圖示，文字 `viewer.smallText.badge`（不倒數）。
- `.viewer__meta` 的 `.status`：`data-tone="warning"`、`data-live="false"`，文字 `viewer.smallText.status`。
- `document.title` 換成 `title.viewer.paused`，恢復時改回 `title.viewer.live`。和 stale 不改標題不同：進入 2 次、恢復 3 次的遲滯讓它不會一直跳，而且管理者需要知道要去提醒受測者。
- 不需要新的顏色 token：用現有的 `.stage__overlay` 和 `--stage-warning`。

**無障礙**：
- 進入時在同一個 polite 區域朗讀 `viewer.smallText.announce`，**每 30 秒最多一次**。恢復時朗讀 `viewer.smallText.resumed`。
- overlay 不用 `role="alert"`，焦點不移動：管理者可能正在操作別的東西，而且這不是錯誤。

### 處理跟不上暫停（busy）：2026-12-19

受測者電腦處理跟不上時（常見原因是分享頁在背景分頁、被縮到最小或被完全蓋住），送出端暫停傳送（見 S5「處理跟不上時暫停傳送」），心跳帶 `withheld: 'busy'`（contracts v0.16：`'smallText' | 'busy'`）。管理者端的處理和「字太小暫停」完全相同，只有說明原因的文案不同：

| | 字太小 | 處理跟不上 |
|---|---|---|
| 心跳 | `withheld: 'smallText'` | `withheld: 'busy'` |
| 徽章 | `viewer.smallText.badge` | `viewer.busy.badge` |
| overlay 標題、內文 | `viewer.smallText.title`、`.body` | `viewer.busy.title`、`.body` |
| 進入時朗讀 | `viewer.smallText.announce` | `viewer.busy.announce` |
| 狀態列、恢復時朗讀、分頁標題 | `viewer.smallText.status`、`viewer.smallText.resumed`、`title.viewer.paused` | 同左（兩種暫停共用，文字不提原因） |

- 優先順序：`terminate`、`peer-left`、心跳逾時 > 暫停 > stale。兩種暫停同時成立時，送出端只帶 `smallText`。
- 暫停中原因改變（例如 busy 變成 smallText）：overlay 標題、內文和徽章換成新原因的文案，朗讀新原因的 announce，不朗讀 resumed。這次朗讀不受「每 30 秒最多一次」限制：原因只在送出端的守衛轉換時改變，每次轉換都有遲滯（見 S5 兩種暫停的進入和恢復條件），不會連續觸發。
- 內文第一句先說「受測者沒有結束分享」：使用者 12-19 看到的是「分享已終止」，管理者最需要先知道的是分享還在。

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

### 分享時間上限（host-session-contract §2.3、§6 待決 3）

進入 `sharing` 時，工作階段的 expiresAt 重設為 3 小時後。這是硬上限，不能延長。到了 expiresAt，DO 會刪除工作階段並關閉所有連線。

| 時間點 | 呈現 | 文案 |
|---|---|---|
| 到期前 10 分鐘 | `.viewer` 最上方的 `.alert[data-tone="warning"]` 取消 `hidden`。**不遮住畫面**，`data-state` 不變（仍是 `live` 或 `stale`）。出現時用 polite 區域朗讀一次標題，之後不再朗讀。`{time}` 是到期的本地時間（HH:MM），由 `GET /session/:id` 回傳的 `expiresAt` 換算，主持人頁自己計時。**不顯示每秒倒數**：倒數會讓觀看者分心，螢幕報讀器也會一直被打斷 | `viewer.expiry.title`、`viewer.expiry.body` |
| 到期，分享自動結束 | `ended`，overlay 換成時間上限的文案，加上錄影狀態列。提示 alert 一起隱藏 | `viewer.ended.timeLimit.*` |
| 到期，受測者端 | 收到 `4411` → S6，導言換成時間上限版本（PM 2026-12-16 核准，見 §4A.8）。例外：到期時受測者正好在重連的 grace 期間、不在線，收不到 `4411`，重連會拿到 `4404`，照舊進入 S8 | `sender.stopped.lead.timeLimit` |

**到期和斷線要分得出來**：DO 在 `sharing` 到期時，以 `4411` 關閉 sender 和 viewer。觀看頁收到 `4411` 就進入 `ended`（`viewer.ended.timeLimit.*`），不要顯示成 `lost`（網路問題）。沒收到 `4411`、但連線在 expiresAt 前後 60 秒內關閉的，也當成到期處理（契約 §6 裁定 3）。

**轉成 `used` 之後的 `4410`**：照契約，viewer 會先收到 `peer-left`，接著以 `4410` 關閉。這時觀看頁已經在 `ended`、`terminated` 或 `lost`，**`4410` 不改變畫面**，維持原本的結束說明（就是契約說的「本次測試已結束」）。只有重新整理後恢復失敗時，`4410` 才有作用（§4A.8）。

### 管理者端錯誤

都使用 `waiting` 的版面，換掉 overlay 的標題與說明，不顯示轉圈圖示。測試沒能開始就結束了，所以和 `lost` 一樣：overlay 用 `role="alert"`，焦點移到 overlay 標題。

- `signaling_unreachable`：overlay 加一顆 `.btn--secondary` `viewer.ended.newTest`，位置和結束畫面相同。v1 不重連，這是唯一的下一步，並拿掉 `beforeunload`。
- `browser_unsupported`：不加按鈕，換一個測試也沒用。
- 分頁標題維持 `title.viewer.waiting`。錯誤專用的 `title.viewer.error` 放在 v1.1（PM 2026-12-18 裁定）。


| 代碼 | 文案 key |
|---|---|
| `browser_unsupported` | `viewer.error.browser` |
| `signaling_unreachable` | `viewer.error.network` |

`4000`（同一個測試在另一個分頁開啟）不用這個版面，見上方狀態表的 `replaced` 和 §4A.8。舊流程的 `invalid_link`、`room_not_found`、`room_occupied` 隨 B2 刪除：持有 hostKey 的連線會取代舊的，`/host` 也不再解析連結。

---

## 4A. 主持人端：測試前（第八輪，ADR-014 §13）

> 依據：ADR-014 §13（分領域上線，使用者 2026-12-15 裁定）、§14（目前只有 z6 的領域通過），`semantic-model-evaluation.md` §M.10 第 9 項，探索稿 `docs/design/explore/uncertain-box-review.md`。PM 2026-12-16 裁定見 §9 第 10 列。
>
> 用語：規格裡稱「主持人端（host）」；**文案裡仍稱「管理者」**，和受測者頁、觀看頁一致，避免同一個人有兩種叫法。


### 4A.v1 網頁版 v1 的主持人流程（12-25，PM 2026-12-17）

v1 的範圍比本章其餘各節小。**4A.0–4A.7 是 v1.1 的完整設計**，v1 只用到下面這些。

| 項目 | v1 |
|---|---|
| 流程 | H1「建立測試」→ H3「受測者連結」→ 觀看。**沒有內建的 H2**：按下建立後，頁面在背景依序呼叫 `POST /session`、`POST /session/:id/checked`，然後進入 H3 |
| 產品類型 | **任何地方都不顯示**（主持人端、受測者端都一樣）。v1 的遮蔽範圍對所有產品相同，契約的 domain 欄位用固定預設值。S1 的 `sender.disclosure.domain`、觀看頁的 `viewer.meta.domain` 都不顯示 |
| 步驟列 | 兩步：`host.steps.1`「建立測試」、`host.steps.2`「邀請受測者」。`host.steps.3` 在 v1 不使用 |
| 試跑 | **另外建立一次練習用的測試**（見下）。一個連結只能分享一次，所以不能拿要給受測者的連結來試跑 |
| v1 不使用、留給 v1.1 的 key | `host.domain.*`、`host.check.*`、`host.steps.3`、`title.host.domain`、`title.host.check`、`sender.disclosure.domain`、`viewer.meta.domain`、`sender.entry.error.versionChanged.*`（C4 還沒採用）、`host.session.restored`、`host.session.rebuilt.*` |

**試跑（PM 定義，QA 可以再細化）**：正式測試前，主持人先建立一次練習用的測試：
1. 自己用另一個視窗或另一台裝置打開那個連結；
2. 用假資料分享要測試的產品，走過這次會用到的畫面；
3. 在觀看頁確認該遮的都遮住了，產品的圖片和介面沒有被遮；
4. 結束練習，再建立新的測試，把新的連結傳給受測者。

有該遮卻沒遮的地方，就不要進行測試，並回報。

**什麼時候要試跑（PM 2026-12-17）**：第一次測試某個產品、產品版本或要測的畫面有變動時，以及每個測試日開始時。不需要每位受測者前都試跑。

**H1 建立測試** `data-screen="create"`：
- 標題 `host.create.title`，導言 `host.create.lead`。
- **主持人通行碼（2026-12-30，設計稿 core/passcode）**：放在 `.screen__actions` 上方，和建立按鈕放在同一個 `<form>` 裡，讓密碼管理器認得。
  - `.field`：`<label class="field__label" for="passcode">` `host.create.passcode.label`；`<input class="input" id="passcode" type="password" name="passcode" autocomplete="current-password">`；下面一行 `<p class="field__hint" id="passcode-hint">` `host.create.passcode.hint`。input 的 `aria-describedby="passcode-hint"`。
  - 隱藏的 `autocomplete="username"` 欄位用固定值「主持人」，不翻譯，也不用文案 key，換語言時才不會在密碼管理器裡多出第二筆。
  - 說明一定要寫「不用給受測者」：受測者完全不需要通行碼，H3 的連結和文案都不變。
  - 通行碼只放在分頁記憶體，只放在 `POST /session` 的 JSON body。網站不用 localStorage、sessionStorage 或 cookie 記住它，也不會出現在 URL 裡。文案只提密碼管理器，不提供、也不承諾「記住這台電腦」。
  - **沒填**：按下建立時欄位是空的，就不送出請求，在說明下面顯示 `<p class="field__error" id="passcode-error">` `host.create.passcode.empty`。input 設 `aria-invalid="true"`，`aria-describedby="passcode-hint passcode-error"`，焦點回到欄位。**建立按鈕不設 disabled**（12-30，前端和 UIUX 一致）：Chrome 自動填入的密碼，要等使用者和頁面互動後網頁才讀得到。如果按鈕 disabled，欄位看起來已經填好，按鈕卻是灰的，點下去也不會觸發任何事件。所以按鈕一律可以按，送出前才檢查欄位：空的就顯示這一句，不送出請求（伺服器不會收到沒帶通行碼的請求）。另外，disabled 的按鈕報讀器常常跳過。
  - **不正確（401 `unauthorized`）**：清空欄位，焦點回到欄位，顯示 `host.create.passcode.wrong`，`aria-invalid` 和 `aria-describedby` 同上。不自動重試。使用者開始輸入時就移除錯誤和 `aria-invalid`。
  - **網站還沒設定（503 `not_configured`）**：和欄位無關，用建立按鈕上方的 `.alert[data-tone="warning"][role="alert"]`（和 `#create-network` 同一個位置，同時只顯示一則）：title `host.create.notConfigured.title`、body `.notConfigured.body`。不清空欄位。設定值太短也回這個代碼，所以文案兩種原因都提到。
  - **嘗試太多次（429 `rate_limited`）**：同一個位置的 warning alert：`host.create.rateLimited.title`、`.body`。不清空欄位，不倒數。
  - 換成其他錯誤或成功時，清掉以上的錯誤狀態。
- 試跑說明：一則 `.alert[data-tone="info"]`，標題 `host.dryRun.title`，下面一行 `host.dryRun.when`（什麼時候要試跑），`<ol class="alert__list">` 放 `host.dryRun.1`–`.4`，最後一行 `<strong>` `host.dryRun.stop`。放在建立按鈕**上方**，主持人決定要建立練習還是正式測試之前就會看到。
- `.btn--primary` `host.create.cta`。按下後按鈕設 `disabled`、`aria-busy="true"`；請求失敗時顯示 `host.session.network.*`（§4A.8）。
- 分頁標題 `title.host.create`。H1 不顯示 `host.leaveNote`：這時還沒有建立測試，重新整理不會失去任何東西。

**H3 受測者連結**（沿用 §4A.3 的版面，改動如下）：
- 連結卡片上方加一行 `.fine-print` `host.invite.dryRun`：如果這次是練習，連結要自己打開，不要傳給受測者。
- `host.invite.title`、`.lead`、`.note`、`.recheck` 改成 v1 的說法（不提產品類型和測試前檢查）。
- `host.leaveNote` 的位置見 §4A.8。

**觀看頁結束後**：`ended`、`terminated`、`lost`，以及連不上服務的錯誤（`viewer.error.network`，§4「管理者端錯誤」），overlay 加一顆 `.btn--secondary` `viewer.ended.newTest`，回到 H1。
- 試跑結束後要馬上建立正式測試，所以需要明確的下一步。
- v1 沒有恢復，回到 H1 就是一次全新的測試。測試已經結束，所以這時 `beforeunload` 已經拿掉了。

### 4A.0 原則

| 原則 | 做法 |
|---|---|
| 主持人先建立工作階段 | 主持人選好產品類型、完成測試前檢查之後，才產生受測者連結。受測者不再自己建立房間，也不再把連結傳給管理者。 |
| 關卡只是 UX，不是安全邊界 | 連結裡的「檢查通過」標記和產品類型代碼，只用來決定受測者頁要不要放行。**遮蔽一律由規則和模型決定，不看這兩個值**；受測者竄改連結也不能讓遮蔽變少。 |
| 連結不含任何內容 | 連結只放工作階段 ID、產品類型代碼和檢查標記，放在網址的 `#` 後面（ADR-002 §1）。不放任何個資、產品名稱或畫面內容。 |
| 檢查用的畫面不離開分頁 | H2 收集到的畫面雖然是假資料，仍然只存在這個分頁的記憶體裡：不上傳、不寫入 IndexedDB 或 localStorage，離開 H2 或關閉分頁就清除。 |
| 檢查和正式測試用同一套遮蔽 | H2 跑的規則、模型和門檻，必須和受測者端完全相同，結果才有意義（見 4A.6 C4）。 |
| 不支援就擋下 | 選到尚未驗證的產品類型時，不產生連結，也**不提供**「我了解風險，仍要繼續」。是否開放由使用者日後決定（待定）。 |
| 預覽只在主持人端 | §0「沒有預覽、沒有覆核」仍然適用於受測者頁。H2 的預覽只出現在主持人自己的電腦上，而且只用假資料。 |

### 4A.1 資訊架構

```
主持人頁 /host（page--host）
  H1 選擇產品類型 ─(不支援)→ 同一畫面顯示擋下說明，「下一步」維持 disabled
     └→ H2 測試前檢查
          H2a 準備（前提說明＋自檢第 1–4 項＋選擇螢幕）
          H2b 收集（主持人切到產品視窗逐頁瀏覽）
          H2c 逐一檢視（每個畫面都要標成「沒有漏遮」或「有漏遮」）
          H2d 確認（摘要＋聲明）
        └→ H3 邀請受測者（受測者連結）→ 管理者觀看頁（waiting …，見 §4）

受測者頁 /#<工作階段連結>
  E0 連結檢查（沒有工作階段／還不能用／已失效）→ 失敗就停在錯誤說明
  S1 隱私揭露（多顯示「本次測試的產品類型」）→ S2 → S3（只剩「選擇整個螢幕」）→ S4 → S5 …
```

步驟列 `.steps` 用 `host.steps.1`–`3`。頁首與橫幅沿用 §2.1，橫幅文案用 `common.banner.host`。

### H1 選擇產品類型 `data-screen="domain"`

- `fieldset.choice-group`，`legend` 是 `host.domain.title`。分兩組，各有一個 `.choice-group__title`：
  - 「已驗證」：目前只有 `eduAdmin`。
  - 「尚未驗證」：`propertyHospitality`、`fitness`、`autoService`、`other`。
- 每個選項是 `label.choice`：`input[type=radio]`、`.choice__title`、`.choice__desc`，右上角 `.status`（`data-tone="success"` 寫「可以使用」，`data-tone="neutral"` 寫「尚未支援」）。狀態一定要有文字，不能只靠顏色。
- 選到**已驗證**的類型：下方顯示 `.alert[data-tone="info"]`，`host.domain.supported.note`，說明可能多遮（ADR-014 §14：分領域上線時要告訴使用者可用性代價）。`.btn--primary`「下一步：測試前檢查」可以按。
- 選到**尚未驗證**的類型：下方顯示 `.alert[data-tone="warning"]`，版面同 S3「螢幕規格錯誤的版面」：`host.domain.unsupported.title`、`.body`、`<strong>` `.fix`、`<ol>` `.fix.1`–`.fix.3`。「下一步」維持 `disabled`，旁邊不提供任何繞過的按鈕。
- 選項清單由設定檔提供（代碼、文案 key、是否支援），**不要寫死在 HTML**。支援與否的依據是 ADR-014 §13 的 LOGO 判定，由 PM 和 AI 科學家維護；新增或移除類型只改設定檔和 §5 文案。

| 代碼 | 文案 key | 支援 | 依據 |
|---|---|---|---|
| `eduAdmin` | `host.domain.option.eduAdmin` | 是 | z6 LOGO 99.11%（ADR-014 §14） |
| `propertyHospitality` | `host.domain.option.propertyHospitality` | 否 | z7 LOGO 91.48% |
| `fitness` | `host.domain.option.fitness` | 否 | z11 只有盲測值，沒有 LOGO |
| `autoService` | `host.domain.option.autoService` | 否 | z12 只有盲測值，沒有 LOGO |
| `other` | `host.domain.option.other` | 否 | — |

z2（表單填寫與編輯）、z3（自由版面）是**版面類型**，不是產品類型，所以不放進選單，改在 H2c 用 `host.check.review.layouts` 說明。其他沒有 LOGO 判定的來源（dev、A、B、x、y、z1、z4、z5）依 §13 都不算支援（PM 確認）。

### H2 測試前檢查

#### H2a 準備 `data-screen="check-prepare"`

- 標題與導言：`host.check.title`／`.lead`。
- `.card`「開始前請確認」：`host.check.before.title`，`ul` 列 `.before.1`–`.before.4`（`.before.4` 是 2026-12-19 加的勿擾提醒，和受測者端 S3 的提醒呼應。v1 沒有 H2，v1 的主持人提醒由 H3 的 `host.invite.dnd` 負責）。這是說明，不是勾選項；聲明放在 H2d。
- 自檢：沿用 S2 的 `ul.checklist` 第 1–4 項（瀏覽器、GPU 加速、遮蔽程式、速度測試）和同一套失敗處理與文案（`sender.selfcheck.*`）。標題改用 `host.check.selfcheck`。第 5 項（連線服務）不需要，因為 H2 不送出任何東西。
- 全部通過後，`.btn--primary`「選擇螢幕並開始檢查」（`host.check.start`）。`getDisplayMedia` 參數、頁面縮放、多螢幕和字太小的判斷都和 S3 相同，錯誤沿用 `sender.select.error.*`（同樣的版面）。

#### H2b 收集 `data-screen="check-collect"`

- 標題與導言：`host.check.collect.title`／`.lead`。
- `.status[data-tone="info"]`：`host.check.collect.count`（數量改變時更新，不朗讀）。
- `.fine-print`：`host.check.collect.note`。
- 行動：`.btn--primary`「檢視結果」（收集到 1 個以上才能按）、`.btn--secondary`「清除並重新收集」。
- **收集規則**（給前端）：
  - **只在這個頁面不在前景時收集**（`document.hasFocus() === false`）。主持人回到這個分頁時就停止收集，避免把檢查頁本身拍進去。
  - 場景改變而且畫面穩定約 2 秒後，存一張「遮蔽後的影格」加上每個框的分析結果（4A.6 C5）。和上一張幾乎相同的畫面不重複存。
  - 最多 30 張。到上限就停止，顯示 `host.check.collect.limit`。
  - 主持人回到這個分頁時，如果已經有結果，就自動把焦點移到「檢視結果」按鈕。

#### H2c 逐一檢視 `data-screen="check-review"`

```
┌ H2c ──────────────────────────────────────────────────────────────┐
│ 逐一檢視每個畫面                          已檢視 3／7               │
│ 灰色塊是正式測試時會遮住的內容。請找找看有沒有「應該遮、卻沒遮」的假個資 │
│ ┌ .thumbs ─────────┐ ┌ figure.snapshot ──────────────────────────┐ │
│ │ [▭] 畫面 1 沒有漏遮│ │ ████ ▬▬▬▬▬▬▬▬  ?1┄┄┄┄┄┐                   │ │
│ │ [▭] 畫面 2 有 1 處 │ │ ▬▬▬ ████▬▬▬   ┆▬▬▬▬▬┆   !1━━━━┓          │ │
│ │▶[▭] 畫面 3 尚未檢視│ │ ▬▬▬▬▬▬▬▬▬▬    └┄┄┄┄┄┘   ┃▬▬▬▬┃          │ │
│ │ [▭] 畫面 4 …      │ └──────────────────────────────────────────┘ │
│ └──────────────────┘ 圖例：▇ 會遮住  ┄ 系統不確定  ━ 你標記的漏遮       │
│                      系統不確定的內容（1）                            │
│                      ?1 [原文裁切圖] 看起來像：編號或帳號               │
│                      正式測試時，這些內容不會被遮住。如果是個人資料，請標記。│
│                      [上一個畫面] [這個畫面沒有漏遮] [下一個畫面]         │
└───────────────────────────────────────────────────────────────────┘
```

- 版面：`.screen.screen--wide`（最大寬度 `--content-wide`，76rem）裡放 `.review`（桌面兩欄，窄螢幕一欄），左邊 `ul.thumbs`，右邊單一畫面。
- **縮圖** `button.thumb`：縮圖、`畫面 {index}`、狀態文字 `.thumb__state`。`data-state="unseen|ok|flagged"`，目前顯示的那一張加 `aria-current="true"`。
- **結果圖** `figure.snapshot`：
  - 底圖 `img.snapshot__img` 是**遮蔽後的影格**，就是管理者在正式測試時會看到的樣子（灰色塊已燒進去）。
  - 每個沒有被遮住的文字框，放一個 `button.snapshot__box[data-kind="text"]`。平常看不見，hover 或 focus 時出現虛線。按下去就標記成漏遮，變成 `data-kind="leak"`，加上 `.snapshot__tag`「!n」；再按一次取消標記。
  - 系統不確定的框（4A.5）用 `data-kind="uncertain"`（琥珀色虛線＋「?n」）。它也是按鈕，按下去同樣標記成漏遮。
  - 框的位置用 `style="--x;--y;--w;--h"`（0–1 的比例）。
- **圖例** `ul.legend`：`host.check.review.legend.mask`、`.uncertain`、`.leak`。
- **不確定內容清單**（有不確定框時才顯示）：標題 `host.check.review.uncertain.title`，每一項是 `.finding`：`.finding__tag`「?n」、`img.finding__crop`（原文裁切圖；只有假資料，只在本機）、`host.check.review.uncertain.kind`。清單下方一行依政策顯示 `.policy.masked` 或 `.policy.unmasked`（4A.5）。
- **畫面判定**：
  - 這個畫面沒有任何漏遮標記時，可以按 `.btn--secondary`「這個畫面沒有漏遮」（`host.check.review.ok`）→ `data-state="ok"`，並自動跳到下一個未檢視的畫面。
  - 標了任何漏遮，畫面就自動變成 `flagged`，「沒有漏遮」按鈕變成 `disabled`。
  - **沒有「全部標為沒有漏遮」**：每個畫面都要打開來看過（防止不看就按）。
- 頁首 `.status`：`host.check.review.progress`。全部畫面都不是 `unseen` 時，`.btn--primary`「完成檢視」（`host.check.review.done`）才能按。
- 頁面底部 `.alert[data-tone="info"]`：`host.check.review.layouts`（z2、z3 版面類型已驗證）。
- **鍵盤**：每個框都是按鈕，可以用 Tab 走訪，並用 Enter 或空白鍵標記。`aria-label` 用 `a11y.host.box.text`／`.uncertain`／`.leak`。縮圖列表用 Tab 走訪；上一個、下一個用按鈕，不做快捷鍵。
- 框太多時（> 150 個文字框），Tab 走訪會很累。前端可以只把不確定框和已標記的框放進 Tab 順序，其他文字框另外提供「依序標記文字」的清單模式。這項列為實作後的易用性觀察項目。

#### H2d 確認 `data-screen="check-confirm"`

- `.result` 三列：`host.check.confirm.screens`、`.uncertain`、`.leaks`，各附數字。
- 有漏遮時：`.alert[data-tone="warning"]`，`host.check.confirm.leaks.title`／`.body`。
- 聲明（`label.consent`，全部勾選才能繼續）：
  - `host.check.confirm.fakeData`：一律顯示。
  - `host.check.confirm.avoid`：只有標了漏遮時才顯示。
- 行動：`.btn--primary`「完成檢查，建立受測者連結」（`host.check.confirm.cta`），`.btn--secondary`「回去繼續檢查」（`.back`，回到 H2c，結果保留）。
- 按下 CTA 後：先清掉所有檢查畫面、裁切圖和分析結果，再進 H3。H3 用 `role="status"` 朗讀 `host.check.confirm.cleared`。
- 有漏遮仍然可以完成檢查。是否繼續由主持人判斷，因為漏遮的畫面可能根本不在測試範圍內；但聲明要求主持人明確承諾。

### H3 邀請受測者 `data-screen="invite"`

- 標題與導言：`host.invite.title`／`.lead`。
- `.card`：`.copyfield`（受測者連結，`aria-label` 用 `a11y.inviteLink`），複製按鈕 `host.invite.copy` → 按下後變成 `.copied`，2 秒後還原（同 S3 的舊規則）。
- **勿擾提醒（2026-12-19，PM）**：`.copyfield` 下面、`.fine-print` 上面，一段一般大小的 `<p>`：`host.invite.dnd`。不用 `.fine-print`，因為這是主持人傳連結時要做的事。v1 和 v1.1 都顯示；v1 沒有 H2，所以主持人的提醒放在這裡，主持人傳連結時就會看到。後半句處理「要測產品本身的通知」的情況：勿擾會讓那些通知不出現，所以先試跑確認有遮好，再決定要不要請受測者打開勿擾。
- `.fine-print`：`host.invite.note`、`host.invite.recheck`。
- `.btn--primary`「前往觀看頁，等待受測者」（`host.invite.cta`）→ 管理者觀看頁的 `waiting` 狀態。觀看頁的 `.viewer__meta` 加一行 `viewer.meta.domain`。

### 4A.4 受測者端的變更

| 位置 | 變更 |
|---|---|
| **E0 連結檢查**（S1 之前） | 打開頁面時先檢查網址，再用 `GET /session/:id` 的**伺服器狀態**決定要不要放行（連結上的 `d`、`c` 只用來提早顯示，不作為判斷依據）。狀態和文案的對應見 §4A.8。版面用 `.screen` 加上 `.alert[data-tone="warning"]`，不顯示任何按鈕。**這只是 UX 關卡**：就算被繞過，遮蔽也不會變少。 |
| S1 | 標題下方加一行 `.status[data-tone="info"]`：`sender.disclosure.domain`，`{domain}` 用 `host.domain.option.<代碼>` 的文字。 |
| S3 | 刪掉第 1 步「把連結傳給管理者」，只剩「選擇整個螢幕」。第 1 步的 key（`sender.select.step1.*`、`.copy`、`.copied`、`.copied.announce`）隨 B2 刪除。 |
| S4 | `sender.preparing.viewer`（等待管理者加入）保留，但不再顯示邀請連結。主持人通常已經在觀看頁等待。 |
| 觀看須知 | `viewer.guide.5`：說明可能多遮，需要看清楚的內容請在測試後用假資料重現（ADR-014 §14 的可用性代價）。 |

### 4A.5 不確定框（§M.10 第 9 項；收斂探索稿）

**定義**：規則沒有遮、模型機率 0.1 ≤ p < 0.9 的文字框。模型同時輸出「ID 形狀」旗標，用來決定顯示的類型（`host.check.review.uncertain.kind.id` 或 `.kind.other`）。

**已裁定的原則**（PM 2026-12-15，探索稿 §0）：
1. 受測者端**沒有任何確認介面**（第一階段不做介面）。
2. 管理者觀看頁看到的不確定遮罩，和一般遮罩完全一樣；**沒有**「請受測者解除」的按鈕。研究者端只能加遮，本輪也不做加遮工具。
3. 確認或標示只出現在 **H2**。H2 用的是假資料、主持人自己的電腦，而且不送出任何畫面，所以探索稿 §1.3「確認介面會被分享出去」的問題不存在。

**還在等使用者裁定：正式測試時不確定框遮不遮**（誤遮預算；在 z5 上，ID 形狀而且 p ≥ 0.1 就遮，會讓 dev 誤遮變成 0.84%）。UI 只有 H2 的一行說明不同，由設定 `uncertainPolicy: "mask" | "keep"` 決定，這個設定要和遮蔽程式綁在同一個版本：

| 政策 | 正式測試時 | H2 結果圖 | H2 說明文案 | 主持人要做的事 |
|---|---|---|---|---|
| `mask`（預設遮） | 遮住 | 底圖上已經是灰色塊；另外用虛線框標出位置，清單裡附原文裁切圖 | `host.check.review.uncertain.policy.masked` | 不用標記，只是了解會多遮哪些 |
| `keep`（現行，不遮） | 不遮 | 底圖上看得到原文，加虛線框 | `host.check.review.uncertain.policy.unmasked` | 如果是個資（假資料），就標記為漏遮 |

### 4A.6 給前端與核心的需求（契約由你們定案）

| # | 需求 | 備註 |
|---|---|---|
| C1 | 主持人建立工作階段：拿到工作階段 ID，主持人以觀看者身分加入；受測者用連結加入。一個連結只給一位受測者，每次測試一個新的工作階段（ADR-003） | 取代「受測者建立房間」 |
| C2 | 受測者連結只帶：工作階段 ID、產品類型代碼、檢查標記，全部放在 `#` 後面 | PM 要求：不得包含任何個資或畫面內容 |
| C3 | 遮蔽流程不讀取產品類型代碼和檢查標記。QA 要有一個「竄改連結」的案例：改掉這兩個值以後，遮蔽結果逐位元組相同 | PM 要求：關卡只是 UX |
| C4 | （建議）建立工作階段時，記下主持人檢查時的遮蔽程式指紋（規則＋模型＋`uncertainPolicy`）。受測者端版本不同時，停在 E0 `.versionChanged`。指紋存在工作階段的伺服器端狀態裡，不放進連結 | PM 傾向要做，待前端、核心評估可行性。沒有 C4 的話，部署更新後，檢查結果可能和正式測試不一致 |
| C5 | H2 需要每個框的：位置、是否遮住、規則或模型的判定、模型機率 p、ID 形狀旗標。只在本機使用，不送出 | §M.10 第 9 項 |
| C6 | H2 的畫面、裁切圖和分析結果只存在分頁記憶體裡；按下 H2d 的 CTA、離開 H2、關閉分頁時立即清除 | |
| C7 | 每一個新的受測者連結，都要重新做一次 H2（ADR-014 §13「每次」） | PM 2026-12-16：本輪不允許沿用 |

### 4A.7 待定事項

1. 不支援的產品類型要不要開放「我了解風險，仍要繼續」（使用者）。
2. 正式測試時不確定框遮不遮（`uncertainPolicy`，使用者，誤遮預算）。
3. ~~H2 結果能不能在短時間內沿用~~：**PM 2026-12-16 裁定本輪不允許**，每個新連結都要重新檢查（C7）。等試用有回饋再評估。
4. C4 版本綁定：PM 傾向要做；可行性由前端和核心評估後回報 PM。
5. 研究者端的加遮工具（PM，本輪不做）。
6. ~~分享到期時給受測者端的專用 close code~~：**PM 2026-12-16 核准**（§4A.8），代碼是 `4411`，已寫進 host-session-contract。

### 4A.8 工作階段的恢復、失效與 E0 對應（host-session-contract §2.3、§2.5、§6）

分享時間上限見 §4「分享時間上限」。

| 情境 | 誰看到 | 呈現 | 文案 |
|---|---|---|---|
| **舊連結等不到主持人**（例如主持人重新整理後重建了工作階段，受測者手上還是舊連結） | 受測者（S4） | 沿用 S4 的 viewer-timeout 版面：`.alert[data-tone="info"]`，按鈕「繼續等待」「取消」不變。文案改寫成：等了好幾分鐘的話，連結可能已失效，請向管理者索取新的連結 | `sender.preparing.error.viewerTimeout`（改寫） |
| **（v1.1）主持人重新整理，恢復成功** | 主持人 | 回到原本的畫面。H2 的檢查畫面不會回來（只存在分頁記憶體，C6），在 H2 中途重新整理的話，要從 H2a 重新開始。用 polite 區域朗讀一次 | `host.session.restored` |
| **（v1.1）主持人重新整理，恢復失敗**（`404`、`4403`、`4410`），重建工作階段 | 主持人 | 回到 H1，標題下方一則 `.alert[data-tone="warning"]`、`role="alert"`，主持人選了產品類型以後就隱藏。主持人要重新選產品類型、重做 H2（C7），才拿得到新連結 | `host.session.rebuilt.title`、`.body` |

**E0 狀態對應**（前端 2026-12-16 確認）：

| `GET /session/:id` 或 sender 的 close code | E0 文案 |
|---|---|
| 網址沒有 `s=` | `sender.entry.error.noSession.*` |
| 不存在或已到期（`404`／`4404`） | `sender.entry.error.expired.*` |
| `created`：主持人還沒完成檢查（`4412`） | `sender.entry.error.notReady.*` |
| `checked`，但產品類型不支援（照理不會發生：H1 擋下了，`POST /session` 也只接受白名單） | `sender.entry.error.notReady.*` |
| `sharing` 或 `used`，而且不是本人重連（`4410`） | `sender.entry.error.expired.*` |
| 指紋和檢查時不同（C4，採用後才有） | `sender.entry.error.versionChanged.*` |
| 連不上服務（`GET /session/:id` 網路失敗） | `sender.entry.error.network.*`，加「再試一次」（見下方「連不上服務」） |

**分享到期時的受測者端（PM 2026-12-16 核准）**：受測者頁不知道 expiresAt，如果只是一般的斷線，會進入 S8，把到期說成網路問題。所以 DO 在 `sharing` 到期時以 **`4411`** 關閉 sender 和 viewer（host-session-contract）。受測者頁收到時進入 S6，導言用 `sender.stopped.lead.timeLimit`。其他的關閉照原規則進入 S8。**例外**：到期時受測者正好在重連的 grace 期間、不在線，收不到 `4411`；重連時拿到 `4404`，照舊進入 S8。

**網頁版 v1 的範圍（PM 2026-12-17）**：v1（12-25）沒有重新整理恢復、沒有 Web Lock，也不處理另一個分頁，這些都在 v1.1。所以上表標成（v1.1）的兩列，以及 `host.session.restored`、`host.session.rebuilt.*`，v1 不會用到。key 先保留，給 v1.1 用。

**v1：重新整理或關閉主持人頁，就要重新建立測試和連結**
- 期間：從 H1 建立測試（`POST /session` 成功）開始，到測試結束（`ended`、`terminated`、`lost`）為止。這段期間重新整理或關閉主持人頁，這次測試就不能繼續了。
- 重新整理後，頁面從 H1 重新開始，就像第一次打開一樣，不會提到之前的測試。之前傳給受測者的連結會怎樣：
  - 還沒開始分享：受測者在 S4 等不到主持人，會看到 `sender.preparing.error.viewerTimeout`（上表第一列）。
  - 分享中：受測者收到 `peer-left`，進入 S6。
- 畫面上的提醒（`.fine-print`）放在主要內容的上方，**不放在影片區域內**：
  - H3：標題和導言下方、`host.invite.dryRun` 和連結卡片上方；
  - 觀看頁：到期提醒下方、影片上方。`.viewer__meta` 在影片下方，所以不要放在它下面。

  用哪一句：
  - H3（v1 沒有內建的 H2，改成人工試跑），以及觀看頁還沒開始分享時：`host.leaveNote`。
  - 受測者送出 offer（工作階段轉成 `sharing`）之後：換成 `viewer.live.leaveNote`。不是從第一個畫面才換：受測者準備遮蔽的那段時間，重新整理一樣會結束測試。
  - 觀看須知的 `viewer.guide.6`，在等待時就先提醒。
- 同一段期間啟用 `beforeunload`。瀏覽器的離開確認不會顯示自訂文字，所以畫面上這一行就是唯一的說明。測試結束後，拿掉提醒和 `beforeunload`。
- 重新整理後不另外顯示「上一個測試已失效」的提示。要做的話，就得在 sessionStorage 留一個標記；但複製分頁時這個標記也會被複製，原本的分頁明明還在進行，新分頁卻會說之前的測試失效了。

**同一個測試在另一個分頁開啟（close code `4000`）**：持有 hostKey 的另一條連線加入時，舊的連線以 `4000` 關閉（host-session-contract §2.5）。
- v1 的 hostKey 只放在分頁記憶體，複製出來的分頁拿不到，會從 H1 開始一個新的測試。所以正常使用下不會出現這個畫面。
- 只有分頁**目前正在用的連線**收到 `4000` 才處理。分頁自己重連時，舊連線收到的 `4000` 要忽略。收到後**不自動重連**。
- 進入 `data-state="replaced"`：立即移除影片，overlay 用 `viewer.replaced.title`、`.body`，分頁標題用 `title.viewer.replaced`，status（polite）朗讀。
- v1 沒有「改用這個分頁」按鈕。按鈕、接手前的查詢，以及另一個分頁的各種狀態，都在 v1.1。

**連不上服務（B2）**：這兩處都不是安全關卡，所以讓使用者自己重試。

| 情境 | 誰看到 | 呈現 | 文案 |
|---|---|---|---|
| E0 查詢連結時連不上 | 受測者 | E0 的版面加一顆 `.btn--primary` `common.retry`（E0 唯一的按鈕）。按下後設 `disabled`、`aria-busy="true"`，重新查詢，結果照上方 E0 對應走；失敗就維持原畫面，焦點回到按鈕 | `sender.entry.error.network.*` |
| 主持人頁的請求連不上（v1 只有 H1 建立測試：`POST /session` 或接著的 `POST /checked`） | 主持人 | 建立按鈕上方一則 `.alert[data-tone="warning"]`、`role="alert"`，裡面放 `.btn--secondary` `common.retry`。只重送失敗的那個請求：`POST /session` 成功、`POST /checked` 失敗時，只重送 `POST /checked`，不會多建立一個測試 | `host.session.network.*` |
| 建立測試時通行碼沒填或不正確（401，2026-12-30） | 主持人 | 欄位下方的 `.field__error`，`aria-invalid`，焦點回到欄位；不正確時清空欄位 | `host.create.passcode.empty`、`.wrong` |
| 網站還沒設定通行碼，或設定值不到 16 個字元（503 `not_configured`，2026-12-30） | 主持人 | 建立按鈕上方的 `.alert[data-tone="warning"]`、`role="alert"`，沒有重試按鈕（設定好以後直接再按建立）。429 不沿用 `host.session.network.*`：那段寫的是「連不上服務、請確認網路」，會讓人以為是網路問題 | `host.create.notConfigured.*` |
| 建立測試嘗試太多次（429 `rate_limited`，2026-12-30） | 主持人 | 同上的 warning alert，不倒數 | `host.create.rateLimited.*` |

**舊連結頁（靜態，B2）**：`view.html#room=…` 等舊流程的路徑，改成一頁靜態說明 `legacy.*`（§5.15）。
- 讀者可能是受測者，也可能是拿著舊觀看連結的管理者，頁面分不出來。所以主文寫給受測者，最後一行 `legacy.host` 加上連到 `/host` 的 `legacy.host.link`，給管理者看（PM 2026-12-17 核准）。
- 版面同 E0：品牌列、h1、說明，沒有按鈕。
- 純靜態：不載入 JS、不讀網址 `#` 後面的內容、不發任何對外請求。分頁標題用 `title.legacy`。
- 中英文上下並列：`<html lang="zh-Hant-TW">`，英文區塊加 `lang="en"`，中間一條 `<hr>`（`.page--legacy hr`）。
- 中文標題是 `h1`，英文標題用 `<h2 class="screen__title">`，一頁只有一個 `h1`，外觀相同。
- 頁首和 E0 一樣，有盾牌圖示、品牌名和「試用版」標籤。圖示直接寫成 inline SVG，不需要 JS。
- 新格式的連結（`/#s=…`）失效時仍走 E0，不進這一頁。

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
| `common.banner.sender` | 試用版：遮蔽尚未通過正式隱私驗收，可能會漏遮。請使用測試帳號或假資料，不要顯示真實的餘額或證件號碼。 | Preview build: masking has not passed formal privacy validation and may miss items. Please use test accounts or dummy data, and don't show real balances or ID numbers. |
| `common.banner.host` | 試用版：遮蔽尚未通過正式隱私驗收。正式測試前，請先建立一次練習用的測試，用假資料試跑。 | Preview build: masking has not passed formal privacy validation. Before a real session, set up a practice session and do a dry run with dummy data. |
| `common.banner.viewer` | 試用版：遮蔽尚未通過正式隱私驗收，可能會漏遮。請勿截圖、錄影或轉傳畫面。 | Preview build: masking has not passed formal privacy validation. Do not capture, record or forward the screen. |
| `common.steps.1` | 了解處理方式 | How it works |
| `common.steps.2` | 環境檢查 | System check |
| `common.steps.3` | 選擇螢幕 | Choose screen |
| `common.steps.4` | 分享 | Share |
| `common.retry` | 再試一次 | Try again |

### 5.2 分頁標題 `title.*`

| key | 繁中 | English |
|---|---|---|
| `title.sender.idle` | 畫面去識別化（試用版） | Screen De-identification (Preview) |
| `title.sender.sharing` | ● 分享中・畫面去識別化 | ● Sharing · Screen De-identification |
| `title.sender.slow` | ⚠ 處理較慢・分享中 | ⚠ Slower · Sharing |
| `title.sender.paused` | ⏸ 字太小・已暫停傳送 | ⏸ Text too small · Sending paused |
| `title.sender.busy` | ⏸ 已暫停傳送・請切回這個分頁 | ⏸ Sending paused · Switch back to this tab |
| `title.sender.stopped` | 已停止分享・畫面去識別化 | Sharing stopped · Screen De-identification |
| `title.sender.terminated` | ⚠ 分享已自動停止・畫面去識別化 | ⚠ Sharing stopped automatically · Screen De-identification |
| `title.host.domain` | 選擇產品類型・畫面去識別化 | Product type · Screen De-identification |
| `title.host.check` | 測試前檢查・畫面去識別化 | Pre-test check · Screen De-identification |
| `title.host.invite` | 邀請受測者・畫面去識別化 | Invite participant · Screen De-identification |
| `title.host.create` | 建立測試・畫面去識別化 | Set up a session · Screen De-identification |
| `title.viewer.waiting` | 等待分享・畫面去識別化 | Waiting · Screen De-identification |
| `title.viewer.live` | ● 觀看中・畫面去識別化 | ● Watching · Screen De-identification |
| `title.viewer.paused` | ⏸ 已暫停・畫面去識別化 | ⏸ Paused · Screen De-identification |
| `title.viewer.ended` | 分享已結束・畫面去識別化 | Session ended · Screen De-identification |
| `title.viewer.replaced` | 已在另一個分頁開啟・畫面去識別化 | Open in another tab · Screen De-identification |
| `title.legacy` | 連結已失效・畫面去識別化 | Link expired · Screen De-identification |

### 5.3 S1 隱私揭露 `sender.disclosure.*`

| key | 繁中 | English |
|---|---|---|
| `.title` | 開始前，先說明你的畫面會怎麼被處理 | Before you start: how your screen is handled |
| `.lead` | 遮蔽在你這台電腦的瀏覽器裡完成，原始畫面不會離開你的電腦。管理者只會收到遮蔽後的畫面。 | Masking happens inside this browser on your computer. Your original screen never leaves it; the facilitator only receives the masked version. |
| `.domain` | 本次測試的產品類型：{domain} | Product type for this session: {domain} |
| `.diagram.local` | 你的電腦 | Your computer |
| `.diagram.local.note` | 在這裡完成遮蔽 | Masked here |
| `.diagram.cloud` | 連線服務 | Relay service |
| `.diagram.cloud.note` | 只傳連線資訊與加密後的遮蔽畫面；看得到兩端的 IP 位址，看不到畫面內容 | Connection info and encrypted masked video only. It can see both sides' IP addresses, but not the screen |
| `.diagram.viewer` | 管理者 | Facilitator |
| `.diagram.viewer.note` | 只看得到遮蔽後的畫面 | Sees masked video only |
| `.diagram.caption` | 原始畫面只在「你的電腦」框內處理。灰色方塊代表遮罩。 | Your original screen is processed only inside "Your computer". Grey blocks represent masks. |
| `.promise.1.title` | 原始畫面不離開這台電腦 | Your original screen stays on this computer |
| `.promise.1.text` | 畫面只在這個分頁的記憶體中處理，不上傳、不存檔。關閉分頁後就會清除。 | It is processed only in this tab's memory: never uploaded, never saved, and cleared when the tab closes. |
| `.promise.2.title` | 只送出已完成遮蔽的畫面 | Only masked frames are sent |
| `.promise.2.text` | 每一張畫面都要先通過遮蔽檢查才會送出。來不及處理的畫面直接捨棄，不會送出。 | Every frame must pass the masking check before it is sent. Frames that can't be processed in time are discarded, not sent. |
| `.promise.3.title` | 會被遮蔽的內容 | What gets masked |
| `.promise.3.text` | 輸入欄位裡填的內容（例如帳號、密碼、姓名、地址、生日、銀行帳號）；畫面上任何地方的 Email 和電話號碼（公司的客服電話、專線、總機，以及 service@ 這類公司共用信箱除外），以及身分證字號、信用卡號和驗證碼；個人資料頁的姓名、電話和 Email；網路銀行、信用卡、電子錢包和帳單頁面上的帳戶餘額、交易金額、消費紀錄、帳號、卡號、電話和 Email；購物網站購物車、結帳頁和訂單紀錄裡的金額；通訊 App 聊天列表的訊息預覽；跳出的通知，連同 App 圖示（目前不是每一則都遮得住，所以開始分享前會請你打開勿擾）。網址列或分頁標題裡如果有會遮的 Email、電話號碼這類資料，那一段會整段遮住。 | Anything entered in input fields (such as account names, passwords, names, addresses, birthdays and bank account numbers); email addresses and phone numbers anywhere on screen (except companies' customer-service lines, hotlines and switchboards, and shared company mailboxes such as service@), as well as ID numbers, credit card numbers and verification codes; the name, phone number and email address on profile pages; balances, transaction amounts, transaction history, account and card numbers, phone numbers and email addresses on online banking, credit card, e-wallet and billing pages; amounts in shopping sites' carts, checkout pages and order history; message previews in messaging apps' chat lists; and pop-up notifications, including the app icon (not every notification can be masked yet, so you'll be asked to turn on Do Not Disturb before sharing). If the address bar or a tab title contains an email address, phone number or similar item that would be masked, that whole entry is masked. |
| `.promise.4.title` | 管理者看得到的內容 | What the facilitator can see |
| `.promise.4.text` | 只有上一項列出的內容會被遮蔽。其他內容管理者都看得到，才能引導測試，例如你的操作、一般文字、圖片、商品頁上的價格、公司的客服電話和共用信箱、網址列和分頁標題。 | Only the items above are masked. The facilitator can see everything else so they can guide the session, such as your actions, ordinary text, images, prices on product pages, companies' customer-service numbers and shared mailboxes, the address bar and tab titles. |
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
| `.model` | 載入遮蔽程式 | Loading the masking engine |
| `.model.running` | 程式會載入到這個瀏覽器分頁裡執行，不會在「下載」資料夾產生檔案，載入時也不會上傳任何資料。 | The engine loads into this browser tab. Nothing is saved to your Downloads folder, and nothing is uploaded while it loads. |
| `.model.pass` | 已就緒 | Ready |
| `.model.fail` | 載入失敗，請檢查網路後重試。 | The engine couldn't load. Check your connection and try again. |
| `.semantic` | 載入語意判斷模型 | Loading the context model |
| `.semantic.running` | 模型會載入到這個瀏覽器分頁，在這台電腦上執行，不會在「下載」資料夾產生檔案，載入時也不會上傳任何資料。 | The model loads into this browser tab and runs on this computer. Nothing is saved to your Downloads folder, and nothing is uploaded while it loads. |
| `.semantic.pass` | 已就緒 | Ready |
| `.semantic.fail.load` | 模型載入或啟動失敗，請檢查網路後重試。 | The model couldn't load or start. Check your connection and try again. |
| `.semantic.fail.mismatch` | 模型和遮蔽規則的版本不一致 | The model and masking rules don't match |
| `.semantic.fail.mismatch.title` | 遮蔽程式的版本不一致，無法開始分享 | Masking components don't match, so sharing can't start |
| `.semantic.fail.mismatch.body` | 這個頁面載入的語意判斷模型和遮蔽規則不是同一個版本，無法確定遮蔽結果正確，所以不會開始分享，也沒有讀取你的螢幕。這不是你的電腦造成的問題。 | This page loaded a context model and masking rules from different versions, so masking can't be trusted. Sharing won't start and your screen hasn't been read. This isn't caused by your computer. |
| `.semantic.fail.mismatch.fix` | 請重新整理這個頁面一次；如果還是看到這則訊息，請聯絡管理者。 | Reload this page once. If you still see this message, contact the facilitator. |
| `.semantic.fail.mismatch.note` | 網站更新期間偶爾會發生，通常幾分鐘內就會恢復。 | This can happen briefly while the site is being updated. |
| `.semantic.degraded` | 無法使用，會改用較保守的遮蔽（多遮一些內容） | Unavailable; stricter masking will be used (more will be masked) |
| `.perf` | 遮蔽速度測試 | Masking speed test |
| `.perf.running` | 用測試畫面試跑遮蔽… | Running masking on a test image… |
| `.perf.pass` | 通過（約 {seconds} 秒完成一張畫面） | Passed (about {seconds}s per frame) |
| `.perf.busy` | 速度暫時不夠（約 {seconds} 秒處理一張畫面），測試畫面都有完整遮住 | Not fast enough yet (about {seconds}s per frame). The test image was fully masked. |
| `.perf.busy.title` | 這台電腦現在可能比較忙 | This computer may be busy right now |
| `.perf.busy.body` | 測試畫面都有完整遮住，只是處理速度還跟不上即時分享。其他程式占用電腦資源時常會這樣，空出資源後通常就會通過。 | The test image was fully masked, but processing isn't yet fast enough for live sharing. This often happens when other apps are using the computer, and it usually passes once they're closed. |
| `.perf.busy.fix` | 可以先試試： | Before trying again: |
| `.perf.busy.fix.1` | 關閉用不到的程式，特別是遊戲、影片剪輯、其他視訊會議。 | Close apps you don't need, especially games, video editors and other video calls. |
| `.perf.busy.fix.2` | 關閉這個瀏覽器裡用不到的分頁。 | Close browser tabs you don't need. |
| `.perf.busy.fix.3` | 筆電請接上電源。 | If you're on a laptop, plug it in. |
| `.perf.busy.retry` | 再測一次速度 | Test speed again |
| `.perf.busy.remaining` | 還可以再測 {count} 次。 | You can test {count} more time(s). |
| `.perf.fail.slow` | 處理速度還是不夠，這台電腦目前無法開始分享。測試畫面都有完整遮住，只是速度跟不上即時分享。可以關閉其他程式或重新啟動瀏覽器後按「重新檢查」，或改用另一台電腦。 | Still not fast enough, so sharing can't start on this computer right now. The test image was fully masked; processing just can't keep up with live sharing. Close other apps or restart the browser, then select Check again, or use another computer. |
| `.perf.gpu` | 如果管理者問起：顯示卡 {gpu}・約 {seconds} 秒處理一張畫面 | If the facilitator asks: graphics card {gpu} · about {seconds}s per frame |
| `.perf.fail.coverage` | 測試畫面沒有全部遮好，為了安全，這台電腦目前無法開始分享。你的螢幕沒有被讀取，也沒有送出任何畫面。請按「重新檢查」；如果還是一樣，請聯絡管理者。 | The test image wasn't fully masked, so for safety sharing can't start on this computer. Your screen hasn't been read and nothing has been sent. Select Check again. If this keeps happening, contact the facilitator. |
| `.perf.fail` | 遮蔽測試沒有完成，這台電腦目前無法開始分享。你的螢幕沒有被讀取，也沒有送出任何畫面。請按「重新檢查」。 | The masking test didn't finish, so sharing can't start on this computer. Your screen hasn't been read and nothing has been sent. Select Check again. |
| `.network` | 連線服務 | Relay service |
| `.network.running` | 連線服務只傳遞連線資訊和加密後的遮蔽畫面，不經手原始畫面。 | The relay only carries connection info and encrypted masked video, never your original screen. |
| `.network.pass` | 已連線 | Connected |
| `.network.fail` | 無法連線，請檢查網路後重試。 | Can't connect. Check your network and try again. |
| `.network.relayWait` | 正在準備備用連線路線，可能要幾秒鐘… | Preparing the backup connection route. This may take a few seconds… |
| `.network.noRelay` | 可以繼續，但備用連線路線目前無法使用 | You can continue, but the backup connection route isn't available right now |
| `.network.noRelay.title` | 有些網路可能會連不上 | The connection may fail on some networks |
| `.network.noRelay.body` | 沒有備用路線時，兩台電腦只能直接連線。公司網路、不同的網路，有時候連同一個家用網路，直接連線都可能失敗。你可以先繼續，連不上時系統會自動再試一次。如果還是連不上，可以試著讓兩台電腦連到同一個網路，或請管理者稍後建立新的測試。現在也可以等一下，再按「重新檢查」。 | Without the backup route, the two computers can only connect directly. A direct connection can fail on office networks, between different networks, and sometimes even on the same home network. You can continue; if it can't connect, it will try once more automatically. If it still fails, try putting both computers on the same network, or ask the facilitator to set up a new session later. You can also wait a moment and select Check again. |
| `.status.pending` | 等待中 | Waiting |
| `.status.running` | 檢查中… | Checking… |
| `.next` | 下一步：選擇要分享的螢幕 | Next: choose a screen |
| `.retry` | 重新檢查 | Check again |

### 5.5 S3 選擇分享螢幕 `sender.select.*`

| key | 繁中 | English |
|---|---|---|
| `.title` | 選擇要分享的螢幕 | Choose the screen to share |
| `.step2.title` | 選擇「整個螢幕」 | Choose "Entire screen" |
| `.step2.text` | 按下按鈕後，瀏覽器會請你選擇要分享的內容。請選「整個螢幕」，不要選單一視窗或分頁。如果你有多個螢幕，請選這個瀏覽器視窗所在的那一個。不需要分享音訊。 | Your browser will ask what to share. Choose "Entire screen", not a window or tab. If you have several screens, pick the one this browser window is on. Audio is not needed. |
| `.dnd.title` | 選擇螢幕前，請先打開勿擾 | Turn on Do Not Disturb before you choose a screen |
| `.dnd.body` | 分享整個螢幕時，跳出來的通知也會一起被分享。通知裡可能有寄件人和訊息內容，目前不是每一則都遮得住。 | When you share your entire screen, pop-up notifications are shared too. They can show who sent a message and what it says, and not every notification can be masked yet. |
| `.dnd.howto.windows` | Windows：設定 → 系統 → 通知，打開勿擾（Windows 10 是專注輔助）。 | Windows: Settings → System → Notifications, turn on Do not disturb (Focus assist on Windows 10). |
| `.dnd.howto.mac` | macOS：按選單列右上角的控制中心，打開專注模式。 | macOS: open Control Center at the top right of the menu bar and turn on Focus. |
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
| `.connect.retrying` | 第一次沒有連上，正在重試一次… | Didn't connect the first time. Trying once more… |
| `.connect.relayWait` | 正在等待備用連線路線就緒，最長約 2 分鐘。這段時間不會送出任何畫面。 | Waiting for the backup connection route to be ready, up to about 2 minutes. Nothing is sent meanwhile. |
| `.cancel` | 取消 | Cancel |
| `.error.viewerTimeout` | 管理者還沒加入。如果已經等了好幾分鐘，你手上的連結可能已經失效（例如管理者重新建立了這次測試）。請向管理者索取新的連結，或先取消。 | The facilitator hasn't joined yet. If you've waited several minutes, your link may no longer work (for example, the facilitator set up the session again). Ask them for a new link, or cancel. |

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
| `.releaseShort.critical` | 可能暫停 | May pause |
| `.releaseShort.paused` | 已暫停 | Paused |
| `.release.normal` | 正常：送出的畫面都已完成遮蔽 | Normal: every frame sent has been masked |
| `.release.slow` | 處理較慢：畫面送出的時間變長，管理者那邊會比較延遲或不流暢。來不及遮蔽的畫面會直接捨棄，不會送出。 | Slower: frames take longer to send, so the facilitator's view may lag or stutter. Frames that can't be masked in time are discarded, never sent. |
| `.release.critical` | 處理持續落後：如果無法改善，系統會暫停傳送畫面，以保護你的隱私；跟上以後會自動繼續。可以試著關閉其他耗用效能的程式。 | Falling behind: if this continues, sending will pause to protect your privacy and resume automatically once it catches up. Try closing other heavy apps. |
| `.smallText.title` | 畫面上的字太小，已暫停傳送 | Text on your screen is too small, so sending is paused |
| `.smallText.text` | 管理者暫時看不到你的畫面，你不需要重新分享。請切換回要測試的視窗，或在要測試的 App、網頁裡把字放大（Windows 按 Ctrl + 加號，macOS 按 ⌘ Command + 加號；請不要縮放這個分享頁面，否則分享會自動停止）。字夠大以後，就會自動繼續傳送。 | The facilitator can't see your screen for now, and you don't need to share again. Switch back to the window you're testing, or make the text bigger in the app or site you're testing (Ctrl + plus on Windows, ⌘ Command + plus on macOS; don't zoom this sharing page, or sharing will stop automatically). Sending resumes automatically once the text is big enough. |
| `.busy.title` | 畫面處理跟不上，已暫停傳送 | Processing can't keep up, so sending is paused |
| `.busy.text` | 管理者暫時看不到你的畫面，你不需要重新分享。這通常是因為這個分頁在背景、被縮到最小，或被其他視窗完全蓋住，瀏覽器就會放慢處理。請切換回這個分頁，或把它拖出來成為獨立視窗，並讓它在螢幕上露出一部分。處理跟上以後，就會自動繼續傳送。如果這個分頁一直在前面還是暫停，請關閉其他耗用效能的程式。 | The facilitator can't see your screen for now, and you don't need to share again. This usually happens when this tab is in the background, minimized, or completely covered by other windows, which makes the browser slow down its processing. Switch back to this tab, or drag it out into its own window and keep part of it visible on screen. Sending resumes automatically once processing catches up. If it stays paused while this tab is in front, close other demanding apps. |
| `.hud.connection` | 連線 | Connection |
| `.hud.connection.value` | 管理者已連線 | Facilitator connected |
| `.hud.elapsed` | 已分享時間 | Time shared |
| `.stop` | 停止分享 | Stop sharing |
| `.keepOpen` | 請保持這個分頁開啟；關閉分頁也會結束分享。 | Keep this tab open. Closing it also ends sharing. |
| `.degraded.title` | 正在使用較保守的遮蔽 | Using stricter masking |
| `.degraded.text` | 語意判斷模型沒有啟動，系統會多遮一些內容以策安全。分享照常進行，你不需要做任何事。 | The context model isn't running, so more content is masked to be safe. Sharing continues as normal; you don't need to do anything. |
| `.keepZoom` | 分享期間請不要縮放這個頁面，也不要把這個視窗移到其他螢幕，否則分享會自動結束。 | While sharing, don't zoom this page or move this window to another screen, or sharing will end automatically. |
| `.keepVisible` | 建議把這個分頁拖出來成為獨立視窗，讓它在螢幕上露出一部分。分享期間不要把它縮到最小，也不要讓其他視窗完全蓋住它：它在背景時，瀏覽器會放慢處理，分享就會暫停。 | We suggest dragging this tab out into its own window and keeping part of it visible on screen. While sharing, don't minimize it or cover it completely with other windows: when it's in the background, the browser slows its processing down and sharing pauses. |

### 5.8 S6 已停止 `sender.stopped.*`

| key | 繁中 | English |
|---|---|---|
| `.title` | 分享已結束 | Sharing has ended |
| `.lead.user` | 管理者已無法再看到你的畫面。 | The facilitator can no longer see your screen. |
| `.lead.browser` | 你已用瀏覽器停止共用，分享已結束。管理者已無法再看到你的畫面。 | You stopped sharing from the browser. The facilitator can no longer see your screen. |
| `.lead.peerLeft` | 管理者已離開，分享已結束。 | The facilitator left, so sharing has ended. |
| `.lead.timeLimit` | 這次分享已達 3 小時上限，已自動結束。管理者已無法再看到你的畫面。 | This session reached its 3-hour limit and ended automatically. The facilitator can no longer see your screen. |
| `.summary.title` | 本次結果 | This session |
| `.summary.local` | 原始畫面沒有離開你的電腦 | Your original screen never left this computer |
| `.summary.cleared` | 尚未送出的畫面已從記憶體清除 | Unsent frames have been cleared from memory |
| `.summary.noRecording` | 本次未啟用錄影 | Recording was not enabled for this session |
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
| `.lead.firstFrameTimeout` | 第一次辨識你的螢幕超過 15 秒仍未完成，這台電腦的處理速度不足以安全遮蔽，所以分享沒有開始。沒有送出任何畫面。 | Reading your screen the first time took more than 15 seconds, so this computer isn't fast enough to mask safely and sharing didn't start. Nothing was sent. |
| `.lead.displayChanged` | 分享途中，這個頁面的縮放或螢幕設定改變了。系統無法再確認螢幕上的字夠大、能被正確遮蔽，所以停止了分享，而不是送出可能沒遮好的畫面。 | Page zoom or display settings changed while sharing. The system could no longer confirm that on-screen text was large enough to mask correctly, so it stopped sharing instead of sending frames that might not be masked. |
| `.summary.destroyed` | 尚未送出的畫面已全部銷毀 | All unsent frames have been destroyed |
| `.tip` | 關閉其他耗用效能的程式（例如影片或遊戲），可能會有幫助。 | Closing other heavy apps (video, games) may help. |
| `.tip.displayChanged` | 重新分享前，請把頁面縮放重設為 100%（Windows 按 Ctrl + 0，macOS 按 ⌘ Command + 0），並讓這個視窗留在要測試的螢幕上。分享期間不要再縮放或移動到其他螢幕。 | Before sharing again, reset page zoom to 100% (Ctrl + 0 on Windows, ⌘ Command + 0 on macOS) and keep this window on the screen you'll test. Don't zoom or move it to another screen while sharing. |

（`.summary.local` 和 `.summary.noRecording` 沿用 S6。）

### 5.10 S8 連線中斷 `sender.lost.*`

| key | 繁中 | English |
|---|---|---|
| `.title` | 連線中斷，分享已結束 | Connection lost; sharing has ended |
| `.lead` | 網路連線中斷了。為了安全，系統不會自動重新連線。 | The connection dropped. For safety, it won't reconnect automatically. |
| `.code.label` | 技術代碼（如果管理者問起連線為什麼中斷，可以唸給他們聽。只顯示在這台電腦上，不會送出，也不含畫面內容或個資） | Technical code (if the facilitator asks why the connection dropped, you can read it to them. It's shown only on this computer, never sent, and contains nothing from your screen and no personal information) |

### 5.11 管理者頁 `viewer.*`

| key | 繁中 | English |
|---|---|---|
| `.connecting.title` | 正在連線… | Connecting… |
| `.relayWait` | 連線需要多一點時間準備。準備好以後，畫面會自動出現。 | The connection needs a little more time to get ready. The screen will appear automatically once it's ready. |
| `.waiting.title` | 等待受測者開始分享 | Waiting for the participant to start sharing |
| `.waiting.body` | 受測者完成環境檢查並選好螢幕後，畫面就會自動出現。 | The screen will appear once the participant finishes the system check and picks a screen. |
| `.preparing.title` | 受測者電腦正在準備遮蔽 | The participant's computer is preparing masking |
| `.preparing.body` | 第一次處理整個螢幕需要一點時間，最多約 15 秒。準備完成前不會送出任何畫面，完成後畫面會自動出現。 | Processing the whole screen the first time takes a moment, up to about 15 seconds. Nothing is sent until it's ready; the screen then appears automatically. |
| `.guide.title` | 觀看須知 | Before you watch |
| `.guide.1` | 你看到的是受測者電腦上已經遮蔽過的畫面，原始畫面不會傳到你這裡。 | You see a view that was masked on the participant's computer; the original screen never reaches you. |
| `.guide.2` | 灰色方塊是遮罩，蓋住了：輸入欄位的內容；Email 和電話號碼（公司的客服電話、專線、總機，以及 service@ 這類公司共用信箱除外）；身分證字號、信用卡號和驗證碼；個人資料頁的姓名、電話和 Email；網路銀行、信用卡、電子錢包和帳單頁面上的帳戶餘額、交易金額、消費紀錄、帳號、卡號、電話和 Email；購物車、結帳頁和訂單紀錄裡的金額；聊天列表的預覽；跳出的通知，連同 App 圖示（目前不是每一則都遮得住，受測者開始分享前會被提醒打開勿擾）。商品頁上的價格和圖片不會遮。 | Grey blocks are masks covering: input-field contents; email addresses and phone numbers (except companies' customer-service lines, hotlines and switchboards, and shared company mailboxes such as service@); ID numbers, credit card numbers and verification codes; the name, phone and email on profile pages; balances, transaction amounts, transaction history, account and card numbers, phones and emails on online banking, credit card, e-wallet and billing pages; amounts in shopping carts, checkout pages and order history; chat-list previews; and pop-up notifications, including the app icon (not every notification can be masked yet; participants are asked to turn on Do Not Disturb before sharing). Prices on product pages and images aren't masked. |
| `.guide.3` | 畫面大約比受測者的操作晚 1–2 秒。受測者捲動或換頁時，畫面可能暫停更新，這是為了不送出沒遮好的畫面；這時畫面會變暗，並標示「畫面暫停更新」。 | The view runs about 1–2 seconds behind. While the participant scrolls or switches pages, updates may pause so unmasked frames are never sent; the view then dims and shows "Paused". |
| `.guide.4` | 請勿截圖、錄影或轉傳畫面。 | Please don't capture, record or forward the screen. |
| `.guide.5` | 為了不漏遮，可能會多遮一些不是個資的數字，例如沒標明是客服或專線的公司電話、看起來像證件或卡號的編號，或是商品頁上的價格。需要看清楚的內容，請在測試後用假資料重現。 | To avoid misses, some numbers that aren't personal may be masked too, such as company phone numbers not labelled as customer service or a hotline, numbers that look like ID or card numbers, or prices on product pages. If you need to see them, recreate them with dummy data after the session. |
| `.guide.6` | 測試結束前，請不要重新整理或關閉這個分頁，否則就要重新建立測試和連結；分享中這樣做，受測者那邊也會停止分享。 | Until the session ends, don't reload or close this tab, or you'll need a new session and link. Doing this during sharing also stops the participant's sharing. |
| `.meta.domain` | 產品類型：{domain} | Product type: {domain} |
| `.live.badge` | 已遮蔽畫面 · 約延遲 1–2 秒 | Masked view · ~1–2 s delay |
| `.live.status` | 觀看中 | Watching |
| `.live.announce` | 已開始觀看受測者的遮蔽後畫面 | Now viewing the participant's masked screen |
| `.live.elapsed` | 已觀看 {elapsed} | Watched {elapsed} |
| `.live.leaveNote` | 重新整理或關閉這個分頁，測試會立刻結束，要繼續就得重新建立測試和連結。 | Reloading or closing this tab ends the session right away; to continue, you'd need a new session and link. |
| `.stale.badge` | 畫面暫停更新 · {seconds} 秒前 | Paused · updated {seconds}s ago |
| `.stale.status` | 畫面延遲中 | View delayed |
| `.stale.title` | 畫面更新延遲 | Screen updates delayed |
| `.stale.body` | 你看到的不是即時畫面。受測者電腦正在處理畫面變化（例如捲動或換頁），處理完會自動恢復，不需要任何操作。如果一直沒有恢復，系統會為了安全自動結束分享。 | This isn't the live screen. The participant's computer is processing a change such as scrolling or a page switch, and the view resumes on its own. If it can't catch up, sharing ends automatically for safety. |
| `.stale.announce` | 畫面更新延遲，目前看到的不是即時畫面。 | Updates delayed; this isn't the live screen. |
| `.stale.recovered` | 畫面已恢復即時更新。 | The view is live again. |
| `.smallText.badge` | 已暫停 · 受測者畫面的字太小 | Paused · participant's text is too small |
| `.smallText.status` | 已暫停 | Paused |
| `.smallText.title` | 受測者畫面上的字太小，畫面暫停顯示 | The participant's on-screen text is too small, so the view is paused |
| `.smallText.body` | 常見原因是受測者切到了字很小的視窗，例如程式編輯器。請受測者切換回要測試的視窗，或在要測試的 App、網頁裡把字放大（但不要縮放分享頁本身）。字夠大以後，畫面會自動恢復，不需要重新分享。暫停期間不會送出任何畫面內容。 | This usually happens when the participant switches to a window with very small text, such as a code editor. Ask them to switch back to the window being tested, or to make the text bigger in the app or site being tested (but not to zoom the sharing page itself). The view resumes automatically once the text is big enough; they don't need to share again. No screen content is sent while paused. |
| `.smallText.announce` | 受測者畫面上的字太小，畫面已暫停顯示。 | The participant's text is too small, so the view is paused. |
| `.smallText.resumed` | 畫面已恢復顯示。 | The view has resumed. |
| `.busy.badge` | 已暫停 · 受測者電腦處理跟不上 | Paused · participant's computer can't keep up |
| `.busy.title` | 受測者電腦的處理跟不上，畫面暫停顯示 | The participant's computer can't keep up, so the view is paused |
| `.busy.body` | 受測者沒有結束分享，分享仍在進行。常見原因是分享頁在受測者電腦的背景分頁、被縮到最小，或被其他視窗完全蓋住，瀏覽器因此放慢處理。請受測者切回分享頁，或把它拖出來成為獨立視窗、在螢幕上露出一部分；如果還是暫停，請受測者關閉其他耗用效能的程式。處理跟上以後，畫面會自動恢復，不需要重新分享。暫停期間不會送出任何畫面內容。 | The participant hasn't stopped sharing; the session is still running. This usually happens when the sharing page is in a background tab, minimized, or completely covered by other windows on their computer, so the browser slows its processing down. Ask them to switch back to the sharing page, or to drag it out into its own window and keep part of it visible. If it stays paused, ask them to close other demanding apps. The view resumes automatically once processing catches up; they don't need to share again. No screen content is sent while paused. |
| `.busy.announce` | 受測者電腦處理跟不上，畫面已暫停顯示。 | The participant's computer can't keep up, so the view is paused. |
| `.degraded.notice` | 受測者電腦的語意判斷模型沒有啟動，畫面會比平常遮得多。 | The context model isn't running on the participant's computer, so more of the screen is masked than usual. |
| `.ended.title` | 受測者已結束分享 | The participant ended sharing |
| `.ended.body` | 本次分享已正常結束，畫面已移除。 | This session ended normally and the view has been removed. |
| `.ended.newTest` | 建立新的測試 | Set up a new session |
| `.ended.timeLimit.title` | 已達 3 小時上限，分享已結束 | The 3-hour limit was reached and sharing has ended |
| `.ended.timeLimit.body` | 畫面已移除。需要繼續測試的話，請建立新的測試，再把新的連結傳給受測者。 | The view has been removed. To keep testing, set up a new session and send the participant the new link. |
| `.expiry.title` | 這次分享將在 {time} 自動結束 | This session will end automatically at {time} |
| `.expiry.body` | 每次分享最長 3 小時，到期會自動結束，不能延長。需要繼續測試的話，請在結束後建立新的測試，再把新的連結傳給受測者。 | Each session lasts up to 3 hours and ends automatically; it can't be extended. To keep testing, set up a new session afterwards and send the participant the new link. |
| `.terminated.title` | 分享因隱私處理異常而結束 | Sharing ended due to a privacy-processing error |
| `.terminated.body` | 受測者電腦上的遮蔽處理無法安全完成，系統已自動停止分享並移除畫面。 | Masking on the participant's computer couldn't complete safely, so sharing was stopped and the view removed. |
| `.terminated.next` | 這個頁面不會自動重新連線。如需繼續，請建立新的測試，再把新的連結傳給受測者。 | This page won't reconnect automatically. To continue, set up a new session and send the participant the new link. |
| `.terminated.copies` | 如果你在分享期間另外截圖或錄影，請依專案規範刪除。 | If you captured or recorded anything separately, delete it according to project policy. |
| `.terminated.performance.title` | 受測者電腦處理速度不足，未送出任何畫面 | The participant's computer was too slow; no screen was sent |
| `.terminated.performance.body` | 受測者電腦無法在時限內完成第一次遮蔽處理，所以分享在開始前就結束了。你這裡沒有收到任何畫面。 | The participant's computer couldn't finish masking the first screen in time, so sharing ended before it started. You haven't received any screen. |
| `.terminated.performance.next` | 這個頁面不會自動重新連線。如需繼續，請建立新的測試，再把新的連結傳給受測者；在那之前，受測者可以先關閉其他耗用效能的程式，或改用另一台電腦。 | This page won't reconnect automatically. To continue, set up a new session and send the participant the new link. Before that, they can close other demanding programs or switch to another computer. |
| `.lost.title` | 連線中斷，畫面已移除 | Connection lost; view removed |
| `.lost.body` | 與受測者的連線中斷。為了安全，系統不會自動重新連線，也不會保留最後一個畫面。 | The connection to the participant dropped. For safety, it won't reconnect or keep the last frame. |
| `.lost.code.label` | 技術代碼（回報問題時可以附上） | Technical code (include it when reporting a problem) |
| `.replaced.title` | 這個測試已在另一個分頁開啟 | This session is open in another tab |
| `.replaced.body` | 這個分頁已不再顯示畫面，之後請改用另一個分頁。 | This tab no longer shows the view. Please use the other tab from now on. |
| `.recording.none` | 本次未啟用錄影 | Recording was not enabled for this session |
| `.recording.destroying` | 本次錄影已作廢，正在銷毀 | This recording has been voided and is being destroyed |
| `.recording.destroyed` | 本次錄影已銷毀 | This recording has been destroyed |
| `.recording.pending` | 銷毀尚未完成：所有存取已封鎖，系統會持續重試 | Destruction pending: all access is blocked and the system keeps retrying |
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
| `.checkWarn` | {label}：注意 | {label}: attention |
| `.host.snapshot` | 畫面 {index} 的遮蔽結果 | Masking result for screen {index} |
| `.host.box.text` | 標記這段文字為漏遮 | Mark this text as missed |
| `.host.box.uncertain` | 系統不確定的內容 {n}，按下可標記為漏遮 | Uncertain item {n}; press to mark as missed |
| `.host.box.leak` | 你標記的漏遮 {n}，按下可取消 | Marked as missed {n}; press to unmark |
| `.theme` | 切換深色或淺色主題 | Toggle dark or light theme |


### 5.13 主持人端 `host.*`

H1–H3（§4A）。文案裡稱主持人為「你」，稱受測者為「受測者」。

| key | 繁中 | English |
|---|---|---|
| `.steps.1` | 建立測試 | Set up session |
| `.steps.2` | 邀請受測者 | Invite participant |
| `.steps.3` | 邀請受測者 | Invite participant |
| `.create.title` | 建立測試 | Set up a session |
| `.create.lead` | 每次測試會產生一個受測者連結，只能給一位受測者分享一次。 | Each session creates one participant link, which one participant can use to share once. |
| `.create.cta` | 建立測試 | Set up session |
| `.create.passcode.label` | 主持人通行碼 | Host passcode |
| `.create.passcode.hint` | 由負責這個網站的人提供，只有建立測試時要輸入，不用給受測者。這個網站不會記住通行碼，要不要儲存，由瀏覽器的密碼管理器詢問你。 | Provided by whoever runs this site. You only need it to set up a session; don't give it to the participant. This site doesn't remember it; your browser's password manager may offer to save it. |
| `.create.passcode.empty` | 請輸入主持人通行碼。 | Enter the host passcode. |
| `.create.passcode.wrong` | 通行碼不正確，請重新輸入。如果是瀏覽器自動填入的，通行碼可能已經換過，請向負責這個網站的人確認。 | That passcode isn't correct. Enter it again. If your browser filled it in, the passcode may have changed; check with whoever runs this site. |
| `.create.notConfigured.title` | 這個網站目前還不能建立測試 | This site can't set up sessions yet |
| `.create.notConfigured.body` | 可能是還沒設定主持人通行碼，或設定的通行碼不到 16 個字元。請負責這個網站的人設定一組至少 16 個字元的通行碼，設定好以後再按一次「建立測試」。 | The host passcode may not be set up yet, or it's shorter than 16 characters. Ask whoever runs this site to set one with at least 16 characters, then select Set up session again. |
| `.create.rateLimited.title` | 嘗試次數太多 | Too many attempts |
| `.create.rateLimited.body` | 請等大約 1 分鐘，再按一次「建立測試」。 | Wait about a minute, then select Set up session again. |
| `.dryRun.title` | 正式測試前，先用一次練習測試自己試跑 | Before a real session, do a practice run yourself |
| `.dryRun.when` | 什麼時候要試跑：第一次測試某個產品、產品版本或要測的畫面有變動時，以及每個測試日開始時。不需要每位受測者前都試跑。 | When to do one: the first time you test a product, whenever the product version or the screens to test change, and at the start of each test day. You don't need one before every participant. |
| `.dryRun.1` | 建立一次練習用的測試，用另一個視窗或另一台裝置，自己打開受測者連結。 | Set up a practice session and open its participant link yourself, in another window or on another device. |
| `.dryRun.2` | 用假資料分享要測試的產品，走過這次會用到的畫面，例如註冊或登入表單、個人資料頁，可以的話也跳出一則通知。 | Share the product using dummy data and go through the screens this test will use, such as sign-up or login forms, the profile page and, if possible, a notification. |
| `.dryRun.3` | 在觀看頁確認：輸入欄位、個人資料頁的姓名和電話、個人的 Email 和手機號碼、角落的通知都有遮住；產品的圖片和介面沒有被遮。 | In the viewer, check that input fields, the profile name and phone, personal emails and mobile numbers, and corner notifications are masked, and product images and UI are not. |
| `.dryRun.4` | 結束練習，再建立一次新的測試，把新的連結傳給受測者。 | End the practice, then set up a new session and send the participant the new link. |
| `.dryRun.stop` | 有該遮卻沒遮的地方，就不要進行測試，並告訴專案團隊是哪一類畫面（不要附上真實資料）。 | If anything that should be masked isn't, don't run the test, and tell the project team what kind of screen it was (without real data). |
| `.domain.title` | 這次要測試哪一類產品？ | What kind of product are you testing? |
| `.domain.lead` | 遮蔽準不準，和產品類型有關：每一類產品都有自己特有的編號格式。只有驗證過的類型才能開始測試。 | How well masking works depends on the product type: each type has its own ID formats. Only verified types can be tested. |
| `.domain.group.supported` | 已驗證 | Verified |
| `.domain.group.unsupported` | 尚未驗證 | Not yet verified |
| `.domain.status.supported` | 可以使用 | Available |
| `.domain.status.unsupported` | 尚未支援 | Not supported yet |
| `.domain.option.eduAdmin` | 校務與教育行政（後台） | School and education administration (back office) |
| `.domain.option.eduAdmin.desc` | 例如學籍、成績、選課、招生、學童接送等教職員使用的系統。 | Staff systems such as student records, grades, course enrolment, admissions or school pick-up. |
| `.domain.option.propertyHospitality` | 社區物業與旅宿 | Residential property and hospitality |
| `.domain.option.propertyHospitality.desc` | 例如社區管理、住戶與包裹、訂房與櫃台系統。 | Such as building management, residents and parcels, or booking and front-desk systems. |
| `.domain.option.fitness` | 健身房與課程預約 | Gyms and class booking |
| `.domain.option.fitness.desc` | 例如會員、課程預約、教練排班系統。 | Such as membership, class booking or trainer scheduling systems. |
| `.domain.option.autoService` | 汽車維修與租車 | Car repair and rental |
| `.domain.option.autoService.desc` | 例如維修工單、租車櫃台、車輛管理系統。 | Such as repair orders, rental counters or fleet systems. |
| `.domain.option.other` | 其他／不在清單上 | Other / not listed |
| `.domain.option.other.desc` | 還沒驗證過的產品類型。 | Product types that haven't been verified. |
| `.domain.supported.note` | 為了不漏遮，可能會多遮一些不是個資的編號或金額。下一步會用假資料檢查你要測試的畫面，你可以先看到實際會遮住哪些內容。 | To avoid missing anything, some IDs or amounts that aren't personal may also be masked. In the next step you'll check your screens with dummy data and see exactly what gets masked. |
| `.domain.unsupported.title` | 這類產品目前還不能使用 | This product type isn't supported yet |
| `.domain.unsupported.body` | 這類產品的畫面還沒有通過驗證。每一類產品都有自己特有的編號（例如社區的戶號），遮蔽可能會漏掉，受測者的個資就會外露。為了保護受測者，目前不提供。 | Screens for this product type haven't been verified. Each type has its own ID formats (such as unit numbers in residential buildings) that masking may miss, exposing participants' personal data. To protect participants, it isn't available yet. |
| `.domain.unsupported.fix` | 可以考慮： | You could: |
| `.domain.unsupported.fix.1` | 讓受測者全程使用只有假資料的測試帳號。畫面上沒有真實個資時，就不需要遮蔽。 | Have the participant use a test account with dummy data only. If no real personal data appears, masking isn't needed. |
| `.domain.unsupported.fix.2` | 請產品方提供這類產品的假畫面，交給專案團隊納入驗證。 | Ask the product team for dummy screens of this type and give them to the project team for verification. |
| `.domain.unsupported.fix.3` | 先測試已驗證類型的產品。 | Test a product of a verified type instead. |
| `.domain.cta` | 下一步：測試前檢查 | Next: pre-test check |
| `.check.title` | 用假資料檢查要測試的畫面 | Check the screens you'll test, using dummy data |
| `.check.lead` | 在這台電腦上打開要測試的產品，逐一看過這次會用到的畫面，確認哪些內容會被遮住。檢查只在這台電腦上進行，不會送出或上傳任何畫面。 | Open the product on this computer and go through the screens you'll use to see what gets masked. The check runs on this computer only; no screen is sent or uploaded. |
| `.check.before.title` | 開始前請確認 | Before you start |
| `.check.before.1` | 產品裡只有假資料或測試帳號，沒有真實的個人資料。 | The product shows only dummy data or test accounts, no real personal data. |
| `.check.before.2` | 準備好這次測試會用到的畫面，包括列表、詳細資料、表單和通知。 | The screens for this test are ready, including lists, detail pages, forms and notifications. |
| `.check.before.3` | 這台電腦的解析度和縮放，盡量和受測者的電腦相同。 | This computer's resolution and scaling match the participant's as closely as possible. |
| `.check.before.4` | 請受測者在開始分享前打開勿擾：目前不是每一則跳出的通知都遮得住。 | Ask the participant to turn on Do Not Disturb before sharing: not every pop-up notification can be masked yet. |
| `.check.selfcheck` | 先確認這台電腦能執行遮蔽 | First, checking that this computer can run masking |
| `.check.start` | 選擇螢幕並開始檢查 | Choose screen and start the check |
| `.check.collect.title` | 切到產品視窗，逐一打開要測試的畫面 | Switch to the product and open each screen you'll test |
| `.check.collect.lead` | 每個畫面停留約 3 秒。這個頁面在前景時不會收集，所以不會把它自己拍進去。看完後回到這裡。 | Stay on each screen for about 3 seconds. Nothing is collected while this page is in front, so it won't capture itself. Come back here when you're done. |
| `.check.collect.count` | 已收集 {count} 個畫面 | {count} screens collected |
| `.check.collect.limit` | 已達上限 {max} 個畫面，請先檢視結果。 | Limit of {max} screens reached. Please review the results. |
| `.check.collect.review` | 檢視結果 | Review results |
| `.check.collect.restart` | 清除並重新收集 | Clear and start over |
| `.check.collect.note` | 收集到的畫面只存在這個分頁的記憶體裡，離開檢查就會清除。 | Collected screens stay in this tab's memory only and are cleared when you leave the check. |
| `.check.review.title` | 逐一檢視每個畫面 | Review each screen |
| `.check.review.lead` | 灰色塊是正式測試時會遮住的內容。請找找看有沒有「應該遮、卻沒遮」的假個資，點一下那段文字就能標記。 | Grey blocks are what will be masked during the test. Look for dummy personal data that should be masked but isn't, and click that text to mark it. |
| `.check.review.progress` | 已檢視 {done}／{total} | Reviewed {done} of {total} |
| `.check.review.screen` | 畫面 {index} | Screen {index} |
| `.check.review.state.unseen` | 尚未檢視 | Not reviewed |
| `.check.review.state.ok` | 沒有漏遮 | No misses |
| `.check.review.state.flagged` | 有 {count} 處漏遮 | {count} missed |
| `.check.review.legend.mask` | 會遮住 | Will be masked |
| `.check.review.legend.uncertain` | 系統不確定 | System unsure |
| `.check.review.legend.leak` | 你標記的漏遮 | Marked as missed |
| `.check.review.ok` | 這個畫面沒有漏遮 | No misses on this screen |
| `.check.review.prev` | 上一個畫面 | Previous screen |
| `.check.review.next` | 下一個畫面 | Next screen |
| `.check.review.done` | 完成檢視 | Finish review |
| `.check.review.uncertain.title` | 系統不確定的內容（{count}） | Items the system is unsure about ({count}) |
| `.check.review.uncertain.kind` | 看起來像：{kind} | Looks like: {kind} |
| `.check.review.uncertain.kind.id` | 編號或帳號 | an ID or account |
| `.check.review.uncertain.kind.other` | 可能是個人資料 | possibly personal data |
| `.check.review.uncertain.policy.masked` | 正式測試時，這些內容會先遮住。 | During the test, these will be masked. |
| `.check.review.uncertain.policy.unmasked` | 正式測試時，這些內容不會被遮住。如果其中有個人資料，請標記為漏遮。 | During the test, these will not be masked. If any of them is personal data, mark it as missed. |
| `.check.review.layouts` | 已驗證的版面類型：表單填寫與編輯（例如結帳、註冊、可編輯表格），以及卡片牆、時間軸、對話泡泡等自由版面。其他版面的結果請特別留意。 | Verified layout types: forms being filled in or edited (such as checkout, sign-up and editable tables), and free layouts such as card walls, timelines and chat bubbles. Look at results on other layouts with extra care. |
| `.check.confirm.title` | 確認檢查結果 | Confirm the check |
| `.check.confirm.screens` | 檢查的畫面 | Screens checked |
| `.check.confirm.uncertain` | 系統不確定的內容 | Items the system is unsure about |
| `.check.confirm.leaks` | 你標記的漏遮 | Marked as missed |
| `.check.confirm.leaks.title` | 有 {count} 個畫面發現漏遮 | Misses found on {count} screens |
| `.check.confirm.leaks.body` | 正式測試時，這些畫面可能會讓受測者的個資外露。請避免在測試中用到這些畫面，或請受測者在這些畫面只用假資料。也請把畫面類型告訴專案團隊（不要附上真實資料），以便改善遮蔽。 | During the test, these screens may expose participants' personal data. Avoid them, or have the participant use dummy data on them. Please also tell the project team what kind of screens they were (without real data) so masking can improve. |
| `.check.confirm.fakeData` | 檢查時，畫面上只有假資料或測試帳號的內容。 | Only dummy data or test accounts were on screen during the check. |
| `.check.confirm.avoid` | 有漏遮的畫面不會出現在這次測試中，或者只會用假資料操作。 | Screens with misses won't appear in this test, or will only be used with dummy data. |
| `.check.confirm.cta` | 完成檢查，建立受測者連結 | Finish and create participant link |
| `.check.confirm.back` | 回去繼續檢查 | Back to the check |
| `.check.confirm.cleared` | 檢查用的畫面已從這個分頁清除。 | The check screens have been cleared from this tab. |
| `.invite.title` | 受測者連結已建立 | Participant link ready |
| `.invite.lead` | 受測者打開連結後，會先看到隱私說明，完成環境檢查後才開始分享。 | When the participant opens the link, they'll see the privacy explanation, then run the system check before sharing starts. |
| `.invite.copy` | 複製連結 | Copy link |
| `.invite.copied` | 已複製 | Copied |
| `.invite.note` | 這個連結只能給一位受測者分享一次。連結裡沒有任何畫面內容或個人資料。 | This link lets one participant share once. It contains no screen content or personal data. |
| `.invite.dnd` | 傳連結時，請提醒受測者在開始分享前打開勿擾：目前不是每一則跳出的通知都遮得住。如果這次要測產品本身的通知，勿擾會讓它們不出現；請先試跑，確認那些通知有遮好，再決定要不要請受測者打開勿擾（不開的話，其他 App 的通知也會跳出來）。 | When you send the link, remind the participant to turn on Do Not Disturb before sharing: not every pop-up notification can be masked yet. If this session tests the product's own notifications, Do Not Disturb will hide them; do a dry run first to check those notifications are masked, then decide whether to ask the participant to turn it on (without it, other apps' notifications will pop up too). |
| `.invite.dryRun` | 如果這次是練習，請自己打開這個連結試跑，不要傳給受測者；試跑完再建立新的測試。 | If this is a practice session, open the link yourself for the dry run instead of sending it, then set up a new session afterwards. |
| `.invite.recheck` | 下一位受測者要用新的連結，請再建立一次測試。今天已經試跑過、產品和畫面也沒變的話，不用再試跑。 | The next participant needs a new link, so set up another session. If you've already done a dry run today and the product and screens haven't changed, there's no need to repeat it. |
| `.invite.cta` | 前往觀看頁，等待受測者 | Go to the viewer and wait for the participant |
| `.leaveNote` | 重新整理或關閉這個分頁，就要重新建立測試，再把新的連結傳給受測者。 | If you reload or close this tab, you'll need to set up a new session and send the participant a new link. |
| `.session.restored` | 已回到原本的測試。 | Back in your session. |
| `.session.rebuilt.title` | 之前的測試已失效，已改為建立新的測試 | Your previous session has ended, so a new one is being set up |
| `.session.rebuilt.body` | 之前的測試已經到期或用過，重新整理後無法回到原本的測試，之前傳給受測者的連結也已經失效。請重新選擇產品類型、完成測試前檢查，再把新的連結傳給受測者。 | Your previous session expired or was already used, so it couldn't be restored after the reload, and the link you sent the participant no longer works. Choose the product type again, run the pre-test check and send the participant the new link. |
| `.session.network.title` | 連不上服務 | Can't reach the service |
| `.session.network.body` | 請確認網路連線後再試一次。重試不會重複建立測試。 | Check your connection and try again. Retrying won't create a duplicate session. |

### 5.14 受測者頁的連結檢查 `sender.entry.*`

E0（§4A.4）。只顯示說明，不提供按鈕。唯一的例外是連不上服務時的「再試一次」（`common.retry`，§4A.8）：那不是安全關卡。

| key | 繁中 | English |
|---|---|---|
| `.error.noSession.title` | 請使用管理者提供的連結 | Please use the link from the facilitator |
| `.error.noSession.body` | 這個頁面要從管理者傳給你的連結開啟。請向管理者索取連結。 | This page must be opened from the link the facilitator sent you. Please ask them for it. |
| `.error.notReady.title` | 這個連結還不能使用 | This link isn't ready yet |
| `.error.notReady.body` | 這個連結還沒有設定完成。請聯絡管理者。 | This link hasn't been fully set up yet. Please contact the facilitator. |
| `.error.expired.title` | 這個連結已失效 | This link has expired |
| `.error.expired.body` | 每個連結只能用在一次測試。請向管理者索取新的連結。 | Each link works for one session only. Please ask the facilitator for a new one. |
| `.error.versionChanged.title` | 需要重新檢查 | A new check is needed |
| `.error.versionChanged.body` | 遮蔽程式在管理者檢查之後更新過了。請管理者重新做一次測試前檢查，再傳新的連結給你。 | The masking engine was updated after the facilitator's check. Please ask them to run the pre-test check again and send you a new link. |
| `.error.network.title` | 無法確認這個連結 | Can't check this link |
| `.error.network.body` | 目前連不上服務，所以還無法確認這個連結能不能用。請確認網路連線後再試一次。 | The service can't be reached right now, so this link can't be checked yet. Check your connection and try again. |

### 5.15 舊連結頁 `legacy.*`

靜態頁（§4A.8「舊連結頁」）。中英文上下並列；`legacy.host.link` 是 `legacy.host` 下一行的獨立連結，連到 `/host`。`legacy.title` 和 `sender.entry.error.expired.title` 文字相同，要一起改。

| key | 繁中 | English |
|---|---|---|
| `.title` | 這個連結已失效 | This link has expired |
| `.body` | 這是舊的連結，已經停止使用。每個連結只能用在一次測試。 | This is an old link and no longer works. Each link works for one session only. |
| `.action` | 請向管理者索取這次測試的新連結。 | Please ask the facilitator for a new link for this session. |
| `.safe` | 打開這個頁面不會分享你的畫面。 | Opening this page doesn't share your screen. |
| `.host` | 如果你是管理者，請建立新的測試，再把新的連結傳給受測者。 | If you're the facilitator, set up a new session and send the participant the new link. |
| `.host.link` | 建立新的測試 | Set up a new session |

### 5.16 停止畫面的診斷行 `sender.diag.*`

S7、S8 共用（版面和條件見 S7）。`{page}` 填入 `.page.front` 或 `.page.back`，語言要和所在的那一行相同。數字都是整數毫秒，不加千分位。

| key | 繁中 | English |
|---|---|---|
| `.label` | 如果管理者問起原因，可以把下面這行唸給管理者聽。這行只有處理時間，不包含你的畫面內容或任何個資。 | If the facilitator asks what happened, you can read them the line below. It only shows processing times, nothing from your screen and no personal information. |
| `.line` | 擷取 {captureMs} 毫秒・分析 {analysisMs} 毫秒・等待 {waitMs} 毫秒・{page} | Capture {captureMs} ms · Analysis {analysisMs} ms · Wait {waitMs} ms · {page} |
| `.page.front` | 停止時頁面在前景 | page was in front when it stopped |
| `.page.back` | 停止時頁面在背景 | page was in the background when it stopped |

### 5.17 結束畫面的下一步 `sender.newLink.*`

S6、S7、S8 共用（位置見 §3 S6）。前半句和 E0 的 `sender.entry.error.expired.body` 一致。

| key | 繁中 | English |
|---|---|---|
| `.text` | 每個連結只能用在一次測試。如果要繼續，請管理者建立新的測試，再把新的連結傳給你。 | Each link works for one session only. To continue, ask the facilitator to set up a new session and send you the new link. |

---

## 6. 視覺系統摘要

細節以 `tokens.css` 為準。

| 類別 | 規則 |
|---|---|
| 主色 | 深青色 `--color-primary`。語意是「留在你的電腦」，只用在本機保護、主要行動和完成狀態。 |
| 色調 | `data-tone`：`neutral`、`info`、`success`、`warning`、`danger`、`local`（本機，主色）。 |
| 停止 | `--color-stop`（紅），只用在「停止分享」，其他地方不使用。 |
| 遮罩色 | `--mask-fill: #3d434c`：不透明、單色、不隨主題改變。現行做法，也是 §6.1 方案 B 的退回色。示意圖用這個顏色。 |
| 字體 | 系統字為主，CJK fallback 依序為 PingFang TC、Noto Sans TC、Microsoft JhengHei，避免落到簡中字型。 |
| 字級 | 內文 16px，中文最小 14px；13px 只用在英文輔助行。中文內文行高 1.65。 |
| 間距 | 以 4px 為基準（`--space-1`～`--space-8`）。 |
| 主題 | 跟隨系統 `prefers-color-scheme`；`<html data-theme="light|dark">` 可以強制指定。管理者觀看區固定深色。 |
| 動態 | 只有轉圈圖示和分享中的脈動點。`prefers-reduced-motion` 開啟時，轉場歸零，脈動點停止，轉圈圖示大幅放慢（仍保留「進行中」的意思）。 |

### 6.1 遮罩的呈現（方案 B：PM 2026-12-16 有條件核准）

**順序**：排在誤遮的根本修正之後。根本修正是不該遮的就不要遮（圖示、縮圖、跨標籤的框；易用性優先順序見下表）。方案 B 只是讓不得不遮的地方比較不干擾。

**主持人一定要看得到的內容**（誤遮修正的優先順序）：

| 層級 | 內容 |
|---|---|
| 一定要看得到 | 游標、焦點框、選取和 hover 狀態；導覽（分頁標籤、選單、麵包屑、頁面和區塊標題）；按鈕、連結、選單項目、表單欄位的**標籤和 placeholder**（不是填入的值）；系統回饋（錯誤和驗證訊息、toast、對話框標題、載入中、空狀態）；圖示和其他非文字的視覺元素（頭像照片除外） |
| 有最好 | 內文、搜尋結果摘要、商品說明、一般金額 |
| 預期會遮 | 欄位填入的值、姓名、證號、電話、Email、地址、餘額、頭像照片、通知和聊天內容 |

- 遮罩要對齊整個字詞或整個欄位值，**不能切掉半個字，也不能橫跨兩個標籤**。
- 「欄位填入的值」指使用者自己輸入的內容，不包括系統選項的值；系統選項的值（例如下拉選單目前選的「110%」「靠右顯示」）屬於「有最好」。這只是這張清單的 UX 定義，**是否遮蔽仍然由規則決定**：選項的值如果是個人資料（例如選了某個帳號或某個人名），照遮。（PM 2026-12-16）
- **圖示和縮圖不遮是目標，目前做不到**（PM 2026-12-16 裁定）：這輪不採用「幾何放行」，也就是不直接放行沒有文字像素的區域。窄的字母串（例如英文名字裡的 `Il`、`ii`）和圖示在幾何上分不開，實測收益也接近 0。圖示誤遮改靠 v8.1 提升文字辨識（rec）品質來減少，主要處理讀不好的寬框。同一組圖示有的遮、有的不遮，就是辨識信心忽高忽低的症狀。

**誤遮修正的順序**（依易用性頁的審查，PM 2026-12-16 同意）：
1. 遮罩不得跨元素：最終遮罩不能超出它所屬的那一行文字，不能把相鄰的分頁、網址列、書籤列、清單項目或卡片合成一塊。成因（det 把多個元素框成一框，或遮罩合併）由前端和核心判斷。
2. 字詞邊界：需要遮的時候，擴到整個字或整個字詞，不停在半個字。
3. 重量「一定要看得到」：1 和 2 修好後重新量一次，確認導覽、選取狀態、開關狀態和欄位標籤都看得到。
4. 圖示：依上面的限制，跟著 v8.1 的辨識品質改善處理。
5. 價格和其他「有最好」的內容。

**硬性前提**：遮罩框內不能透出任何文字像素。一律不透明；不使用半透明、模糊、馬賽克、輪廓或邊緣描繪。

**方案 B 的做法**：遮罩改用框外周圍的底色填滿，亮度偏移約 4–6%，加 1 px 的內框線（對比約 1.5:1）。這樣遮罩融入原本的版面，主持人仍然看得出「這裡被遮了」。不採用「完全融入背景、不加框線」：主持人會分不出「被遮了」和「本來就空白」。

| 項目 | 規格 |
|---|---|
| **隱私上唯一的硬性條件**（核心） | 取樣環 ⊆ 這一幀最後會放行的像素：**扣掉這一幀所有遮罩的聯集**（含鄰近遮罩、fail-closed、預算遮蔽、整框遮蔽），不只是自己這個遮罩。這樣填色只由觀看端本來就看得到的像素算出來，不帶任何被遮內容的資訊 |
| 取樣環 | 從 planMasks 輸出的**最終遮罩矩形**（已外擴）往外算，不用偵測框。間距 2 px、環寬 2 px |
| 退回固定灰色 | 以下任一情況，退回 `--mask-fill`：(1) 扣除後剩下的像素少於環的 25%，或少於 16 個像素（例如密集表格、整幀 fail-closed）；(2) 量化後，出現最多的那一階佔不到取樣像素的 50%（環裡大多是相鄰的字，或背景是漸層、圖片）。這些判斷都只依賴放行的像素，符合硬性條件 |
| 計算依據 | 只依賴放行的像素和遮罩的幾何；**不得依賴框內的任何東西**（文字內容、reason 等） |
| 顏色 | 用直方圖取中位數，每個色版量化成 16 階（讓填色在幀與幀之間穩定）。**排除高飽和的紅色，並把飽和度夾低**（例如 HSL 飽和度 ≤ 30%），讓填色維持安靜的中性色，也不會被外露判定誤認成紅字 |
| 在哪裡算 | worker 裡，用分析的那一幀像素一次算完，在覆蓋原始像素之前；顏色附在 MaskRect 上回傳。不要在主執行緒對每個框各呼叫一次 getImageData |

**上線條件**（七項全部滿足才上線；前三項是 PM 指定的前提）：
1. 量測建置的探針 `__anonMasks`，每個遮罩帶實際的填色 RGB 和框線顏色（正式建置不帶）。
2. QA 的 viewerSpot 改成依每個遮罩的填色判定，並實測確認對得上幀。現行判定假設遮罩是暗色，方案 B 上線後會靜悄悄地失效。
3. 取樣時排除高飽和紅色。
4. 取樣環扣掉這一幀所有遮罩的聯集；不足時退回固定灰色。
5. sanitize.ts 的 verifyMasks 改成依每個遮罩自己的顏色比對，仍然要求不透明。
6. 新增測試：相鄰的兩個遮罩其中一個是紅字時，另一個遮罩的填色不受影響。
7. 效能：填色計算的 p95 ≤ 10 ms（1500 框和 768 框，QA 實測），加進 ADR-013 D 的預算表。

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
| 對比 | 所有文字 ≥ 4.5:1；UI 元件邊界、焦點框和圖示 ≥ 3:1。兩個主題加觀看區共 83 組，全部通過（含 stale 警示色、徽章底疊在全白影格上的最差情況，以及 H2 結果圖的框線與標籤），見 `contrast-report.md`。 |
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

## 9. 已裁定事項（ADR-003、ADR-004、ADR-011、ADR-013、ADR-014）

| # | 議題 | 裁定 | 本規格對應 |
|---|---|---|---|
| 1 | 試用版橫幅「請使用測試帳號或假資料」 | 保留，直到正式隱私驗收通過才移除 | §2.1、`common.banner.*` |
| 2 | 瀏覽器「停止共用」（track ended） | 網頁版視為 `user_stop`：受測者端顯示「已停止分享」，管理者端顯示正常結束。桌面版 OS 權限撤回仍屬重大故障。 | S6 `sender.stopped.lead.browser`、管理者 `ended` |
| 3 | 管理者中途離開（`peer-left`） | 受測者端立即結束分享，不等待、不重連；再分享要重新自檢並產生新連結 | S6 `sender.stopped.lead.peerLeft` |
| 4 | 房間規則 | 一個測試只給一位受測者和一個觀看分頁，每次測試都產生新連結。v1 沒有重新整理恢復：測試結束前重新整理或關閉主持人頁，就要重新建立測試和連結（恢復和另一個分頁的處理在 v1.1；B2，PM 2026-12-17） | `host.invite.note`、`host.leaveNote`、`viewer.live.leaveNote` |
| 5 | 放行狀態門檻（暫定） | normal p95 ≤ 1300 ms；slow > 1300 ms；critical > 1500 ms 或連續拒絕 ≥ 10 幀（2026-12-19 起，原本 1000／1300，ADR-005 補充 D）；暫停（busy，2026-12-19）：期限拒絕連續 30 個時槽（約擷取後 2.5 秒）；終止：非期限類的連續拒絕 30 幀、fatal、worker 15 秒沒有回應 | S5 放行狀態表 |
| 6 | 文案格式 | 設計師提供 `apps/web/src/copy/zh-TW.json`、`en.json` | §5 |
| 7 | 螢幕規格（ADR-004） | 以「分析時字形不小於 1080p、100% 基準」判定（`s × dpr ≥ 1.0`），不寫死解析度；Retina Mac、4K 200% 支援；2560×1440 100%、4K 150%、多螢幕擋下；一律不做降解析度。補充 A：頁面縮放必須是 100%（±3%），無法可靠判斷也擋下；分享中縮放或 dpr 改變就重新判定，不符合即終止。執行期最低字高檢查列為待驗證。 | S3 結果處理、S5 縮放監測、`sender.select.error.pageZoom.*`、`.display.*`、`.multiDisplay.*`、`sender.terminated.*.displayChanged` |
| 8 | 畫面更新延遲（ADR-011 §3） | 捲動或換頁時沒有影格放行，不送凍結或黑畫面；管理者端依心跳的 `lastReleaseAgeMs` 標示延遲，不能讓舊畫面看起來像即時畫面。設計：> 1500 ms 立即進入，≤ 1000 ms 且至少顯示 2 秒才離開，> 5 秒在影片下方加說明 | §4 stale、`viewer.stale.*` |
| 9 | OCR 引擎與首幀寬限（ADR-013 §2、§4；ADR-011 補充 A） | 沒有 WebGPU 就在 S2 擋下，不宣稱 Windows、Intel 內顯、Safari 支援；首幀只在 S4 給最多 15 秒寬限，管理者端顯示「準備中」，逾時以「處理速度不足」結束，`terminate.reason = performance_insufficient`（contracts v0.9；送出過任何一幀就一律 `privacy_failure`） | S2 第 2 項、`sender.selfcheck.gpu.fail.*`、S4 首幀寬限、`sender.preparing.warmup.running`、`sender.terminated.*.firstFrameTimeout`、`viewer.preparing.*`、`viewer.terminated.performance.*` |
| 10 | 分領域上線與主持人端（ADR-014 §13；PM 2026-12-16） | 選單只列產業類型，目前只有「校務與教育行政（後台）」支援；z2、z3 是版面類型，放在 H2 說明；沒有 LOGO 判定的來源都不算支援。不支援就擋下，不提供繞過（是否開放由使用者決定）。主持人建立工作階段；連結只放工作階段 ID、產品類型代碼和檢查標記，標記只是 UX 關卡，遮蔽不看它。不確定框只在 H2 標示，正式測試時遮不遮等使用者裁定 | §4A、`host.*`、`sender.entry.*` |

仍待實測：支援的瀏覽器清單。受測者端：Chrome 已實測頁面縮放偵測（`docs/architecture/web-zoom-findings.md`），Edge 預期相同但未實測；Firefox、Safari 在 S2 以 `sender.selfcheck.browser.fail.unverified` 擋下，實測通過後再放行並移除這則文案的適用範圍。管理者端暫定 Chrome／Edge／Safari／Firefox，以前端實測為準。

---

## 10. Class／屬性索引（與前端的約定）

前端已同意（2026-12-13）：JS 只切換 `hidden`、`data-state`、`data-tone`、`aria-current`、`aria-busy` 和 `--value`，不另外加狀態 class。前端自己的 CSS 不放在 `src/styles/`。

| 區塊 | class | 狀態屬性 |
|---|---|---|
| 頁面 | `.page`、`.page--sender`、`.page--viewer`、`.page--host` | `html[data-theme]`（選用） |
| 頁首 | `.masthead`（包住 `.topbar` 和 `.banner`，§2.1）、`.topbar`、`.topbar__brand`、`.topbar__badge` | |
| 橫幅 | `.banner` | `data-tone` |
| 畫面 | `.screen`、`.screen--wide`、`.screen__header`、`.screen__title`、`.screen__lead`、`.screen__body`、`.screen__actions` | `hidden`、`data-screen`（只用來辨識，CSS 不依賴） |
| 文字 | `.en`、`.en--inline`、`.muted`、`.fine-print` | |
| 排版工具 | `.stack`（`--stack-gap`）、`.cluster`（`--cluster-gap`）、`.visually-hidden`、`.icon`、`.spinner` | |
| 卡片 | `.card`、`.card--emphasis`、`.card__title` | |
| 按鈕 | `.btn`、`.btn--primary`、`.btn--secondary`、`.btn--stop`、`.btn--block`、`.btn--stack` | `disabled`、`aria-disabled`、`aria-busy` |
| 提示 | `.alert`、`.alert__title`、`.alert__body` | `data-tone` |
| 狀態膠囊 | `.status`、`.status--hero`、`.status__dot` | `data-tone`、`data-live="true"` |
| 步驟 | `.steps`（實作放在 `main > .steps`，§2.2）、`.steps__item` | `hidden`、`aria-current="step"`、`data-state="done"` |
| 自檢 | `.checklist`、`.checklist__item`、`.checklist__label`、`.checklist__detail`、`.checklist__status`（visually-hidden，S2） | `data-state="pending|running|pass|fail"`；`.checklist__item[data-state="fail"][data-tone="warning"]`（S2 第 4 項「電腦較忙」）；`.checklist__label[aria-hidden]` |
| 承諾 | `.promise`、`.promise__item`、`.promise__icon`、`.promise__title`、`.promise__text` | `data-tone`（加在 icon 上） |
| 表單 | `.field`、`.field__label`、`.input`、`.consent`、`.copyfield`、`.copyfield__input`、`.copyfield__btn` | |
| HUD | `.hud`、`.hud__row`、`.hud__label`、`.hud__value`、`.meter` | `data-tone`、`style="--value:0–1"` |
| 示意圖 | `.boundary`、`.boundary__zone`、`.boundary__label`、`.boundary__note`、`.boundary__screen`、`.boundary__line`、`.boundary__arrow`、`.boundary__caption`、`.skeleton`、`.mask-chip` | `data-zone="local|cloud|viewer"`、`style="--w:0–1"` |
| 主持人端 | `.choice-group`、`.choice-group__title`、`.choice`、`.choice__title`、`.choice__desc`、`.review`、`.thumbs`、`.thumb`、`.thumb__img`、`.thumb__label`、`.thumb__state`、`.snapshot`、`.snapshot__img`、`.snapshot__box`、`.snapshot__tag`、`.legend`、`.legend__item`、`.legend__swatch`、`.finding`、`.finding__tag`、`.finding__crop`、`.finding__body` | `.thumb[data-state="unseen|ok|flagged"]`、`.thumb[aria-current="true"]`、`.snapshot__box[data-kind="text|uncertain|leak"]`、`style="--x;--y;--w;--h"`（0–1）、`.legend__swatch[data-kind="mask|uncertain|leak"]` |
| 觀看 | `.viewer`、`.viewer__meta`、`.stage-bar`、`.stage`、`.stage__video`、`.stage__badge`（在 `.stage-bar` 裡）、`.stage__overlay`、`.stage__overlay-title`、`.stage__stale`（在 `.stage` 下方）、`.stage__stale-title`、`.stage__stale-body`、`.result`、`.result__row` | `.stage[data-state="waiting|live|stale|ended|terminated|lost"]`、`.stage__stale[hidden]` |

`data-tone` 的值：`neutral`、`info`、`success`、`warning`、`danger`、`local`。

HTML 範例請看 `docs/design/preview.html`。
