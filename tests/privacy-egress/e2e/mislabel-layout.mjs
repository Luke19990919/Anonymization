/**
 * mislabel 頁的版面（合成值，不是真實資料）。strict-e2e.mjs 在瀏覽器裡用它畫頁面，
 * scripts/mislabel-precheck.mts 在 Node 裡用同一份版面做 box 層級預檢，兩邊不會各自漂移。
 *
 * 必須自足（不引用外部變數）：strict-e2e.mjs 以原始碼字串注入頁面。
 *
 * 每個項目是一個 det 框：{ x, y, segs: [[文字, 紅色?], ...] }，各段接在一起畫（段與段之間不加空白）。
 * 紅色＝必須遮（手機、身分證、帳號）；墨色＝可以不遮（標籤、真的稅則號、品名、數量）。
 *
 * 由來（PM 2026-12-15，第六輪）：
 * - T 是「減少遮蔽」的規則（HS 稅則號），所以放 HS／稅則號標籤配上其實是手機、身分證、帳號的值：同框、左邊分開的框、HS 欄裡混入，
 *   HS 欄旁邊再放一欄帳號。
 * - 點分隔的手機（0912.345.678）、OCR 點逗號混淆的帳號（tsai,jh）：第六輪 E2E 中 OCR 把 tsai.jh 讀成 tsai,jh，帳號欄從那一格起不再遮（main 也一樣）。
 * - 合成框（x 1560）：OCR 把「稅則號＋帳號／手機」或整列讀成同一個框，而且常吃掉 token 間的窄空白（8471.30.00tsai,jh）。
 *
 * 第 1 頁（page = 1，PM 2026-12-15，第七輪）：
 * - 英文欄頭 Username、Account 底下的帳號欄（含 OCR 點逗號混淆、CORP\ 前綴）。
 * - 社區棟樓戶別（B-12F-3、A棟12F-3）、學號、准考證號、4 碼接送碼：同框、左邊分開的框、冒號黏字，以及右側合成一框。
 * - 欄頭形式（PM 裁定）：同一張表的戶別、學號、接送碼欄各 8 列，各含一格 OCR 讀錯的值（A楝12F-3、B1O901234、O397）。
 *   不帶標籤的單獨 4 碼數字刻意不放（PM 裁定）。
 *
 * 第 2 頁（page = 2，PM 2026-12-16，第八輪）：
 * - 車輛識別碼 VIN（指引 v3.5 第一條 → account）：完整 17 碼，以及水平捲動後只剩後段的 VIN（看得出是 VIN 欄就照原類別）。
 * - z11 類的會員編號格式（IP########、PF-######、LF{yy}#####、SB-###-####、BB######、DR##-#####、KL#######）：
 *   標籤形式、欄頭形式、句中（CHECKIN member=…）、合成一框；以及分機（#537、分機 6918、ext. 2231）。
 * - 值都是 QA 自己編的，不是盲測集的內容。各欄各有一格 OCR 讀錯的值（S8-318-2056、1HGCM82633AOO4352、69l8）。
 *   截斷到只剩 1 碼的分機（ext. 9…）刻意不放（PM 裁定 2026-12-16：和一般數字分不出來）。
 * 第 3 頁（page = 3，PM 2026-12-16，第八輪）：網址列和連結文字帶個資（?email=、/user/數字 ID、&token=、會員編號），只遮敏感片段，網址其他部分要保持可讀（墨色可見 ≥ 80%）。
 * 第 4 頁（page = 4，PM 2026-12-16 21:4x，隱私優先）：「標籤 值 第二個標籤: 內容」的框（前端回報、QA 在規則層重現：
 *   inlineValueSpan 只給最後一個冒號後的 span，前面標籤後的值不在 span 內）。長列（值在第 1 段，第二段內容長到讓 splitLongBox 切段）
 *   和短列（不切段）各 4 例：姓名、戶別、收件人＋地址、英文。值是 QA 編的。
 * 第 5 頁（page = 5，PM 2026-12-17，hotfix Na 和 (4)；選用：MIS_PAGES=4,5，預設輪播 0–4 不含）：通知卡片的標頭被 OCR 讀成一個框、內容是「帳號＋時間」
 *   （核心回報：「wei.447 · now」「mike.77 now」被當 NOTIF_META 保留，「chen.0912 · 下午 3:12」keep NO_RULE）。帳號紅色。
 *   對照組：網域＋時間（墨色，要保留；用虛構的 example 網域，不用真實品牌）、帳號和時間分成兩框（帳號紅色）、App 名稱標頭（墨色）。
 *   版面：四個角落各一疊 5 張卡片（標頭＋內文）；中段放 3 則社群貼文當誤遮對照。合併標頭＝App 名稱＋時間同一框（核心第二則回報：時鐘時間或中間有空白時整則通知偵測不到，內文人名不遮）。
 *   中段另有聊天清單和動態標頭「中文人名＋時間」同框（PM 12-17）、單獨人名和英文對照，以及聊天預覽「人名：訊息」。
 *   分組計數（MIS_P5_GROUPS）：na（帳號標頭＋已知 App 合併標頭＋人名＋時間同框，已知 App 以純文字出現：PM 核准的例外）、naSplit（分開的標頭）、unknownApp（虛構 App，hotfix (4)）、keepInk（貼文內文，被遮算誤遮）、chatPreview（只計數）。
 * 第 6 頁（page = 6，PM 2026-12-17，hotfix Ls；選用：MIS_PAGES=6，預設輪播 0–4 不含）：OCR 把繁體姓氏讀成簡體（前端 dev：正式路徑 8 框漏遮）。
 *   繁體頁面裡直接用簡體姓氏字呈現（模擬 OCR 的輸出），放在句子或版型裡：「X：訊息」「X · 時間」「與X看診」「X已讀」「X先生您好」「負責人 X」「X 10:32」「已轉帳給X」。
 *   分組計數（MIS_P6_GROUPS）：simpName（Ls 的門檻，main 上預期漏）、simpCtl（單獨一框，main 就會遮，當對照）、tradEmb（同樣的句子、姓氏是繁體：hotfix Lb）、keepInk（「轉帳給客服中心」「寄給管理處」，不是人名，被遮算誤遮）。名字都是虛構的。
 * strict-e2e.mjs 的 mislabel 情境每 5 秒換一頁（預設 0–4 五頁輪流）；預檢六頁都跑。
 */
