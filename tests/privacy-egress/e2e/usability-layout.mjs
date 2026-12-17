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
 * 第 5 頁（核心和 AI 科學家 2026-12-16，Lv 審查）：簡中的一般詞常以姓氏字開頭（钟表、叶子、陈列、黄金、马上、许多、顾客、陆续、钱包、纪录…），
 * Lv 加了簡體標籤和簡體姓氏之後，這類詞可能被當成人名遮掉。這頁沒有任何個資，所以任何遮罩都算誤遮；店名和商品全是虛構的。
 */
export const USABILITY_PAGES = ['browser-chrome', 'search-results', 'game-store-web', 'settings', 'desktop-app', 'store-zh-hans', 'sidebar-recent', 'left-panels', 'spec-table', 'chat-list', 'event-notes', 'role-name', 'role-pipe'];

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
