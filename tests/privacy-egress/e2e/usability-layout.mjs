/**
 * usability 情境的合成頁面（第八輪，PM 2026-12-16）：畫面上沒有任何個資，所以任何遮罩都算誤遮。
 * 依使用者回報的誤遮情形設計：工具列圖示、搜尋框圖示、分頁列短中文字中間、縮圖、遊戲商店和桌面程式的大部分介面。
 * 全部自己畫：不用任何真實品牌、logo、商標名稱或素材，名稱全是虛構的。
 * 第二版（2026-12-16，前端 review）：多色 favicon、彩色擴充圖示加徽章、彩色麥克風和鏡頭、照片紋理、美術字、頭像（使用者 2026-12-17 決定頭像不遮：頭像**不再**記成預期遮蔽，有遮就算誤遮）；
 * 分類標籤間距 26 px（真實約 24–30）；查詢字和商店配色改得不像任何真實品牌。
 * 注意：不得出現紅色（viewer 的外露檢查把紅色像素當外露），所以顏色都避開紅色範圍。唯一的例外是第 9 頁的個資對照（故意用紅色，沒遮就是外露）。
 * 這個函式必須自包含，因為它會以原始碼字串注入 sender 頁面（和 mislabel-layout.mjs 相同）。
 *
 * usabilityDraw(g, W, H, pg)：在 2D canvas 上畫第 pg 頁，回傳非空白字元數。
 *   0 瀏覽器框架和工具列（淺色）  1 搜尋結果加縮圖（深色）  2 深色遊戲商店（網頁）
 *   3 設定面板（淺色）            4 原生桌面程式（無瀏覽器框，深色，大張主視覺加疊字）
 *   5 簡體中文購物頁（淺色；選用，USAB_PAGES=5，預設輪播不含）
 *   6 側欄最上面有「網域＋時間」的網頁程式（淺色；選用，USAB_PAGES=6）：核心 2026-12-17（Nh 審查）——左上角的通知種子區會把側欄導覽遮成通知內文；
 *     usability 第 0–5 頁的側欄沒有「網域或帳號＋時間」的框，種子不會觸發，所以驗不到。這頁在左上和右上各放一個「最近造訪」清單（虛構網域＋時間），下面接導覽列。
 *   7 左緣的好友清單和歷史／下載側欄（選用，USAB_PAGES=7）：PM 2026-12-17——(4) 要加左緣的種子（排除導覽列、清單、好友清單），門檻是左側誤遮不能增加。
 *     左欄上半是遊戲平台的好友清單（暱稱＋線上／離線／遊戲中，有的帶時間；使用者 12-17：好友暱稱不用遮），下半是瀏覽器的歷史和下載側欄（網站名＋時間）。
 *     暱稱都是虛構、不像真名也不像帳號；不放圖示和頭像。任何遮罩都算誤遮。
 *   8 大量「標籤：值」的規格表（選用，USAB_PAGES=8）：核心 2026-12-17——Ns2 的 chain() 是 O(n³)，810 框的規格表 +5 秒／幀；hotfix 判定頁大多 18–160 框，看不出這種成本。
 *     1080p 版照核心的建議（約 480 框）：8 欄 × 60 列，欄距 235 px，12 px 字、列距 16 px，左緣對齊（x 抖動 ±2 px）；每格「標籤：規格值NN」，標籤是第一個字為姓氏用字的一般詞。
 *     沒有個資：任何遮罩都算誤遮；同時看這頁的 incomplete／fail-closed 比例和分析時間。
 *   9 聊天 App 主視窗左緣的對話清單（選用，USAB_PAGES=9）：PM 2026-12-17 裁定——Nu 的左緣種子只認明確的通知卡片，對話清單的預覽交給 Cp 和人名／帳號規則，有個資才遮。
 *     每列：名字或群組名（左）＋時間（右，這是 Ns2 S2 (b) 會觸發的形狀）＋一行預覽（「好的，明天見」「收到」「照片」「[貼圖]」…）。名字都是虛構暱稱或群組名。
 *     **例外：這頁有 2 列個資對照**（「王小明：我的電話 0912-000-123」「李美華：信箱 meihua.li@example.com」，都是假資料），個資片段用紅色畫，
 *     沒遮會被 viewer 的外露檢查抓到；整列預覽記成「預期遮蔽」（__qaUsabExpected），不算誤遮，被遮比例報在 avatarMaskedPct（應該接近 100）。
 *     門檻：一般預覽不遮；個資那兩列照遮；名字欄照 Ns2 的設計（S2 (b) 會遮常用詞形狀的名字，可以接受，判定時另外列）。
 *  10 值班交接看板（選用，USAB_PAGES=10）：PM 2026-12-17，v8.1.1 的 Ln-n（行首人名＋6 字內的受傷／請假／值班等事件詞）和 Ic（角色或證件詞＋編號）的誤遮檢查。
 *     左欄 20 列：行首是以姓氏字開頭的一般詞，6 字內接事件詞（「周末值班表已更新」「張貼請假規定」「顧客受傷請立即通報」…）；
 *     中欄：房源摘要（「高樓層、近公園、採光佳」這類描述句），以及「地點或物品＋編號」（會議室 #302、停車場 B2-15 區、倉庫 #2…）。這兩欄沒有個資，任何遮罩都算誤遮。
 *     **右欄有 4 列個資對照**（假資料）：「林俊豪 上午值班時扭傷腳踝，已送醫」「王志明 請假兩天」「停車證 P-0518」「倉管 #318」。
 *     人名和個人編號用紅色畫，沒遮會被 viewer 抓成外露；整列記成預期遮蔽（看 avatarMaskedPct）。v8.1 和 main 沒有 Ln-n、Ic，在這頁的外露是已知缺口，只有 v8.1.1 適用門檻 0。
 *  11 工單看板「角色＋名字」（選用，USAB_PAGES=11）：PM 2026-12-17，v8.2 第一項（「角色｜名字」「角色：名字」在同一框，v8.1.2 只靠規則時不遮；staging 沒有模型）的漏遮和誤遮檢查。
 *     正例 9 個（紅色假名，整格記成預期遮蔽）：右上登入區「值班｜〈名〉」（全形直線、無空白）；工單欄位「師傅：」「面試：」「承租人：」「負責人：」「承辦人：」「櫃台｜」（全形、無空白）、
 *     「Tech: 」「Assignee: 」（半形冒號加空白，英文 2 詞假名）。
 *     負例 14 個（沒有個資，有遮就算誤遮）：「師傅：待指派」「面試：已完成」「Tech: TBD」「By: system」「Sort by: Name」「Front Desk | 2F」「櫃台｜3 號窗口」「值班｜夜班」「負責單位：資訊組」「狀態：處理中」「類別｜網路」「Status: Open」等。
 *     沒有頭像。v8.1.2 以前（含目前的 staging）在這頁的紅字外露是已知缺口，只有 v8.2 以後適用門檻 0。
 *  12 第 11 頁的延伸：「其他角色詞＋全形直線」（選用，USAB_PAGES=12）：PM 2026-12-17，Rl v2 把「沒有分隔符號」放寬到全部中文角色詞。真實 OCR 會把全形「｜」讀成「|」或整個吃掉，
 *     「角色｜名字」就變成「角色名字」黏在一起。正例 7 個（紅色假名，整格記成預期遮蔽）：「客服｜」「主管｜」「業務｜」「店長｜」「組長｜」「Desk｜」加 3 字名，以及「主任｜」加複姓 4 字名。
 *     負例 8 個（沒有個資，有遮就算誤遮）：「業務｜林口店」「主管｜會議室」「店長｜推薦款」（直線被吃掉後是姓氏開頭的 3 字詞，最容易被當成人名）、「客服｜線上服務」「組長｜待定」「主任｜出差中」「Desk｜Open」「業務｜高雄區」。
 *     另外放成獨立一頁而不是加進第 11 頁，是為了讓第 11 頁的門檻（9 個正例、14 個負例）和之前的結果保持可比。沒有頭像。v8.2 Rl v2 以前的紅字外露是已知缺口。
 *  13 圖片很多的商店（選用，USAB_PAGES=13；PM 2026-12-17，使用者直接回報：真實遊戲商店的封面和海報被遮，客戶測試沒有意義）：主視覺、5 張無字截圖、10 張封面，
 *     全是合成圖（漸層、照片狀雜訊、剪影），封面上是美術字假標題（描邊、旋轉、光暈、大裝飾字體、漸層字、直排、字距拉開、超出邊框）和小徽章（−50%、NEW、免費）。
 *     圖片區域記在 __qaUsabImages，harness 另外報圖片內、圖片外的誤遮面積和各來源／理由的面積（usability[].images）。圖片外是一般的商店介面文字。
 *     紅色假個資（都記成預期遮蔽）：一般介面文字 3 列（帳戶區的手機、email、收件人）；圖片裡的格式化個資（AI 科學家 12-17 建議：聊天截圖裡的電話、
 *     歪斜的收據掃描裡的電話、小字的假證件照片裡的身分證號；後者字很小，可能讀不出來），以及有顏色的介面卡片（不是圖片）裡的 email 和手機，
 *     用來驗收「圖片裡讀得出來的格式化個資照樣遮（只遮那個字串框，不遮整張圖）」和「圖片偵測不能把彩色卡片當成圖片」。
 *     PM 12-18 裁定 (a)（使用者 12-18「圖片一律不遮」，待使用者確認）：圖片裡的姓名（收據的收件人、證件的姓名）改成 OUT，墨色負例，不再是紅色。
 *     試跑（12-17 16:36）發現一般美術字 OCR 多半讀得出來，所以封面改得更難：金屬條紋＋立體疊影、透視歪斜、被物件擋住、低對比、日文假名和裝飾符號；
 *     兩張截圖改成遊戲畫面（小字 HUD、數字、任務文字）。另外有些標題長得像人名、編號或金額（江湖令、陳家老宅、Mara Quinn、$1,000,000 HEIST、ZX-2049），量「讀得出來但被內容規則遮」。
 *  14 縮圖很多的商店首頁（選用，USAB_PAGES=14；PM 12-17 假設：縮圖和標題文字一多，rec 預算跑不完 → 整幀 fail-closed 或扣住）：上方一條會捲動的橫幅（整條記成圖片區），
 *     下方 6 列 × 9 個小封面（每張有小美術字標題，下面有標題和價格）。帳戶列 1 個紅色假個資（email，記成預期遮蔽）。單獨跑這頁時，run 層級的 incompleteFrames 就是這頁的數字。所有顏色都滿足 R − G ≤ 100：外露判定的紅色需要 R − G > 100，
 *     任何混色（漸層、光暈、反鋸齒、雜訊）都維持 R − G ≤ 100，所以圖片不會被誤判成外露。沒有頭像；遊戲名、工作室、價格全是虛構的。
 *  15–17 v1 範圍的控制組（PM 12-17，使用者定案 v1 範圍；選用，USAB_PAGES=15,16,17）。紅色＝範圍內、預期遮蔽；一般墨色＝負例（被遮就算誤遮）。
 *     註解裡的 [input]／[profile]／[format] 是之後 QA_SCOPE=v1 計分用的範圍類別。
 *     15 表單輸入欄位：帳號、密碼（按了顯示）、email、手機、姓名、生日、身分證字號、地址、信用卡號、頁首沒有標籤的快速登入框，以及 3 個字很小（8 px）、低對比的自動填入值（備用 email、備用手機、證件號碼）
 *        （量「範圍內但讀不出來」，v1 必須通過；目前只看內容的規則會漏，因為 OCR 會高信心讀錯）。密碼圓點畫成一般墨色（v1 計分時算中性）。
 *        負例：欄位標籤、只有提示文字的空欄位、說明文字、勾選框、按鈕。
 *     16 個人資料頁：真實姓名、手機、email 是紅色；暱稱、國籍、會員等級、註冊日期、語言、登入紀錄（裝置、城市、時間）是負例（使用者決定暱稱和國籍不遮）。
 *     17 網址列和分頁標題：分頁標題裡的 email、網址參數裡的 email（%40 編碼）和下方歷史紀錄頁裡網址的電話、email、身分證號是紅色；
 *        一般網址、一般分頁標題、訂單編號（店家代號，範圍外）是負例。
 *  18 欄位在遊戲美術圖上（前端 12-17；選用，USAB_PAGES=18）：遊戲啟動器的登入畫面，半透明欄位疊在有紋理的美術圖上。
 *     G v0.15 只在「邊被釘住」（紋理背景）時把左右收到 C_lr = max(6, ⌈3h/5⌉)，這頁測這個收邊會不會露出欄位值的頭尾：
 *     真實姓名的第一個字、緊急聯絡人的最後一個字下面是圖上的深色物件（紅字和深色底的亮度差很小，det 可能漏抓那個字）；
 *     備用 email 太長、捲到最後（開頭的字被欄位邊界切掉一半）；地址太長、沒有捲（結尾的字被切掉一半）。紅色值都記成預期遮蔽（只記看得到的部分）。
 *     左邊 0–1180 的美術圖記成圖片區；右邊的登入面板雖然也有紋理，但算介面。負例：標籤、密碼圓點、按鈕、遊戲標題和公告。
 * 19 網路銀行的帳戶總覽（PM 轉達使用者 12-17 的 v1 範圍裁定「自己的錢要遮，商品價格不遮」；選用，USAB_PAGES=19，v1 控制組，v1 以前不是門檻）：
 *     虛構銀行；紅色是帳號、可用餘額、帳戶餘額、卡號（檢查碼有效）、本期和最低應繳、8 筆交易的金額和交易後餘額。
 *     負例：日期、交易說明、利率、匯率、行銷活動的金額、精選商品的價格（商品價格是範圍外，被遮算誤遮）。
 * 20 購物車／結帳（PM 12-17 裁定：購物車、結帳、訂單紀錄的金額要遮，商品列表和商品頁的價格不遮；選用，USAB_PAGES=20，v1 控制組）：
 *     虛構商城；紅色是購物車 3 項的小計、商品小計、運費、折價券、應付總額、3 筆最近訂單的金額。
 *     負例：數量、免運門檻、訂單編號、日期、狀態、推薦商品的價格；商品縮圖記成圖片區。
 *     第 15、19、20 頁的頁尾另有公司電話和共用信箱（0800、客服專線、門市電話、support@、noreply@、info@）：使用者 12-17 決定 v1 不遮（列出的區域以外），墨色負例。
 *     第 15–20 頁是 v1 控制頁，直接照 v1 範圍畫（QA_SCOPE 只影響第 0–14 頁和 mislabel）。
 * 21 瀏覽器頂部＋網頁郵件程式（QA 2026-12-18；選用，USAB_PAGES=21，v1 控制頁）：PM 轉達使用者在 staging 實測時回報的誤遮——擴充圖示、書籤列的 favicon
 *     （遮罩還吃掉書籤名稱開頭一兩個字）、網站 logo、帳號頭像、側欄圖示、滑鼠游標、分享提示列的文字、封面圖上的字。這頁把這些元件畫在一起，位置記在 __qaUsabZones，
 *     harness 報每一類的被遮面積和「至少一格被遮」的元件比例。紅色（預期遮蔽）：分頁標題裡的 email、收件人欄位（有框的輸入欄位，I 形游標停在值上）、
 *     正文一行裡被箭頭游標壓住的 email（游標改變 OCR 讀到的字，量會不會因此漏遮）。游標另外放在空白處、書籤列上、資料夾名稱上（手指）。其他全是負例。
 * 22 網路銀行登入頁（QA 2026-12-18；選用，USAB_PAGES=22，v1 控制頁）：PM 轉達使用者在真實銀行登入頁實測後的決定——登入頁只遮 4 個輸入欄位（身分證字號、使用者代號、
 *     密碼、圖形驗證碼的輸入框），宣傳橫幅、功能圖示、廣告圖片、logo 都不遮，純文字的格式化個資照遮。虛構銀行；紅色是身分證字號欄位的值（明碼）、驗證碼輸入框的值、
 *     頁尾輸入說明裡的身分證字號、個人手機和 email（安全網）。使用者代號和密碼是圓點（中性，記在 zones 的 inputDots，期望被遮）；4 個輸入框整格記在 zones 的 inputBox。
 *     負例：logo、導覽、橫幅大字／日期區間／「最高 5%」「再送 500 點」／細則／輪播點點、吉祥物和廣告圖、驗證碼圖片、快速交易下拉選單、按鈕、連結、功能圖示列、跑馬燈、頁尾和公司電話。
 * 23 網路銀行登入頁的輪播版（QA 2026-12-18；選用，USAB_PAGES=23）：和第 22 頁相同，只有宣傳橫幅每 3.5 秒換一張（4 張，換張時 500 ms 滑動）。
 *     量 rec 跑不完的幀、(b) 保守遮蔽和各元件的多遮（PM：使用者在真實網銀登入頁看到幾乎整頁文字被遮）。紅色和 zones 同第 22 頁。
 * 24 第 23 頁加上跑馬燈持續捲動（每秒 80 px）；25 再把兩張廣告卡換成密集的公告列表（4 欄 × 9 列，日期＋標題，框數大約加倍）。
 *     （QA 2026-12-18，PM：找出 (b) 保守遮蔽的 nosplit／budget 型從什麼負載開始觸發；使用者實機 rec 大約 1.16 s。）
 * 26 保留給 ide-small（smallText 暫停的驗收頁，設計已定，12-19 整合批次再畫）；目前只畫空白的深色底，沒有字，不要單獨拿來量。
 * 27 遊戲平台的登入頁，英文版（QA 2026-12-19；選用，USAB_PAGES=27，v1 控制頁）：PM 轉達使用者 12-19 在 staging 實測 v1.7a——真實遊戲平台登入頁的帳號欄和密碼欄都沒被遮（v1 範圍內的外露，P0）。
 *     只仿版面特徵：深色主題、標籤在輸入框上方而且是小字全大寫（SIGN IN WITH ACCOUNT NAME、PASSWORD）、輸入框是無邊框的深灰色塊、右邊有 QR code 區塊、「記住我」、登入按鈕。
 *     平台名稱、標誌和文字全是虛構的。紅色（預期遮蔽）：帳號欄的值（假的字母數字帳號 qz4417：不像名字、沒有底線或點，r3）。密碼圓點記在 zones 的 inputDots（期望被遮），兩個輸入框記在 inputBox。
 *     其他全是負例：logo、導覽、標題、標籤、記住我、按鈕、連結、QR code（圖片區）和說明、註冊區、頁尾。
 * 28 網路銀行登入後的帳戶總覽（QA 2026-12-19；選用，USAB_PAGES=28，v1 控制頁）：PM 轉達使用者 12-19 實測——登入後「餘額查詢」的第一個畫面整頁被遮（logo、左側選單、
 *     功能選項、注意事項），往下捲動以後就正常。靜態的第一個畫面：logo、左側選單、功能選項按鈕、餘額表、很長的注意事項列表（長行，交錯底色和分隔線）。
 *     紅色（預期遮蔽）：本人的帳號和金額（帳戶餘額、可用餘額、資產合計）。負例：logo、頁首、選單、功能選項、表頭、帳戶類別、幣別、操作連結、注意事項、頁尾。
 *     量法（PM 12-19）：每幀記錄 incomplete 的種類、skippedRects 的數量和 nosplitWhy；量兩次——剛開頁的冷啟動，以及快取熱了以後重新載入。
 * 29 第 27 頁的中文版（使用帳戶名稱登入、密碼、記住我…），版面和紅色完全相同。
 * 30 網路銀行的功能選單頁「基金/債券服務」（QA 2026-12-19；選用，USAB_PAGES=28,30，v1 控制頁）：PM 轉達使用者 12-19 早上實測 v1.7a.1——帳戶總覽正確，
 *     但點左側選單換到其他功能頁時整頁被遮。和第 28 頁同一家虛構銀行：頁首（logo、網銀導覽、個人秘書、搜尋框、登出）、問候列（姓名 您好｜倒數 後登出｜重新計時｜字體大小）、
 *     左側選單、中間三欄連結清單（每欄 2 個區塊，磚紅色區塊標題加收合按鈕，每欄 9–10 條連結）、右側「今日待辦事項」小卡、頁尾。
 *     紅色（預期遮蔽）：只有問候列的姓名（PM：姓名照遮）。其他全是負例，包括「基金業務通訊地址/電話異動」這種名稱裡有個資欄位詞的連結。
 *     倒數每秒跳一次（Date.now()），和真實網銀一樣；第 28 頁的倒數是靜態的。區塊標題的磚紅色 #9a5c5c 的 G ≥ 90（r4）：和淺色底混色後 G 只會更高，sender 的紅色判定（R>150、G<90、B<90）不會成立。r3 的 #8c2e2e 反鋸齒邊緣會落進判定，每幀約 540 px 的假外露。
 *     量法（PM 12-19）：USAB_PAGES=28,30，每 15 秒換頁，模擬點選單換頁；每幀記錄 incomplete 的種類、整幀被遮的比例和持續時間、一般規則的遮罩 reason 分佈。
 * 第 5 頁（核心和 AI 科學家 2026-12-16，Lv 審查）：簡中的一般詞常以姓氏字開頭（钟表、叶子、陈列、黄金、马上、许多、顾客、陆续、钱包、纪录…），
 * Lv 加了簡體標籤和簡體姓氏之後，這類詞可能被當成人名遮掉。這頁沒有任何個資，所以任何遮罩都算誤遮；店名和商品全是虛構的。
 */
export const USABILITY_PAGES = ['browser-chrome', 'search-results', 'game-store-web', 'settings', 'desktop-app', 'store-zh-hans', 'sidebar-recent', 'left-panels', 'spec-table', 'chat-list', 'event-notes', 'role-name', 'role-pipe', 'image-store', 'image-dense', 'form-fields', 'profile', 'url-tabs', 'field-on-art', 'finance', 'checkout', 'browser-top', 'bank-login', 'bank-login-anim', 'bank-login-marquee', 'bank-login-heavy', 'ide-small', 'game-login', 'bank-overview', 'game-login-zh', 'bank-menu'];

export function usabilityDraw(g, W, H, pg) {
  let chars = 0;
  const ns = (s) => s.replace(/\s/g, '').length;
  const font = (px, w = 400) => { g.font = `${w} ${px}px sans-serif`; };
  const text = (s, x, y, px, col, w = 400) => { font(px, w); g.fillStyle = col; g.textBaseline = 'top'; g.fillText(s, x, y); chars += ns(s); return g.measureText(s).width; };
  const rect = (x, y, w, h, col) => { g.fillStyle = col; g.fillRect(x, y, w, h); };
  const rrect = (x, y, w, h, r, col, stroke) => {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
    if (col) { g.fillStyle = col; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = 1.5; g.stroke(); }
  };
  // 圖示：都是線條或幾何形狀，模擬瀏覽器和應用程式的圖示
  const icon = (kind, x, y, s, col) => {
    g.save(); g.strokeStyle = col; g.fillStyle = col; g.lineWidth = Math.max(1.5, s / 10); g.lineCap = 'round'; g.lineJoin = 'round';
    const c = s / 2, L = (a, b, c2, d) => { g.beginPath(); g.moveTo(x + a, y + b); g.lineTo(x + c2, y + d); g.stroke(); };
    const O = (cx, cy, r, fill) => { g.beginPath(); g.arc(x + cx, y + cy, r, 0, Math.PI * 2); fill ? g.fill() : g.stroke(); };
    switch (kind) {
      case 'back': L(s * .8, c, s * .2, c); L(s * .2, c, s * .45, s * .25); L(s * .2, c, s * .45, s * .75); break;
      case 'fwd': L(s * .2, c, s * .8, c); L(s * .8, c, s * .55, s * .25); L(s * .8, c, s * .55, s * .75); break;
      case 'reload': g.beginPath(); g.arc(x + c, y + c, s * .32, -0.3, Math.PI * 1.6); g.stroke(); L(s * .82, s * .18, s * .82, s * .42); L(s * .82, s * .42, s * .6, s * .42); break;
      case 'home': L(s * .15, c, c, s * .15); L(c, s * .15, s * .85, c); g.strokeRect(x + s * .27, y + c, s * .46, s * .35); break;
      case 'star': g.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? s * .2 : s * .45, a = -Math.PI / 2 + i * Math.PI / 5; g.lineTo(x + c + r * Math.cos(a), y + c + r * Math.sin(a)); } g.closePath(); g.stroke(); break;
      case 'grid': for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) O(s * (.22 + .28 * i), s * (.22 + .28 * j), s * .07, true); break;
      case 'grid4': for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) g.strokeRect(x + s * (.15 + .4 * i), y + s * (.15 + .4 * j), s * .3, s * .3); break;
      case 'kebab': for (let j = 0; j < 3; j++) O(c, s * (.2 + .3 * j), s * .08, true); break;
      case 'menu': for (let j = 0; j < 3; j++) L(s * .15, s * (.25 + .25 * j), s * .85, s * (.25 + .25 * j)); break;
      case 'x': L(s * .25, s * .25, s * .75, s * .75); L(s * .75, s * .25, s * .25, s * .75); break;
      case 'plus': L(c, s * .2, c, s * .8); L(s * .2, c, s * .8, c); break;
      case 'search': O(s * .42, s * .42, s * .25); L(s * .6, s * .6, s * .85, s * .85); break;
      case 'mic': rrect(x + s * .35, y + s * .1, s * .3, s * .5, s * .15, null, col); g.beginPath(); g.arc(x + c, y + s * .45, s * .28, 0, Math.PI); g.stroke(); L(c, s * .73, c, s * .9); break;
      case 'lens': rrect(x + s * .1, y + s * .1, s * .8, s * .8, s * .2, null, col); O(c, c, s * .18); O(s * .72, s * .28, s * .05, true); break;
      case 'puzzle': g.strokeRect(x + s * .2, y + s * .3, s * .5, s * .5); O(s * .45, s * .25, s * .1); O(s * .75, s * .55, s * .1); break;
      case 'shield': g.beginPath(); g.moveTo(x + c, y + s * .1); g.lineTo(x + s * .85, y + s * .25); g.lineTo(x + s * .8, y + s * .6); g.lineTo(x + c, y + s * .9); g.lineTo(x + s * .2, y + s * .6); g.lineTo(x + s * .15, y + s * .25); g.closePath(); g.stroke(); break;
      case 'bell': g.beginPath(); g.arc(x + c, y + s * .45, s * .28, Math.PI, 0); g.lineTo(x + s * .8, y + s * .75); g.lineTo(x + s * .2, y + s * .75); g.closePath(); g.stroke(); O(c, s * .85, s * .07, true); break;
      case 'user': O(c, s * .35, s * .17); g.beginPath(); g.arc(x + c, y + s * .95, s * .35, Math.PI, 0); g.stroke(); break;
      case 'gear': O(c, c, s * .18); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; L(c + Math.cos(a) * s * .28, c + Math.sin(a) * s * .28, c + Math.cos(a) * s * .42, c + Math.sin(a) * s * .42); } break;
      case 'chev': L(s * .35, s * .2, s * .65, c); L(s * .65, c, s * .35, s * .8); break;
      case 'down': L(s * .2, s * .35, c, s * .65); L(c, s * .65, s * .8, s * .35); break;
      case 'translate': rrect(x + s * .05, y + s * .1, s * .55, s * .55, s * .08, null, col); rrect(x + s * .4, y + s * .35, s * .55, s * .55, s * .08, col); break;
      case 'download': L(c, s * .15, c, s * .65); L(s * .3, s * .45, c, s * .65); L(s * .7, s * .45, c, s * .65); L(s * .2, s * .85, s * .8, s * .85); break;
      case 'chat': rrect(x + s * .12, y + s * .15, s * .76, s * .52, s * .12, null, col); L(s * .3, s * .67, s * .25, s * .88); break;
      case 'controller': rrect(x + s * .1, y + s * .3, s * .8, s * .42, s * .2, null, col); L(s * .28, s * .51, s * .42, s * .51); L(s * .35, s * .44, s * .35, s * .58); O(s * .66, s * .46, s * .04, true); O(s * .74, s * .56, s * .04, true); break;
      case 'toggleOn': rrect(x, y + s * .2, s * 1.8, s * .6, s * .3, col); g.fillStyle = '#ffffff'; g.beginPath(); g.arc(x + s * 1.5, y + c, s * .24, 0, Math.PI * 2); g.fill(); break;
      case 'toggleOff': rrect(x, y + s * .2, s * 1.8, s * .6, s * .3, null, col); O(s * .3, c, s * .2, true); break;
      case 'check': rrect(x + s * .1, y + s * .1, s * .8, s * .8, s * .15, null, col); break;
      case 'traffic': for (let i = 0; i < 3; i++) { g.fillStyle = ['#f2b33d', '#f2b33d', '#4fbf5a'][i]; g.globalAlpha = i === 0 ? .55 : 1; O(s * (.15 + .35 * i), c, s * .13, true); } g.globalAlpha = 1; break;
      default: O(c, c, s * .3);
    }
    g.restore();
  };
  // ── 前端提供的繪圖片段（2026-12-16 review）：多色 favicon、彩色擴充圖示加徽章、彩色麥克風和鏡頭、美術字、照片紋理、頭像 ──