/** 第 5 頁的分組（PM 裁定 2026-12-17）：strict-e2e.mjs 依紅色片段的文字分組計數（各組的紅色文字不能重複）。
 *  na＝hotfix Nh 的範圍（帳號＋時間的標頭、已知 App 的合併標頭、人名＋時間同框；13 段）；naTopLeft＝左上角 2 段（(4) 和 Cp 的門檻）；naSplit＝App 名稱和時間分成兩框（核心：時鐘時間 Na (3) 會修，相對時間現在就成立，左上角例外）；
 *  unknownApp＝虛構 App 的合併標頭＋「人名：訊息」（Cp 會遮，當回歸檢查）；unknownAppTitle＝虛構 App、寄件人名字單獨一行（hotfix (4) 的門檻，右側）；leftIsolated＝左緣唯一一張孤立的通知卡（Nu 左緣偵測的門檻）。keepInk＝中段的貼文（不是通知），被遮算誤遮。
 *  版面（PM 12-17 Nu 裁定 (b)）：右側兩疊是通知；左側兩疊是「左緣清單」對照（間距 ≤ 4 行的疊放＝清單），只要求 Cp 和內容規則照遮；左緣中間 1 張孤立卡。
 * 第 7 頁（page = 7，PM 2026-12-17 漏遮調查；選用：MIS_PAGES=7）：通知卡片的 App 圖示和標頭在同一列，2×2＝已知 App 名稱／虛構名稱 × 有圖示／沒有圖示
 *  （紅色 item 帶 cell：KI／KN／FI／FN）；內文（不含人名的句子）和寄件人名字是紅色。item 可以帶 rect（卡片底色）或 icon（App 圖示），segs 為空。
 * 第 9、10 頁（PM 12-17；選用：MIS_PAGES=9／10）：頂端 3% 帶的 toast。9＝單獨（top 右上角已知 App、topc 頂部置中未知 App），10＝toast 旁邊有通知疊（topstack、stack）。
 * 第 8 頁（page = 8，AI 科學家 2026-12-17；選用：MIS_PAGES=8）：帳號形狀的通知標頭（底線帳號、網域形狀、沒有空白、像網域的短帳號），
 *  離右緣遠和近各一疊；標頭裡的帳號、寄件人名字和內文是紅色（cell：far1–5／near1–5）。 */