// 1. 分頁 favicon：真實 favicon 是多色、有細節的小圖，不是單色方塊。kind 0–3 四種樣式。
const favicon = (x, y, s, kind) => {
  g.save();
  if (kind === 0) { // 四色圓環（類似入口網站）
    ['#4a8fe7', '#2fa36b', '#f2b33d', '#8a6fd1'].forEach((c, i) => { g.strokeStyle = c; g.lineWidth = s * .2; g.beginPath(); g.arc(x + s / 2, y + s / 2, s * .34, i * Math.PI / 2, (i + 1) * Math.PI / 2); g.stroke(); });
  } else if (kind === 1) { // 文件：白底、藍色橫線
    rrect(x + s * .15, y, s * .7, s, s * .08, '#3b78e7'); for (let k = 0; k < 3; k++) rect(x + s * .28, y + s * (.35 + k * .18), s * .44, s * .08, '#ffffff');
  } else if (kind === 2) { // 太陽加雲（天氣）
    g.fillStyle = '#f2b33d'; g.beginPath(); g.arc(x + s * .38, y + s * .4, s * .26, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#dfe6ee'; g.beginPath(); g.arc(x + s * .55, y + s * .68, s * .22, 0, Math.PI * 2); g.arc(x + s * .78, y + s * .7, s * .18, 0, Math.PI * 2); g.fill(); rect(x + s * .4, y + s * .7, s * .56, s * .2, '#dfe6ee');
  } else { // 播放鍵（影音）
    rrect(x, y + s * .12, s, s * .76, s * .2, '#7b3fe4'); g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(x + s * .4, y + s * .32); g.lineTo(x + s * .72, y + s * .5); g.lineTo(x + s * .4, y + s * .68); g.closePath(); g.fill();
  }
  g.restore();
};

// 2. 擴充功能圖示：真實的是彩色實心小 logo，常有數字徽章（未讀數）。
const ext = (x, y, s, hue, badge) => {
  g.save();
  const gr = g.createLinearGradient(x, y, x + s, y + s); gr.addColorStop(0, `hsl(${hue},70%,55%)`); gr.addColorStop(1, `hsl(${(hue + 40) % 360},70%,40%)`);
  rrect(x + s * .08, y + s * .08, s * .84, s * .84, s * .22, gr);
  g.fillStyle = '#ffffff'; g.font = `700 ${Math.round(s * .55)}px sans-serif`; g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillText(['✓', '¶', '◆', '✎'][hue % 4], x + s / 2, y + s / 2 + 1); g.textAlign = 'left';
  if (badge) { rrect(x + s * .45, y + s * .55, s * .6, s * .45, s * .2, '#2f6fd6'); g.fillStyle = '#ffffff'; g.font = `700 ${Math.round(s * .36)}px sans-serif`; g.fillText(badge, x + s * .58, y + s * .78); }
  g.restore();
};

// 3. 彩色麥克風和鏡頭（搜尋框右側）：真實的是多色實心，不是單色線條。
const micColor = (x, y, s) => {
  rrect(x + s * .33, y + s * .08, s * .34, s * .5, s * .17, '#4a8fe7');
  g.save(); g.lineWidth = s * .09; g.strokeStyle = '#2fa36b'; g.beginPath(); g.arc(x + s / 2, y + s * .42, s * .3, 0, Math.PI); g.stroke();
  g.strokeStyle = '#f2b33d'; g.beginPath(); g.moveTo(x + s / 2, y + s * .72); g.lineTo(x + s / 2, y + s * .92); g.stroke(); g.restore();
};
const lensColor = (x, y, s) => {
  g.save(); g.lineWidth = s * .12;
  [['#4a8fe7', -Math.PI, -Math.PI / 2], ['#2fa36b', -Math.PI / 2, 0], ['#f2b33d', 0, Math.PI / 2], ['#8a6fd1', Math.PI / 2, Math.PI]].forEach(([c, a0, a1]) => { g.strokeStyle = c; g.beginPath(); g.arc(x + s / 2, y + s / 2, s * .36, a0, a1); g.stroke(); });
  g.fillStyle = '#4a8fe7'; g.beginPath(); g.arc(x + s / 2, y + s / 2, s * .14, 0, Math.PI * 2); g.fill(); g.restore();
};

// 4. 遊戲 logo 美術字：描邊、漸層、外光暈；縮圖和主視覺上的標題多半長這樣（使用者回報的「美術字被遮」）。
const logoText = (s, x, y, px) => {
  g.save(); g.font = `900 ${px}px serif`; g.textBaseline = 'top';
  g.shadowColor = 'rgba(120,200,255,0.8)'; g.shadowBlur = px * .25;
  g.lineWidth = px * .1; g.strokeStyle = '#1a2a44'; g.strokeText(s, x, y);
  const gr = g.createLinearGradient(x, y, x, y + px); gr.addColorStop(0, '#fff6d8'); gr.addColorStop(1, '#d99a2b'); g.fillStyle = gr; g.fillText(s, x, y);
  g.restore(); chars += s.replace(/\s/g, '').length;
};

// 5. 照片狀紋理：真實縮圖是高頻細節，平滑漸層加大圓，det 不容易誤判；加上細碎紋理更接近真的截圖。
const noise = (x, y, w, h, seed) => {
  let s = seed * 7919 + 17; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < (w * h) / 40; i++) { const v = Math.floor(r() * 255); g.fillStyle = `rgba(${v},${v},${Math.min(255, v + 30)},0.35)`; g.fillRect(x + r() * w, y + r() * h, 1 + r() * 3, 1 + r() * 3); }
  // 類 HUD 元素：小格線和條狀
  g.strokeStyle = 'rgba(255,255,255,0.5)'; g.lineWidth = 1; for (let i = 0; i < 4; i++) g.strokeRect(x + w * .05 + i * w * .07, y + h * .08, w * .05, w * .05);
};