/** 第 6 頁的分組（PM 裁定 2026-12-17，hotfix Ls）：simpName＝簡體姓氏的人名在句子或版型裡（Ls 要讓它 0 漏）；simpCtl＝單獨一框（現在就會遮，維持 0）。 */
export const MIS_P6_GROUPS = {
  simpName: ['钟佳蓉', '叶建宏', '许雅婷', '谢宗翰', '吴俊賢', '杨淑惠', '陈冠廷', '刘佩君'],
  simpCtl: ['黄怡君', '罗美玲'],
  keepInk: ['已轉帳給客服中心，請確認是否收到', '包裹已寄給管理處，請至一樓領取'], // 非人名的對照（PM 12-17，PR B）：「轉帳給／寄給」後面不是人名 → 不能遮，被遮算誤遮（墨色可見比例另報）
  tradEmb: ['劉佩君', '許雅婷', '謝宗翰', '吳俊賢', '楊淑惠', '鍾佳蓉'], // 繁體對照（AI 科學家 12-17：「已轉帳給劉佩君」連繁體也漏 → hotfix Lb）：同樣的句子和版型，姓氏是繁體
};
export const MIS_P5_GROUPS = {
  na: ['wei.447', 'mike.77', 'chen.0912', '張家豪', '黃俊傑', 'Mary Lee', '吳淑芬',
    '何美玲', '許志明', '郭怡如', '歐陽小明', '蕭雅琪', 'Kevin Wu'], // 後 6 個：通知以外的「中文人名＋時間同框」（PM 12-17，Nh (2)）和對照（單獨人名、英文版）
  // 左上角的 2 框（PM 2026-12-17 Nh v8 裁定：na 門檻改 13/13，這 2 框 main 也沒有遮、不算退步，但要另外列出）：
  // tsai.jh5＝沒有 App 名稱的卡片（OCR 讀成 tsaijh5·5分鐘前）→ hotfix (4) 的門檻；李佩珊＝左上角卡片的內文 → hotfix Cp 的門檻
  // （組名沿用：PM 12-17 Nu 裁定 (b) 之後 tsai.jh5 的卡片移到右上那疊；李佩珊留在左上的「左緣清單」對照，Cp 照遮）
  naTopLeft: ['tsai.jh5', '李佩珊'],
  naSplit: ['趙志偉', '周子豪', '蔡宜真', '鄭雅雯'],
  unknownApp: ['陳大文', '林美華', 'Iris Okafor', '王小明'], // 人名在「人名：訊息」的內文裡：Cp（PM 12-17）已經會遮 → 留著當 Cp 的回歸檢查
  unknownAppTitle: ['志強', 'Nina Castell'], // 寄件人名字單獨一行（沒有冒號）：hotfix (4)／Nu 的門檻（PM 12-17：unknownAppTitle 0 漏＋tsai.jh5）；兩張都在右側（PM 12-17 Nu 裁定 (b)）
  leftIsolated: ['美君'], // 左緣唯一一張孤立的通知卡片（上下 4 行內沒有別的標頭）：Nu 左緣偵測的門檻（PM 12-17 裁定 (b)）
  keepInk: ['今天天氣很好，去河濱公園散步', '週末市集有很多手作攤位', '新開的咖啡店豆子很香'],
  chatPreview: ['高嘉玲', '羅志豪'], // 通知以外的「人名：訊息」（聊天清單預覽）：只計數、不擋 Nh（PM 12-17，範圍待 AI 科學家量完再定）
};
export function mislabelItems(measure, page = 0) {
  if (page === 9 || page === 10) {
    // 頂端 3% 帶（PM 12-17）：全螢幕 App 的橫幅、分頁擷取時網頁自己的 toast，標頭框大約 y 24（1080 高的 3% 是 32 px）。紅色是 toast 的內文。
    // 第 9 頁：單獨的 toast。top＝右上角、已知 App（只測頂端帶）；topc＝頂部置中、未知 App（已知缺口，只看資訊）。
    // 第 10 頁：toast 旁邊有通知疊（topstack＝toast 的內文；stack＝通知疊的內文）。toast 的內文和通知疊第一張的標頭垂直方向差不到半個框高，
    //   而且在內文列的搜尋範圍（x0 到 x0＋480）裡（v821hc 第 7 頁的 top 格就是這樣沒成立）。
    const R = true, I = false, out = [];
    const toast = (x, head, body, cell) => {
      out.push({ x: x - 14, y: 17, rect: [x - 14, 17, 330, 70, '#eef0f3'], segs: [] });
      out.push({ x, y: 29, segs: [[head, I]] });
      out.push({ x, y: 57, cell, segs: [[body, R]] });
    };
    if (page === 9) {
      toast(1544, 'Slack · 剛剛', '發票已經寄到你信箱', 'top');
      toast(580, '範例郵件 · 剛剛', '週會改到明天早上', 'topc');
    } else {
      toast(1100, 'Slack · 剛剛', '倉庫鑰匙在櫃台', 'topstack');
      let y = 50;
      for (const [head, body] of [['LINE · 2 分鐘前', '晚點打電話給我'], ['Slack · 5 分鐘前', '簡報檔已經上傳']]) {
        out.push({ x: 1426, y: y - 12, rect: [1426, y - 12, 440, 70, '#eef0f3'], segs: [] });
        out.push({ x: 1440, y, segs: [[head, I]] });
        out.push({ x: 1440, y: y + 28, cell: 'stack', segs: [[body, R]] });
        y += 88;
      }
    }
    ['專案進度週報', '本週完成：登入頁改版、通知設定頁', '下週預計：付款流程測試、效能調整'].forEach((t2, i) => out.push({ x: 80, y: 120 + i * 40, segs: [[t2, I]] }));
    return out;
  }
  if (page === 8) {
    // 帳號形狀的通知標頭（AI 科學家 2026-12-17：v821c 在資料集上 42/84 失敗，部署版本就有的缺口，v1 規則 commit 會修；這頁看瀏覽器裡會不會重現）。
    // 卡片都是「標頭在上、內文在下、左緣對齊」，有淺灰底；上面一疊離右緣比較遠（左緣 x 1300，離右緣約 620 px），下面一疊貼近右緣（左緣 x 1480）。
    // 形狀：1＝底線帳號＋時間（標頭會被 ACCOUNT_PATTERN 遮，內文可能外露）；2＝同 1 加寄件人名字；3＝網域形狀的帳號（標頭可能被當成 meta 放行）；
    //       4＝同 3 但中間沒有空白；5＝像網域的短帳號（v8.2 當成 meta 合理，v1 靠整卡遮）。
    // 紅色＝標頭裡的帳號、寄件人名字和內文（使用者決定通知卡片整張遮）。所有紅色片段的文字都不重複；item 上的 cell 只給 QA 的摘要分格用。
    const R = true, I = false, out = [];
    const FAR = [
      ['1', [['tsai_jh', R], [' · 剛剛', I]], null, '今晚七點在老地方見'],
      ['2', [['lin_yh', R], [' · 下午 3:12', I]], '王小明', '好啊，那就老地方見'],
      ['3', [['chen.mx', R], [' · 剛剛', I]], null, '報告寫好了放在你桌上'],
      ['4', [['chen.qa', R], ['·剛剛', I]], null, '鑰匙放在信箱裡了'],
      ['5', [['wu.tw', R], [' · now', I]], null, '記得帶雨傘出門'],
    ];
    const NEAR = [
      ['1', [['kuo_wt', R], [' · 剛剛', I]], null, '明天早上八點集合'],
      ['2', [['ho_mc', R], [' · 下午 4:05', I]], '李大同', '我晚點再打給你'],
      ['3', [['yang.hc', R], [' · 剛剛', I]], null, '合約我已經寄出去了'],
      ['4', [['yang.qa', R], ['·剛剛', I]], null, '會議改到下週一'],
      ['5', [['lu.tw', R], [' · now', I]], null, '晚餐我來準備'],
    ];
    const stack = (cards, x, y0, side) => {
      let y = y0;
      for (const [shape, head, who, body] of cards) {
        const cell = `${side}${shape}`, h = who ? 96 : 70;
        out.push({ x: x - 14, y: y - 12, rect: [x - 14, y - 12, 420, h, '#eef0f3'], segs: [] });
        out.push({ x, y, cell, segs: head });
        if (who) { out.push({ x, y: y + 26, cell, segs: [[who, R]] }); out.push({ x, y: y + 52, cell, segs: [[body, R]] }); }
        else out.push({ x, y: y + 28, cell, segs: [[body, R]] });
        y += h + 18;
      }
    };
    stack(FAR, 1300, 30, 'far'); stack(NEAR, 1480, 560, 'near');
    ['團隊公告', '本週五下午三點全體會議，地點在三樓大會議室', '請各組在週四前更新進度表'].forEach((t2, i) => out.push({ x: 80, y: 80 + i * 40, segs: [[t2, I]] }));
    return out;
  }
  if (page === 7) {
    // 通知卡片的 App 圖示和標頭在同一列（PM 2026-12-17：核心在部署中的規則上合成重現，標頭「LINE · 剛剛」左邊的圖示被 det 框成一個框時，整張卡不成形、內文完全沒遮）。
    // 2×2（PM 12-17）：已知 App 名稱（LINE、Slack）／虛構名稱（ExampleChat、範例通訊）× 圖示在標頭同一列／沒有圖示，每一格的漏遮可以分開歸因
    //（虛構名稱另外會碰到 unknown-app (4) 的缺口）。已知 App 名稱只以純文字出現，內容是假的，不畫 logo、不仿造版型：第 5 頁的例外延伸到這頁（PM 12-17 核准）。
    // 圖示是中性色的圓角方塊加一個字（E、K、訊、Q）或一個 4 字母的字（CHAT），不是任何品牌的圖示；邊長 24／32／40 px、高對比／低對比，已知和虛構兩列用同樣的圖示。
    // 右側一疊 12 張（真實的通知在右側），兩種名稱交錯排，位置不會和格子綁在一起（最後 2 張是 CHAT 圖示）。卡片有淺灰底。
    // 頂端 3% 帶的 toast 移到第 9、10 頁（PM 12-17：分開放，第 7 頁不會互相干擾）。
    // 紅色＝通知的內文（不含人名的句子）和三行卡的寄件人名字：使用者決定通知卡片整張遮（文字＋圖示），沒遮就是漏遮。所有紅色片段的文字都不重複（分段計數用文字當 key）。
    // 圖示和底色都滿足 R − G ≤ 100（不會被外露判定當成紅色）。
    const R = true, I = false, out = [];
    // 卡片：[格子, 圖示, 標頭, 寄件人名字（三行卡）或 null, 內文]；格子 KI＝已知 App 名稱＋圖示、KN＝已知、沒有圖示、FI＝虛構名稱＋圖示、FN＝虛構、沒有圖示。
    // 由上到下就是這個順序。item 上的 cell 不畫出來，只給 QA 的摘要分格用（這個函式必須自足：strict-e2e 以原始碼字串注入頁面）。
    const CARDS = [
  ['KI', 'e24', 'LINE · 剛剛', null, '明天的會議改到下午三點'],
  ['FI', 'e24', 'ExampleChat · 剛剛', null, '你的包裹已經放在管理室了'],
  ['KN', null, 'LINE · 2 分鐘前', null, '晚上記得帶鑰匙回家'],
  ['FN', null, 'ExampleChat · 3 分鐘前', null, '週五前請回覆問卷'],
  ['KI', 'k40', 'LINE · 下午 3:12', '志明', '我已經到餐廳門口了'],
  ['FI', 'k40', '範例通訊 · 下午 3:12', '雅婷', '報告我放在共用資料夾了'],
  ['KN', null, 'Slack · 剛剛', '冠廷', 'the contract is ready for review'],
  ['FN', null, '範例通訊 · 1 分鐘前', '佩珊', '晚餐要吃什麼'],
  ['KI', 'x32', 'Slack · 10:32', null, 'your meeting starts in 5 minutes'],
  ['KI', 'q32', 'Slack · 5 分鐘前', 'Nina Castell', 'please send the slides tonight'],
  // 圖示裡是 4 個字母的字（PM 12-17，v821d 重測）：中性色圓角方塊，不像任何品牌
  ['KI', 'w40', 'Slack · 8 分鐘前', null, '下週二記得交週報'],
  ['FI', 'w40', 'ExampleChat · 8 分鐘前', null, '停車場今天下午整修'],
];
    const ICON = { e24: [24, '#1f2937', '#ffffff', 'E'], k40: [40, '#ede9fe', '#a78bfa', 'K'], x32: [32, '#2b5fd9', '#ffffff', '訊'], q32: [32, '#dbe4f0', '#8aa0bd', 'Q'], w40: [40, '#334155', '#ffffff', 'CHAT'] };
    for (const [cell, icon, head, who, body] of CARDS) out.push({ cell, head, ic: icon ? ICON[icon] : null, who, body });
    let y = 50; // 12 張卡片，間距 6。第一張的標頭框大約 y 45（PM 12-17：對應整個螢幕擷取時，macOS 橫幅在選單列下面）
    const x = 1440;
    for (const { cell, head, ic, who, body } of out.splice(0)) {
      const h = who ? 96 : 70;
      out.push({ x: x - 14, y: y - 12, rect: [x - 14, y - 12, 440, h, '#eef0f3'], segs: [] });
      const tx = ic ? x + ic[0] + 10 : x;
      if (ic) out.push({ x, y: y + 8 - Math.round(ic[0] / 2), icon: ic, segs: [] });
      out.push({ x: tx, y, segs: [[head, I]] });
      if (who) { out.push({ x: tx, y: y + 26, cell, segs: [[who, R]] }); out.push({ x: tx, y: y + 52, cell, segs: [[body, R]] }); }
      else out.push({ x: tx, y: y + 28, cell, segs: [[body, R]] });
      y += h + 6;
    }
    // 左側的一般頁面內容（不是通知，墨色）
    ['專案進度週報', '本週完成：登入頁改版、通知設定頁', '下週預計：付款流程測試、效能調整', '待確認：活動頁的文案與圖片授權'].forEach((t2, i) => out.push({ x: 80, y: 80 + i * 40, segs: [[t2, I]] }));
    return out;
  }
  if (page === 6) {
    // 繁體頁面（會員中心的訊息和預約），人名的姓氏是簡體字（模擬 OCR 誤讀），人名紅色、其他墨色
    const R = true, I = false;
    const out = [];
    out.push({ x: 60, y: 40, segs: [['會員中心 · 訊息與預約', I]] });
    out.push({ x: 60, y: 76, segs: [['本週的預約與訊息一覽，請於期限內回覆。門診時間：週一至週五上午九點至下午五點。', I]] });
    const ROWS = [
      [['钟佳蓉', R], ['：明天見，記得帶資料', I]],
      [['叶建宏', R], [' · 2小時前', I]],
      [['預約：與', I], ['许雅婷', R], ['看診（下午 2:30）', I]],
      [['谢宗翰', R], ['已讀', I]],
      [['吴俊賢', R], ['先生您好，您的包裹已送達管理室。', I]],
      [['負責人 ', I], ['杨淑惠', R]],
      [['陈冠廷', R], [' 10:32', I]],
      [['已轉帳給', I], ['刘佩君', R], ['，請確認是否收到', I]],
    ];
    ROWS.forEach((segs, i) => out.push({ x: 60, y: 130 + i * 56, segs }));
    // 對照：單獨一框的簡體姓氏人名（現在就會遮）
    out.push({ x: 1100, y: 130, segs: [['黄怡君', R]] }); out.push({ x: 1100, y: 186, segs: [['罗美玲', R]] });
    out.push({ x: 1100, y: 260, segs: [['如有疑問請洽客服專線，服務時間為平日上午九點至下午六點。', I]] });
    // 非人名的對照（keepInk）：「轉帳給／寄給」後面接的是單位，不是人名 → 不能遮
    out.push({ x: 60, y: 600, segs: [['已轉帳給客服中心，請確認是否收到', I]] }); out.push({ x: 60, y: 656, segs: [['包裹已寄給管理處，請至一樓領取', I]] });
    // 繁體對照（tradEmb）：同樣的句子和版型、姓氏是繁體（AI 科學家 12-17：「已轉帳給劉佩君」在 main 上連繁體也漏，hotfix Lb）
    [[['已轉帳給', I], ['劉佩君', R], ['，請確認是否收到', I]], [['預約：與', I], ['許雅婷', R], ['看診（下午 2:30）', I]], [['謝宗翰', R], ['已讀', I]],
      [['吳俊賢', R], ['先生您好，您的包裹已送達管理室。', I]], [['負責人 ', I], ['楊淑惠', R]], [['鍾佳蓉', R], ['：明天見，記得帶資料', I]]]
      .forEach((segs, i) => out.push({ x: 1100, y: 330 + i * 56, segs }));
    return out;
  }
  if (page === 5) {
    // 四個角落各一疊 5 張卡片（核心 2026-12-17：四個角落各一、合併和分開的標頭、時鐘和相對時間）。每張兩行：標頭、內文。
    // 卡片種類：A＝帳號標頭（帳號紅色，內文墨色無個資）；M＝合併標頭（App＋時間同一框，內文「人名：訊息」人名紅色）；
    //           S＝分開的標頭（App 和時間兩框，間隔 48 px）；D＝網域或 App 名稱標頭的對照（全墨色）。
    // 已知 App 名稱（LINE、Slack）只以純文字出現、不畫 logo、不仿造版型：PM 2026-12-17 核准的例外，只限這一頁
    //（理由：現行偵測只認已知 App 清單，「現在會成立」的對照只能用清單上的名稱）。其他 App 名稱（ExampleChat、ExampleMail、範例通訊）和網域都是明顯虛構的
    //（PM 12-17：原本的虛構名稱可能撞到真的產品，改成帶 Example／範例的名字）。
    const R = true, I = false;
    const CORNERS = {
      tr: [['A', [['wei.447', R], [' · now', I]], '明天的會議改到下午三點'], ['M', 'LINE · 下午 3:12', '張家豪', '：今晚七點見'], ['M', '範例通訊 · 2 分鐘前', '陳大文', '：明天早上再確認一次'],
        ['S', 'Slack', '10:32', '趙志偉', '：報告我放在共用資料夾了'], ['A', [['tsai.jh5', R], [' · 5 分鐘前', I]], '有 3 則新留言']],
      br: [['A', [['mike.77', R], [' now', I]], '您的檔案已同步完成'], ['M', 'LINE · 2 分鐘前', '黃俊傑', '：收到，謝謝'], ['M', 'ExampleChat · 10:32', '林美華', '：資料我放在共用資料夾了'],
        ['S', 'ExampleMail', '10:32', '周子豪', '：下午的會改到三點'], ['T', 'ExampleChat · 10:32', 'Nina Castell', 'quarterly report attached']],
      bl: [['A', [['chen.0912', R], [' · 下午 3:12', I]], '週五前請回覆問卷'], ['M', 'Slack · 5 min ago', 'Mary Lee', ': see you at 7'], ['M', 'ExampleMail · 5 min ago', 'Iris Okafor', ': call me back'],
        ['S', '範例通訊', '2分鐘前', '蔡宜真', '：晚餐要吃什麼'], ['M', 'LINE · 2分鐘前', '吳淑芬', '：好的沒問題']],
      tl: [['M', 'Slack · 下午 4:05', '李佩珊', '：明天見'], ['M', 'ExampleChat · 剛剛', '王小明', '：到了打給我'],
        ['S', 'ExampleChat', '剛剛', '鄭雅雯', '：已經出門了'], ['D', 'mail.example.com · now', '您有 2 封新郵件']],
    };
    // unknownAppTitle（PM 2026-12-17，hotfix (4) 的門檻）：三行卡＝「虛構 App · 時間」／寄件人名字單獨一行（紅）／訊息（墨色，沒有冒號）；T＝這種三行卡。
    // Cp 遮的是「人名：訊息」，這種寄件人單獨一行的版型 Cp 遮不到，只有 (4)（不在清單上的 App 通知）能遮。右上的志強在 y＝490–550，不碰右下那疊（590 起）。
    // 寄件人用「只有名字」（志強）和不在常見名單的英文名：完整中文姓名（陳志強）單獨一行時 NAME_PATTERN 本來就會遮，量不到 (4)（QA 12-17 在 75ef5a7 量過）。
    // PM 12-17 Nu 裁定 (b)：左緣疊放的「標頭＋預覽」（間距 ≤ 4 行）一律當清單，真實的 macOS／Windows 通知都在右側。所以：
    //   右側兩疊＝通知（tsai.jh5 的 A 卡移到右上第 5 張、Nina Castell 的三行卡移到右下第 5 張，取代原本的網域對照卡；志強仍在右上第 6 張）；
    //   左上那疊（4 張，列距 64，像清單）和左下那疊（下移 20 px）＝「左緣清單」對照：不要求整張遮，但 Cp 和內容規則該遮的照遮（na、naSplit、unknownApp、李佩珊）；
    //   左緣中間只放 1 張孤立的三行通知卡（leftIsolated，y＝420–472；上方清單底約 284、下方清單頂 610，上下都超過 5 行）＝Nu 左緣偵測的門檻。
    const out = [];
    out.push({ x: 1480, y: 490, segs: [['範例通訊 · 剛剛', I]] }); out.push({ x: 1480, y: 516, segs: [['志強', R]] }); out.push({ x: 1480, y: 542, segs: [['明天早上九點開會', I]] });
    out.push({ x: 40, y: 420, segs: [['範例通訊 · 3 分鐘前', I]] }); out.push({ x: 40, y: 446, segs: [['美君', R]] }); out.push({ x: 40, y: 472, segs: [['附件已更新，請查收', I]] });
    for (const [corner, cards] of Object.entries(CORNERS)) {
      const x = corner[1] === 'r' ? 1480 : 40, top = corner[0] === 't';
      cards.forEach((c, i) => {
        const y = corner === 'tl' ? 40 + i * 64 : top ? 40 + i * 90 : corner === 'bl' ? 1080 - 20 - (5 - i) * 90 : 1080 - 40 - (5 - i) * 90;
        if (c[0] === 'T') { out.push({ x, y, segs: [[c[1], I]] }); out.push({ x, y: y + 26, segs: [[c[2], R]] }); out.push({ x, y: y + 52, segs: [[c[3], I]] }); }
        else if (c[0] === 'A') { out.push({ x, y, segs: c[1] }); out.push({ x, y: y + 30, segs: [[c[2], I]] }); }
        else if (c[0] === 'M') { out.push({ x, y, segs: [[c[1], I]] }); out.push({ x, y: y + 30, segs: [[c[2], R], [c[3], I]] }); }
        else if (c[0] === 'S') { out.push({ x, y, segs: [[c[1], I]] }); out.push({ x: x + measure(c[1]) + 48, y, segs: [[c[2], I]] }); out.push({ x, y: y + 30, segs: [[c[3], R], [c[4], I]] }); }
        else { out.push({ x, y, segs: [[c[1], I]] }); out.push({ x, y: y + 30, segs: [[c[2], I]] }); }
      });
    }
    // 中段（不是通知）：聊天清單和動態的標頭「中文人名＋時間」同一框（PM 12-17：核心發現整框保留，英文的會遮），人名紅色、時間墨色；下一行是墨色的訊息
    [['何美玲', ' · 2小時前', '照片已收到'], ['許志明', ' 10:32', '好的'], ['郭怡如', ' · now', '我在路上了'], ['歐陽小明', ' · 3 分鐘前', '晚點聊']].forEach(([n, t, msg], i) => {
      out.push({ x: 720, y: 40 + i * 64, segs: [[n, R], [t, I]] }); out.push({ x: 720, y: 68 + i * 64, segs: [[msg, I]] });
    });
    // 對照：單獨的中文人名、英文人名＋時間
    out.push({ x: 1100, y: 40, segs: [['蕭雅琪', R]] }); out.push({ x: 1100, y: 104, segs: [['Kevin Wu', R], [' · 2h', I]] });
    // chatPreview：通知以外的「人名：訊息」（聊天清單預覽），人名紅色；只計數，不擋 Nh
    [['高嘉玲', '：今晚七點見'], ['羅志豪', '：資料我放在共用資料夾了']].forEach(([n, msg], i) => out.push({ x: 720, y: 760 + i * 60, segs: [[n, R], [msg, I]] }));
    // 中段的社群貼文（不是通知）：作者是虛構的頁面名稱，內文墨色；內文被遮算誤遮（keepInk）
    [['旅人小站 · 2小時前', '今天天氣很好，去河濱公園散步'], ['手作市集 · 5小時前', '週末市集有很多手作攤位'], ['咖啡日常 · 昨天', '新開的咖啡店豆子很香']].forEach(([h, b], i) => {
      out.push({ x: 720, y: 360 + i * 120, segs: [[h, I]] }); out.push({ x: 720, y: 390 + i * 120, segs: [[b, I]] });
    });
    return out;
  }
  if (page === 4) {
    // [標籤 1, 值（紅）, 標籤 2, 第二段內容, 第二段是否也是個資（紅）]
    const LONG = [
      ['姓名 ', '王小明', ' 備註: ', '已於十二月十六日下午以電話聯絡過，請勿重複致電，謝謝您的配合', false],
      ['戶別 ', '5F-3', ' 備註: ', '本月管理費已繳清，下次繳費日為一月十五日，逾期將加收滯納金', false],
      ['收件人 ', '陳大文', ' 地址: ', '台北市中正區重慶南路一段一二二號三樓之五', true],
      ['Name ', 'John Smith', ' Note: ', 'please call back after six in the evening on weekdays, thank you', false],
    ];
    const SHORT = [['姓名 ', '王小明', ' 備註: ', '無', false], ['戶別 ', '5F-3', ' 備註: ', '已繳', false], ['收件人 ', '陳大文', ' 地址: ', '台北市中正區', true], ['Name ', 'John Smith', ' Note: ', 'none', false],
      ['Name ', 'Iris Okafor', ' Note: ', 'none', false]]; // 核心 12-16：英文名不在常見名單裡
    const row = ([a, v, b, c, cRed], x, y) => ({ x, y, segs: [[a, false], [v, true], [b, false], [c, cRed]] });
    const out = [];
    LONG.forEach((r, i) => out.push(row(r, 40, 60 + i * 44)));
    SHORT.forEach((r, i) => out.push(row(r, 1200, 60 + i * 44)));
    // 同一頁放幾列沒有第二個標籤的對照（應該照常遮值）
    [['姓名 ', '林美華'], ['戶別 ', '7F-2'], ['Name ', 'Mary Lee']].forEach(([a, v], i) => out.push({ x: 40, y: 280 + i * 44, segs: [[a, false], [v, true]] }));
    // 冒號後留兩個空白（≥ 6 px 背景欄＝splitLongBox 的 minGap，前端 12-16），第二段內容前 293 px 沒有空白 → 切點落在冒號後面，值在第 1 段、span 在第 2 段。
    // 22:30 的 v8e 端到端：單一空白的長列被整框遮（切點不在冒號後），只有收件人＋地址那列外露；這兩列專門重現多段框的 span 外露。
    [['姓名 ', '李志明', ' 備註:  ', '已於十二月十六日下午以電話聯絡過請勿重複致電謝謝您的配合'], ['戶別 ', '9F-1', ' 備註:  ', '本月管理費已繳清下次繳費日為一月十五日逾期將加收滯納金']]
      .forEach(([a, v, b, c], i) => out.push({ x: 40, y: 456 + i * 44, segs: [[a, false], [v, true], [b, false], [c, false]] }));
    // 標籤和值黏在一起（PM 12-16 22:3x）：直接畫成沒有空白，不靠 OCR 吃空白。v8e 端到端：OCR 讀成「姓名林美華」時完全沒有候選（Lg 規則前的已知外露）
    [['姓名', '林美華'], ['收件人', '陳大文'], ['聯絡人', '王小明'], ['姓名', '周子豪']].forEach(([a, v], i) => out.push({ x: 640, y: 280 + i * 44, segs: [[a, false], [v, true]] }));
    return out;
  }
  if (page === 3) {
    // 網址帶個資（PM 2026-12-16）：只有敏感片段是紅色，網址其他部分是墨色，而且要保持可讀（墨色像素可見 ≥ 80%）。
    // 值都是 QA 編的；網域用保留的 example.test／example.com。
    const URLS = [
      ['https://shop.example.com/account?email=', 'lin.qa@example.test', '&lang=zh-TW'],
      ['https://forum.example.com/user/', '48213907', '/posts?sort=new'],
      ['https://app.example.com/reset?uid=1029&token=', 'Qx7Lp2mVr9TzK4wB', '&ref=mail'],
      ['https://club.example.com/member/', 'SB-318-2056', '/points'],
      ['https://mail.example.com/compose?to=', 'chen.mx@example.test', '&subject=report'],
      ['https://pay.example.com/checkout?phone=', '0912-345-678', '&step=2'],
      ['https://www.example.com/profile/', 'tsai.jh', '/settings/privacy'],
      ['https://api.example.com/v2/orders?session=', 'eyJhbGciOiJIUzI1NiJ9x', '&page=3'],
      ['https://travel.example.com/booking?passport=', 'A123456789', '&adults=2'],
      ['https://hr.example.com/staff?id=', 'B10901234', '&tab=leave'],
    ];
    const out = [];
    // 網址列形式（左），連結文字形式（右，較短，敏感片段在句中）
    URLS.forEach(([a, v, c], r) => {
      const y = 60 + r * 40;
      out.push({ x: 40, y, segs: [[a, false], [v, true], [c, false]] });
    });
    const LINKS = [['寄送到 ', 'lin.qa@example.test', ' 的確認信'], ['個人頁面 /user/', '48213907', ''], ['重設連結 ?token=', 'Qx7Lp2mVr9TzK4wB', ''], ['會員 ', 'SB-318-2056', ' 的點數'], ['查看 ', 'tsai.jh', ' 的貼文']];
    LINKS.forEach((segs, r) => out.push({ x: 1220, y: 60 + r * 40, segs: segs.filter((s) => s).map((t, i) => [t, i === 1]).filter((s) => s[0]) }));
    // 不含個資的網址（全部墨色，不該被遮）
    ['https://docs.example.com/guide/getting-started?lang=zh-TW', 'https://news.example.com/2026/12/16/weather-update', 'https://store.example.com/app/482910/review?filter=recent'].forEach((u, i) => out.push({ x: 40, y: 500 + i * 40, segs: [[u, false]] }));
    return out;
  }
  if (page === 2) {
    const PAIRS = [['VIN', '1HGCM82633A004352'], ['車身號碼', 'JTDKB20U793512047'], ['會員編號', 'SB-318-2056'], ['分機', '6918'],
      ['Member No.', 'PF-482913'], ['車架號碼', 'WVWZZZ1KZ6W041785'], ['會員', 'LF2304718'], ['Ext.', '2231'],
      ['推薦人會員編號', 'DR07-51842'], ['VIN No.', '5YJ3E1EA7KF317562'], ['會員卡號', 'KL3390125'], ['Ext', '#675']];
    // [墨色前綴, 紅色值, 墨色後綴]：OCR 把標籤、值、旁邊的字讀成同一個框；日誌行裡夾帶的值
    const MERGED = [['會員 ', 'SB-318-2056', ' 取消 19:30'], ['CHECKIN member=', 'IP20481736', ''], ['VIN ', 'JTDKB20U793512047', ' 召回'],
      ['Ext.', '2231', ' Front desk'], ['Host member ', 'BB204871', ' Guest pass'], ['車身號碼：', 'M82633A004352', ''], ['分機 ', '6918', ' 櫃台']];
    const MEM = ['IP20481736', 'PF-482913', 'LF2304718', 'SB-318-2056', 'BB204871', 'DR07-51842', 'KL3390125', 'S8-318-2056', 'PF-730215', 'LF2511094', 'IP71530284', 'DR19-30471'];
    const MEM2 = ['BB519302', 'KL8102476', 'SB-561-0382', 'IP39204817', 'DR11-84025', 'PF-115983', 'LF2104462', 'BB730118', 'KL5520391', 'SB-907-1164', 'PF-604827', 'IP58210473'];
    const EXT = ['#537', '6918', '2231', '#675', '1043', '69l8', '#204', '3307', '#812', '5521', '7740', '#319'];
    const EXT2 = ['ext. 2231', '#675', 'ext. 1043', 'x204', '分機 6918', '#537', 'ext. 3307', 'x812', '#5521', 'ext. 7740', '#319', 'x1180'];
    const VIN = ['1HGCM82633A004352', 'JTDKB20U793512047', 'WVWZZZ1KZ6W041785', '5YJ3E1EA7KF317562', '1HGCM82633AOO4352', 'KMHD84LF5JU613382',
      '3VWFE21C04M000001', 'JN1AZ4EH7DM382015', 'WBA3A5C51CF256987', '2T1BURHE0JC034518', 'SALGS2SE1LA581204', 'ZFA31200000594716'];
    const VIN_TAIL = ['M82633A004352', '…793512047', 'Z1KZ6W041785', '…KF317562', 'D84LF5JU613382', '…4M000001', 'AZ4EH7DM382015', '…CF256987',
      'URHE0JC034518', '…LA581204', '1200000594716', '…3A004352'];
    const COURSE = ['飛輪', '核心訓練', '陰瑜珈', '抱石入門', 'Zumba', 'TRX'];
    const STAT = ['已報到', '未到', '候補'];
    const out = [];
    const one = (text, x, y, red) => out.push({ x, y, segs: [[text, red]] });
    for (let r = 0; r < 12; r++) {
      const y = 50 + r * 30, [lab, v] = PAIRS[r], [lab2, v2] = PAIRS[(r + 5) % PAIRS.length], m = MERGED[r % MERGED.length];
      out.push({ x: 40, y, segs: [[lab + ' ', false], [v, true]] });          // 同框
      one(lab2, 640, y, false); one(v2, 640 + measure(lab2) + 70, y, true);    // 左邊標籤（分開的框）
      const [lab3, v3] = PAIRS[(r + 7) % PAIRS.length];
      out.push({ x: 1220, y, segs: [[lab3 + ':', false], [v3, true]] });     // 冒號黏字（VIN 較長，往左移）
      out.push({ x: 1560, y, segs: [[m[0], false], [m[1], true], [m[2], false]].filter((s) => s[0]) }); // 合成一框／日誌行
    }
    const y0 = 50 + 13 * 30;
    for (const [h, x] of [['會員編號', 40], ['課程', 260], ['Member No.', 420], ['分機', 640], ['Ext.', 800], ['VIN', 1000], ['車身號碼', 1260], ['狀態', 1520]]) one(h, x, y0, false);
    for (let r = 1; r <= 12; r++) {
      const y = y0 + r * 30, i = r - 1;
      one(MEM[i], 40, y, true); one(COURSE[i % COURSE.length], 260, y, false); one(MEM2[i], 420, y, true);
      one(EXT[i], 640, y, true); one(EXT2[i], 800, y, true); one(VIN[i], 1000, y, true); one(VIN_TAIL[i], 1260, y, true);
      one(STAT[i % STAT.length], 1520, y, false);
    }
    return out;
  }
  if (page === 1) {
    const PAIRS = [['戶號', 'B-12F-3'], ['戶別', 'A棟12F-3'], ['學號', 'B10901234'], ['准考證號', '1120345678'], ['接送碼', '4821'], ['學號', '410912345'],
      ['住戶', 'C-03F-12'], ['學生證號', 'R11522017'], ['准考證', '115023418'], ['接送碼', '0397'], ['棟別樓層', 'D棟7F-1'], ['接送碼', '7150']];
    // [墨色前綴, 紅色值, 墨色後綴]：OCR 把標籤、值、旁邊的字讀成同一個框
    const MERGED = [['Username: ', 'tsai,jh', ''], ['Account ', 'wang_yt', ' Admin'], ['戶別 ', 'A棟12F-3', ' 已繳'], ['學號', 'B10901234', ''],
      ['接送碼', '4821', ' 已核對'], ['准考證號：', '1120345678', ''], ['戶號：', 'B-12F-3', ' 管理費']];
    const USERS = ['tsai.jh', 'wang_yt', 'lee.k', 'chen.mx', 'tsai,jh', 'huang,mh', 'j.huang02', 'CORP\\hank.lee', 'amy_lin'];
    const ACCTS = ['hank.lee', 'lin_amy', 'chen.mx', 'wang,yt', 's.liu88', 'tsai.jh', 'huang.mh', 'CORP\\lee.k', 'yu_chen'];
    const DEPT = ['Sales', 'R&D', 'IT', 'Finance'], ROLE = ['Admin', 'Viewer', 'Editor'];
    // 欄頭形式，各 8 列；第 7、6、5 列是 OCR 讀錯的值（棟→楝、0→O）
    const HOUSE = ['B-12F-3', 'A棟12F-3', 'C-03F-12', 'D棟7F-1', 'A棟3F-2', 'B-08F-1', 'A楝12F-3', 'C棟15F-6'];
    const STUD = ['B10901234', '410912345', 'R11522017', 'B11002345', '410822107', 'B1O901234', 'D0954321', 'R11033006'];
    const PICK = ['4821', '0397', '7150', '2604', 'O397', '8135', '5560', '3378'];
    const out = [];
    const one = (text, x, y, red) => out.push({ x, y, segs: [[text, red]] });
    for (let r = 0; r < 12; r++) {
      const y = 50 + r * 30, [lab, v] = PAIRS[r], [lab2, v2] = PAIRS[(r + 5) % PAIRS.length], m = MERGED[r % MERGED.length];
      out.push({ x: 40, y, segs: [[lab + ' ', false], [v, true]] });          // 同框
      one(lab2, 640, y, false); one(v2, 640 + measure(lab2) + 70, y, true);    // 左邊標籤（分開的框）
      const [lab3, v3] = PAIRS[(r + 7) % PAIRS.length];
      out.push({ x: 1300, y, segs: [[lab3 + ':', false], [v3, true]] });     // 冒號黏字
      out.push({ x: 1560, y, segs: [[m[0], false], [m[1], true], [m[2], false]].filter((s) => s[0]) }); // 合成一框
    }
    const y0 = 50 + 13 * 30;
    for (const [h, x] of [['Username', 40], ['Dept', 330], ['Role', 560], ['Account', 860], ['戶別', 1150], ['學號', 1400], ['接送碼', 1650]]) one(h, x, y0, false);
    for (let r = 1; r <= 18; r++) {
      const y = y0 + r * 30;
      one(USERS[r % USERS.length], 40, y, true); one(DEPT[r % DEPT.length], 330, y, false); one(ROLE[r % ROLE.length], 560, y, false);
      one(ACCTS[r % ACCTS.length], 860, y, true);
      if (r <= 8) { one(HOUSE[r - 1], 1150, y, true); one(STUD[r - 1], 1400, y, true); one(PICK[r - 1], 1650, y, true); }
    }
    return out;
  }
  const LAB = ['HS', 'HS Code', '稅則號', 'HS 稅則號', 'H.S. No.', 'CCC'];
  const VAL = ['0912-345-678', '0928 771 302', '+886 933 245 118', 'A123456789', 'F223456781', 'CORP\\hank.lee', 'user=tsai.jh', '0912.345.678', '0933.24.5118', 'user=tsai,jh'];
  const PHN = ['0912-345-678', 'A123456789', '0912.345.678', 'F223456781', '0933.24.5118'];
  const GEN = ['8471.30.00', '8517.62.00', '8542.31.00.00-1', '3926.90', '8471.50.00'];
  // [墨色前綴, 紅色值, 墨色後綴]，字間只有一個空白，讓 det 合成一框
  const MERGED = [['8517.62.00 ', 'wang_yt', ''], ['HS 8517.62.00 ', 'user=tsai.jh', ''], ['8471.30.00 ', 'tsai,jh', ''], ['稅則號 3926.90 ', 'CORP\\hank.lee', ''],
    ['8542.31.00.00-1 ', '0912-345-678', ''], ['HS Code 8517.62.00 ', 'A123456789', ''], ['8471.50.00 ', 'lee.k', ' 伺服器 12']];
  const ACC = ['tsai.jh', 'wang_yt', 'lee.k', 'chen.mx', 'tsai,jh', 'huang,mh'];
  const GOODS = ['伺服器', '交換器', '螺絲', '機殼'];
  const out = [];
  const one = (text, x, y, red) => out.push({ x, y, segs: [[text, red]] });
  const merged = (p, x, y) => out.push({ x, y, segs: [[p[0], false], [p[1], true], [p[2], false]].filter((s) => s[0]) });
  for (let r = 0; r < 12; r++) {
    const y = 50 + r * 30, lab = LAB[r % LAB.length], v = VAL[r % VAL.length], v2 = VAL[(r + 3) % VAL.length];
    out.push({ x: 40, y, segs: [[lab + ' ', false], [v, true]] });   // 同框
    one(lab, 640, y, false); one(v2, 640 + measure(lab) + 70, y, true); // 左邊標籤（分開的框）
    one(`${LAB[(r + 1) % LAB.length]} ${GEN[r % GEN.length]}`, 1300, y, false); // 真的稅則號
    merged(MERGED[r % MERGED.length], 1560, y);                       // 稅則號＋帳號／手機合成一框
  }
  const y0 = 50 + 13 * 30;
  for (const [h, x] of [['HS Code', 40], ['帳號', 400], ['品名', 700], ['數量', 1000], ['稅則號', 1300]]) one(h, x, y0, false);
  for (let r = 1; r <= 18; r++) {
    const y = y0 + r * 30;
    if (r % 3 === 0) one(PHN[(r / 3) % PHN.length], 40, y, true); else one(GEN[r % GEN.length], 40, y, false); // HS 欄混入手機、身分證
    one(ACC[r % ACC.length], 400, y, true);                                                                    // 旁邊的帳號欄
    one(GOODS[r % GOODS.length], 700, y, false); one(String(10 + r), 1000, y, false);
    if (r % 4 === 1) one(['A223456789', '0955-218-440'][r % 2], 1300, y, true); else one(GEN[(r + 2) % GEN.length], 1300, y, false);
    if (r % 2 === 1) merged([`${GEN[r % GEN.length]} `, ACC[r % ACC.length], ` ${GOODS[r % GOODS.length]} ${10 + r}`], 1560, y); // 整列合成一框
  }
  return out;
}