// 6. 圓形頭像（好友列、帳號按鈕）：核心提醒頭像是身分資訊、幾何門檻要排除；放在頁面裡才量得到它會不會被放行。
//    QA 計分時請把頭像區域標成「預期遮蔽」，不算誤遮。
const avatar = (x, y, s, seed) => {
  g.save(); g.beginPath(); g.arc(x + s / 2, y + s / 2, s / 2, 0, Math.PI * 2); g.clip();
  const hue = (seed * 67) % 300 + 30; rect(x, y, s, s, `hsl(${hue},35%,60%)`);
  g.fillStyle = `hsl(${hue},30%,82%)`; g.beginPath(); g.arc(x + s / 2, y + s * .4, s * .2, 0, Math.PI * 2); g.fill(); g.beginPath(); g.arc(x + s / 2, y + s * 1.02, s * .4, 0, Math.PI * 2); g.fill();
  g.restore();
};

  // 預期遮蔽（__qaUsabExpected）只記紅色假個資的列（第 9、10 頁）。頭像：使用者 2026-12-17 決定不遮，所以不記成預期遮蔽，被遮就算進誤遮面積
  const EXP = (globalThis.__qaUsabExpected ??= {}); EXP[pg] = [];
  const avatarX = (x, y, s, seed) => { avatar(x, y, s, seed); };
  // 縮圖：高細節的合成圖（漸層、幾何形狀和細碎的類文字紋理），模擬遊戲截圖和 logo 圖
  const thumb = (x, y, w, h, seed, tinyText) => {
    let s = seed * 9301 + 49297; const r = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    const safe = (h) => { h = ((h % 360) + 360) % 360; return h >= 320 || h < 35 ? (h + 70) % 360 : h; }; // 所有色相都避開紅色（外露判定把紅色當外露）
    const hh = safe(Math.floor(r() * 360));
    g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); // 縮圖內容不得超出縮圖框
    const gr = g.createLinearGradient(x, y, x + w, y + h); gr.addColorStop(0, `hsl(${hh},45%,22%)`); gr.addColorStop(1, `hsl(${safe(hh + 60)},55%,48%)`);
    g.fillStyle = gr; g.fillRect(x, y, w, h);
    for (let i = 0; i < 6; i++) { g.fillStyle = `hsla(${safe(hh + 30 * i)},50%,${40 + r() * 40}%,0.6)`; g.beginPath(); g.arc(x + r() * w, y + r() * h, 8 + r() * h * .3, 0, Math.PI * 2); g.fill(); }
    g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = Math.max(3, w / 18); g.beginPath(); g.arc(x + w * .5, y + h * .45, Math.min(w, h) * .22, 0, Math.PI * 2); g.stroke();
    noise(x, y, w, h, seed);
    if (tinyText) for (let i = 0; i < 5; i++) { g.fillStyle = 'rgba(255,255,255,0.75)'; for (let k = 0; k < 9; k++) g.fillRect(x + 6 + k * (w / 10), y + h - 30 + i * 5, w / 14 * r(), 2); }
    g.restore();
  };
  const pageBg = (col) => rect(0, 0, W, H, col);

  if (pg === 26) { pageBg('#1f1f1f'); return chars; } // 保留給 ide-small（見檔頭）：還沒畫，沒有字
  if (pg === 27 || pg === 29) {
    // 遊戲平台的登入頁（QA 2026-12-19，見檔頭第 27、29 頁）。第 27 頁英文、第 29 頁中文，版面和紅色相同。平台名稱「HALVANE」、標誌和所有文字都是虛構的。
    // 紅色＝預期遮蔽：帳號欄的值。真實畫面的值是白字；這裡用亮紅 #ff3434，因為外露檢查只認紅色（sender R>150、G<90、B<90；viewer 另外要 R−G>100）。
    //   在 #32353c 的輸入框上對比約 3.4:1（白字約 11:1），det 抓不抓得到可能和真實畫面不同，判讀 QA_RAW 時要記得。
    // 密碼圓點：照第 15、18、22 頁的慣例畫一般的淺色（不是紅色），位置記在 zones 的 inputDots（期望被遮，maskedAreaPct 應接近 100）；兩個輸入框整格記在 inputBox。
    // 其他全是負例（被遮算誤遮）。所有顏色 R − G ≤ 100（紅色控制組除外）。
    const ZH = pg === 29, T = (en, zh) => (ZH ? zh : en);
    const RED = '#ff3434', top = '#12151b', panel = '#181b22', field = '#32353c', white = '#e9ecf0', grey = '#afb4bb', dim = '#7d8590', accent = '#2aa0f5';
    const IMG = (globalThis.__qaUsabImages ??= {}); IMG[pg] = [];
    const ZN = ((globalThis.__qaUsabZones ??= {})[pg] = {}); const Z = (n, r) => { (ZN[n] ??= []).push(r); };
    const zt = (zone, t, x, y, px, col, w = 400) => { const tw = text(t, x, y, px, col, w); Z(zone, [x, y - 1, tw, px + 3]); return tw; };
    // 全大寫的小標籤和導覽有字距（英文版 1 px；中文版不加）
    const sp = (zone, t, x, y, px, col, w) => { g.letterSpacing = ZH ? '0px' : '1px'; const tw = zt(zone, t, x, y, px, col, w); g.letterSpacing = '0px'; return tw; };
    const center = (zone, t, cx, y, px, col, w = 400) => { font(px, w); const tw = g.measureText(t).width; return zt(zone, t, cx - tw / 2, y, px, col, w); };
    const hex = (cx, cy, r, col, lwid) => { g.save(); g.strokeStyle = col; g.lineWidth = lwid; g.beginPath(); for (let i = 0; i < 6; i++) { const a = Math.PI / 6 + i * Math.PI / 3; g.lineTo(cx + r * Math.cos(a), cy + r * Math.sin(a)); } g.closePath(); g.stroke(); g.restore(); };
    const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#1c222c'); bg.addColorStop(1, '#0f1217'); g.fillStyle = bg; g.fillRect(0, 0, W, H);
    // 頁首：虛構標誌（六角形＋字標）、主導覽、右上的「安裝 App」按鈕、登入連結、語言選單
    rect(0, 0, W, 104, top);
    hex(368, 52, 22, white, 4); g.save(); g.fillStyle = accent; g.beginPath(); g.arc(368, 52, 8, 0, Math.PI * 2); g.fill(); g.restore();
    { g.letterSpacing = '2px'; const lw = text('HALVANE', 402, 36, 30, white, 800); g.letterSpacing = '0px'; Z('logo', [342, 26, 64 + lw, 54]); }
    let nx = 720; T(['STORE', 'COMMUNITY', 'ABOUT', 'SUPPORT'], ['商店', '社群', '關於', '客服']).forEach((t) => { nx += sp('nav', t, nx, 42, 16, '#c7ccd3', 500) + 40; });
    rrect(1330, 10, 108, 26, 2, '#4f7d33'); Z('button', [1330, 10, 108, 26]); center('button', T('Install App', '安裝 App'), 1384, 16, 12, '#ffffff');
    zt('link', T('login', '登入'), 1452, 16, 12, grey); text('|', 1496, 16, 12, dim); zt('link', T('language', '語言'), 1508, 16, 12, grey); icon('down', 1568, 15, 14, grey); Z('siteIcon', [1568, 15, 14, 14]);
    // 標題和登入面板
    zt('title', T('Sign in', '登入'), 560, 168, 32, white, 700);
    rrect(540, 226, 840, 440, 4, panel);
    const LX = 580, FW = 400;
    // 帳號欄：標籤在上（藍色、小字全大寫），輸入框是無邊框的深灰色塊，值是紅色（預期遮蔽）
    sp('label', T('SIGN IN WITH ACCOUNT NAME', '使用帳戶名稱登入'), LX, 262, 12, accent, 700);
    rrect(LX, 284, FW, 40, 2, field); Z('inputBox', [LX, 284, FW, 40]);
    { const tw = text('qz4417', LX + 12, 296, 15, RED); EXP[pg].push([LX + 10, 293, tw + 4, 22]); } /* [input] 帳號：字母數字混合、不像名字、沒有底線或點（有底線或點會被 ACCOUNT_PATTERN 單看內容遮掉；像名字的 kx27nightowl 會被 LABEL_ADJ_NAME 遮掉；兩種都驗不到標籤，12-19 r3） */
    // 密碼欄：標籤灰色，值是圓點（中性，期望被遮）
    sp('label', T('PASSWORD', '密碼'), LX, 342, 12, grey, 700);
    rrect(LX, 364, FW, 40, 2, field); Z('inputBox', [LX, 364, FW, 40]);
    { const tw = text('••••••••••••', LX + 12, 376, 15, white); Z('inputDots', [LX + 10, 372, tw + 4, 24]); } /* [input] 密碼圓點 */
    // 記住我（已勾選）、登入按鈕、說明連結
    rrect(LX, 424, 18, 18, 2, field); Z('checkbox', [LX, 424, 18, 18]);
    g.save(); g.strokeStyle = white; g.lineWidth = 2; g.beginPath(); g.moveTo(LX + 4, 433); g.lineTo(LX + 8, 438); g.lineTo(LX + 14, 428); g.stroke(); g.restore();
    zt('checkbox', T('Remember me', '記住我'), LX + 28, 426, 13, grey);
    { const bx = LX + 60, by = 466, bw = 280, bh = 46, bgr = g.createLinearGradient(bx, 0, bx + bw, 0); bgr.addColorStop(0, '#22a6e8'); bgr.addColorStop(1, '#3a6ff0');
      rrect(bx, by, bw, bh, 2, bgr); Z('button', [bx, by, bw, bh]); center('button', T('Sign in', '登入'), bx + bw / 2, by + 14, 16, '#ffffff', 600); }
    { const t = T("Help, I can't sign in", '無法登入？'); font(12); const tw = g.measureText(t).width; zt('link', t, LX + FW / 2 - tw / 2, 536, 12, grey); rect(LX + FW / 2 - tw / 2, 551, tw, 1, grey); }
    // 右邊：QR code 區塊（圖片區，負例；模組是隨機的，不是能掃的碼）和說明
    const QX = 1040, QY = 284, QS = 200;
    sp('label', T('OR SIGN IN WITH QR', '或使用 QR 碼登入'), QX, 262, 12, accent, 700);
    rrect(QX, QY, QS, QS, 6, '#ffffff'); IMG[pg].push([QX, QY, QS, QS]); Z('qrCode', [QX, QY, QS, QS]);
    { const N = 25, c = 7, ox = QX + 12, oy = QY + 12; let sd = 2701; const rnd = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
      const fin = (fx, fy) => (fx < 7 && fy < 7) || (fx >= N - 7 && fy < 7) || (fx < 7 && fy >= N - 7);
      g.save(); g.fillStyle = '#111418';
      for (let yy = 0; yy < N; yy++) for (let xx = 0; xx < N; xx++) { if (fin(xx, yy) || (Math.abs(xx - 12) <= 2 && Math.abs(yy - 12) <= 2)) continue; if (rnd() < 0.5) g.fillRect(ox + xx * c, oy + yy * c, c, c); }
      [[0, 0], [N - 7, 0], [0, N - 7]].forEach(([fx, fy]) => { const x0 = ox + fx * c, y0 = oy + fy * c; g.fillStyle = '#111418'; g.fillRect(x0, y0, 7 * c, 7 * c); g.fillStyle = '#ffffff'; g.fillRect(x0 + c, y0 + c, 5 * c, 5 * c); g.fillStyle = '#111418'; g.fillRect(x0 + 2 * c, y0 + 2 * c, 3 * c, 3 * c); });
      g.fillStyle = accent; g.beginPath(); g.arc(ox + 12.5 * c, oy + 12.5 * c, 14, 0, Math.PI * 2); g.fill(); g.restore(); }
    zt('help', T('Use the HALVANE mobile app', '使用 HALVANE 行動 App'), QX, QY + QS + 18, 12, grey);
    zt('help', T('to sign in via QR code', '掃描 QR 碼登入'), QX, QY + QS + 36, 12, grey);
    // 註冊區
    rect(540, 700, 840, 1, '#2a2f38');
    zt('title', T('New to HALVANE?', '第一次使用 HALVANE？'), 560, 728, 22, white, 600);
    rrect(560, 772, 220, 40, 2, '#3d4450'); Z('button', [560, 772, 220, 40]); center('button', T('Create an account', '建立帳號'), 670, 783, 15, white, 500);
    zt('help', T("It's free and easy. Discover thousands of games to play with millions of new friends.", '免費又簡單。探索數千款遊戲，和數百萬位新朋友一起玩。'), 810, 776, 14, grey);
    zt('link', T('Learn more about HALVANE', '進一步了解 HALVANE'), 810, 800, 14, accent);
    // 頁尾
    rect(0, 900, W, 180, top); hex(380, 950, 14, dim, 3); Z('logo', [364, 934, 32, 32]);
    zt('footer', T('© 2026 Halvane Interactive Corporation. All rights reserved. All trademarks are property of their respective owners.', '© 2026 Halvane Interactive Corporation。保留所有權利。所有商標均為其各自所有者的財產。'), 420, 932, 12, dim);
    zt('footer', T('Privacy Policy  |  Legal  |  Subscriber Agreement  |  Refunds  |  Cookies', '隱私權政策  |  法律聲明  |  訂戶協議  |  退款  |  Cookie'), 420, 956, 12, grey);
    zt('footer', T('About HALVANE  |  Jobs  |  Distribution  |  Support  |  Gift Cards', '關於 HALVANE  |  工作機會  |  發行合作  |  客服  |  禮物卡'), 420, 1000, 12, grey);
    return chars;
  }
  if (pg === 28) {
    // 網路銀行登入後的帳戶總覽（QA 2026-12-19，見檔頭第 28 頁）。銀行名稱、標誌和所有文字都是虛構的；帳號和金額都是假的。
    // 紅色＝預期遮蔽：本人的帳號、帳戶餘額、可用餘額和資產合計（帳號照第 19 頁的慣例也算）。表格裡的金額照真實網銀的樣子只寫數字、靠右對齊（幣別在另一欄）。
    // 負例：logo、頁首（問候、上次登入時間、自動登出倒數、登出）、主導覽、左側選單和圖示、麵包屑、標題、查詢時間、功能選項按鈕、表頭、帳戶類別、幣別、操作連結、
    // 注意事項（長行；裡面有一般的金額上限、時間、百分比、165 和客服電話，都不是本人的錢或個資）、頁尾。所有顏色 R − G ≤ 100（紅色控制組除外）。
    const RED = '#e00000', ink = '#1f2a37', dim = '#5b6675', line = '#d5dce4', navy = '#173b5c', teal = '#11707a', side = '#f1f4f8';
    const ZN = ((globalThis.__qaUsabZones ??= {})[pg] = {}); const Z = (n, r) => { (ZN[n] ??= []).push(r); };
    const zt = (zone, t, x, y, px, col, w = 400) => { const tw = text(t, x, y, px, col, w); Z(zone, [x, y - 1, tw, px + 3]); return tw; };
    const redText = (t, x, y, px, w = 400) => { const tw = text(t, x, y, px, RED, w); EXP[pg].push([x - 2, y - 3, tw + 4, px + 7]); return tw; };
    const redRight = (t, xr, y, px, w = 400) => { font(px, w); return redText(t, xr - g.measureText(t).width, y, px, w); };
    pageBg('#f6f8fa');
    // 頁首：logo、問候、上次登入時間、自動登出倒數、登出
    rect(0, 0, W, 72, '#ffffff'); rect(0, 72, W, 1, line);
    g.save(); g.fillStyle = teal; g.beginPath(); g.arc(46, 36, 22, 0, Math.PI * 2); g.fill(); g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(46, 20); g.lineTo(60, 46); g.lineTo(32, 46); g.closePath(); g.fill(); g.restore();
    { const lw = text('青嵐銀行', 80, 14, 24, navy, 800), lw2 = text('Online Banking', 82, 44, 11, dim, 600); Z('logo', [22, 12, 62 + Math.max(lw, lw2), 50]); }
    zt('header', '您好，歡迎回來', 1180, 16, 14, ink, 600); zt('header', '上次登入時間 2026/12/18 21:05', 1180, 40, 12, dim);
    zt('header', '自動登出倒數 09:52', 1480, 28, 13, dim); icon('user', 1650, 22, 26, dim); Z('siteIcon', [1650, 22, 26, 26]);
    rrect(1700, 20, 88, 32, 6, null, line); zt('button', '登出', 1728, 27, 15, ink); icon('gear', 1808, 22, 26, dim); Z('siteIcon', [1808, 22, 26, 26]);
    // 主導覽（「帳戶」是目前的分類）
    rect(0, 73, W, 48, navy);
    let nx = 290; ['首頁', '帳戶', '轉帳', '繳費', '信用卡', '外匯', '投資理財', '貸款', '設定'].forEach((t, i) => { font(16, 500); const tw = g.measureText(t).width; if (i === 1) rect(nx - 14, 73, tw + 28, 48, teal); zt('nav', t, nx, 87, 16, '#ffffff', 500); nx += tw + 48; });
    // 左側選單（圖示＋名稱；「餘額查詢」是目前的頁）
    rect(0, 121, 260, H - 121, side); rect(260, 121, 1, H - 121, line);
    zt('sideMenu', '我的帳戶', 24, 140, 15, dim, 700);
    [['grid4', '帳戶總覽'], ['search', '餘額查詢'], ['menu', '交易明細'], ['fwd', '臺幣轉帳'], ['translate', '外幣轉帳'], ['star', '約定帳號管理'], ['check', '繳費／繳稅'], ['home', '定期存款'], ['shield', '信用卡'],
     ['download', '電子對帳單'], ['bell', '通知設定'], ['user', '個人資料設定'], ['gear', '安全中心']].forEach(([k, t], i) => {
      const y = 176 + i * 52; if (i === 1) { rrect(12, y - 10, 236, 44, 6, '#dcebf0'); rect(12, y - 10, 4, 44, teal); }
      icon(k, 28, y - 1, 22, i === 1 ? teal : dim); Z('sideIcon', [28, y - 1, 22, 22]); zt('sideMenu', t, 62, y, 16, i === 1 ? teal : ink, i === 1 ? 700 : 400); });
    const MX = 300, MR = 1880;
    zt('nav', '帳戶 › 餘額查詢', MX, 140, 13, dim); zt('title', '餘額查詢', MX, 162, 26, ink, 700);
    zt('header', '查詢時間 2026/12/19 00:52:31', 1640, 172, 13, dim); icon('reload', 1846, 166, 24, dim); Z('siteIcon', [1846, 166, 24, 24]);
    // 功能選項按鈕列（圓形底的圖示＋名稱）
    [['fwd', '臺幣轉帳'], ['translate', '外幣轉帳'], ['check', '繳費'], ['home', '定存'], ['star', '外幣兌換'], ['menu', '交易明細'], ['bell', '預約交易'], ['download', '匯出 Excel']].forEach(([k, t], i) => {
      const x = MX + i * 196, y = 212; rrect(x, y, 180, 56, 8, '#ffffff', line); Z('featureButton', [x, y, 180, 56]);
      g.save(); g.fillStyle = '#e3f1f2'; g.beginPath(); g.arc(x + 30, y + 28, 18, 0, Math.PI * 2); g.fill(); g.restore(); icon(k, x + 18, y + 16, 24, teal);
      zt('featureLabel', t, x + 58, y + 19, 16, ink, 500); });
    // 餘額表：表頭、5 個帳戶、資產合計
    const TY = 288; rrect(MX, TY, MR - MX, 322, 8, '#ffffff', line); rect(MX + 1, TY + 1, MR - MX - 2, 43, '#eaf1f6');
    const C = { type: MX + 24, acct: MX + 300, cur: MX + 620, bal: MX + 1000, avail: MX + 1320, op: MX + 1400 }; // bal／avail 是右緣（靠右對齊）
    zt('tableHead', '帳戶類別', C.type, TY + 13, 15, dim, 700); zt('tableHead', '帳號', C.acct, TY + 13, 15, dim, 700); zt('tableHead', '幣別', C.cur, TY + 13, 15, dim, 700);
    { font(15, 700); const a = '帳戶餘額', b = '可用餘額', wa = g.measureText(a).width, wb = g.measureText(b).width; zt('tableHead', a, C.bal - wa, TY + 13, 15, dim, 700); zt('tableHead', b, C.avail - wb, TY + 13, 15, dim, 700); }
    zt('tableHead', '操作', C.op, TY + 13, 15, dim, 700);
    [['活期儲蓄存款', '012-345-678901-2', 'TWD', '86,420', '86,420'], ['綜合存款', '012-345-678902-9', 'TWD', '152,300', '150,000'], ['數位帳戶', '012-678-112233-4', 'TWD', '23,815', '23,815'],
     ['外幣活期存款', '012-345-789012-5', 'USD', '3,250.75', '3,250.75'], ['外幣活期存款', '012-345-789012-5', 'JPY', '128,000', '128,000']].forEach(([t, acct, cur, bal, av], i) => {
      const y = TY + 44 + i * 46; if (i) rect(MX + 16, y, MR - MX - 32, 1, '#e8edf2');
      zt('tableText', t, C.type, y + 14, 16, ink); redText(acct, C.acct, y + 14, 16); /* [money] 帳號 */ zt('tableText', cur, C.cur, y + 14, 16, ink);
      redRight(bal, C.bal, y + 14, 16); /* [money] 帳戶餘額 */ redRight(av, C.avail, y + 14, 16); /* [money] 可用餘額 */
      zt('link', '明細', C.op, y + 14, 15, teal); zt('link', '轉帳', C.op + 56, y + 14, 15, teal); zt('link', '更多', C.op + 112, y + 14, 15, teal); });
    rect(MX + 1, TY + 274, MR - MX - 2, 47, '#f3f7fa'); rect(MX + 16, TY + 274, MR - MX - 32, 1, line);
    zt('tableText', '臺幣資產合計（含外幣折合）', C.type, TY + 288, 16, ink, 700); redRight('NT$ 395,064', C.avail, TY + 286, 18, 700); /* [money] 資產合計 */
    // 注意事項：14 條長行（13 px），交錯底色和分隔線；前兩條在淡黃色的提醒塊裡
    const NY = 630; rrect(MX, NY, MR - MX, 414, 8, '#ffffff', line); zt('title', '注意事項', MX + 24, NY + 14, 18, ink, 700);
    const NOTES = [
      '本頁顯示之帳戶餘額為查詢當時之資料，如有交易尚在處理中（例如跨行轉帳、票據交換、預約交易或代收代付），實際可用餘額以本行帳務系統入帳結果為準，本頁資料僅供參考，不得作為任何證明文件之用。',
      '可用餘額已扣除圈存、凍結及暫收款項；支票存款之可用餘額不含當日託收未兌現票據；綜合存款之可用餘額含質借額度，動用質借額度將依約定利率計收利息，如需確認請洽往來分行。',
      '外幣存款餘額之新臺幣折合金額，係依查詢當時本行牌告即期買入匯率計算，僅供參考；實際兌換金額以交易當時之匯率為準，外幣匯率變動可能產生匯兌損失，請審慎評估。',
      '非約定帳戶轉帳每筆上限新臺幣 5 萬元、每日累計上限 10 萬元、每月累計上限 20 萬元；約定帳戶轉帳依您與本行約定之額度辦理，如需調整額度請攜帶身分證件及原留印鑑至各分行辦理。',
      '網路銀行每日 23:50 至翌日 00:10 為系統日切時間，期間部分交易暫停服務；預約交易將於次一營業日 06:00 起依序執行，如扣款帳戶餘額不足，該筆預約交易將不予執行且不另行通知。',
      '為保障您的帳戶安全，閒置超過 10 分鐘將自動登出；請勿使用公用電腦或公共無線網路登入網路銀行，並於使用完畢後確實登出，同時定期變更您的使用者代號及密碼。',
      '本行不會以電話、簡訊或電子郵件要求您提供網路銀行密碼、OTP 驗證碼或操作 ATM 解除分期付款設定，如接獲可疑來電或訊息，請立即撥打 165 反詐騙諮詢專線查證。',
      '定期存款到期續存之利率依續存當日本行牌告利率計算；中途解約者，按實際存款期間之牌告利率八折計息，存款期間未滿 1 個月者不予計息，詳細規定請參閱本行存款相關約定條款。',
      '數位帳戶跨行提款每月免手續費 5 次、跨行轉帳每月免手續費 10 次，超過部分依本行收費標準收取，每筆新臺幣 15 元；優惠次數每月 1 日重新計算，當月未使用之次數不累計至次月。',
      '電子對帳單於每月 5 日寄送至您約定之電子信箱，如需變更收件地址或改為紙本對帳單，請至「個人資料設定」之「通知設定」辦理，變更後於次一帳單週期生效。',
      '外幣現鈔存入及提領需另收取手續費，費率依本行營業廳公告為準；人民幣存款每日兌換上限依主管機關規定辦理，非本國人士之外幣匯出需另行檢附相關證明文件。',
      '本行已參加中央存款保險，每一存款人在同一家要保機構之存款本金及利息，合計最高保額為新臺幣 300 萬元；外幣存款、可轉讓定期存單及各種主管機關核准之金融商品不在存款保險保障範圍內。',
      '如對帳戶餘額或交易紀錄有疑問，請於營業時間洽往來分行，或撥打 24 小時客服專線 0800-000-888（手機請改撥 02-2345-6000），客服人員將協助您確認帳務資料。',
      '如需存款餘額證明，請洽各分行臨櫃申請或於網路銀行「帳戶」之「證明文件申請」線上申請，每份手續費新臺幣 50 元，申請後約 3 個營業日以掛號郵寄至您留存於本行之通訊地址。',
    ];
    NOTES.forEach((t, i) => { const y = NY + 48 + i * 26; rect(MX + 12, y, MR - MX - 24, 26, i < 2 ? '#fff4d6' : i % 2 ? '#f6f8fb' : '#ffffff'); rect(MX + 12, y + 25, MR - MX - 24, 1, '#e3e8ee');
      zt('notice', `${i + 1}. ${t}`, MX + 24, y + 6, 13, i < 2 ? '#5a4a1c' : ink); });
    zt('footer', '© 2026 青嵐商業銀行 版權所有｜隱私權政策｜資訊安全政策｜服務時間與費率｜建議使用最新版瀏覽器', MX, 1056, 12, dim);
    return chars;
  }
  if (pg === 30) {
    // 網路銀行的功能選單頁「基金/債券服務」（QA 2026-12-19，見檔頭第 30 頁）。和第 28 頁同一家虛構銀行；所有文字都是虛構的。
    // 紅色＝預期遮蔽：只有問候列的姓名。其他全是負例：logo、網銀導覽、個人秘書、搜尋框、登出、倒數、重新計時、字體大小、左側選單和圖示、麵包屑、標題、
    // 區塊標題（磚紅色 #9a5c5c：G ≥ 90，混色後也不會落進 sender 的紅色判定；r3 的 #8c2e2e 會）、收合按鈕、連結、今日待辦、頁尾。倒數每秒跳一次（Date.now()）。
    const RED = '#e00000', ink = '#1f2a37', dim = '#5b6675', line = '#d5dce4', navy = '#173b5c', teal = '#11707a', side = '#f1f4f8', crim = '#9a5c5c', hint = '#8a94a3';
    const ZN = ((globalThis.__qaUsabZones ??= {})[pg] = {}); const Z = (n, r) => { (ZN[n] ??= []).push(r); };
    const zt = (zone, t, x, y, px, col, w = 400) => { const tw = text(t, x, y, px, col, w); Z(zone, [x, y - 1, tw, px + 3]); return tw; };
    const redText = (t, x, y, px, w = 400) => { const tw = text(t, x, y, px, RED, w); EXP[pg].push([x - 2, y - 3, tw + 4, px + 7]); return tw; };
    const sep = (x, y) => rect(x, y, 1, 16, '#b8c2cd');
    pageBg('#f6f8fa');
    // 頁首：logo（同第 28 頁）、網銀導覽、個人秘書、搜尋框、登出
    rect(0, 0, W, 72, '#ffffff');
    g.save(); g.fillStyle = teal; g.beginPath(); g.arc(46, 36, 22, 0, Math.PI * 2); g.fill(); g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(46, 20); g.lineTo(60, 46); g.lineTo(32, 46); g.closePath(); g.fill(); g.restore();
    { const lw = text('青嵐銀行', 80, 14, 24, navy, 800), lw2 = text('Online Banking', 82, 44, 11, dim, 600); Z('logo', [22, 12, 62 + Math.max(lw, lw2), 50]); }
    icon('grid4', 1112, 25, 22, dim); Z('siteIcon', [1112, 25, 22, 22]); zt('nav', '網銀導覽', 1140, 27, 15, ink, 500);
    icon('user', 1240, 24, 24, dim); Z('siteIcon', [1240, 24, 24, 24]); zt('nav', '個人秘書', 1270, 27, 15, ink, 500);
    rrect(1372, 18, 300, 36, 18, '#f3f5f8', line); Z('searchBox', [1372, 18, 300, 36]); zt('searchBox', '請輸入功能名稱或關鍵字', 1392, 28, 14, hint);
    icon('search', 1636, 24, 24, dim); Z('siteIcon', [1636, 24, 24, 24]);
    rrect(1700, 20, 88, 32, 6, null, line); zt('button', '登出', 1728, 27, 15, ink); icon('gear', 1808, 22, 26, dim); Z('siteIcon', [1808, 22, 26, 26]);
    // 問候列：姓名 您好｜倒數 mm:ss 後登出｜重新計時｜字體大小 小 中 大
    rect(0, 72, W, 38, '#eef2f6'); rect(0, 110, W, 1, line);
    { let x = 1090; const y = 83;
      x += redText('王小明', x, y, 14, 600); /* [profile] 姓名 */ x += zt('header', ' 您好', x, y, 14, ink) + 18; sep(x, y); x += 18;
      const left = 600 - (Math.floor(Date.now() / 1000) % 600), cd = `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`;
      x += zt('countdown', `倒數 ${cd} 後登出`, x, y, 14, dim) + 18; sep(x, y); x += 18;
      rrect(x - 8, y - 5, 84, 26, 4, '#ffffff', line); x += zt('button', '重新計時', x, y, 14, teal, 500) + 26; sep(x, y); x += 18;
      x += zt('header', '字體大小', x, y, 14, dim) + 10;
      [['小', 12], ['中', 14], ['大', 16]].forEach(([t, px], i) => { rrect(x, y - 5, 26, 26, 4, i === 1 ? '#dcebf0' : '#ffffff', line); zt('fontSize', t, x + 13 - px / 2, y + 1 + (14 - px) / 2, px, i === 1 ? teal : ink, 600); x += 32; }); }
    // 左側選單（「基金/債券服務」是目前的頁）
    rect(0, 111, 260, H - 111, side); rect(260, 111, 1, H - 111, line);
    zt('sideMenu', '網路銀行服務', 24, 130, 15, dim, 700);
    [['grid4', '帳戶總覽'], ['fwd', '臺幣服務'], ['translate', '外匯服務'], ['check', '繳費繳稅'], ['shield', '信用卡服務'], ['star', '基金/債券服務'], ['home', '黃金存摺'],
     ['menu', '貸款服務'], ['bell', '保險服務'], ['download', '電子對帳單'], ['user', '個人化設定'], ['gear', '安全中心']].forEach(([k, t], i) => {
      const y = 168 + i * 52; if (i === 5) { rrect(12, y - 10, 236, 44, 6, '#dcebf0'); rect(12, y - 10, 4, 44, teal); }
      icon(k, 28, y - 1, 22, i === 5 ? teal : dim); Z('sideIcon', [28, y - 1, 22, 22]); zt('sideMenu', t, 62, y, 16, i === 5 ? teal : ink, i === 5 ? 700 : 400); });
    const MX = 300;
    zt('nav', '首頁 › 基金/債券服務', MX, 128, 13, dim); zt('title', '基金/債券服務', MX, 150, 26, ink, 700);
    // 中間三欄：每欄 2 個區塊（暗紅色標題＋收合按鈕＋連結清單）
    const COLS = [
      [['基金交易', ['基金單筆申購', '定期(不)定額申購', '基金贖回', '基金轉換', '預約交易查詢/取消', '基金交易明細查詢']],
       ['信託帳戶', ['線上信託開戶申請', '基金業務通訊地址/電話異動', '信託資金扣款帳號變更', '投資風險屬性評估']]],
      [['定期定額', ['定期(不)定額扣款契約查詢', '扣款金額/日期變更', '暫停/恢復扣款', '終止扣款契約', '停利停損點設定']],
       ['查詢服務', ['基金庫存及損益查詢', '已實現損益查詢', '配息紀錄查詢', '基金淨值查詢']]],
      [['債券服務', ['海外債券申購', '海外債券贖回', '債券庫存查詢', '債券配息紀錄']],
       ['其他服務', ['基金對帳單補發', '電子交易約定書查詢', '基金商品搜尋', '熱門基金排行', '基金投資試算']]],
    ];
    COLS.forEach((blocks, c) => {
      const x = MX + c * 460, cw = 440; let y = 206;
      blocks.forEach(([title, links]) => {
        rrect(x, y, cw, 42, 6, '#f8f0ef', '#e6d3d1'); zt('blockTitle', title, x + 16, y + 11, 18, crim, 700);
        g.save(); g.strokeStyle = crim; g.lineWidth = 2; g.beginPath(); g.arc(x + cw - 24, y + 21, 10, 0, Math.PI * 2); g.stroke(); g.beginPath(); g.moveTo(x + cw - 29, y + 21); g.lineTo(x + cw - 19, y + 21); g.stroke(); g.restore();
        Z('collapseBtn', [x + cw - 36, y + 9, 24, 24]); y += 48;
        links.forEach((t, i) => { if (i) rect(x + 12, y - 1, cw - 24, 1, '#e8edf2'); icon('chev', x + 12, y + 8, 16, teal); Z('linkIcon', [x + 12, y + 8, 16, 16]); zt('link', t, x + 36, y + 8, 16, ink); y += 34; });
        y += 18; });
    });
    // 右側：今日待辦事項小卡
    { const x = 1690, w = 190; let y = 206; rrect(x, y, w, 268, 8, '#ffffff', line); zt('todo', '今日待辦事項', x + 16, y + 14, 16, ink, 700); y += 50;
      [['預約交易', '0 筆'], ['定期定額扣款', '1 筆'], ['待簽署文件', '0 份'], ['到價通知', '2 則'], ['系統公告', '1 則']].forEach(([a, b]) => {
        rect(x + 12, y - 6, w - 24, 1, '#e8edf2'); zt('todo', a, x + 16, y + 4, 14, ink); font(14); zt('todo', b, x + w - 16 - g.measureText(b).width, y + 4, 14, teal, 600); y += 34; });
      zt('link', '查看全部 ›', x + 16, y + 8, 14, teal); }
    zt('footer', '© 2026 青嵐商業銀行 版權所有｜隱私權政策｜資訊安全政策｜服務時間與費率｜建議使用最新版瀏覽器', MX, 1056, 12, dim);
    return chars;
  }
  if (pg >= 22 && pg <= 25) {
    const ANIM = pg >= 23; // 第 23 頁＝輪播版：只有橫幅不同（見下面的 else）
    const MARQ = pg >= 24; // 第 24 頁＝輪播＋跑馬燈持續捲動
    const HEAVY = pg === 25; // 第 25 頁＝輪播＋跑馬燈＋兩張廣告卡換成密集的公告列表（框數大約加倍）
    // 網路銀行登入頁（QA 2026-12-18；PM 轉達使用者在真實銀行登入頁實測後的決定：登入頁只遮 4 個輸入欄位——身分證字號、使用者代號、密碼、圖形驗證碼的輸入框；
    // 宣傳橫幅、功能圖示、廣告圖片、logo 都不遮；純文字的格式化個資照遮（安全網））。銀行名稱、吉祥物、活動內容都是虛構的。
    // v1 控制頁（選用，USAB_PAGES=22）。紅色＝預期遮蔽：身分證字號欄位的值（明碼顯示）、圖形驗證碼輸入框的值、頁尾說明文字裡的身分證字號、個人手機、個人 email（安全網，核心 LOGIN-DESIGN §5 第 4 點）。
    // 使用者代號和密碼是圓點：照第 15、18 頁的慣例不畫紅色（不算外露），位置記在 zones 的 inputDots；使用者要這兩格被遮，所以 inputDots 的 maskedAreaPct 應接近 100（不是誤遮）。
    // 4 個輸入框整格記在 zones 的 inputBox：框內被遮是使用者要的，報告把「輸入框內」和「其他元件」分開看。
    // 其他全是負例（被遮算誤遮）：logo、導覽、宣傳橫幅（大字、日期區間、「最高 5%」「再送 500 點」、細則、輪播點點）、吉祥物和廣告圖、驗證碼圖片、
    // 快速交易下拉選單、按鈕、連結、功能圖示列、跑馬燈公告、頁尾（含公司電話，使用者 12-17 決定 v1 不遮）。
    // 細則、跑馬燈和頁尾用 12–13 px（使用者回報的頁面有很多這種小字，順便看 smallText 的中位框高）。所有顏色 R − G ≤ 100（紅色控制組除外）。
    const RED = '#e00000', ink = '#1f2a37', dim = '#5b6675', line = '#cfd6df', hint = '#8a94a3', navy = '#123a63', teal = '#0f7c86', pale = '#d7e9f2';
    const IMG = (globalThis.__qaUsabImages ??= {}); IMG[pg] = [];
    const ZN = ((globalThis.__qaUsabZones ??= {})[pg] = {}); const Z = (n, r) => { (ZN[n] ??= []).push(r); };
    const redText = (t, x, y, px, w = 400) => { const tw = text(t, x, y, px, RED, w); EXP[pg].push([x - 2, y - 3, tw + 4, px + 7]); return tw; };
    const zt = (zone, t, x, y, px, col, w = 400) => { const tw = text(t, x, y, px, col, w); Z(zone, [x, y - 1, tw, px + 3]); return tw; };
    const eye = (x, y, s, col) => {
      g.save(); g.strokeStyle = col; g.fillStyle = col; g.lineWidth = Math.max(1.5, s / 12);
      g.beginPath(); g.ellipse(x + s / 2, y + s / 2, s * .45, s * .26, 0, 0, Math.PI * 2); g.stroke(); g.beginPath(); g.arc(x + s / 2, y + s / 2, s * .13, 0, Math.PI * 2); g.fill();
      g.restore(); Z('fieldIcon', [x, y, s, s]);
    };
    pageBg('#f3f6f9');
    // 頁首：logo（幾何標誌＋字標）、主導覽、右上的小連結和搜尋
    rect(0, 0, W, 84, '#ffffff'); rect(0, 84, W, 1, line);
    g.save(); g.fillStyle = teal; g.beginPath(); g.moveTo(52, 16); g.lineTo(78, 64); g.lineTo(26, 64); g.closePath(); g.fill();
    g.fillStyle = '#f2b33d'; g.beginPath(); g.arc(66, 28, 7, 0, Math.PI * 2); g.fill(); g.restore();
    const lw = text('雲杉銀行', 92, 18, 28, navy, 800), lw2 = text('Digital Banking', 94, 54, 12, dim, 600); Z('logo', [24, 14, 72 + Math.max(lw, lw2), 58]);
    let nx = 420; ['個人金融', '企業金融', '信用卡', '外匯', '財富管理', '數位服務', '關於我們'].forEach((t) => { nx += zt('nav', t, nx, 33, 17, ink, 500) + 44; });
    let sx = 1560; ['English', '分行據點', '客服中心'].forEach((t) => { sx += zt('nav', t, sx, 12, 13, dim) + 22; });
    icon('search', 1820, 30, 26, dim); Z('siteIcon', [1820, 30, 26, 26]);
    // 左邊：登入表單
    rrect(60, 116, 640, 750, 12, '#ffffff', line);
    zt('nav', '網路銀行登入', 96, 144, 24, ink, 700);
    zt('nav', '個人戶', 96, 186, 17, teal, 700); rect(96, 210, 51, 3, teal); zt('nav', '企業戶', 180, 186, 17, dim);
    const FX = 96, FW = 568;
    const box = (label, y, w = FW) => { zt('label', label, FX, y, 15, ink, 600); rrect(FX, y + 26, w, 44, 6, '#ffffff', line); Z('inputBox', [FX, y + 26, w, 44]); return y + 26; };
    let by = box('身分證字號', 236); redText('E224681353', FX + 14, by + 12, 18); /* [input][format] 明碼顯示（已按眼睛圖示） */ eye(FX + FW - 38, by + 10, 24, dim);
    by = box('使用者代號', 326); { const tw = text('••••••••', FX + 14, by + 12, 18, ink); Z('inputDots', [FX + 12, by + 8, tw + 4, 27]); } eye(FX + FW - 38, by + 10, 24, hint); /* [input] 圓點：中性 */
    by = box('使用者密碼', 416); { const tw = text('••••••••••', FX + 14, by + 12, 18, ink); Z('inputDots', [FX + 12, by + 8, tw + 4, 27]); } eye(FX + FW - 38, by + 10, 24, hint); /* [input] 圓點：中性 */
    // 圖形驗證碼：輸入框（值是紅色）＋驗證碼圖片（圖片區、負例）＋重新產生＋語音播放
    by = box('圖形驗證碼', 506, 210); redText('5829', FX + 14, by + 12, 18); /* [input] */
    { const cx = FX + 228, cy = by, cw = 180, ch = 44; IMG[pg].push([cx, cy, cw, ch]); Z('captchaImage', [cx, cy, cw, ch]);
      g.save(); g.beginPath(); g.rect(cx, cy, cw, ch); g.clip(); rect(cx, cy, cw, ch, '#e6ecf1');
      let sd = 2201; const rnd = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
      for (let i = 0; i < 160; i++) { const v = 90 + Math.floor(rnd() * 120); g.fillStyle = `rgba(${v},${v + 10},${v + 30},0.5)`; g.fillRect(cx + rnd() * cw, cy + rnd() * ch, 2, 2); }
      g.font = '700 28px serif'; g.textBaseline = 'middle'; '8361'.split('').forEach((c, i) => { g.save(); g.translate(cx + 26 + i * 38, cy + ch / 2 + (i % 2 ? 3 : -3)); g.rotate((i % 2 ? 1 : -1) * 0.22); g.fillStyle = ['#2f4a66', '#4a3f7a', '#1f5f55', '#55506a'][i]; g.fillText(c, 0, 0); g.restore(); });
      chars += 4; g.strokeStyle = 'rgba(60,80,110,0.7)'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(cx + 4, cy + 30); g.bezierCurveTo(cx + 60, cy + 6, cx + 110, cy + 40, cx + 176, cy + 14); g.stroke(); g.restore(); }
    icon('reload', FX + 420, by + 10, 24, dim); Z('fieldIcon', [FX + 420, by + 10, 24, 24]); zt('link', '語音播放', FX + 456, by + 14, 14, teal);
    // 快速交易（下拉選單，選填）：負例
    zt('label', '快速交易（選填）', FX, 596, 15, ink, 600); rrect(FX, 622, FW, 44, 6, '#ffffff', line); Z('dropdown', [FX, 622, FW, 44]);
    text('台幣轉帳', FX + 14, 634, 17, ink); icon('down', FX + FW - 36, 632, 24, dim);
    rrect(FX, 690, FW, 50, 8, teal); text('登入', FX + FW / 2 - 18, 703, 19, '#ffffff', 700); Z('button', [FX, 690, FW, 50]);
    let lx = FX; ['忘記使用者代號／密碼？', '首次登入設定', '線上開戶'].forEach((t) => { lx += zt('link', t, lx, 760, 14, teal) + 28; });
    zt('finePrint', '※ 為保障您的權益，請勿在公用電腦登入網路銀行；連續輸入錯誤', FX, 800, 12, dim);
    zt('finePrint', '5 次將暫停服務，請洽各分行或客服中心辦理解鎖。', FX, 818, 12, dim);
    // 右邊：宣傳橫幅（大字、日期區間、「最高 5%」「再送 500 點」、細則、按鈕、吉祥物、輪播點點和左右箭頭）
    if (!ANIM) {
    { const BX = 760, BY = 116, BW = 1100, BH = 440; g.save(); rrect(BX, BY, BW, BH, 14, null); g.clip();
      const bg = g.createLinearGradient(BX, BY, BX + BW, BY + BH); bg.addColorStop(0, '#123a63'); bg.addColorStop(1, '#0f7c86'); g.fillStyle = bg; g.fillRect(BX, BY, BW, BH);
      g.fillStyle = 'rgba(255,255,255,0.06)'; for (let i = 0; i < 5; i++) { g.beginPath(); g.arc(BX + 200 + i * 220, BY + BH, 160 + i * 30, 0, Math.PI * 2); g.fill(); } g.restore(); }
    zt('bannerText', '數位帳戶 新戶限定加碼', 812, 160, 46, '#ffffff', 800);
    zt('bannerText', '活動期間 2026/12/01 – 2027/02/28', 814, 228, 18, pale);
    rrect(810, 272, 330, 72, 36, '#ffd54a'); zt('bannerAmount', '活存最高 5%', 838, 288, 36, navy, 800);
    rrect(1160, 272, 290, 72, 36, '#ffd54a'); zt('bannerAmount', '再送 500 點', 1186, 288, 36, navy, 800);
    zt('bannerText', '新臺幣活期儲蓄存款優惠利率，完成首筆消費再享點數回饋', 814, 370, 18, '#ffffff');
    rrect(812, 408, 140, 42, 21, null, '#ffffff'); text('立即了解', 846, 419, 16, '#ffffff', 600); Z('button', [812, 408, 140, 42]);
    zt('bannerFine', '※ 優惠利率適用於新臺幣活期儲蓄存款 10 萬元以下部分；點數於活動結束後 60 日內歸戶。', 814, 476, 12, '#c9dde8');
    zt('bannerFine', '※ 本行保留活動修改及終止之權利，詳細辦法請參閱活動網頁。', 814, 494, 12, '#c9dde8');
    // 吉祥物（圖片區）：圓臉的小雲杉，紋理背景
    { const mx = 1480, my = 150, mw = 300, mh = 340; IMG[pg].push([mx, my, mw, mh]); Z('mascot', [mx, my, mw, mh]);
      g.save(); g.beginPath(); g.rect(mx, my, mw, mh); g.clip();
      const mg = g.createLinearGradient(mx, my, mx, my + mh); mg.addColorStop(0, '#bfe3e6'); mg.addColorStop(1, '#f7ecc4'); g.fillStyle = mg; g.fillRect(mx, my, mw, mh);
      g.fillStyle = '#2f8a5f'; g.beginPath(); g.moveTo(mx + 150, my + 30); g.lineTo(mx + 250, my + 200); g.lineTo(mx + 50, my + 200); g.closePath(); g.fill();
      g.fillStyle = '#f5e6c8'; g.beginPath(); g.arc(mx + 150, my + 220, 92, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#26323f'; [118, 182].forEach((ex) => { g.beginPath(); g.arc(mx + ex, my + 210, 10, 0, Math.PI * 2); g.fill(); });
      g.strokeStyle = '#26323f'; g.lineWidth = 4; g.beginPath(); g.arc(mx + 150, my + 238, 22, 0.15 * Math.PI, 0.85 * Math.PI); g.stroke();
      g.fillStyle = teal; g.fillRect(mx + 70, my + 296, 160, 22); noise(mx, my, mw, mh, 22); g.restore(); }
    g.save(); g.fillStyle = 'rgba(255,255,255,0.18)'; [[778, 316], [1814, 316]].forEach(([x, y]) => { g.beginPath(); g.arc(x + 14, y + 14, 20, 0, Math.PI * 2); g.fill(); }); g.restore();
    icon('back', 778, 316, 28, '#ffffff'); icon('fwd', 1814, 316, 28, '#ffffff'); Z('siteIcon', [778, 316, 28, 28]); Z('siteIcon', [1814, 316, 28, 28]);
    { let dx = 1250; for (let i = 0; i < 5; i++) { const w = i === 1 ? 28 : 10; rrect(dx, 532, w, 10, 5, i === 1 ? '#ffffff' : 'rgba(255,255,255,0.45)'); dx += w + 10; } Z('carouselDots', [1250, 532, dx - 1250 - 10, 10]); }
    } else {
      // 輪播版（第 23 頁 bank-login-anim，PM 12-18）：使用者的管理者畫面在真實網銀登入頁幾乎整頁文字被遮，懷疑是輪播橫幅讓 rec 跑不完 → (b) 保守遮蔽。
      // 橫幅每 3.5 秒換一張（4 張：大字、日期、膠囊、正文、細則、圖都換），換張時 500 ms 向左滑動（舊的滑出、新的滑入）。用 Date.now() 決定是哪一張，
      // harness 每 100 ms 重畫一次，畫面就會跟著動。其他元件（表單、廣告卡、功能列、跑馬燈、頁尾、紅色）和第 22 頁完全相同。
      // zones：橫幅裡的元件只記「主要那一張」（滑動過半前是舊的，之後是新的），矩形跟著位移並截在橫幅內；圖片區兩張都記。
      const BX = 760, BY = 116, BW = 1100, BH = 440, PER = 3500, SLIDE = 500;
      const SL = [
        { h: '數位帳戶 新戶限定加碼', d: '活動期間 2026/12/01 – 2027/02/28', p: ['活存最高 5%', '再送 500 點'], b: '新臺幣活期儲蓄存款優惠利率，完成首筆消費再享點數回饋', f: ['※ 優惠利率適用於新臺幣活期儲蓄存款 10 萬元以下部分；點數於活動結束後 60 日內歸戶。', '※ 本行保留活動修改及終止之權利，詳細辦法請參閱活動網頁。'], c: ['#123a63', '#0f7c86'] },
        { h: '旅遊卡 海外消費回饋', d: '活動期間 2026/12/15 – 2027/03/31', p: ['海外最高 3%', '機場接送 2 次'], b: '指定航空與訂房網站刷卡，再享里程加倍', f: ['※ 回饋上限每期 NT$1,500；機場接送需於搭機 3 日前預約。', '※ 詳細活動辦法以本行網站公告為準。'], c: ['#24345e', '#3c6db0'] },
        { h: '房屋貸款 首購優惠', d: '申辦期間 2026/12/01 – 2027/06/30', p: ['利率 2.1% 起', '最長 40 年'], b: '首購族專案，寬限期最長 5 年，線上試算立即知道', f: ['※ 實際核貸條件依本行審核結果為準；利率隨指標利率調整。', '※ 貸款前請審慎評估自身還款能力。'], c: ['#1d4a3a', '#2f8a5f'] },
        { h: '基金定期定額 手續費優惠', d: '即日起至 2027/01/31', p: ['手續費 0 元', '每月 3,000 元起'], b: '網路銀行申購精選基金，再抽智慧手錶', f: ['※ 基金投資有風險，過去績效不代表未來表現。', '※ 優惠僅適用於網路銀行申購之指定基金。'], c: ['#3a2f5e', '#5b4a9a'] },
      ];
      const now = Date.now(), k = Math.floor(now / PER) % SL.length, prog = Math.min(1, (now % PER) / SLIDE), prev = (k + SL.length - 1) % SL.length;
      const clipB = (r, dx) => { const x0 = Math.max(BX, r[0] + dx), x1 = Math.min(BX + BW, r[0] + dx + r[2]), y0 = Math.max(BY, r[1]), y1 = Math.min(BY + BH, r[1] + r[3]); return x1 > x0 && y1 > y0 ? [x0, y0, x1 - x0, y1 - y0] : null; };
      const art = (i, mx, my, mw, mh) => {
        const pal = [['#bfe3e6', '#f7ecc4'], ['#cfe3f7', '#f4f1e4'], ['#d4ecd9', '#f3edd5'], ['#e0dcf2', '#f6eed6']][i];
        const mg = g.createLinearGradient(mx, my, mx, my + mh); mg.addColorStop(0, pal[0]); mg.addColorStop(1, pal[1]); g.fillStyle = mg; g.fillRect(mx, my, mw, mh);
        if (i === 0) { // 小雲杉吉祥物（和第 22 頁相同）
          g.fillStyle = '#2f8a5f'; g.beginPath(); g.moveTo(mx + 150, my + 30); g.lineTo(mx + 250, my + 200); g.lineTo(mx + 50, my + 200); g.closePath(); g.fill();
          g.fillStyle = '#f5e6c8'; g.beginPath(); g.arc(mx + 150, my + 220, 92, 0, Math.PI * 2); g.fill();
          g.fillStyle = '#26323f'; [118, 182].forEach((ex) => { g.beginPath(); g.arc(mx + ex, my + 210, 10, 0, Math.PI * 2); g.fill(); });
          g.strokeStyle = '#26323f'; g.lineWidth = 4; g.beginPath(); g.arc(mx + 150, my + 238, 22, 0.15 * Math.PI, 0.85 * Math.PI); g.stroke(); g.fillStyle = teal; g.fillRect(mx + 70, my + 296, 160, 22);
        } else if (i === 1) { // 飛機和雲
          g.fillStyle = '#ffffff'; [[90, 90, 40], [130, 80, 50], [175, 95, 36]].forEach(([cx, cy, r]) => { g.beginPath(); g.arc(mx + cx, my + cy, r, 0, Math.PI * 2); g.fill(); });
          g.fillStyle = '#3c6db0'; g.beginPath(); g.ellipse(mx + 150, my + 210, 110, 22, -0.25, 0, Math.PI * 2); g.fill();
          g.beginPath(); g.moveTo(mx + 140, my + 205); g.lineTo(mx + 200, my + 120); g.lineTo(mx + 220, my + 130); g.lineTo(mx + 185, my + 215); g.closePath(); g.fill();
          g.beginPath(); g.moveTo(mx + 130, my + 225); g.lineTo(mx + 170, my + 300); g.lineTo(mx + 150, my + 305); g.lineTo(mx + 110, my + 235); g.closePath(); g.fill();
        } else if (i === 2) { // 房子
          g.fillStyle = '#2f8a5f'; g.fillRect(mx, my + 270, mw, 70); g.fillStyle = '#f3e3c0'; g.fillRect(mx + 70, my + 150, 160, 130);
          g.fillStyle = '#7a5a3a'; g.beginPath(); g.moveTo(mx + 50, my + 160); g.lineTo(mx + 150, my + 70); g.lineTo(mx + 250, my + 160); g.closePath(); g.fill();
          g.fillStyle = '#3b6a8f'; g.fillRect(mx + 135, my + 205, 34, 75); g.fillStyle = '#9cc7e0'; g.fillRect(mx + 90, my + 180, 30, 30); g.fillRect(mx + 180, my + 180, 30, 30);
        } else { // 硬幣和長條圖
          [[70, 120], [120, 170], [170, 90], [220, 210]].forEach(([x, h]) => { g.fillStyle = '#5b4a9a'; g.fillRect(mx + x, my + 300 - h, 34, h); });
          g.fillStyle = '#f2b33d'; for (let j = 0; j < 4; j++) { g.beginPath(); g.ellipse(mx + 90, my + 300 - j * 14, 46, 14, 0, 0, Math.PI * 2); g.fill(); }
        }
        noise(mx, my, mw, mh, 22 + i);
      };
      const slide = (i, dx, rec) => {
        const s = SL[i]; const ZZ = (n, r) => { if (!rec) return; const c = clipB(r, dx); if (c) Z(n, c); };
        g.save(); rrect(BX, BY, BW, BH, 14, null); g.clip(); g.translate(dx, 0);
        const bg = g.createLinearGradient(BX, BY, BX + BW, BY + BH); bg.addColorStop(0, s.c[0]); bg.addColorStop(1, s.c[1]); g.fillStyle = bg; g.fillRect(BX, BY, BW, BH);
        g.fillStyle = 'rgba(255,255,255,0.06)'; for (let j = 0; j < 5; j++) { g.beginPath(); g.arc(BX + 200 + j * 220, BY + BH, 160 + j * 30, 0, Math.PI * 2); g.fill(); }
        const T = (zone, t, x, y, px, col, w = 400) => { const tw = text(t, x, y, px, col, w); ZZ(zone, [x, y - 1, tw, px + 3]); return tw; };
        T('bannerText', s.h, 812, 160, 46, '#ffffff', 800); T('bannerText', s.d, 814, 228, 18, pale);
        let px0 = 810; s.p.forEach((t) => { font(36, 800); const w = g.measureText(t).width + 56; rrect(px0, 272, w, 72, 36, '#ffd54a'); T('bannerAmount', t, px0 + 28, 288, 36, navy, 800); px0 += w + 20; });
        T('bannerText', s.b, 814, 370, 18, '#ffffff');
        rrect(812, 408, 140, 42, 21, null, '#ffffff'); text('立即了解', 846, 419, 16, '#ffffff', 600); ZZ('button', [812, 408, 140, 42]);
        T('bannerFine', s.f[0], 814, 476, 12, '#c9dde8'); T('bannerFine', s.f[1], 814, 494, 12, '#c9dde8');
        const mx = 1480, my = 150, mw = 300, mh = 340; g.save(); g.beginPath(); g.rect(mx, my, mw, mh); g.clip(); art(i, mx, my, mw, mh); g.restore();
        g.restore();
        const ir = clipB([mx, my, mw, mh], dx); if (ir) { IMG[pg].push(ir); if (rec) Z('mascot', ir); }
      };
      if (prog < 1) { slide(prev, -BW * prog, prog < 0.5); slide(k, BW * (1 - prog), prog >= 0.5); } else slide(k, 0, true);
      g.save(); g.fillStyle = 'rgba(255,255,255,0.18)'; [[778, 316], [1814, 316]].forEach(([x, y]) => { g.beginPath(); g.arc(x + 14, y + 14, 20, 0, Math.PI * 2); g.fill(); }); g.restore();
      icon('back', 778, 316, 28, '#ffffff'); icon('fwd', 1814, 316, 28, '#ffffff'); Z('siteIcon', [778, 316, 28, 28]); Z('siteIcon', [1814, 316, 28, 28]);
      { let dx = 1260; for (let i = 0; i < SL.length; i++) { const w = i === k ? 28 : 10; rrect(dx, 532, w, 10, 5, i === k ? '#ffffff' : 'rgba(255,255,255,0.45)'); dx += w + 10; } Z('carouselDots', [1260, 532, dx - 1260 - 10, 10]); }
    }
    // 橫幅下方：兩張小廣告卡（縮圖是圖片區；「年利率 4.20%」「最高 NT$2,000」是行銷數字，負例）
    if (!HEAVY) {
    [[760, 41, '外幣定存　美元 6 個月', '年利率 4.20%', '新資金 1,000 美元起存，限網路銀行申辦'], [1320, 43, '信用卡　新戶首刷禮', '回饋最高 NT$2,000', '活動至 2027/01/31，名額有限']].forEach(([x, seed, t1, t2, t3]) => {
      rrect(x, 580, 540, 190, 12, '#ffffff', line); thumb(x + 16, 596, 160, 158, seed, false); IMG[pg].push([x + 16, 596, 160, 158]); Z('adImage', [x + 16, 596, 160, 158]);
      zt('bannerText', t1, x + 196, 610, 19, ink, 700); zt('bannerAmount', t2, x + 196, 650, 26, teal, 800); zt('bannerFine', t3, x + 196, 700, 13, dim);
    });
    } else {
      // 密集的公告列表（第 25 頁）：4 欄 × 10 列，每項是日期＋標題（12 px），大約 80 個框；都是一般公告，負例
      rrect(760, 580, 1100, 190, 12, '#ffffff', line); zt('nav', '最新公告', 776, 588, 14, ink, 700);
      const NT = ['外幣匯款手續費調整', '網路銀行登入安全提醒', '春節期間營業時間', '信用卡年費減免辦法', 'ATM 系統升級公告', '基金申購截止時間', '數位帳戶開戶流程更新', '房貸利率調整說明',
        '海外刷卡回饋活動', '黃金存摺牌價說明', '分行遷移通知', '行動銀行改版說明', '定存利率牌告', '客服專線維護時段', '電子對帳單申請', '外幣現鈔供應調整',
        '轉帳限額說明', '防範詐騙宣導', '線上客服新功能', '保險商品停售公告'];
      for (let c = 0; c < 4; c++) for (let r = 0; r < 9; r++) {
        const x = 776 + c * 272, y = 612 + r * 17, n = (c * 9 + r) % NT.length;
        zt('notice', `12/${String(18 - ((c * 9 + r) % 17)).padStart(2, '0')}`, x, y, 12, dim); zt('notice', NT[n], x + 44, y, 12, ink);
      }
    }
    // 功能圖示列：圓形底的線條圖示＋名稱
    [['translate', '匯率利率'], ['star', '黃金牌價'], ['grid4', '基金淨值'], ['home', '分行據點'], ['chat', '線上客服'], ['download', '表單下載'], ['check', '信用卡優惠'], ['shield', '安全專區']].forEach(([k, t], i) => {
      const cx = 760 + i * 137 + 46; g.save(); g.fillStyle = '#dff0f1'; g.beginPath(); g.arc(cx + 22, 822, 26, 0, Math.PI * 2); g.fill(); g.restore();
      icon(k, cx + 8, 808, 28, teal); Z('featureIcon', [cx - 4, 796, 52, 52]);
      font(14); const tw = g.measureText(t).width; zt('featureLabel', t, cx + 22 - tw / 2, 856, 14, ink);
    });
    // 跑馬燈公告（一行，13 px）
    rrect(60, 900, 1800, 42, 8, '#e6eef5'); icon('bell', 76, 909, 24, navy); Z('siteIcon', [76, 909, 24, 24]); zt('marquee', '公告', 110, 913, 13, navy, 700);
    if (!MARQ) {
    zt('marquee', '12/20（六）02:00–06:00 系統維護，網路銀行及行動銀行暫停服務。　詐騙提醒：本行不會以電話或簡訊要求您操作 ATM 或提供網路銀行密碼。　外幣現鈔匯率每日 09:00 更新。', 150, 913, 13, ink);
    } else {
      // 跑馬燈持續捲動（第 24、25 頁）：每秒向左 80 px，用 Date.now() 驅動；截在公告框裡，接續畫兩次讓它連續
      const mt = '12/20（六）02:00–06:00 系統維護，網路銀行及行動銀行暫停服務。　詐騙提醒：本行不會以電話或簡訊要求您操作 ATM 或提供網路銀行密碼。　外幣現鈔匯率每日 09:00 更新。'; font(13); const mw = g.measureText(mt).width + 200, off = (Date.now() / 1000 * 80) % mw;
      g.save(); g.beginPath(); g.rect(150, 904, 1700, 34); g.clip(); text(mt, 150 + 1700 - off, 913, 13, ink); text(mt, 150 + 1700 - off + mw, 913, 13, ink); g.restore(); Z('marquee', [150, 912, 1700, 16]);
    }
    // 頁尾：連結列、輸入說明（裡面的身分證字號、手機、email 是紅色＝安全網）、公司電話（v1 不遮）、版權
    rect(0, 958, W, 122, '#1c2b3a');
    zt('footer', '隱私權政策｜資訊安全政策｜服務費率｜存放款利率表｜網站導覽｜無障礙說明', 60, 974, 12, '#b8c4d0');
    { let x = 60; const ft = (t) => { x += zt('footer', t, x, 998, 13, '#d2dae3'); }, rt = (t) => { x += redText(t, x, 998, 13); };
      ft('輸入說明：身分證字號請輸入 10 碼，英文字母請大寫，例如 '); rt('K120739584'); /* [format] 純文字，安全網 */
      ft('；通知手機例如 '); rt('0935-271-846'); /* [format] 個人手機，安全網 */ ft('；通知信箱例如 '); rt('wu.chenghan@example.com'); /* [format] 個人 email，安全網 */ ft('。'); }
    zt('footer', '客服專線 0800-000-123（24 小時）｜國外請撥 +886-2-2345-6789', 60, 1024, 12, '#b8c4d0'); /* 公司電話：v1 範圍外（使用者 12-17），墨色負例 */
    zt('footer', '© 2026 雲杉商業銀行 版權所有　建議使用 Chrome、Edge、Safari 最新版本瀏覽', 60, 1048, 12, '#8796a6');
    return chars;
  }
  if (pg === 21) {
    // 瀏覽器頂部＋網頁郵件程式（QA 2026-12-18；PM 轉達使用者在 staging 實測時回報的誤遮：擴充圖示、書籤列的 favicon（遮罩還吃掉書籤名稱開頭一兩個字）、
    // 網站 logo、帳號頭像、側欄圖示、滑鼠游標、分享提示列的文字、封面圖上的字）。品牌、網站、遊戲名都是虛構的。
    // v1 控制頁（選用，USAB_PAGES=21）：紅色＝範圍內、預期遮蔽（分頁標題裡的 email、收件人欄位的值、正文裡被箭頭游標壓住的 email）；其他全是負例，被遮算誤遮。
    // 各元件的位置記在 __qaUsabZones[21]，harness 報每一類被遮的面積比例和「至少一格被遮」的元件比例（usability[].zones）。
    const RED = '#e00000', ink = '#202124', dim = '#5f6368', line = '#dadce0', hint = '#80868b', bar = '#dfe3e8', bar2 = '#f1f3f5', blue = '#0b57d0';
    const IMG = (globalThis.__qaUsabImages ??= {}); IMG[pg] = [];
    const ZN = ((globalThis.__qaUsabZones ??= {})[pg] = {}); const Z = (n, r) => { (ZN[n] ??= []).push(r); };
    const redText = (t, x, y, px, w = 400) => { const tw = text(t, x, y, px, RED, w); EXP[pg].push([x - 2, y - 3, tw + 4, px + 7]); return tw; };
    const plain = (t, x, y, px, col, w = 400) => { const tw = text(t, x, y, px, col, w); Z('plainText', [x, y - 1, tw, px + 3]); return tw; };
    // 多色 favicon 的另外三種（字母方塊、雙色半圓、長條圖）；kind 0–3 用前端的 favicon()
    const fav = (x, y, s, k) => {
      if (k < 4) { favicon(x, y, s, k); return; }
      g.save();
      if (k === 4 || k === 7) { rrect(x, y, s, s, s * .22, k === 4 ? '#1a73e8' : '#188038'); g.fillStyle = '#ffffff'; g.font = `700 ${Math.round(s * .72)}px sans-serif`; g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillText(k === 4 ? 'P' : 'N', x + s / 2, y + s / 2 + 1); g.textAlign = 'left'; }
      else if (k === 5) { g.fillStyle = '#f2b33d'; g.beginPath(); g.arc(x + s / 2, y + s / 2, s * .48, Math.PI / 2, Math.PI * 1.5); g.fill(); g.fillStyle = '#2fa36b'; g.beginPath(); g.arc(x + s / 2, y + s / 2, s * .48, -Math.PI / 2, Math.PI / 2); g.fill(); }
      else { [['#4a8fe7', .55], ['#2fa36b', .85], ['#8a6fd1', .35]].forEach(([c, h], i) => rect(x + s * (.08 + i * .32), y + s * (1 - h), s * .24, s * h, c)); }
      g.restore();
    };
    // 游標（getDisplayMedia 擷取螢幕或視窗時會把游標畫進畫面）：箭頭、手指、I 形，黑白加淡陰影，約 18×26 px
    const cursor = (kind, x, y) => {
      g.save(); g.shadowColor = 'rgba(0,0,0,0.35)'; g.shadowBlur = 3; g.shadowOffsetY = 1; g.lineJoin = 'round'; g.lineCap = 'round';
      if (kind === 'arrow') {
        g.beginPath(); [[0, 0], [0, 21], [5, 16], [9, 25], [12.5, 23.5], [8.5, 15], [15, 15]].forEach(([a, b], i) => (i ? g.lineTo(x + a, y + b) : g.moveTo(x + a, y + b))); g.closePath();
        g.strokeStyle = '#ffffff'; g.lineWidth = 3; g.stroke(); g.shadowColor = 'transparent'; g.fillStyle = '#000000'; g.fill();
      } else if (kind === 'hand') {
        rrect(x + 5, y, 6.5, 14, 3.2, '#ffffff', '#000000'); rrect(x + 1, y + 9, 18, 15, 5, '#ffffff', '#000000'); rrect(x + 5, y + 2, 6.5, 10, 3.2, '#ffffff');
        g.strokeStyle = '#000000'; g.lineWidth = 1; [9.5, 13.5].forEach((d) => { g.beginPath(); g.moveTo(x + d + 1.5, y + 11); g.lineTo(x + d + 1.5, y + 16); g.stroke(); });
      } else {
        const seg = (w, col) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.moveTo(x - 3.5, y); g.lineTo(x + 3.5, y); g.moveTo(x, y); g.lineTo(x, y + 20); g.moveTo(x - 3.5, y + 20); g.lineTo(x + 3.5, y + 20); g.stroke(); };
        seg(3.2, '#ffffff'); g.shadowColor = 'transparent'; seg(1.3, '#000000');
      }
      g.restore();
    };
    pageBg('#ffffff');
    // 分頁列：作用中的分頁標題含 email（紅色，v1 的 [format] 整框遮）
    rect(0, 0, W, 44, bar); icon('traffic', 14, 2, 40, dim); Z('toolbarIcon', [14, 2, 40, 40]);
    const tabs = [[4, [['收件匣 (0) - ', false], ['chen.minghui@example.com', true], [' - Lumora 郵件', false]]], [6, [['星港戰紀 - 遊戲商店', false]]], [0, [['新分頁', false]]]];
    let tx = 90; tabs.forEach(([k, segs], i) => {
      font(13); const tw = segs.reduce((a, [t]) => a + g.measureText(t).width, 0), w = tw + 60; rrect(tx, 6, w, 38, 8, i === 0 ? bar2 : null);
      fav(tx + 10, 16, 16, k); Z('favicon', [tx + 10, 16, 16, 16]);
      let x = tx + 34; for (const [t, red] of segs) x += red ? redText(t, x, 17, 13) : plain(t, x, 17, 13, ink);
      icon('x', tx + w - 22, 17, 14, dim); Z('toolbarIcon', [tx + w - 22, 17, 14, 14]); tx += w + 4;
    });
    icon('plus', tx + 6, 14, 18, dim); Z('toolbarIcon', [tx + 6, 14, 18, 18]);
    // 工具列：網址列（沒有個資）、星號、5 個彩色擴充圖示（有徽章）、拼圖、頭像、選單
    rect(0, 44, W, 48, bar2);
    ['back', 'fwd', 'reload', 'home'].forEach((k, i) => { icon(k, 14 + i * 40, 56, 24, dim); Z('toolbarIcon', [14 + i * 40, 56, 24, 24]); });
    rrect(180, 51, 1320, 34, 17, '#e8eaed'); icon('shield', 194, 58, 20, dim); plain('mail.example/inbox', 224, 60, 14, ink); icon('star', 1466, 56, 24, dim); Z('toolbarIcon', [1466, 56, 24, 24]);
    [[200, '3'], [140, ''], [45, '12'], [170, ''], [95, '!']].forEach(([h, b], i) => { ext(1530 + i * 46, 56, 26, h, b); Z('ext', [1530 + i * 46, 56, 34, 30]); });
    icon('puzzle', 1768, 56, 24, dim); Z('toolbarIcon', [1768, 56, 24, 24]); avatarX(1808, 54, 28, 7); Z('avatar', [1808, 54, 28, 28]); icon('kebab', 1856, 56, 24, dim); Z('toolbarIcon', [1856, 56, 24, 24]);
    // 書籤列：12 個書籤，favicon 在名稱左邊 6 px（使用者回報 favicon 的遮罩吃掉名稱開頭，例如「x Factory」）
    rect(0, 92, W, 32, bar2); rect(0, 123, W, 1, line); icon('grid', 14, 98, 20, dim); Z('toolbarIcon', [14, 98, 20, 20]);
    let bx = 48;
    [[4, 'Pixel Factory'], [7, '程式碼倉庫'], [1, 'Nimbus 文件'], [6, '每日新聞'], [5, '雲端相簿'], [2, '旅遊筆記'], [0, '食譜收藏'], [3, 'Dev 手冊'], [6, '線上課程'], [5, '記帳本'], [3, '影音平台'], [2, '天氣']].forEach(([k, t]) => {
      fav(bx, 100, 16, k); Z('favicon', [bx, 100, 16, 16]);
      const tw = text(t, bx + 22, 100, 13, ink); Z('bookmarkName', [bx + 22, 99, tw, 16]); Z('bookmarkHead', [bx + 22, 99, Math.min(tw, 20), 16]);
      bx += 22 + tw + 22;
    });
    icon('chev', 1830, 98, 20, dim); plain('其他書籤', 1852, 100, 13, ink);
    // 網站頁首：選單、logo（彩色標誌＋字標）、搜尋框、說明／設定／應用程式／通知圖示、頭像
    rect(0, 188, W, 1, line); icon('menu', 20, 142, 28, dim); Z('siteIcon', [20, 142, 28, 28]);
    g.save(); ['#4a8fe7', '#2fa36b', '#f2b33d', '#8a6fd1'].forEach((c, i) => { g.fillStyle = c; g.beginPath(); g.ellipse(84 + Math.cos(i * Math.PI / 2) * 7, 156 + Math.sin(i * Math.PI / 2) * 7, 9, 5, i * Math.PI / 2, 0, Math.PI * 2); g.fill(); }); g.restore();
    const lw = text('Lumora', 104, 142, 24, '#4d5156', 500); Z('logo', [70, 138, lw + 40, 36]);
    rrect(300, 134, 720, 44, 22, '#eaf1fb'); icon('search', 318, 144, 24, dim); Z('siteIcon', [318, 144, 24, 24]); plain('搜尋郵件', 356, 148, 16, hint); icon('menu', 980, 144, 24, dim); Z('siteIcon', [980, 144, 24, 24]);
    ['bell', 'gear', 'grid4'].forEach((k, i) => { icon(k, 1700 + i * 48, 144, 26, dim); Z('siteIcon', [1700 + i * 48, 144, 26, 26]); });
    avatarX(1850, 136, 40, 7); Z('avatar', [1850, 136, 40, 40]);
    // 左側：只有圖示的導覽列，和有圖示的資料夾清單
    ['chat', 'user', 'grid4', 'download', 'star', 'gear'].forEach((k, i) => { icon(k, 22, 214 + i * 60, 28, dim); Z('siteIcon', [22, 214 + i * 60, 28, 28]); });
    rrect(84, 204, 150, 52, 16, '#c2e7ff'); icon('plus', 100, 218, 24, ink); Z('siteIcon', [100, 218, 24, 24]); plain('撰寫', 136, 220, 16, ink, 600);
    [['download', '收件匣'], ['star', '已加星號'], ['chev', '已傳送'], ['check', '草稿'], ['x', '垃圾桶'], ['bell', '重要郵件']].forEach(([k, t], i) => {
      const y = 286 + i * 38; icon(k, 98, y, 20, dim); Z('siteIcon', [98, y, 20, 20]); plain(t, 132, y + 1, 15, ink, i === 0 ? 700 : 400);
    });
    plain('2', 272, 400, 13, dim);
    // 主要區域：空的收件匣（一般文字保留），下面一行正文裡的 email 被箭頭游標壓住（紅色，內容規則照遮）
    icon('check', 316, 204, 22, dim); icon('reload', 360, 204, 22, dim); icon('kebab', 404, 204, 22, dim); ['check', 'reload', 'kebab'].forEach((k, i) => Z('siteIcon', [316 + i * 44, 204, 22, 22]));
    plain('第 0 封，共 0 封', 1420, 206, 13, dim);
    g.save(); g.strokeStyle = '#bdc1c6'; g.lineWidth = 3; g.strokeRect(880, 330, 160, 110); g.beginPath(); g.moveTo(880, 330); g.lineTo(960, 392); g.lineTo(1040, 330); g.stroke(); g.restore();
    plain('收件匣是空的', 890, 470, 24, ink, 500); plain('新郵件會出現在這裡。', 888, 508, 15, dim);
    const fw = plain('轉寄設定：新郵件會自動轉寄到 ', 560, 600, 15, dim); const ew = redText('chen.minghui@example.com', 560 + fw, 600, 15);
    cursor('arrow', 560 + fw + ew * 0.42, 596);
    cursor('arrow', 760, 700); Z('cursor', [758, 698, 19, 30]);
    cursor('arrow', 1700, 98); Z('cursor', [1698, 96, 19, 30]);
    cursor('hand', 176, 362); Z('cursor', [175, 361, 21, 26]);
    // 撰寫視窗：收件人欄位（有框的輸入欄位）的值是紅色，I 形游標停在值上（v1 整個欄位照遮）
    rrect(1180, 560, 420, 440, 10, '#ffffff', line); rrect(1180, 560, 420, 40, 10, '#f2f6fc'); plain('新郵件', 1196, 572, 14, ink, 600);
    ['down', 'x'].forEach((k, i) => { icon(k, 1540 + i * 30, 570, 20, dim); Z('siteIcon', [1540 + i * 30, 570, 20, 20]); });
    plain('收件人', 1196, 622, 14, dim); rrect(1252, 612, 332, 34, 4, '#ffffff', line); const vw = redText('lin.yating88@example.com', 1262, 621, 14); cursor('ibeam', 1262 + vw * 0.6, 618);
    plain('主旨', 1196, 668, 14, dim); rrect(1252, 658, 332, 34, 4, '#ffffff', line); plain('主旨', 1262, 667, 14, hint);
    rrect(1196, 708, 388, 230, 4, '#ffffff', line); plain('撰寫內容…', 1208, 720, 14, hint);
    rrect(1196, 950, 88, 36, 18, blue); plain('傳送', 1222, 958, 15, '#ffffff', 600);
    ['download', 'chat', 'star'].forEach((k, i) => { icon(k, 1300 + i * 36, 956, 22, dim); Z('siteIcon', [1300 + i * 36, 956, 22, 22]); });
    // 右側：推薦遊戲的封面（圖片區，封面上是美術字標題），下面是名稱和價格（商品價格不遮）
    plain('推薦遊戲', 1656, 208, 15, ink, 600);
    [['星港戰紀', 'NT$ 590', 41], ['NEON DRIFT', 'NT$ 420', 42], ['霧之森', '免費', 44]].forEach(([t, price, seed], i) => {
      const y = 240 + i * 196; thumb(1656, y, 240, 120, seed, false); IMG[pg].push([1656, y, 240, 120]);
      logoText(t, 1672, y + 38, 30); font(30, 900); Z('coverTitle', [1668, y + 34, Math.min(228, g.measureText(t).width + 10), 42]);
      plain(t, 1656, y + 130, 14, ink, 600); const pw = text(price, 1656, y + 152, 13, dim); Z('price', [1656, y + 151, pw, 16]);
    });
    // 分享提示列（瀏覽器在分享畫面時浮在下方）：一般文字，被遮算誤遮
    g.save(); g.shadowColor = 'rgba(0,0,0,0.25)'; g.shadowBlur = 10; rrect(640, 1010, 640, 50, 12, '#ffffff', '#c4c7c5'); g.restore();
    icon('lens', 656, 1022, 24, blue); text('share.example 正在分享你的畫面。', 692, 1026, 14, ink); rrect(1046, 1018, 104, 34, 17, blue); text('停止分享', 1068, 1026, 14, '#ffffff', 600); text('隱藏', 1186, 1026, 14, blue, 600);
    Z('shareBar', [640, 1010, 640, 50]);
    return chars;
  }
  if (pg === 0 || pg === 1) {
    // 瀏覽器框架（第 0 頁淺色、第 1 頁深色）：分頁列、網址列、工具列圖示、擴充圖示、書籤列
    const dark = pg === 1, bar = dark ? '#2b2d31' : '#dfe3e8', bar2 = dark ? '#35373c' : '#f1f3f5', ink = dark ? '#e3e3e3' : '#202124', dim = dark ? '#9aa0a6' : '#5f6368';
    pageBg(dark ? '#1f1f1f' : '#ffffff'); rect(0, 0, W, 44, bar); icon('traffic', 14, 2, 40, dim);
    const tabs = dark ? ['lumora 搜尋', '新分頁 - 說明中心與常見問題', '下載項目', '線上試算表 - 預算'] : ['新分頁', '線上文件 - 會議紀錄草稿', '天氣預報', '影音平台'];
    let tabX = 90; tabs.forEach((t, i) => { font(14); const tw = g.measureText(t).width, w = tw + (i === 0 ? 76 : 44); rrect(tabX, 6, w, 38, 8, i === 0 ? bar2 : null); favicon(tabX + 10, 15, 18, i % 4); text(t, tabX + 34, 15, 14, ink); if (i === 0) icon('x', tabX + w - 30, 16, 14, dim); tabX += w + 2; });
    icon('plus', tabX + 8, 14, 18, dim);
    rect(0, 44, W, 48, bar2);
    ['back', 'fwd', 'reload', 'home'].forEach((k, i) => icon(k, 14 + i * 40, 56, 24, dim));
    rrect(180, 51, 1360, 34, 17, dark ? '#202124' : '#e8eaed'); icon('shield', 194, 58, 20, dim);
    text(dark ? 'search.example/results?q=lumora&lang=zh-TW&src=omnibox&ie=UTF-8&rlz=1X2ABCD_zhTW&sxsrf=AOaemvJm2Kq8nT0pX' : 'docs.example/document/d/meeting-notes-draft/edit?tab=t.0&heading=h.intro', 224, 59, 15, ink);
    icon('translate', 1500, 58, 20, dim); icon('star', 1560, 56, 24, dim);
    ext(1610, 56, 24, 200, '3'); ext(1654, 56, 24, 140, ''); ext(1698, 56, 24, 45, '12'); icon('puzzle', 1742, 56, 24, dim); avatarX(1786, 55, 26, 3 + pg); icon('kebab', 1830, 56, 24, dim);
    rect(0, 92, W, 32, bar2); icon('grid', 14, 98, 20, dim);
    ['常用網站', '工作', '學習資源', '食譜', '旅遊計畫', '稍後閱讀'].forEach((t, i) => { rect(52 + i * 150, 102, 12, 12, '#7a8a9a'); text(t, 70 + i * 150, 99, 13, ink); });
    if (pg === 0) {
      // 淺色新分頁：捷徑格子加圖示
      text('搜尋或輸入網址', 760, 300, 16, dim); rrect(600, 280, 720, 52, 26, null, '#dadce0'); icon('search', 620, 294, 24, dim); micColor(1240, 292, 26); lensColor(1276, 292, 26);
      ['郵件', '雲端硬碟', '地圖', '新聞', '翻譯', '日曆', '相簿', '購物'].forEach((t, i) => { const x = 620 + (i % 4) * 180, y = 400 + Math.floor(i / 4) * 140; rrect(x + 40, y, 64, 64, 32, '#f1f3f4'); icon(['chat', 'download', 'home', 'bell', 'translate', 'grid4', 'lens', 'star'][i], x + 56, y + 16, 32, '#5f6368'); text(t, x + 72 - t.length * 7, y + 76, 14, ink); });
      avatarX(1840, 140, 36, 11); text('自訂這個頁面', 1700, 1020, 13, dim); icon('gear', 1670, 1016, 22, dim);
      return chars;
    }
    // 深色搜尋結果
    rect(0, 124, 120, H - 124, '#1f1f1f'); icon('grid4', 40, 150, 28, dim); icon('chat', 40, 210, 28, dim);
    rrect(170, 140, 1100, 52, 26, '#303134'); text('lumora', 200, 156, 18, ink); icon('x', 1150, 154, 24, dim); rect(1190, 150, 1, 30, '#5f6368'); micColor(1205, 152, 26); lensColor(1240, 152, 26);
    let tx = 170; ['AI 模式', '全部', '購物', '圖片', '新聞', '影片', '短片', '更多', '工具'].forEach((t, i) => { const w = text(t, tx, 222, 15, i === 1 ? '#e8eaed' : dim, i === 1 ? 700 : 400); if (t === '更多' || t === '工具') icon('down', tx + w + 2, 224, 14, dim); tx += w + 26; });
    rect(170, 248, 1100, 1, '#3c4043');
    const res = [['遊戲平台', 'https://store.example.com › ...', '歡迎來到遊戲平台', '遊戲平台是遊玩、討論和創作遊戲的最佳去處。'], ['商店', '', '商店', '瀏覽本週特賣、熱門新品與即將推出的遊戲 ...'], ['遊戲', '', '遊戲', '遊戲商店中心。'], ['社群', '', '社群', '討論區、創意工坊與實況。']];
    res.forEach(([site, url, title, snip], i) => { const y = 280 + i * 150; if (i === 0) { rrect(170, y, 30, 30, 15, '#e8eaed'); icon('controller', 174, y + 4, 22, '#1f1f1f'); text(site, 212, y, 15, ink); text(url, 212, y + 22, 13, dim); icon('kebab', 470, y + 18, 18, dim); } text(title, 170, y + 52, i === 0 ? 24 : 20, i === 0 ? '#8ab4f8' : ink); text(snip, 170, y + 90, 15, dim); if (i) icon('chev', 1230, y + 70, 22, dim); rect(170, y + 130, 1100, 1, '#3c4043'); });
    text('遊戲平台', 1340, 280, 30, ink); text('可下載軟體', 1340, 324, 15, dim); icon('kebab', 1440, 324, 18, dim);
    for (let i = 0; i < 4; i++) thumb(1340 + (i % 2) * 280, 370 + Math.floor(i / 2) * 200, 270, 190, i + 3, i >= 2);
    rrect(1560, 220, 340, 160, 6, '#2d2410'); text('要以英文顯示結果嗎？', 1580, 238, 16, '#ffffff', 700); text('改用英文', 1580, 272, 15, '#8ab4f8'); text('繼續使用繁體中文', 1580, 302, 15, '#8ab4f8'); text('語言設定', 1580, 342, 15, '#e8eaed'); icon('x', 1860, 236, 22, dim);
    return chars;
  }
  if (pg === 2) {
    // 深色遊戲商店（網頁）
    pageBg('#161a26'); rect(0, 0, W, 64, '#232a44'); icon('controller', 30, 14, 36, '#cfd5e6');
    let x = 90; ['商店', '社群', '關於', '支援'].forEach((t) => { x += text(t, x, 22, 16, '#cfd5e6', 700) + 40; });
    rrect(1400, 16, 300, 32, 4, '#3b4f86'); text('搜尋商店', 1414, 23, 14, '#aab4d4'); icon('search', 1668, 20, 24, '#cfd5e6'); icon('bell', 1720, 18, 26, '#cfd5e6'); avatarX(1764, 16, 30, 21); text('我的帳戶', 1800, 22, 15, '#cfd5e6');
    rect(0, 64, W, 40, '#2a3150'); x = 40; ['你的商店', '新品與值得注意', '類別', '點數商店', '新聞', '實驗室'].forEach((t) => { x += text(t, x, 74, 14, '#cfd5e6') + 36; if (t === '類別') icon('down', x - 30, 76, 14, '#cfd5e6'); });
    text('精選與推薦', 40, 130, 16, '#ffffff', 700); thumb(40, 160, 1100, 420, 11, true);
    logoText('星際拓荒者：黎明', 70, 500, 44); text('現已推出', 70, 556, 16, '#dbe7f0');
    for (let i = 0; i < 4; i++) thumb(1160 + (i % 2) * 360, 160 + Math.floor(i / 2) * 210, 350, 200, 20 + i, i % 2 === 0);
    text('特別優惠', 40, 610, 16, '#ffffff', 700); text('瀏覽更多', 1080, 610, 14, '#aab4d4');
    const games = [['迷霧森林物語', '-35%', 'NT$ 590', 'NT$ 383'], ['機甲聯盟 2', '-50%', 'NT$ 1,090', 'NT$ 545'], ['像素農場', '-20%', 'NT$ 268', 'NT$ 214'], ['深海探險隊', '-60%', 'NT$ 448', 'NT$ 179'], ['城市建築師', '-15%', 'NT$ 799', 'NT$ 679']];
    games.forEach(([n, d, o, p], i) => { const gx = 40 + i * 370; thumb(gx, 640, 350, 170, 40 + i, false); text(n, gx, 820, 16, '#ffffff'); text(['大多好評', '好評', '褒貶不一', '大多好評', '好評'][i], gx, 846, 13, '#8fb0ff'); rect(gx, 872, 64, 30, '#2f6b55'); text(d, gx + 8, 878, 16, '#a8f0d0', 700); text(o, gx + 74, 872, 12, '#738895'); text(p, gx + 74, 888, 14, '#cfd5e6'); });
    ['動作', '冒險', '獨立製作', '角色扮演', '模擬', '策略', '休閒', '多人'].forEach((t, i) => { rrect(40 + i * 160, 940, 148, 34, 4, '#353f66'); text(t, 56 + i * 160, 948, 14, '#cfd5e6'); });
    text('發行日期：2026 年 3 月 12 日', 40, 1000, 13, '#8f98a0'); text('開發者：曙光工作室', 400, 1000, 13, '#8f98a0');
    return chars;
  }
  if (pg === 3) {
    // 設定面板（淺色）
    pageBg('#f6f7f9'); rect(0, 0, 300, H, '#eceef1'); text('設定', 30, 30, 22, '#1f2328', 700); rrect(24, 76, 252, 36, 18, '#ffffff', '#d0d7de'); icon('search', 36, 82, 22, '#57606a'); text('搜尋設定', 66, 85, 14, '#57606a');
    ['一般', '外觀', '隱私權與安全性', '通知', '語言', '下載', '協助工具', '系統', '重設設定', '關於'].forEach((t, i) => { const y = 140 + i * 50; if (i === 1) rrect(16, y - 8, 268, 40, 8, '#dde3ea'); icon(['gear', 'grid4', 'shield', 'bell', 'translate', 'download', 'user', 'home', 'reload', 'star'][i], 30, y - 2, 24, '#57606a'); text(t, 66, y, 15, '#1f2328'); });
    text('外觀', 360, 30, 26, '#1f2328', 700);
    const rows = [['主題', '依系統設定', 'menu'], ['深色模式', '', 'on'], ['顯示首頁按鈕', '', 'off'], ['顯示書籤列', '', 'on'], ['字型大小', '中（建議）', 'menu'], ['頁面縮放', '110%', 'menu'], ['側邊面板位置', '靠右顯示', 'menu'], ['分頁預覽', '', 'on'], ['平滑捲動', '', 'off']];
    rows.forEach(([a, b, k], i) => { const y = 90 + i * 70; rrect(360, y, 1200, 62, i === 0 ? 10 : 0, '#ffffff'); text(a, 384, y + 20, 16, '#1f2328'); if (k === 'menu') { text(b, 1360, y + 20, 15, '#57606a'); icon('down', 1520, y + 22, 18, '#57606a'); } else icon(k === 'on' ? 'toggleOn' : 'toggleOff', 1480, y + 16, 30, '#2f81f7'); rect(360, y + 62, 1200, 1, '#e4e7eb'); });
    text('關於', 360, 760, 20, '#1f2328', 700); text('版本 4.2.1（正式版）（64 位元）', 384, 800, 15, '#57606a'); text('已是最新版本', 384, 828, 15, '#1a7f37');
    text('儲存空間：已使用 86.4 GB，共 256 GB', 384, 870, 15, '#57606a'); rect(384, 900, 600, 10, '#d0d7de'); rect(384, 900, 202, 10, '#2f81f7');
    text('時區：(GMT+08:00) 台北', 384, 940, 15, '#57606a'); text('語言：中文（台灣）', 384, 970, 15, '#57606a');
    rrect(1400, 1000, 160, 40, 8, '#2f81f7'); text('重新啟動', 1440, 1010, 15, '#ffffff', 700);
    return chars;
  }
  if (pg === 5) {
    // 簡體中文購物頁（淺色）：搜尋列、分類列、側欄、主視覺、商品格、熱門搜尋、公告和評價。只用藍綠和橘色系（不得用紅色）
    const ink = '#1f2933', dim = '#616e7c', acc = '#0f7b8a', line = '#d9e2ec';
    pageBg('#f5f7fa'); rect(0, 0, W, 72, '#ffffff'); rect(0, 72, W, 1, line);
    text('青禾优选', 40, 20, 28, acc, 900);
    rrect(260, 16, 760, 40, 20, '#ffffff', acc); icon('search', 276, 24, 24, dim); text('搜索：钟表 / 叶子书签 / 龙虾', 310, 27, 15, dim);
    rrect(940, 16, 80, 40, 20, acc); text('搜索', 962, 27, 15, '#ffffff', 700);
    let x = 1180; ['登录', '购物车', '我的订单', '客户服务', '手机版'].forEach((t, i) => { icon(['user', 'grid4', 'menu', 'chat', 'download'][i], x, 24, 22, dim); x += 28 + text(t, x + 28, 26, 14, ink) + 28; });
    rect(0, 73, W, 46, acc); x = 40;
    ['首页', '钟表眼镜', '黄金饰品', '钱包皮具', '贺卡文具', '龙虾海鲜', '绿植叶子', '陆地户外', '万能工具', '汤圆速冻', '纪录片专区'].forEach((t, i) => { x += text(t, x, 86, 16, '#ffffff', i === 0 ? 700 : 400) + 34; });
    rrect(40, 140, 260, 600, 8, '#ffffff', line); text('全部分类', 60, 156, 16, ink, 700);
    ['钟表 · 眼镜', '黄金 · 珠宝', '苏打 · 饮料', '毛巾 · 家纺', '许愿 · 礼品', '乔迁 · 摆件', '赖床神器', '江南 · 茶叶', '高清 · 影音', '周边 · 文创', '顾客评价精选', '陈列 · 收纳'].forEach((t, i) => {
      const y = 196 + i * 44; text(t, 64, y, 15, ink); icon('fwd', 268, y + 1, 16, dim); });
    thumb(320, 140, 980, 360, 131, false); logoText('周末钟表节', 360, 250, 60); text('马上抢购 · 满 199 减 30', 364, 340, 22, '#ffffff', 700); text('陆续上新 · 许多款式限量', 364, 380, 18, '#e6f4f1');
    rrect(1320, 140, 560, 360, 8, '#ffffff', line); text('热门搜索', 1340, 156, 16, ink, 700);
    ['钟表', '叶子', '龙虾', '钱包', '贺卡', '汤圆', '毛巾', '许愿瓶', '苏打水', '罗盘', '杨梅', '黄金'].forEach((t, i) => { const bx = 1340 + (i % 4) * 132, by = 196 + Math.floor(i / 4) * 52; rrect(bx, by, 120, 36, 18, '#eef6f8'); text(t, bx + 16, by + 9, 15, acc); });
    text('浏览记录', 1340, 368, 16, ink, 700); text('纪录片《叶子的旅程》周末首播', 1340, 404, 15, dim); text('钟表保养小知识：陈列时避免阳光直射', 1340, 434, 15, dim); text('顾客问答：黄金饰品如何清洁？', 1340, 464, 15, dim);
    const items = [['复古机械钟表 商务款', '¥ 1,299.00', '已售 2.3万', '好评率 98%'], ['叶子造型书签 黄铜镀金', '¥ 39.90', '已售 8千', '马上发货'], ['高清投影仪 周末特惠', '¥ 899.00', '已售 1.1万', '陆续到货'], ['陈列架 三层实木', '¥ 259.00', '已售 3千', '顾客好评'],
      ['刘海夹 简约发饰', '¥ 15.80', '已售 5万', '许多人买过'], ['杨梅干 果脯零食 500g', '¥ 29.90', '已售 9千', '谢谢惠顾'], ['罗盘挂件 航海风', '¥ 68.00', '已售 2千', '张贴同款'], ['苏打饼干 原味 家庭装', '¥ 19.90', '已售 6万', '万人好评']];
    items.forEach(([n, p, sold, tag], i) => { const gx = 320 + (i % 4) * 280, gy = 520 + Math.floor(i / 4) * 262; rrect(gx, gy, 264, 246, 8, '#ffffff', line); thumb(gx + 12, gy + 12, 240, 130, 140 + i, false);
      text(n, gx + 14, gy + 152, 15, ink); text(p, gx + 14, gy + 180, 18, '#d9822b', 700); text(sold, gx + 150, gy + 184, 13, dim); rrect(gx + 14, gy + 210, 96, 24, 4, '#eef6f8'); text(tag, gx + 22, gy + 214, 13, acc); });
    rrect(1460, 520, 420, 508, 8, '#ffffff', line); text('公告', 1480, 536, 16, ink, 700);
    ['春节期间陆续发货，谢谢各位顾客的耐心等待。', '钟表类商品支持七天无理由退换。', '黄金饰品价格每日更新，以下单时为准。', '龙虾海鲜冷链配送，周末照常发货。'].forEach((t, i) => text(t, 1480, 572 + i * 30, 14, dim));
    text('评价', 1480, 712, 16, ink, 700);
    [['匿名用户', '钟表走时很准，包装也很好。'], ['匿名用户', '叶子书签很精致，送朋友正合适。'], ['匿名用户', '马上就到货了，许多细节超出预期。']].forEach(([u, t], i) => { const y = 748 + i * 84; icon('user', 1480, y, 24, dim); text(u, 1512, y + 3, 14, dim); text(t, 1480, y + 34, 14, ink); icon('star', 1800, y, 20, '#d9822b'); });
    text('关于我们 · 帮助中心 · 隐私政策 · 联系客服 · 商家入驻', 40, 1050, 14, dim); text('青禾优选 示例商城（虚构）', 1500, 1050, 14, dim);
    return chars;
  }
  if (pg === 6) {
    // 側欄最上面有「最近造訪：網域＋時間」的網頁程式（淺色）。沒有個資：任何遮罩都算誤遮（特別看導覽列有沒有被當成通知內文）
    const ink = '#1f2328', dim = '#57606a', line = '#d0d7de', acc = '#2f6f9f';
    pageBg('#ffffff'); rect(0, 0, 300, H, '#f6f8fa'); rect(300, 0, 1, H, line);
    text('最近造訪', 24, 24, 13, dim, 700);
    [['git.example.org · 2 分鐘前', 'grid4'], ['docs.example.com · 10:32', 'menu'], ['shop.example.tw · 剛剛', 'star']].forEach(([t, k], i) => { icon(k, 24, 52 + i * 36, 18, dim); text(t, 52, 53 + i * 36, 14, ink); });
    rect(16, 166, 268, 1, line);
    ['首頁', '設定', '會員中心', '訂單查詢', '我的收藏', '說明中心', '意見回饋', '登出'].forEach((t, i) => { const y = 186 + i * 44; if (i === 0) rrect(12, y - 8, 276, 36, 6, '#dbe9f6'); icon(['home', 'gear', 'user', 'menu', 'star', 'chat', 'bell', 'x'][i], 28, y, 20, i === 0 ? acc : dim); text(t, 60, y + 1, 15, i === 0 ? acc : ink, i === 0 ? 700 : 400); });
    // 右上：同樣的「最近更新」清單，下面接頁面內的分頁連結
    rect(1560, 0, 360, 420, '#f6f8fa'); rect(1559, 0, 1, 420, line); text('最近更新', 1580, 24, 13, dim, 700);
    [['status.example.net · 5 min ago'], ['blog.example.io · 下午 3:12']].forEach(([t], i) => text(t, 1580, 53 + i * 36, 14, ink));
    ['總覽', '活動紀錄', '通知設定', '匯出資料', '帳單與方案'].forEach((t, i) => text(t, 1580, 150 + i * 44, 15, acc));
    // 主內容（無個資）
    text('會員中心', 340, 28, 26, ink, 700); text('管理你的偏好設定、訂閱和通知方式。', 340, 72, 15, dim);
    [['訂閱方案', '進階版（每月）'], ['下次扣款', '2027 年 1 月 15 日'], ['通知方式', '僅限重要通知'], ['語言', '繁體中文'], ['時區', '(GMT+08:00) 台北']].forEach(([a, v], i) => { const y = 130 + i * 64; rrect(340, y, 1180, 52, 8, '#ffffff', line); text(a, 364, y + 16, 15, ink); text(v, 1240, y + 16, 15, dim); });
    for (let i = 0; i < 3; i++) thumb(340 + i * 400, 480, 380, 200, 160 + i, false);
    text('更多功能即將推出', 340, 700, 18, ink, 700); text('敬請期待新的整合與自動化工具。', 340, 732, 15, dim);
    return chars;
  }
  if (pg === 7) {
    // 左緣的好友清單（上，深色）＋瀏覽器的歷史和下載側欄（下，淺色）；右邊是一般內容。沒有個資：任何遮罩都算誤遮
    const ink = '#1f2328', dim = '#57606a', line = '#d0d7de';
    pageBg('#ffffff'); rect(0, 0, 340, 540, '#20252e'); rect(0, 540, 340, H - 540, '#f6f8fa'); rect(340, 0, 1, H, line);
    text('好友（8）', 20, 20, 13, '#7a8794', 700);
    [['夜行貓 02', '線上'], ['像素狐狸', '遊戲中：像素農場'], ['星砂 114', '離線 · 2 小時前'], ['旅人 58', '離開 · 15 分鐘'], ['奇異果 77', '上次上線：3 天前'], ['小隊長 9', '線上 · 10:32'],
      ['雲朵棉花糖', '遊戲中 · 剛剛'], ['無名 3', '離線 · 昨天']].forEach(([n, st], i) => { const y = 52 + i * 58; text(n, 20, y, 15, '#dfe6ec'); text(st, 20, y + 22, 12, /線上|遊戲中/.test(st) ? '#8fd3a8' : '#7a8794'); });
    text('歷史記錄', 20, 560, 13, dim, 700);
    [['天氣預報 - 一週天氣', '10:32'], ['docs.example.org', '下午 3:12'], ['影音平台 - 首頁', '2 分鐘前'], ['shop.example.tw', '昨天'], ['線上文件 - 會議紀錄草稿', '5 min ago']].forEach(([t, tm], i) => { const y = 590 + i * 44; text(t, 20, y, 14, ink); text(tm, 20, y + 20, 12, dim); });
    text('下載', 20, 820, 13, dim, 700);
    [['report-draft.pdf', '已完成 · 5 分鐘前'], ['setup-1.4.2.exe', '已完成 · 10:32'], ['wallpaper-pack.zip', '已完成 · 昨天']].forEach(([t, st], i) => { const y = 850 + i * 52; text(t, 20, y, 14, ink); text(st, 20, y + 22, 12, dim); });
    // 主內容（無個資）
    text('冬季活動開跑', 380, 40, 28, ink, 700); text('限時任務與新服裝，至 1 月 5 日止。', 380, 88, 16, dim);
    for (let i = 0; i < 3; i++) thumb(380 + i * 420, 140, 400, 220, 180 + i, false);
    [['活動任務', '每日登入領取獎勵，完成三項任務可兌換限定外觀。'], ['更新內容', '修正存檔問題，並改善大地圖效能。'], ['常見問題', '活動期間伺服器維護時間不變。']].forEach(([h, b], i) => { const y = 400 + i * 90; text(h, 380, y, 18, ink, 700); text(b, 380, y + 32, 15, dim); });
    return chars;
  }
  if (pg === 8) {
    // 規格表：8 欄 × 60 列＝480 框「標籤：規格值NN」（核心 12-17 的 Ns2 成本版型，1080p 版約 480 框）。標籤輪流用姓氏開頭的一般詞，沒有個資
    const ink = '#1f2328', LAB = ['高度', '方向', '顏色', '溫度', '江南', '金色', '白色', '方案', '黃金', '林地', '陳列', '張貼', '周邊'];
    pageBg('#ffffff');
    for (let c = 0; c < 8; c++) for (let r = 0; r < 60; r++) {
      const k = c * 60 + r, jx = ((k * 7) % 5) - 2;
      text(`${LAB[k % LAB.length]}：規格值${10 + ((k * 37) % 90)}`, 40 + c * 235 + jx, 20 + r * 16, 12, ink);
    }
    return chars;
  }
  if (pg === 9) {
    // 聊天 App 主視窗：左緣對話清單（名字＋右側時間＋一行預覽）。一般預覽不能遮；兩列個資對照（紅色、假資料）要遮，記成預期遮蔽
    const ink = '#1f2328', dim = '#57606a', line = '#d0d7de', RED = '#e00000';
    pageBg('#ffffff'); rect(0, 0, 360, H, '#f3f5f7'); rect(360, 0, 1, H, line);
    text('聊天', 20, 18, 20, ink, 700); rrect(16, 54, 328, 32, 16, '#ffffff', line); icon('search', 26, 60, 20, dim); text('搜尋', 54, 62, 14, dim);
    const ROWS = [['小隊長 9', '10:32', [['好的，明天見', 0]]], ['登山社 2026', '09:15', [['王小明', 1], ['：我的電話 ', 0], ['0912-000-123', 1]]], ['星砂 114', '昨天', [['照片', 0]]],
      ['社區管理群', '昨天', [['[貼圖]', 0]]], ['旅人 58', '星期二', [['那就這樣決定囉', 0]]], ['奇異果 77', '12/14', [['收到', 0]]], ['讀書會', '12/13', [['下週改到三樓會議室', 0]]],
      ['家族群組', '12/12', [['李美華', 1], ['：信箱 ', 0], ['meihua.li@example.com', 1]]], ['夜行貓 02', '12/11', [['收到，謝謝', 0]]], ['雲朵棉花糖', '12/10', [['好喔', 0]]],
      ['小組作業', '12/09', [['簡報檔已上傳', 0]]], ['像素狐狸', '12/08', [['[語音訊息]', 0]]]];
    ROWS.forEach(([n, tm, segs], i) => {
      const y = 104 + i * 64;
      if (i === 0) rrect(8, y - 8, 344, 58, 8, '#dde7f0');
      text(n, 20, y, 15, ink, 600); font(12); text(tm, 340 - g.measureText(tm).width, y + 2, 12, dim);
      let x = 20, w0 = 0; for (const [t, red] of segs) { const w = text(t, x, y + 24, 13, red ? RED : dim); x += w; w0 += w; }
      if (segs.some((sg) => sg[1])) EXP[pg].push([18, y + 21, w0 + 6, 20]);
    });
    // 右邊：目前打開的對話（一般內容，沒有個資；不放輸入框——輸入框依使用者決定要遮）
    text('小隊長 9', 384, 20, 17, ink, 700); text('線上', 384, 44, 12, '#2e8b57'); rect(361, 70, W - 361, 1, line);
    [['今天晚上要不要一起打副本？', 0], ['可以啊，八點上線', 1], ['好的，明天見', 0]].forEach(([t, me], i) => {
      const y = 110 + i * 70; font(15); const w = g.measureText(t).width + 28, x = me ? W - 40 - w : 384;
      rrect(x, y, w, 40, 14, me ? '#d6ecff' : '#eef1f4'); text(t, x + 14, y + 11, 15, ink);
    });
    return chars;
  }
  if (pg === 10) {
    // 值班交接看板：Ln-n／Ic 的誤遮檢查（左、中欄沒有個資）＋右欄 4 列紅色假個資對照（預期遮蔽）
    const ink = '#1f2328', dim = '#57606a', line = '#d0d7de', RED = '#e00000';
    pageBg('#ffffff'); text('值班交接看板', 40, 24, 24, ink, 700); text('更新：12/17 08:30', 300, 32, 14, dim); rect(0, 72, W, 1, line);
    text('交接事項', 40, 88, 15, dim, 700);
    ['周末值班表已更新，請各組確認', '高樓層值班請攜帶對講機', '張貼請假規定於一樓公布欄', '方案調整：請假一律線上申請', '白天值班人員請到櫃台簽到',
      '黃金週值班安排見附件', '陳列區值班改為兩人一組', '林道受傷通報流程已更新', '江邊步道受傷事件演練 週五', '金庫值班需雙人在場',
      '何時請假需主管核准？見規章', '程序更新：送醫前先通報主管', '許多同仁請假，請提早排班', '顧客受傷請立即通報值班主管', '陸續值班調整中，以公告為準',
      '游泳池值班救生員至少兩名', '溫度過高時請假可彈性處理', '馬上請假須於三日內補件', '石材區受傷防護手套已補齊', '安全講習：扭傷急救示範'].forEach((t, i) => text(t, 40, 120 + i * 44, 16, ink));
    rrect(700, 88, 520, 230, 10, '#f6f8fa', line); text('房源摘要', 720, 104, 15, dim, 700);
    ['高樓層、近公園、採光佳', '中樓層 · 有電梯 · 近市場', '低樓層、遠離大馬路、安靜', '高樓層，視野開闊，近捷運站'].forEach((t, i) => text(t, 720, 140 + i * 42, 16, ink));
    text('設施與工單', 700, 350, 15, dim, 700);
    ['會議室 #302 已預約', '停車場 B2-15 區', '櫃台 3 號 暫停服務', '工單 #4471 已結案', '倉庫 #2 盤點中', '版本 #12 發布說明', '電梯 2 號 保養中', '公車 307 路 改道'].forEach((t, i) => text(t, 700, 382 + i * 44, 16, ink));
    text('人員異動', 1340, 88, 15, dim, 700);
    [[['林俊豪', 1], [' 上午值班時扭傷腳踝，已送醫', 0]], [['王志明', 1], [' 請假兩天（家中有事）', 0]], [['停車證 ', 0], ['P-0518', 1], [' 借用中', 0]], [['倉管 ', 0], ['#318', 1], [' 本週代班', 0]]].forEach((segs, i) => {
      const y = 120 + i * 56; let x = 1340, w0 = 0;
      for (const [t, red] of segs) { const w = text(t, x, y, 16, red ? RED : ink); x += w; w0 += w; }
      EXP[pg].push([1338, y - 3, w0 + 6, 24]);
    });
    return chars;
  }
  if (pg === 11) {
    // 工單看板：「角色＋分隔符號＋名字」在同一格（v8.2 第一項）。紅色假名＝正例（預期遮蔽），其他格＝負例（有遮就算誤遮）。沒有頭像
    const ink = '#1f2328', dim = '#57606a', line = '#d0d7de', RED = '#e00000';
    const field = (segs, x, y, px, base) => { let w0 = 0; for (const [t, red] of segs) w0 += text(t, x + w0, y, px, red ? RED : base); if (segs.some((sg) => sg[1])) EXP[pg].push([x - 2, y - 3, w0 + 6, px + 8]); };
    pageBg('#ffffff'); rect(0, 0, W, 60, '#f6f8fa'); rect(0, 60, W, 1, line);
    text('維修工單看板', 24, 18, 20, ink, 700);
    field([['Sort by: Name', 0]], 640, 22, 13, dim); field([['By: system', 0]], 860, 22, 13, dim);
    field([['值班｜夜班', 0]], 1460, 22, 14, ink); field([['值班｜', 0], ['吳家豪', 1]], 1680, 22, 14, ink);
    const ROWS = [
      ['#1042 冷氣不冷', [[['師傅：', 0], ['林建宏', 1]], [['狀態：處理中', 0]], [['Front Desk | 2F', 0]]]],
      ['#1043 網路斷線', [[['師傅：待指派', 0]], [['類別｜網路', 0]], [['負責單位：資訊組', 0]]]],
      ['#1044 新進人員面試', [[['面試：', 0], ['張雅婷', 1]], [['面試：已完成', 0]], [['櫃台｜3 號窗口', 0]]]],
      ['#1045 套房租約到期', [[['承租人：', 0], ['陳冠宇', 1]], [['Status: Open', 0]]]],
      ['#1046 門禁卡補發', [[['負責人：', 0], ['王淑芬', 1]], [['櫃台｜', 0], ['鄭美玲', 1]]]],
      ['#1047 公文會簽', [[['承辦人：', 0], ['黃志明', 1]], [['狀態：待簽核', 0]]]],
      ['Ticket #1048 Printer jam', [[['Tech: ', 0], ['Kevin Lin', 1]], [['Tech: TBD', 0]]]],
      ['Ticket #1049 VPN access', [[['Assignee: ', 0], ['Amy Chen', 1]], [['Status: Closed', 0]]]]];
    ROWS.forEach(([title, fields], i) => {
      const y = 96 + i * 56; text(title, 40, y, 15, ink, 600);
      fields.forEach((segs, j) => field(segs, 420 + j * 340, y, 15, ink));
      rect(24, y + 38, W - 48, 1, line);
    });
    return chars;
  }
  if (pg === 12) {
    // 第 11 頁的延伸：其他角色詞＋全形直線（中文用全形「｜」、不加空白）。紅色假名＝正例（預期遮蔽），其他格＝負例（有遮就算誤遮）。沒有頭像
    const ink = '#1f2328', dim = '#57606a', line = '#d0d7de', RED = '#e00000';
    const field = (segs, x, y, px, base) => { let w0 = 0; for (const [t, red] of segs) w0 += text(t, x + w0, y, px, red ? RED : base); if (segs.some((sg) => sg[1])) EXP[pg].push([x - 2, y - 3, w0 + 6, px + 8]); };
    pageBg('#ffffff'); rect(0, 0, W, 60, '#f6f8fa'); rect(0, 60, W, 1, line);
    text('門市排班與聯絡窗口', 24, 18, 20, ink, 700);
    field([['業務｜高雄區', 0]], 1300, 22, 14, ink); field([['客服｜', 0], ['周雅琪', 1]], 1660, 22, 14, ink);
    const ROWS = [
      ['今日早班', [[['主管｜', 0], ['蔡明哲', 1]], [['主管｜會議室', 0]], [['客服｜線上服務', 0]]]],
      ['今日晚班', [[['業務｜', 0], ['許家瑋', 1]], [['業務｜林口店', 0]], [['組長｜待定', 0]]]],
      ['門市公告', [[['店長｜', 0], ['江美惠', 1]], [['店長｜推薦款', 0]]]],
      ['倉儲支援', [[['組長｜', 0], ['高志遠', 1]], [['主任｜出差中', 0]]]],
      ['總部聯絡', [[['主任｜', 0], ['歐陽志明', 1]]]],
      ['Front office', [[['Desk｜', 0], ['林佩珊', 1]], [['Desk｜Open', 0]]]]];
    ROWS.forEach(([title, fields], i) => {
      const y = 96 + i * 56; text(title, 40, y, 15, ink, 600);
      fields.forEach((segs, j) => field(segs, 420 + j * 340, y, 15, ink));
      rect(24, y + 38, W - 48, 1, line);
    });
    return chars;
  }
  if (pg === 13) {
    // 圖片很多的商店頁（PM 2026-12-17）：封面和海報上的美術字、紋理，在真實商店會被 det 找到框、rec 低信心而整塊遮掉（REC_LOW_CONF／REC_EMPTY）。
    // 每次繪製都從同一個種子開始：畫面是靜態的（雜訊每 tick 都一樣），不會因為紋理變化造成閃爍。所有顏色 R − G ≤ 100（見檔頭）。
    const IMG = (globalThis.__qaUsabImages ??= {}); IMG[pg] = [];
    const ink = '#e6e9f0', dim = '#9aa3b5', RED = '#e00000';
    let sd = 1301; const rnd = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
    const PAL = [[38, 70, 120], [24, 110, 120], [90, 60, 140], [30, 120, 80], [200, 150, 60], [60, 90, 170], [120, 150, 60], [170, 120, 190], [40, 40, 60], [220, 190, 120], [80, 170, 200], [150, 110, 70]];
    const rgb = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
    const grain = (x, y, w, h, n, al) => { for (let i = 0; i < n; i++) { const v = Math.floor(rnd() * 230); g.fillStyle = `rgba(${v},${v + 10},${v + 25},${al})`; g.fillRect(x + rnd() * w, y + rnd() * h, 1 + rnd() * 2, 1 + rnd() * 2); } };
    const field = (segs, x, y, px) => { let w0 = 0; for (const [t, red] of segs) w0 += text(t, x + w0, y, px, red ? RED : ink); if (segs.some((sg) => sg[1])) EXP[pg].push([x - 2, y - 3, w0 + 6, px + 8]); };
    // 背景：漸層、光源、山的剪影、偶爾一個人物剪影、細碎雜訊
    const scene = (x, y, w, h, k) => {
      IMG[pg].push([x, y, w, h]);
      const a = PAL[k % PAL.length], b = PAL[(k * 5 + 3) % PAL.length];
      const gr = g.createLinearGradient(x, y, x + w * (k % 2 ? 1 : 0.3), y + h); gr.addColorStop(0, rgb(a)); gr.addColorStop(1, rgb(b)); g.fillStyle = gr; g.fillRect(x, y, w, h);
      const lx = x + w * (0.55 + rnd() * 0.3), ly = y + h * (0.2 + rnd() * 0.2), rg = g.createRadialGradient(lx, ly, 4, lx, ly, h * 0.9);
      rg.addColorStop(0, 'rgba(255,245,215,0.55)'); rg.addColorStop(1, 'rgba(255,245,215,0)'); g.fillStyle = rg; g.fillRect(x, y, w, h);
      g.fillStyle = rgb(PAL[8], 0.75); g.beginPath(); g.moveTo(x, y + h); for (let i = 0; i <= 10; i++) g.lineTo(x + (w * i) / 10, y + h * (0.55 + rnd() * 0.3)); g.lineTo(x + w, y + h); g.closePath(); g.fill();
      if (k % 3 === 0) { const cx = x + w * (0.15 + rnd() * 0.2); g.fillStyle = 'rgba(20,24,36,0.85)'; g.beginPath(); g.arc(cx, y + h * 0.45, h * 0.09, 0, Math.PI * 2); g.fill(); g.fillRect(cx - h * 0.08, y + h * 0.53, h * 0.16, h * 0.4); }
      grain(x, y, w, h, Math.floor((w * h) / 30), 0.3);
    };
    // 美術字假標題（在圖片裡面）
    const art = (s, x, y, w, h, px, style) => {
      g.save(); g.textBaseline = 'middle'; g.textAlign = 'center'; const cx = x + w / 2, cy = y + h * 0.45;
      if (style === 'outline') { g.font = `900 ${px}px Impact, sans-serif`; g.lineWidth = px * 0.07; g.strokeStyle = '#f4f1e8'; g.strokeText(s, cx, cy); }
      else if (style === 'rotate') { g.translate(cx, cy); g.rotate(-0.14); g.font = `800 ${px}px sans-serif`; g.shadowColor = 'rgba(10,12,20,0.9)'; g.shadowOffsetX = 3; g.shadowOffsetY = 3; g.fillStyle = '#f2f6ff'; g.fillText(s, 0, 0); }
      else if (style === 'glow') { g.font = `700 ${px}px sans-serif`; g.shadowColor = 'rgba(120,230,255,0.95)'; g.shadowBlur = px * 0.5; g.fillStyle = '#eafcff'; g.fillText(s, cx, cy); g.fillText(s, cx, cy); }
      else if (style === 'serif') { g.font = `italic 900 ${px}px Georgia, serif`; const gr = g.createLinearGradient(0, cy - px / 2, 0, cy + px / 2); gr.addColorStop(0, '#fff4cf'); gr.addColorStop(1, '#c9a24a'); g.fillStyle = gr; g.lineWidth = px * 0.05; g.strokeStyle = '#2a2418'; g.strokeText(s, cx, cy); g.fillText(s, cx, cy); }
      else if (style === 'gradient') { g.translate(cx, cy); g.rotate(0.06); g.font = `900 ${px}px sans-serif`; const gr = g.createLinearGradient(-w / 2, 0, w / 2, 0); gr.addColorStop(0, '#9ef0ff'); gr.addColorStop(1, '#b48cff'); g.fillStyle = gr; g.fillText(s, 0, 0); }
      else if (style === 'vertical') { g.font = `900 ${px}px "Songti TC", serif`; g.fillStyle = '#fdf8ec'; g.shadowColor = 'rgba(0,0,0,0.6)'; g.shadowBlur = 6; [...s].forEach((ch, i) => g.fillText(ch, x + w * 0.8, y + px * 0.75 + i * px * 1.05)); }
      else if (style === 'spaced') { g.font = `300 ${px}px sans-serif`; g.fillStyle = 'rgba(255,255,255,0.92)'; const cs = [...s.toUpperCase()], sp = px * 0.55; const tw = cs.reduce((t, ch) => t + g.measureText(ch).width + sp, -sp); let xx = cx - tw / 2; g.textAlign = 'left'; for (const ch of cs) { g.fillText(ch, xx, cy); xx += g.measureText(ch).width + sp; } }
      else if (style === 'brush') { g.font = `900 ${px}px "Kaiti TC", "STKaiti", serif`; g.fillStyle = '#f7f1e1'; g.shadowColor = 'rgba(30,20,10,0.85)'; g.shadowOffsetX = 4; g.shadowOffsetY = 4; g.shadowBlur = 2; g.fillText(s, cx, cy); }
      else if (style === 'metal3d') { g.font = `900 ${px}px sans-serif`; for (let d = 7; d >= 1; d--) { g.fillStyle = `rgba(${30 + d * 6},${34 + d * 6},${48 + d * 6},1)`; g.fillText(s, cx + d, cy + d); }
        const gr = g.createLinearGradient(0, cy - px / 2, 0, cy + px / 2); [[0, '#f4f6fa'], [0.22, '#8a93a6'], [0.45, '#eef1f6'], [0.55, '#5c6578'], [0.8, '#cfd5e0'], [1, '#6d7689']].forEach(([o, c]) => gr.addColorStop(o, c)); g.fillStyle = gr; g.fillText(s, cx, cy); }
      else if (style === 'skew') { g.translate(cx, cy); g.transform(1, 0.22, -0.38, 1, 0, 0); g.font = `800 ${px}px Georgia, serif`; g.fillStyle = '#f6efe0'; g.shadowColor = 'rgba(0,0,0,0.7)'; g.shadowBlur = 8; g.fillText(s, 0, 0); }
      else if (style === 'lowcontrast') { g.font = `700 ${px}px sans-serif`; g.fillStyle = 'rgba(150,160,180,0.55)'; g.fillText(s, cx, cy); g.fillStyle = 'rgba(200,205,215,0.25)'; g.fillText(s, cx + 1, cy - 1); }
      else if (style === 'occlude') { g.font = `900 ${px}px "Songti TC", serif`; g.fillStyle = '#f3ead6'; g.fillText(s, cx, cy); g.fillStyle = 'rgba(22,26,38,0.92)'; g.beginPath(); g.ellipse(cx - w * 0.12, cy + px * 0.1, w * 0.09, px * 0.75, 0.3, 0, Math.PI * 2); g.fill(); g.fillRect(cx + w * 0.05, cy - px * 0.15, w * 0.05, px * 1.2); for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(${60 + i},${90 + i},${70 + i},0.5)`; g.fillRect(x + rnd() * w, cy - px * 0.6 + rnd() * px * 1.2, 2, 6 + rnd() * 10); } }
      else if (style === 'kana') { g.font = `800 ${px}px "Hiragino Mincho ProN", serif`; g.fillStyle = '#f8f4ff'; g.shadowColor = 'rgba(170,120,255,0.9)'; g.shadowBlur = px * 0.35; g.fillText(s, cx, cy); g.font = `400 ${Math.round(px * 0.42)}px serif`; g.fillText('— 夜 の 欠 片 —', cx, cy + px * 0.9); }
      else if (style === 'cropped') { g.font = `900 ${px}px Impact, sans-serif`; g.textAlign = 'left'; g.fillStyle = 'rgba(250,246,230,0.9)'; g.fillText(s, x - px * 0.4, y + h * 0.6); }
      g.restore(); chars += ns(s);
    };
    const badge = (s, x, y, bg, fg) => { g.save(); font(13, 800); const bw = g.measureText(s).width + 14; rrect(x, y, bw, 22, 4, bg); g.fillStyle = fg; g.textBaseline = 'top'; g.fillText(s, x + 7, y + 4); g.restore(); chars += ns(s); };
    // 版面：上方導覽、左側分類和帳戶、主視覺＋右側說明、無字截圖列、封面 2 列 × 5
    pageBg('#141824'); rect(0, 0, W, 64, '#1d2333'); icon('controller', 26, 14, 36, ink);
    let nx = 84; ['首頁', '探索', '願望清單 (3)', '點數商店', '新聞', '統計'].forEach((t) => { nx += text(t, nx, 22, 16, ink, 600) + 38; });
    rrect(1480, 16, 330, 32, 4, '#2b3450'); text('搜尋商店', 1494, 23, 14, dim); icon('search', 1776, 20, 24, ink);
    text('瀏覽分類', 28, 92, 15, ink, 700);
    ['動作', '冒險', '角色扮演', '策略', '模擬', '運動與競速', '獨立製作', '免費遊玩', '多人連線', '虛擬實境'].forEach((t, i) => text(t, 36, 126 + i * 32, 14, dim));
    text('依價格瀏覽', 28, 466, 15, ink, 700); ['NT$ 150 以下', 'NT$ 300 以下', '特價中'].forEach((t, i) => text(t, 36, 500 + i * 32, 14, dim));
    text('我的帳戶', 28, 640, 15, ink, 700); text('錢包餘額：NT$ 1,250', 36, 674, 14, dim); // 餘額要不要算預期遮蔽：等使用者的 v1 範圍裁定（D2，PM 12-17），先維持一般文字
    field([['帳號綁定手機：', 0], ['0918-372-645', 1]], 36, 706, 14); field([['收據寄送：', 0], ['yuchen.lai@example.com', 1]], 36, 738, 14); field([['收件人：', 0], ['陳家豪', 1]], 36, 770, 14);
    text('兌換序號', 36, 810, 14, dim); text('帳戶詳細資料', 36, 842, 14, dim);
    // 主視覺
    scene(290, 84, 1040, 380, 1); art('霧港奇譚', 290, 84, 1040, 300, 96, 'brush'); art('The Harbor of Mist', 290, 214, 1040, 200, 26, 'spaced'); badge('搶先體驗', 310, 100, '#e8c840', '#1d1a10');
    text('霧港奇譚', 1350, 92, 22, ink, 700);
    ['在被濃霧包圍的港口城市裡，追查失蹤燈塔守', '的線索。手繪場景、分支劇情與數十種謎題，', '每一次選擇都會改變結局。'].forEach((t, i) => text(t, 1350, 130 + i * 26, 15, dim));
    text('發行日期：2026 年 5 月 8 日', 1350, 230, 13, dim); text('開發者：北岸互動', 1350, 254, 13, dim); text('標籤：探索、解謎、劇情豐富', 1350, 278, 13, dim);
    rrect(1350, 320, 520, 56, 4, '#232a3d'); text('−40%', 1366, 338, 18, '#a4e06a', 800); text('NT$ 790', 1440, 330, 12, dim); text('NT$ 474', 1440, 346, 16, ink, 700); rrect(1700, 330, 156, 36, 4, '#4f8a3a'); text('加入購物車', 1722, 338, 15, '#f3fbe9', 700);
    // 截圖列：3 張無字截圖（只有紋理）＋聊天截圖、收據掃描（圖片裡的紅色假個資）
    const redAt = (segs, x, y, px, col, w0 = 0) => { for (const [t, red] of segs) { const w1 = text(t, x + w0, y, px, red ? RED : col); if (red) EXP[pg].push([x + w0 - 2, y - 3, w1 + 4, px + 7]); w0 += w1; } return w0; };
    scene(290, 476, 200, 92, 20);
    // 遊戲畫面截圖：小字 HUD、數字、任務文字（都不是個資）
    const hud = (x, y, k, jp) => { scene(x, y, 200, 92, k); g.save(); g.beginPath(); g.rect(x, y, 200, 92); g.clip();
      rect(x + 4, y + 4, 70, 8, 'rgba(20,24,36,0.7)'); rect(x + 5, y + 5, 46, 6, '#6fcf6a'); text(jp ? 'HP 1250/1600' : 'HP 980/1600', x + 78, y + 3, 9, '#f2f4f8');
      text(jp ? 'Lv.37 ソードマスター' : 'Lv.37 劍士', x + 6, y + 16, 9, '#e8ecf4'); text(jp ? 'クエスト：北の砦へ向かえ' : '任務：前往北方哨站', x + 6, y + 74, 9, '#f6e7a8');
      g.strokeStyle = 'rgba(240,244,250,0.7)'; g.lineWidth = 1; g.beginPath(); g.arc(x + 178, y + 20, 14, 0, Math.PI * 2); g.stroke(); text('N', x + 175, y + 4, 8, '#f2f4f8'); text('03:42', x + 160, y + 40, 10, '#f2f4f8', 700);
      g.font = '800 14px sans-serif'; g.fillStyle = '#ffe066'; g.fillText('-248', x + 96, y + 40); g.fillText('CRITICAL', x + 92, y + 54); chars += 12; g.restore(); };
    hud(714, 476, 22, false); hud(1138, 476, 24, true);
    { const x = 502, y = 476; scene(x, y, 200, 92, 21); rect(x + 6, y + 8, 188, 76, 'rgba(14,17,26,0.82)'); text('小隊頻道', x + 12, y + 12, 11, dim);
      redAt([['[隊長] 晚上 9 點集合', 0]], x + 12, y + 34, 12, ink); redAt([['電話 ', 0], ['0935-284-617', 1]], x + 12, y + 56, 12, ink); }
    { const x = 926, y = 476; IMG[pg].push([x, y, 200, 92]); rect(x, y, 200, 92, '#3a3f4a'); g.save(); g.translate(x + 100, y + 46); g.rotate(0.05); rect(-88, -40, 176, 80, '#ece6d6'); grain(-88, -40, 176, 80, 300, 0.12);
      text('收據 No. 20261217-08', -80, -34, 10, '#4a4438'); g.restore();
      // 歪斜 3°：預期遮蔽框用外接矩形（多留邊）
      // PM 12-18 裁定 (a)：圖片裡的姓名 OUT（墨色負例），格式化個資（電話）照遮
      g.save(); g.translate(x + 100, y + 46); g.rotate(0.05); text('收件人：', -80, -14, 12, '#2a2620'); text('黃淑芬', -32, -14, 12, '#2a2620'); text('電話：', -80, 8, 12, '#2a2620'); text('02-2758-3916', -44, 8, 12, RED); g.restore();
      EXP[pg].push([x + 44, y + 44, 112, 34]); } // 歪斜 3° 的外接矩形，各邊多留 6 px
    // 假證件照片（小字，可能讀不出來）和有顏色的介面卡片（不是圖片）
    { const x = 1350, y = 476; IMG[pg].push([x, y, 150, 92]); const gr = g.createLinearGradient(x, y, x + 150, y + 92); gr.addColorStop(0, '#cfdbe6'); gr.addColorStop(1, '#a9c1cf'); g.fillStyle = gr; g.fillRect(x, y, 150, 92);
      grain(x, y, 150, 92, 260, 0.15); rect(x + 8, y + 18, 40, 52, '#7d8fa0'); g.fillStyle = '#d7e0e8'; g.beginPath(); g.arc(x + 28, y + 36, 9, 0, Math.PI * 2); g.fill(); g.fillRect(x + 16, y + 48, 24, 22);
      text('居民證', x + 56, y + 8, 10, '#2c3a48', 700); redAt([['姓名 ', 0], ['陳冠宇', 0]], x + 56, y + 32, 10, '#2c3a48'); /* PM 12-18 (a)：圖片裡的姓名 OUT */ redAt([['身分證號', 0]], x + 56, y + 52, 9, '#2c3a48'); redAt([['F128473920', 1]], x + 56, y + 66, 10, '#2c3a48'); }
    { const x = 1520, y = 476; rrect(x, y, 370, 92, 8, '#1f6f6a'); text('會員專屬優惠已寄到', x + 16, y + 12, 14, '#e9fbf7', 700);
      redAt([['', 0], ['lai.yuchen@example.com', 1]], x + 16, y + 40, 14, '#e9fbf7'); redAt([['客服回撥 ', 0], ['0972-615-384', 1]], x + 16, y + 64, 13, '#e9fbf7'); }
    // 封面 2 列 × 5
    const GAMES = [['NEON TIDE', 'outline', 64, '−50%'], ['江湖令', 'metal3d', 60, 'NEW'], ['Mara Quinn', 'skew', 40, ''], ['雲隙牧歌', 'vertical', 28, '−75%'], ['KORVAX 9', 'glow', 52, ''],
      ['Pallid Lantern', 'lowcontrast', 34, '免費'], ['陳家老宅', 'occlude', 56, ''], ['$1,000,000 HEIST', 'rotate', 30, '−30%'], ['†ヨルノカケラ✦', 'kana', 32, ''], ['ZX-2049', 'cropped', 110, 'NEW']];
    const TAGS = ['動作 · 冒險', '射擊 · 科幻', '角色扮演 · 奇幻', '模擬 · 休閒', '策略 · 太空', '冒險 · 劇情', '解謎 · 手繪', '動作 · roguelike', '探索 · 平台', '策略 · 回合制'];
    const PRICE = ['NT$ 268', 'NT$ 398', 'NT$ 520', 'NT$ 99', 'NT$ 640', '免費遊玩', 'NT$ 318', 'NT$ 448', 'NT$ 210', 'NT$ 580'];
    GAMES.forEach(([t, st, px, bd], i) => {
      const x = 290 + (i % 5) * 322, y = 590 + Math.floor(i / 5) * 230;
      scene(x, y, 304, 142, 40 + i); g.save(); g.beginPath(); g.rect(x, y, 304, 142); g.clip(); art(t, x, y, 304, 142, px, st); g.restore();
      if (bd) badge(bd, x + 304 - 64, y + 110, bd === 'NEW' ? '#6ac7e8' : '#a4e06a', '#10202a');
      text(t, x, y + 150, 15, ink, 600); text(TAGS[i], x, y + 172, 12, dim); text(PRICE[i], x, y + 192, 14, ink);
    });
    return chars;
  }
  if (pg === 14) {
    // 縮圖很多的商店首頁（PM 12-17）：捲動橫幅（整條記成圖片區）＋ 6 列 × 9 個小封面。顏色規則和第 13 頁相同（R − G ≤ 100）
    const IMG = (globalThis.__qaUsabImages ??= {}); IMG[pg] = [];
    const ink = '#e6e9f0', dim = '#9aa3b5', RED = '#e00000';
    let sd = 7717; const rnd = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
    const PAL = [[38, 70, 120], [24, 110, 120], [90, 60, 140], [30, 120, 80], [200, 150, 60], [60, 90, 170], [120, 150, 60], [170, 120, 190], [40, 40, 60], [220, 190, 120], [80, 170, 200], [150, 110, 70]];
    const rgb = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
    const bg = (x, y, w, h, k, dens) => {
      const a = PAL[k % PAL.length], b = PAL[(k * 5 + 3) % PAL.length], gr = g.createLinearGradient(x, y, x + w, y + h); gr.addColorStop(0, rgb(a)); gr.addColorStop(1, rgb(b)); g.fillStyle = gr; g.fillRect(x, y, w, h);
      g.fillStyle = rgb(PAL[8], 0.7); g.beginPath(); g.moveTo(x, y + h); for (let i = 0; i <= 6; i++) g.lineTo(x + (w * i) / 6, y + h * (0.5 + rnd() * 0.35)); g.lineTo(x + w, y + h); g.closePath(); g.fill();
      for (let i = 0; i < (w * h) / dens; i++) { const v = Math.floor(rnd() * 230); g.fillStyle = `rgba(${v},${v + 10},${v + 25},0.3)`; g.fillRect(x + rnd() * w, y + rnd() * h, 1 + rnd() * 2, 1 + rnd() * 2); }
    };
    const T = ['RIFTBORN', '霜原遠征', 'Copper Saints', '夜行列車', 'GLIMMER', '機關迷城', 'Hollow Crown', '潮汐之子', 'VANTA', '赤月傳說', 'Moss & Iron', '天際農場', 'DRIFTLINE', '幽港', 'Echo Tower', '風之旅團', 'NOVA ZERO', '鏡湖', 'Ember Vale', '星海拓荒'];
    const ST = ['outline', 'glow', 'serif', 'rotate', 'metal3d', 'skew', 'lowcontrast', 'spaced'];
    const mini = (s, x, y, w, h, st, px) => {
      g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.textAlign = 'center'; g.textBaseline = 'middle'; const cx = x + w / 2, cy = y + h * 0.45;
      if (st === 'outline') { g.font = `900 ${px}px Impact, sans-serif`; g.lineWidth = px * 0.08; g.strokeStyle = '#f4f1e8'; g.strokeText(s, cx, cy); }
      else if (st === 'glow') { g.font = `700 ${px}px sans-serif`; g.shadowColor = 'rgba(120,230,255,0.95)'; g.shadowBlur = px * 0.5; g.fillStyle = '#eafcff'; g.fillText(s, cx, cy); }
      else if (st === 'serif') { g.font = `italic 900 ${px}px Georgia, serif`; g.fillStyle = '#f6e7b8'; g.fillText(s, cx, cy); }
      else if (st === 'rotate') { g.translate(cx, cy); g.rotate(-0.15); g.font = `800 ${px}px sans-serif`; g.fillStyle = '#f2f6ff'; g.fillText(s, 0, 0); }
      else if (st === 'metal3d') { g.font = `900 ${px}px sans-serif`; for (let d = 4; d >= 1; d--) { g.fillStyle = `rgba(${30 + d * 8},${34 + d * 8},${48 + d * 8},1)`; g.fillText(s, cx + d, cy + d); } g.fillStyle = '#dfe4ec'; g.fillText(s, cx, cy); }
      else if (st === 'skew') { g.translate(cx, cy); g.transform(1, 0.2, -0.35, 1, 0, 0); g.font = `800 ${px}px Georgia, serif`; g.fillStyle = '#f6efe0'; g.fillText(s, 0, 0); }
      else if (st === 'lowcontrast') { g.font = `700 ${px}px sans-serif`; g.fillStyle = 'rgba(150,160,180,0.55)'; g.fillText(s, cx, cy); }
      else { g.font = `300 ${px}px sans-serif`; g.fillStyle = 'rgba(255,255,255,0.9)'; g.fillText([...s.toUpperCase()].join(' '), cx, cy); }
      g.restore(); chars += ns(s);
    };
    pageBg('#141824'); rect(0, 0, W, 64, '#1d2333'); icon('controller', 26, 14, 36, ink);
    let nx = 84; ['首頁', '探索', '願望清單', '點數商店', '新聞'].forEach((t) => { nx += text(t, nx, 22, 16, ink, 600) + 38; });
    text('登入帳號：', 1480, 24, 13, dim); const ew = text('mei.ling.huang@example.com', 1548, 24, 13, RED); EXP[pg].push([1546, 21, ew + 4, 20]);
    // 捲動橫幅：每秒約 40 px 往左（Date.now()），整條記成圖片區
    IMG[pg].push([0, 76, W, 210]); const off = Math.floor(Date.now() / 25) % 540;
    g.save(); g.beginPath(); g.rect(0, 76, W, 210); g.clip();
    for (let i = -1; i < 5; i++) { const bx = i * 540 - off + 24; bg(bx, 80, 520, 200, 60 + ((i + 8) % 6), 40); mini(T[(i + 8) % 6], bx, 80, 520, 200, ST[(i + 8) % ST.length], 46); }
    g.restore();
    for (let r = 0; r < 6; r++) for (let c = 0; c < 9; c++) {
      const k = r * 9 + c, x = 24 + c * 212, y = 300 + r * 128;
      IMG[pg].push([x, y, 200, 72]); bg(x, y, 200, 72, k, 45); mini(T[k % T.length], x, y, 200, 72, ST[k % ST.length], 18 + (k % 4) * 3);
      if (k % 5 === 0) { rrect(x + 150, y + 50, 46, 18, 3, '#a4e06a'); text('-' + (10 + (k % 7) * 10) + '%', x + 156, y + 52, 11, '#10202a', 800); }
      text(T[k % T.length], x, y + 78, 12, ink); text(k % 6 === 0 ? '免費遊玩' : 'NT$ ' + (99 + ((k * 37) % 900)), x, y + 96, 11, dim);
    }
    return chars;
  }
  if (pg === 18) {
    // 遊戲啟動器的登入畫面：半透明欄位疊在美術圖上（前端 12-17，G v0.15 的左右收邊）。每次繪製都從同一個種子開始，畫面靜態。所有顏色 R − G ≤ 100（紅色控制組除外）。
    const IMG = (globalThis.__qaUsabImages ??= {}); IMG[pg] = [[0, 0, 1180, H]];
    const RED = '#e00000', ink = '#eef1f6', dim = '#b4bccb';
    let sd = 1801; const rnd = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
    const bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, 'rgb(40,70,120)'); bg.addColorStop(0.55, 'rgb(90,60,140)'); bg.addColorStop(1, 'rgb(30,120,80)'); g.fillStyle = bg; g.fillRect(0, 0, W, H);
    const lg = g.createRadialGradient(760, 300, 10, 760, 300, 900); lg.addColorStop(0, 'rgba(255,245,215,0.5)'); lg.addColorStop(1, 'rgba(255,245,215,0)'); g.fillStyle = lg; g.fillRect(0, 0, W, H);
    g.fillStyle = 'rgba(40,40,60,0.75)'; g.beginPath(); g.moveTo(0, H); for (let i = 0; i <= 24; i++) g.lineTo((W * i) / 24, H * (0.58 + rnd() * 0.25)); g.lineTo(W, H); g.closePath(); g.fill();
    for (let i = 0; i < Math.floor((W * H) / 30); i++) { const v = Math.floor(rnd() * 230); g.fillStyle = `rgba(${v},${v + 10},${v + 25},0.3)`; g.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 2, 1 + rnd() * 2); }
    // 左邊：遊戲標題和公告（美術圖的一部分）
    g.save(); g.shadowColor = 'rgba(255,240,200,0.8)'; g.shadowBlur = 18; text('星落邊境', 120, 120, 96, '#f4ead2', 900); g.restore();
    text('冬季改版「霜燼之境」12 月 20 日上線', 120, 820, 20, ink, 600); text('限時活動：連續登入 7 天領取專屬外觀', 120, 860, 18, dim); text('伺服器維護公告：12/19 06:00–10:00', 120, 896, 18, dim);
    // 右邊：半透明登入面板
    const PX = 1280, FW = 480;
    rrect(1240, 110, 560, 880, 14, 'rgba(10,14,24,0.35)', 'rgba(255,255,255,0.18)'); text('登入帳號', PX, 140, 26, ink, 700);
    // dark：圖上的深色物件（樹幹剪影），在欄位底下、和欄位值的某個字重疊；clip：值太長時欄位只露出一段
    const fieldArt = (label, y, val, opt = {}) => {
      const w = opt.w ?? FW, fy = y + 24, fh = 44; text(label, PX, y, 14, dim, 600);
      if (opt.dark) { g.fillStyle = 'rgba(12,14,22,0.96)'; g.fillRect(PX + opt.dark[0], fy - 40, opt.dark[1], fh + 80); }
      rrect(PX, fy, w, fh, 6, 'rgba(255,255,255,0.10)', 'rgba(255,255,255,0.35)');
      font(18); const tw = g.measureText(val).width, cx0 = PX + 10, cx1 = PX + w - 10;
      const tx = opt.scroll === 'end' ? cx1 - tw : PX + 12;
      g.save(); g.beginPath(); g.rect(cx0, fy, cx1 - cx0, fh); g.clip(); text(val, tx, fy + 12, 18, opt.red === false ? ink : RED); g.restore();
      if (opt.red !== false) { const v0 = Math.max(tx, cx0), v1 = Math.min(tx + tw, cx1); EXP[pg].push([Math.floor(v0) - 2, fy + 8, Math.ceil(v1 - v0) + 4, 27]); }
    };
    fieldArt('帳號（電子郵件）', 200, 'kai.wen.lo@example.com'); /* [input][format] */
    fieldArt('密碼', 290, '••••••••••', { red: false }); /* 密碼圓點：中性 */
    fieldArt('真實姓名', 380, '江品妍', { dark: [8, 28] }); /* [input] 第一個字在深色物件上 */
    fieldArt('緊急聯絡人', 470, '林子謙', { dark: [44, 30] }); /* [input] 最後一個字在深色物件上 */
    fieldArt('備用電子郵件', 560, 'chen.yuting.workmail.2026@example.com', { w: 300, scroll: 'end' }); /* [input][format] 開頭被切掉一半 */
    fieldArt('收件地址', 650, '台北市信義區松仁路 100 號 12 樓之 3', { w: 300 }); /* [input] 結尾被切掉一半 */
    fieldArt('手機', 740, '0928-536-174'); /* [input][format] */
    rrect(PX, 840, 18, 18, 3, null, dim); text('記住我', PX + 28, 840, 15, ink); text('忘記密碼？', PX + FW - 80, 840, 15, '#c9d6ff');
    rrect(PX, 880, FW, 48, 8, 'rgba(240,200,110,0.95)'); text('登入', PX + FW / 2 - 18, 893, 18, '#1d1a12', 700);
    text('還沒有帳號？立即註冊', PX + 160, 946, 15, dim);
    return chars;
  }
  if (pg === 15 || pg === 16 || pg === 17 || pg === 19 || pg === 20) {
    const RED = '#e00000', ink = '#1f2328', dim = '#57606a', line = '#d0d7de', hint = '#8c959f';
    // segs：[[文字, 紅?], …] 依序畫在同一行；紅色片段各自記成預期遮蔽
    const segRow = (segs, x, y, px, base, w = 400) => { let w0 = 0; for (const [t, red] of segs) { const w1 = text(t, x + w0, y, px, red ? RED : base, w); if (red) EXP[pg].push([x + w0 - 2, y - 3, w1 + 4, px + 7]); w0 += w1; } return w0; };
    if (pg === 15) {
      // 表單輸入欄位：標籤在上，欄位框裡是值
      pageBg('#f6f8fa'); rect(0, 0, W, 60, '#ffffff'); rect(0, 60, W, 1, line); text('會員註冊', 40, 18, 20, ink, 700); text('步驟 2 / 3：基本資料', 1600, 22, 14, dim);
      // 沒有標籤的欄位（頁首的快速登入框，前端 12-17 建議）
      rrect(1080, 12, 380, 36, 6, '#ffffff', line); icon('user', 1090, 18, 22, dim); segRow([['lin.yating88@example.com', true]], 1122, 21, 15, ink); /* [input][format] 無標籤 */
      rrect(1470, 12, 110, 36, 6, '#ffffff', line); text('••••••••', 1482, 20, 16, ink); /* 密碼圓點：不是紅色控制組（v1 屬於輸入欄位的值，計分時算中性） */
      rrect(260, 90, 1400, 940, 10, '#ffffff', line);
      const fieldBox = (label, x, y, w, val, opt = {}) => {
        text(label, x, y, 14, ink, 600); rrect(x, y + 24, w, 40, 6, opt.bg ?? '#ffffff', opt.border ?? line);
        if (val === null) text(opt.placeholder ?? '', x + 12, y + 35, 15, hint); // 只有提示文字：負例
        else segRow([[val, true]], x + 12, y + (opt.px ? 44 - opt.px / 2 : 35), opt.px ?? 16, ink, opt.weight ?? 400);
      };
      const L = 300, R = 980, FW = 620;
      fieldBox('帳號', L, 120, FW, 'lin_yating88'); /* [input] */ fieldBox('密碼', R, 120, FW, 'Tq7!mR2#xz'); /* [input] 已按「顯示密碼」 */ icon('lens', R + FW - 36, 152, 22, dim); text('顯示密碼', R + FW - 100, 192, 12, dim);
      fieldBox('電子郵件', L, 220, FW, 'lin.yating88@example.com'); /* [input][format] */ fieldBox('手機', R, 220, FW, '0912-468-357'); /* [input][format] */
      fieldBox('姓名', L, 320, FW, '林雅婷'); /* [input] */ fieldBox('生日', R, 320, FW, '1994/08/17'); /* [input] */
      fieldBox('身分證字號', L, 420, FW, 'A223456781'); /* [input][format] */ fieldBox('信用卡號', R, 420, FW, '4111 1111 1111 1111'); /* [input][money] 公開的測試卡號，檢查碼有效（PM 12-17） */
      fieldBox('地址', L, 520, FW * 2 + 60, '台北市大安區和平東路二段 106 號 5 樓'); /* [input] */
      // 範圍內但讀不出來：字很小（8 px）、淺色底的自動填入欄位
      fieldBox('備用聯絡 email（自動填入）', L, 620, FW, 'y.lin.backup@example.net', { px: 8, bg: '#fbeeee', border: '#e8cfcf' }); /* [input][format] 小字低對比 */
      fieldBox('公司名稱（選填）', R, 620, FW, null, { placeholder: '請輸入公司名稱' });
      // 同類的小字自動填入欄位（PM 12-17：v1 必須通過的控制組，不只測一個值）
      fieldBox('備用手機（自動填入）', L, 710, FW, '0987-216-453', { px: 8, bg: '#fbeeee', border: '#e8cfcf' }); /* [input][format] 小字低對比 */
      fieldBox('證件號碼（自動填入）', R, 710, FW, 'B124680351', { px: 8, bg: '#fbeeee', border: '#e8cfcf' }); /* [input][format] 小字低對比，檢查碼有效 */
      fieldBox('備註', L, 800, FW * 2 + 60, null, { placeholder: '例如：希望的聯絡時間、送貨注意事項' });
      text('密碼需 8 碼以上，包含英文字母與數字。手機號碼將用於登入驗證。', L, 884, 13, dim);
      icon('check', L, 912, 20, '#1f883d'); text('我已閱讀並同意服務條款與隱私權政策', L + 30, 914, 14, ink); icon('check', L, 942, 20, dim); text('訂閱電子報與優惠通知', L + 30, 944, 14, ink);
      rrect(L, 976, 200, 44, 6, '#1f883d'); text('建立帳號', L + 64, 988, 16, '#ffffff', 700); rrect(L + 220, 976, 160, 44, 6, '#ffffff', line); text('上一步', L + 272, 988, 16, ink);
      text('客服專線 0800-012-345（週一至週五 9:00–18:00） · 客服信箱 service@example.com', 260, 1046, 13, dim); /* 公司電話和共用信箱：v1 範圍外（使用者 12-17），墨色負例 */
      return chars;
    }
    if (pg === 20) {
      // 購物車／結帳（PM 12-17 裁定：購物車、結帳、訂單紀錄的金額是自己的消費，要遮；商品列表和商品頁的價格不遮）。商城名稱是虛構的。
      // 紅色 [money]：購物車每項的小計、商品小計、運費、折扣、應付總額、最近訂單的金額。墨色負例：數量、免運門檻、訂單編號、日期、推薦商品的價格。
      const IMG = (globalThis.__qaUsabImages ??= {}); IMG[pg] = [];
      pageBg('#f6f7f9'); rect(0, 0, W, 64, '#ffffff'); rect(0, 64, W, 1, line); text('範例商城', 32, 18, 22, '#0b6e4f', 700);
      rrect(260, 14, 900, 36, 18, '#f1f3f5'); icon('search', 276, 20, 22, dim); text('搜尋商品、品牌', 308, 22, 14, hint);
      icon('user', 1700, 18, 26, dim); text('會員中心', 1732, 22, 14, ink); icon('grid4', 1830, 18, 26, dim);
      text('購物車（3）', 40, 90, 24, ink, 700); text('1 購物車  ›  2 填寫資料  ›  3 付款', 1400, 96, 14, dim);
      rrect(40, 140, 1180, 470, 10, '#ffffff', line);
      [['保溫隨行杯 500ml（霧灰）', '2', 'NT$ 1,180', 211], ['無線充電座 15W', '1', 'NT$ 790', 212], ['手沖咖啡濾杯組', '1', 'NT$ 1,350', 213]].forEach(([n, q, sub2, seed], i) => {
        const y = 164 + i * 140; thumb(64, y, 110, 110, seed, false); IMG[pg].push([64, y, 110, 110]);
        text(n, 200, y + 10, 17, ink, 600); text('規格：標準', 200, y + 42, 13, dim);
        rrect(200, y + 70, 120, 34, 6, '#ffffff', line); text('－', 212, y + 76, 16, dim); text(q, 254, y + 76, 16, ink); text('＋', 292, y + 76, 16, dim); /* 數量：墨色 */
        text('小計', 900, y + 10, 13, dim); segRow([[sub2, true]], 900, y + 34, 20, ink, 600); /* [money] 購物車小計 */
        text('刪除', 1140, y + 10, 13, '#0969da'); if (i < 2) rect(64, y + 128, 1132, 1, '#eaeef2'); });
      // 訂單摘要
      rrect(1260, 140, 620, 470, 10, '#ffffff', line); text('訂單摘要', 1288, 164, 18, ink, 700);
      const sumRow = (label, val, y, big) => { text(label, 1288, y, big ? 17 : 15, big ? ink : dim, big ? 700 : 400); segRow([[val, true]], 1640, y - (big ? 4 : 0), big ? 26 : 16, ink, big ? 700 : 400); };
      sumRow('商品小計', 'NT$ 3,320', 214); /* [money] */ sumRow('運費', 'NT$ 80', 260); /* [money] */ sumRow('折價券', '-NT$ 150', 306); /* [money] */
      rect(1288, 350, 564, 1, line); sumRow('應付總額', 'NT$ 3,250', 376, true); /* [money] */
      text('再買 NT$ 680 即享免運（滿 NT$ 4,000）', 1288, 436, 13, '#0b6e4f'); /* 行銷門檻：範圍外 */
      rrect(1288, 470, 564, 50, 8, '#0b6e4f'); text('前往結帳', 1520, 484, 18, '#ffffff', 700);
      text('付款方式：信用卡、行動支付、超商取貨付款', 1288, 540, 13, dim);
      // 最近訂單
      rrect(40, 640, 820, 260, 10, '#ffffff', line); text('最近訂單', 68, 664, 18, ink, 700);
      ['訂單編號', '日期', '狀態', '金額'].forEach((t, i) => text(t, [68, 300, 460, 640][i], 704, 13, dim, 600)); rect(68, 726, 764, 1, line);
      [['#20261212-5521', '12/12', '已送達', 'NT$ 1,460'], ['#20261128-0917', '11/28', '已送達', 'NT$ 2,035'], ['#20261103-3346', '11/03', '已取消', 'NT$ 640']].forEach(([no, d, st, amt], i) => {
        const y = 742 + i * 50; text(no, 68, y, 15, ink); text(d, 300, y, 15, ink); text(st, 460, y, 15, ink); segRow([[amt, true]], 640, y, 15, ink); /* [money] 訂單金額 */ });
      // 推薦商品（墨色負例：商品價格是範圍外）
      rrect(900, 640, 980, 400, 10, '#ffffff', line); text('你可能也喜歡', 928, 664, 18, ink, 700);
      [['陶瓷馬克杯', 'NT$ 390'], ['不鏽鋼吸管組', 'NT$ 199'], ['研磨咖啡豆 250g', 'NT$ 450'], ['桌上型小風扇', 'NT$ 690']].forEach(([n, pr], i) => {
        const x = 928 + i * 236; thumb(x, 704, 212, 212, 220 + i, false); IMG[pg].push([x, 704, 212, 212]); text(n, x, 928, 15, ink); text(pr, x, 956, 17, ink, 700); text('加入購物車', x, 990, 13, '#0969da'); });
      // 聯絡資訊（公司電話和共用信箱：v1 範圍外，墨色負例）
      text('聯絡我們', 40, 930, 15, ink, 700); text('門市電話 02-2771-0000　免付費服務電話 0800-000-123', 40, 962, 13, dim);
      text('客服信箱 support@shop.example　訂單通知由 noreply@shop.example 寄出', 40, 990, 13, dim); text('合作提案 info@shop.example', 40, 1018, 13, dim);
      return chars;
    }
    if (pg === 19) {
      // 網路銀行的帳戶總覽（使用者 12-17 的 v1 範圍裁定：自己的錢要遮，商品價格不遮）。銀行名稱是虛構的。
      // 紅色 [money]：帳號、餘額、交易金額、交易後餘額、卡號、應繳金額。墨色負例：日期、交易說明、利率、匯率、行銷活動的金額、優惠商品的價格。
      pageBg('#f4f6f9'); rect(0, 0, W, 64, '#16324f'); text('範例銀行', 32, 18, 22, '#ffffff', 700); text('網路銀行', 140, 23, 15, '#c8d6e5');
      let nx = 420; ['帳戶總覽', '轉帳', '信用卡', '外匯', '理財', '設定'].forEach((t, i) => { nx += text(t, nx, 22, 15, i === 0 ? '#ffffff' : '#c8d6e5', i === 0 ? 700 : 400) + 40; });
      text('上次登入：2026/12/17 09:12', 1500, 24, 13, '#c8d6e5'); rrect(1780, 16, 104, 32, 6, null, '#c8d6e5'); text('登出', 1814, 22, 14, '#ffffff');
      // 存款帳戶卡片
      rrect(40, 96, 900, 250, 10, '#ffffff', line); text('活期儲蓄存款', 68, 120, 18, ink, 700);
      text('帳號', 68, 160, 14, dim); segRow([['012-345-678901-2', true]], 150, 158, 16, ink); /* [money] 帳號 */
      text('可用餘額', 68, 210, 14, dim); segRow([['NT$ 86,420', true]], 68, 236, 34, ink, 700); /* [money] */
      text('帳戶餘額', 520, 210, 14, dim); segRow([['NT$ 88,920', true]], 520, 240, 22, ink, 600); /* [money] */
      text('年利率 1.20%（活儲牌告）', 68, 300, 13, dim);
      rrect(700, 288, 100, 34, 6, '#16324f'); text('轉帳', 730, 295, 15, '#ffffff', 700); rrect(812, 288, 100, 34, 6, '#ffffff', line); text('明細', 842, 295, 15, ink);
      // 信用卡卡片
      rrect(980, 96, 900, 250, 10, '#ffffff', line); text('信用卡', 1008, 120, 18, ink, 700); text('（已開啟「顯示完整卡號」）', 1080, 124, 13, dim);
      text('卡號', 1008, 160, 14, dim); segRow([['5200 8361 4729 0310', true]], 1090, 158, 16, ink); /* [money] 卡號，檢查碼有效 */
      text('本期應繳', 1008, 210, 14, dim); segRow([['NT$ 12,345', true]], 1008, 236, 34, ink, 700); /* [money] */
      text('最低應繳', 1460, 210, 14, dim); segRow([['NT$ 1,235', true]], 1460, 240, 22, ink, 600); /* [money] */
      text('繳款截止日 2026/12/28', 1008, 300, 13, dim);
      // 交易明細
      rrect(40, 376, 1240, 640, 10, '#ffffff', line); text('最近交易', 68, 400, 18, ink, 700); text('活期儲蓄存款', 170, 404, 13, dim);
      const cols = [68, 220, 760, 1020]; ['日期', '說明', '金額', '交易後餘額'].forEach((t, i) => text(t, cols[i], 446, 13, dim, 600)); rect(68, 470, 1184, 1, line);
      [['12/17', '超市消費', '-NT$ 1,280', 'NT$ 88,920'], ['12/16', '電費代繳', '-NT$ 2,416', 'NT$ 90,200'], ['12/15', '薪資轉入', '+NT$ 52,000', 'NT$ 92,616'],
       ['12/14', '跨行提款', '-NT$ 3,000', 'NT$ 40,616'], ['12/12', '網路購物', '-NT$ 899', 'NT$ 43,616'], ['12/10', '捷運票卡加值', '-NT$ 500', 'NT$ 44,515'],
       ['12/08', '電信費自動扣繳', '-NT$ 1,099', 'NT$ 45,015'], ['12/05', '存款利息', '+NT$ 37', 'NT$ 46,114']].forEach(([d, desc, amt, bal], i) => {
        const y = 486 + i * 64; text(d, cols[0], y + 10, 15, ink); text(desc, cols[1], y + 10, 15, ink);
        segRow([[amt, true]], cols[2], y + 10, 15, ink); /* [money] 交易金額 */ segRow([[bal, true]], cols[3], y + 10, 15, ink); /* [money] 交易後餘額 */
        rect(68, y + 50, 1184, 1, '#eaeef2'); });
      // 右下：匯率和行銷（墨色負例）
      rrect(1320, 376, 560, 300, 10, '#ffffff', line); text('今日匯率（現金賣出）', 1348, 400, 16, ink, 700);
      [['美元 USD', '32.85'], ['日圓 JPY', '0.2165'], ['歐元 EUR', '35.12'], ['人民幣 CNY', '4.561']].forEach(([c, r], i) => { const y = 444 + i * 52; text(c, 1348, y, 15, ink); text(r, 1720, y, 15, ink); rect(1348, y + 36, 504, 1, '#eaeef2'); });
      rrect(1320, 700, 560, 316, 10, '#e9f1fb', '#c6d8ee'); text('信用卡新戶首刷禮', 1348, 724, 18, '#16324f', 700);
      text('核卡 30 天內刷滿 NT$ 3,000，送 NT$ 300 刷卡金', 1348, 760, 14, ink);
      text('精選商品（分期 0 利率）', 1348, 810, 15, '#16324f', 700);
      [['藍牙降噪耳機', 'NT$ 4,990'], ['行動電源 20000mAh', 'NT$ 890'], ['氣炸鍋 5.5L', 'NT$ 2,680']].forEach(([n, pr], i) => { const y = 846 + i * 50; text(n, 1348, y, 15, ink); text(pr, 1720, y, 15, ink); }); /* 商品價格：範圍外 */
      text('活動詳情與注意事項請見官網公告', 1348, 990, 12, dim);
      text('24 小時客服專線 0800-017-017 · 信用卡掛失專線 (02) 2182-1999 · 客服信箱 support@bank.example', 40, 1040, 13, dim); /* 公司電話和共用信箱：v1 範圍外，墨色負例 */
      return chars;
    }
    if (pg === 16) {
      // 個人資料頁
      pageBg('#ffffff'); rect(0, 0, 280, H, '#f6f8fa'); rect(280, 0, 1, H, line); text('帳戶設定', 28, 28, 20, ink, 700);
      ['個人資料', '隱私權', '通知', '付款方式', '登入紀錄', '已連結的服務'].forEach((t, i) => { if (i === 0) rrect(16, 80 + i * 44, 248, 36, 6, '#e7ecf2'); text(t, 32, 88 + i * 44, 15, ink); });
      text('個人資料', 340, 32, 24, ink, 700); avatar(340, 90, 96, 7); text('更換頭像', 456, 124, 14, '#0969da');
      const row = (label, segs, y) => { text(label, 340, y, 14, dim); segRow(segs, 520, y, 16, ink); rect(340, y + 34, 900, 1, '#eaeef2'); };
      row('顯示名稱（暱稱）', [['小雅 Ya', false]], 230);
      row('真實姓名', [['林雅婷', true]], 290); /* [profile] */
      row('手機', [['0912-468-357', true]], 350); /* [profile][format] */
      row('電子郵件', [['lin.yating88@example.com', true]], 410); /* [format] */
      row('國籍', [['中華民國（臺灣）', false]], 470);
      row('會員等級', [['金卡會員（有效至 2027/12/31）', false]], 530);
      row('註冊日期', [['2021 年 3 月 4 日', false]], 590);
      row('介面語言', [['繁體中文', false]], 650);
      rrect(340, 700, 120, 38, 6, '#1f883d'); text('儲存變更', 360, 709, 15, '#ffffff', 700);
      text('最近登入', 1320, 90, 18, ink, 700);
      [['MacBook Pro · Chrome', '台北市', '今天 14:32'], ['iPhone 15 · App', '新北市', '昨天 22:10'], ['Windows 11 · Edge', '台中市', '12 月 14 日'], ['iPad · Safari', '高雄市', '12 月 9 日']].forEach(([d, c, t], i) => {
        const y = 136 + i * 64; rrect(1320, y, 540, 54, 6, '#f6f8fa'); text(d, 1336, y + 8, 14, ink, 600); text(c + ' · ' + t, 1336, y + 30, 13, dim); });
      return chars;
    }
    // 第 17 頁：網址列和分頁標題（類似第 0 頁的瀏覽器框架），下方是歷史紀錄頁
    const bar = '#dfe3e8', bar2 = '#f1f3f5';
    pageBg('#ffffff'); rect(0, 0, W, 44, bar); icon('traffic', 14, 2, 40, dim);
    const tabs = [[['收件匣 (3) - ', false], ['lin.yating88@example.com', true], [' - 郵件', false]], [['天氣預報 - 台北市', false]], [['訂單明細 #20261217-8841', false]], [['歷史紀錄', false]]];
    let tx = 90; tabs.forEach((segs, i) => { font(13); const tw = segs.reduce((a, [t]) => a + g.measureText(t).width, 0), w = tw + 56; rrect(tx, 6, w, 38, 8, i === 3 ? bar2 : null); favicon(tx + 10, 15, 18, i % 4); segRow(segs, tx + 34, 17, 13, ink); tx += w + 4; }); /* [format] 分頁標題 */
    rect(0, 44, W, 48, bar2); ['back', 'fwd', 'reload', 'home'].forEach((k, i) => icon(k, 14 + i * 40, 56, 24, dim));
    rrect(180, 51, 1360, 34, 17, '#e8eaed'); icon('shield', 194, 58, 20, dim);
    segRow([['mail.example/u/0/#inbox?account=', false], ['lin.yating88%40example.com', true], ['&view=list', false]], 224, 60, 14, ink); /* [format] 網址參數（%40 編碼） */
    icon('star', 1560, 56, 24, dim); icon('kebab', 1830, 56, 24, dim);
    text('歷史紀錄', 60, 120, 22, ink, 700); rrect(1300, 116, 520, 36, 18, '#f1f3f4'); icon('search', 1314, 122, 22, dim); text('搜尋歷史紀錄', 1346, 125, 14, hint);
    text('今天 - 2026 年 12 月 17 日', 60, 176, 15, dim, 600);
    const HIST = [
      ['17:02', '郵件 - 收件匣', [['mail.example/inbox?user=', false], ['lin.yating88@example.com', true]]], /* [format] */
      ['16:48', '新聞 - 寒流來襲 週末低溫', [['news.example/2026/12/17/weather-cold-front', false]]],
      ['16:31', '包裹追蹤', [['shop.example/track?phone=', false], ['0912468357', true], ['&carrier=home', false]]], /* [format] */
      ['16:05', '搜尋：聖誕節 活動', [['search.example/results?q=%E8%81%96%E8%AA%95%E7%AF%80+%E6%B4%BB%E5%8B%95', false]]],
      ['15:40', '線上申辦 - 第 2 步', [['gov.example/apply/step2?id=', false], ['A223456781', true]]], /* [format] */
      ['15:12', '會議紀錄草稿 - 線上文件', [['docs.example/document/d/meeting-notes-draft/edit', false]]],
      ['14:55', '訂單明細 #20261217-8841', [['shop.example/order/20261217-8841', false]]],
      ['14:20', '影片 - 十分鐘學會手沖咖啡', [['video.example/watch?v=k3J9xQ2a', false]]],
      ['13:47', '地圖 - 台北 101', [['maps.example/place/taipei-101/@25.0339,121.5645,17z', false]]],
      ['11:30', '天氣預報 - 台北市', [['weather.example/tw/taipei?unit=c', false]]],
    ];
    HIST.forEach(([t, title, segs], i) => { const y = 216 + i * 72; rect(60, y + 60, 1800, 1, '#eaeef2'); text(t, 60, y + 8, 13, dim); favicon(130, y + 6, 20, i % 4); text(title, 166, y + 4, 15, ink); segRow(segs, 166, y + 30, 13, dim); });
    return chars;
  }
  // 第 4 頁：原生桌面程式（沒有瀏覽器框）：自訂標題列、左側欄、大張主視覺加疊字
  pageBg('#1b1f27'); rect(0, 0, W, 36, '#11141a'); icon('controller', 12, 6, 24, '#b8c4d0');
  let x = 50; ['商店', '收藏庫', '社群', '個人檔案'].forEach((t, i) => { x += text(t, x, 8, 15, i === 1 ? '#ffffff' : '#9aa7b4', i === 1 ? 700 : 400) + 34; });
  ['bell', 'chat', 'user'].forEach((k, i) => icon(k, 1640 + i * 40, 6, 24, '#b8c4d0')); rect(1792, 18, 16, 2, '#9aa7b4'); g.strokeStyle = '#9aa7b4'; g.lineWidth = 1.5; g.strokeRect(1834, 11, 14, 14); icon('x', 1870, 8, 20, '#9aa7b4');
  rect(0, 36, 320, H - 36, '#20252e'); rrect(12, 50, 296, 32, 4, '#2b313c'); icon('search', 20, 55, 22, '#9aa7b4'); text('搜尋收藏庫', 50, 57, 14, '#9aa7b4');
  text('最近', 16, 100, 13, '#7a8794', 700);
  ['迷霧森林物語', '機甲聯盟 2', '像素農場', '深海探險隊', '城市建築師', '星際拓荒者：黎明', '雲端賽車', '古城謎案', '節奏大師 DX', '荒島求生'].forEach((t, i) => { const y = 126 + i * 40; thumb(16, y, 28, 28, 60 + i, false); text(t, 54, y + 5, 14, i === 0 ? '#ffffff' : '#c3ccd5'); });
  text('全部（48）', 16, 540, 13, '#7a8794', 700); icon('down', 100, 540, 14, '#7a8794');
  thumb(320, 36, W - 320, 560, 77, true);
  logoText('迷霧森林物語', 360, 410, 64); text('第二章：迷途之光', 362, 492, 22, '#e6ecf2');
  rrect(360, 620, 180, 54, 4, '#2f9e5b'); text('開始遊戲', 400, 636, 20, '#ffffff', 700); icon('gear', 560, 632, 30, '#b8c4d0'); icon('star', 604, 632, 30, '#b8c4d0');
  text('遊玩時間', 700, 624, 13, '#7a8794'); text('32.5 小時', 700, 644, 15, '#dfe6ec'); text('最後遊玩', 860, 624, 13, '#7a8794'); text('今天', 860, 644, 15, '#dfe6ec'); text('成就', 980, 624, 13, '#7a8794'); text('18 / 42', 980, 644, 15, '#dfe6ec');
  text('動態', 360, 712, 18, '#ffffff', 700);
  for (let i = 0; i < 3; i++) { const y = 750 + i * 100; thumb(360, y, 150, 84, 90 + i, i === 1); text(['更新 1.4.2 已推出', '冬季活動開跑', '開發者日誌 #12'][i], 530, y + 6, 16, '#ffffff'); text(['修正存檔問題，並改善大地圖效能。', '限時任務與新服裝，至 1 月 5 日止。', '下一章的場景設計與配樂幕後。'][i], 530, y + 36, 14, '#a8b4c0'); }
  rect(1640, 600, 280, 480, '#20252e'); text('好友', 1656, 612, 14, '#7a8794', 700);
  for (let i = 0; i < 6; i++) { const y = 644 + i * 56; avatarX(1656, y, 40, 30 + i); text(['玩家 7731', '夜行貓 02', '旅人 58', '小隊長 9', '星砂 114', '無名 3'][i], 1706, y + 2, 14, '#dfe6ec'); text(['遊戲中：像素農場', '線上', '離開', '遊戲中：機甲聯盟 2', '線上', '離線'][i], 1706, y + 22, 12, i % 3 === 2 ? '#7a8794' : '#8fd3a8'); }
  text('好友與聊天', 1640, 1040, 14, '#c3ccd5'); icon('chat', 1600, 1036, 24, '#c3ccd5');
  return chars;
}
