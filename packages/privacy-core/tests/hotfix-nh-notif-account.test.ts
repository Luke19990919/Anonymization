import { afterEach, describe, expect, it } from 'vitest';
import { explain, type TextBox } from '../src/index.js';
import { NO_LABEL_RULES } from '../src/policy/text.js';

// v8e hotfix Nh（PM 12-17，只加遮）：通知標頭的帳號、帳號＋時間同框、合併標頭「App＋時間」。值都是合成的。
//  (1) 通知標頭裡的帳號 token（「wei.447 · now」）不算 meta → 標頭當內文遮（種子、分群、timeColumn 照舊用 isNotifMeta）
//  (2) 帳號或人名和時間同框、最後仍是 keep 的框（「chen.0912 · 下午 3:12」「王小明 · 2小時前」）→ 整框遮
//  (3) 合併標頭「App 或網域＋時間片語」（「LINE · 下午 3:12」「Mail · 5 min ago」）另外當種子，卡片裡仍是 keep 的框遮成通知內文

let n = 0;
const W = 1920, H = 1080;
const bx = (t: string, x: number, y: number, f = 14): TextBox => ({ id: `nh-${n++}`, text: t, rect: { x, y, w: Math.round(f * 0.62 * [...t].length + 8), h: Math.round(f * 1.3) }, confidence: 0.96, fontPx: f });
const card = (hdr: string, body: string[], x = 1500, y = 60): TextBox[] => [bx(hdr, x, y, 12), ...body.map((b, k) => bx(b, x, y + 24 + 22 * k, 14))];
const run = (bs: TextBox[], regions?: Array<{ x: number; y: number; w: number; h: number }>) =>
  explain(bs, { frameWidth: W, frameHeight: H, dpiScale: 1, ...(regions ? { notificationRegions: regions } : {}) }).decisions;
const acts = (bs: TextBox[], regions?: Array<{ x: number; y: number; w: number; h: number }>) => run(bs, regions).map((d) => d.action).join(' ');
const BODY = ['你好，明天的會議改到下午', '請確認一下時間'];
const saved = { ...NO_LABEL_RULES };
afterEach(() => Object.assign(NO_LABEL_RULES, saved));

describe('hotfix Nh (1)：通知標頭裡的帳號', () => {
  it('「帳號＋時間」標頭和內文都遮（含全形、豎線、2 分鐘前、App＋帳號＋時間）', () => {
    for (const h of ['wei.447 · now', 'mike.77 now', 'wei.447 · 2 分鐘前', 'wei.447｜now', 'ｗｅｉ．４４７ · now', 'LINE · wei.447 · now']) {
      expect(acts(card(h, BODY)), h).toBe('mask mask mask');
    }
  });
  it('桌面通知區（notificationRegions）也一樣', () => {
    expect(acts(card('wei.447 · now', BODY), [{ x: 1490, y: 50, w: 400, h: 100 }])).toBe('mask mask mask');
  });
  it('真的網域、App 名稱、版本號的標頭照舊保留（內文照遮）', () => {
    for (const h of ['mail.google.com · now', 'github.com · 2m', 'shopee.tw · 剛剛', 'LINE · now', 'v1.2.3 · now', 'line.me · now', 'discord.com · now', 'notion.so · now', 'mail.example.com · now', 'git.example.org · 2m', 'shop.example.tw · 剛剛']) {
      const d = run(card(h, BODY));
      expect(`${d[0]!.action} ${d[0]!.reason}`, h).toBe('keep NOTIF_META');
      expect(d.slice(1).map((x) => x.action).join(' '), h).toBe('mask mask');
    }
  });
});

describe('hotfix Nh (2)：帳號或人名和時間同框', () => {
  it('不是通知的框也整框遮（含真實 OCR 吃掉空白、點的讀法）', () => {
    for (const t of ['chen.0912 · 下午 3:12', 'chen.0912 下午3:12', 'chen.0912 · 10:32', 'wei.447 · now', 'chen.0912·下午3:12', 'tsai_jh5·5分鐘前',
      '王小明 · 2小時前', '王小明 10:32', '王小明 下午 3:12', '林美華 · now', '歐陽小明 · 3 分鐘前', '許志明10:32', '何美玲·2小時前', '郭怡如·now',
      '許宇 · 12/08 10:28', '蔡妤 yesterday', '送出申請 · 林婷 · 06/03 07:46']) {
      const d = run([bx(t, 700, 500)])[0]!;
      expect(d.action, t).toBe('mask');
      expect(d.span, t).toBeUndefined();
    }
  });
  it('只有時間、版本號、一般詞（含姓氏開頭的 2 字、3 字常用詞、地名）、產品名或房號＋時間照舊不遮', () => {
    for (const t of ['10:32', 'now', '下午 3:12', 'v2.0 · 10:32', '設定 · 10:32', '已完成 · 昨天', '陳列 · 10:32', '方向 · 10:32', '王者榮耀 · 剛剛',
      'win11 · now', 'Call me now', '旅人小站·2小時前', '手作市集·5小時前', '咖啡日常.昨天', '高雄 · 10:32',
      '黃金 · 10:32', '周末 · 昨天', '白天 · 10:32', '林口 10:32', '方法 · 剛剛',
      '楊柳 · 昨天', '林立 · now', '江河 10:32', '白雲 · 昨天', '馬克杯 2分鐘前',
      'iphone15 · now', 'windows11 · 10:32', 'covid19 · 昨天', 'room101 · 下午 3:12', 'build2024 · 10:32']) expect(run([bx(t, 700, 500)])[0]!.action, t).toBe('keep');
  });
});

describe('hotfix Nh (3)：合併標頭「App＋時間片語」', () => {
  it('內文要遮（含真實 OCR 把「·」讀成「.」、吃掉空白）', () => {
    for (const h of ['LINE · 下午 3:12', 'LINE · 下午3:12', 'Slack · 10:32', 'LINE · 2 分鐘前', 'Mail · 5 min ago', 'Mail · 5m ago', 'LINE · 3:12 pm',
      'LINE.2分鐘前', 'LINE·2分鐘前', 'Slack·下午4:05', 'LINE・下午 3:12', 'LINE • now']) {
      const d = run(card(h, ['王小明：今晚七點見']));
      expect(d[1]!.action, h).toBe('mask');
    }
  });
  it('OCR 吃掉帳號的點（tsai.jh5 → tsaijh5）不當帳號（PM 12-17 裁定：要有「.」「_」；這種標頭移到 (4)）', () => {
    expect(run([bx('tsaijh5·5分鐘前', 700, 500)])[0]!.action).toBe('keep');
  });
  it('左上角的側欄：網域＋時間下面的導覽列不遮（核心 12-17 審查）', () => {
    for (const h of ['github.com · 2 分鐘前', 'shopee.tw · 剛剛']) {
      const bs = [bx(h, 24, 120, 12), ...['首頁', '專案', '設定', '說明', '會員中心', '我的訂單', '優惠券'].map((t, k) => bx(t, 24, 150 + 26 * k, 14))];
      expect(run(bs).map((d) => d.action).join(' '), h).toBe(Array(bs.length).fill('keep').join(' '));
    }
  });
  it('QA usability 第 6 頁的版型（左上「最近造訪」、右上「最近更新」的網域＋時間，下面接導覽列）：Nh 不新增任何遮罩、NOTIF_TEXT 0', () => {
    const bs = [bx('最近造訪', 24, 24, 13), ...['git.example.org · 2 分鐘前', 'docs.example.com · 10:32', 'shop.example.tw · 剛剛'].map((t, i) => bx(t, 52, 53 + i * 36, 14)),
      ...['首頁', '設定', '會員中心', '訂單查詢', '我的收藏', '說明中心', '意見回饋', '登出'].map((t, i) => bx(t, 52, 186 + i * 44, 15)),
      bx('最近更新', 1580, 24, 13), ...['status.example.net · 5 min ago', 'blog.example.io · 下午 3:12'].map((t, i) => bx(t, 1580, 53 + i * 36, 14)),
      ...['總覽', '活動紀錄', '通知設定', '匯出資料'].map((t, i) => bx(t, 1580, 150 + i * 44, 15)),
      bx('會員中心', 340, 28, 26), bx('管理你的偏好設定、訂閱和通知方式。', 340, 72, 15)];
    const on = run(bs);
    expect(on.filter((d) => /NOTIF/.test(d.reason)).length).toBe(0);
    expect(on.filter((d) => d.action === 'mask').map((d) => d.boxId)).toEqual([]);
  });
  it('只加遮：已遮的框不改 reason，畫面中間的合併標頭不當種子', () => {
    const bs = card('LINE · 下午 3:12', ['王小明 0912-345-678']);
    NO_LABEL_RULES.Nh = false; const off = run(bs); NO_LABEL_RULES.Nh = true; const on = run(bs);
    off.forEach((d, k) => { if (d.action === 'mask') expect(`${on[k]!.action} ${on[k]!.reason}`).toBe(`mask ${d.reason}`); });
    expect(acts(card('LINE · 下午 3:12', ['今晚七點見'], 700, 400))).toBe('keep keep');
  });
  it('旗標關掉 = 原本的行為', () => {
    NO_LABEL_RULES.Nh = false; NO_LABEL_RULES.Cp = false; NO_LABEL_RULES.Ns2 = false; // Cp（聊天預覽「王小明：…」）、Ns2 另外會遮，基準只看 Nh 之前
    expect(acts(card('wei.447 · now', BODY))).toBe('keep mask mask');
    expect(run([bx('chen.0912 · 下午 3:12', 700, 500)])[0]!.action).toBe('keep');
    expect(acts(card('LINE · 下午 3:12', ['王小明：今晚七點見']))).toBe('keep keep');
  });
});

// QA 12-17 第 5 頁（mislabel，harness b9f560a：App 名稱全是虛構的 ExampleChat、ExampleMail、範例通訊）的真實 OCR 框：[x, y, w, h, 文字, 字級]，1920×1080。
// 內容是 harness 的虛構資料。unknownAppTitle 組（「App · 時間」下面名字單獨一行、沒有冒號：「志強」「Nina Castell」）是 (4) 的門檻，這裡的 Nh 不處理。
const P5: Array<[number, number, number, number, string, number]> = [
  [36, 36, 133, 23, "tsaijh5·5分鐘前", 15.3],
  [717, 36, 124, 23, "何美玲·2小時前", 15.3],
  [1098, 37, 53, 21, "蕭雅琪", 14],
  [1478, 38, 104, 20, "wei.447· now", 13.3],
  [717, 63, 86, 24, "照片已收到", 16],
  [36, 66, 105, 23, "有3則新留言", 15.3],
  [1479, 67, 179, 20, "明天的會議改到下午三點", 13.3],
  [717, 100, 100, 23, "許志明10:32", 15.3],
  [1097, 101, 106, 20, "Kevin Wu · 2h", 13.3],
  [36, 126, 128, 23, "Slack·下午4:05", 15.3],
  [715, 126, 41, 26, "好的", 17.3],
  [1478, 127, 121, 20, "LINE·下午 3:12", 13.3],
  [36, 156, 120, 23, "李佩珊：明天見", 15.3],
  [1478, 157, 148, 20, "張家豪：今晚七點見", 13.3],
  [717, 163, 99, 24, "郭怡如·now", 16],
  [717, 191, 85, 24, "我在路上了", 16],
  [37, 216, 147, 23, "ExampleChat·剛剛", 15.3],
  [1478, 217, 142, 20, "範例通訊.2 分鐘前", 13.3],
  [717, 228, 145, 23, "歐陽小明·3分鐘前", 15.3],
  [38, 247, 148, 20, "王小明：到了打給我", 13.3],
  [1478, 247, 212, 20, "陳大文：明天早上再確認一次", 13.3],
  [717, 255, 55, 24, "晚點聊", 16],
  [180, 306, 40, 23, "剛剛", 15.3],
  [37, 306, 104, 23, "ExampleChat", 15.3],
  [1477, 307, 47, 21, "Slack", 14],
  [1564, 307, 47, 21, "10:32", 14],
  [38, 337, 147, 20, "鄭雅雯：已經出門了", 13.3],
  [1478, 337, 242, 20, "趙志偉：報告我放在共用資料夾了", 13.3],
  [717, 356, 140, 23, "旅人小站·2小時前", 15.3],
  [719, 387, 226, 20, "今天天氣很好，去河濱公園散步", 13.3],
  [37, 396, 148, 23, "範例通訊中心.現在", 15.3],
  [1477, 397, 178, 23, "mail.example.com · now", 15.3],
  [38, 427, 116, 20, "本月帳單已產生", 13.3],
  [1477, 426, 120, 23, "您有2封新郵件", 15.3],
  [719, 477, 137, 20, "手作市集.5小時前", 13.3],
  [37, 486, 156, 23, "ExampleChat · 10:32", 15.3],
  [1477, 486, 115, 23, "範例通訊·剛剛", 15.3],
  [718, 507, 180, 20, "週末市集有很多手作攤位", 13.3],
  [1477, 512, 39, 23, "志強", 15.3],
  [36, 512, 95, 23, "Nina Castell", 15.3],
  [1479, 539, 131, 20, "明天早上九點開會", 13.3],
  [37, 539, 181, 23, "quarterly report attached", 15.3],
  [36, 586, 163, 23, "chen.0912·下午 3:12", 15.3],
  [1477, 588, 96, 20, "mike.77 now", 13.3],
  [719, 597, 113, 20, "咖啡日常.昨天", 13.3],
  [38, 617, 132, 20, "週五前請回覆問卷", 13.3],
  [1478, 617, 148, 20, "您的檔案已同步完成", 13.3],
  [718, 627, 164, 20, "新開的咖啡店豆子很香", 13.3],
  [37, 676, 129, 24, "Slack · 5 min ago", 16],
  [1478, 677, 114, 20, "LINE.2分鐘前", 13.3],
  [1478, 707, 148, 20, "黃俊傑：收到，謝謝", 13.3],
  [37, 708, 169, 20, "Mary Lee: see you at 7", 13.3],
  [718, 757, 148, 20, "高嘉玲：今晚七點見", 13.3],
  [36, 766, 183, 26, "ExampleMail · 5 min ago", 17.3],
  [1479, 768, 153, 20, "ExampleChat· 10:32", 13.3],
  [38, 797, 177, 20, "Iris Okafor: call me back", 13.3],
  [1478, 797, 242, 20, "林美華：資料我放在共用資料夾了", 13.3],
  [718, 817, 242, 20, "羅志豪：資料我放在共用資料夾了", 13.3],
  [38, 857, 69, 21, "範例通訊", 14],
  [148, 857, 63, 21, "2分鐘前", 14],
  [1478, 856, 99, 23, "ExampleMail", 15.3],
  [1616, 857, 47, 22, "10:32", 14.7],
  [38, 887, 164, 20, "蔡宜真：晚餐要吃什麼", 13.3],
  [1479, 887, 195, 20, "周子豪：下午的會改到三點", 13.3],
  [36, 946, 113, 23, "LINE.2分鐘前", 15.3],
  [1478, 947, 150, 24, "git.example.org · 2m", 16],
  [38, 977, 149, 20, "吳淑芬：好的沒問題", 13.3],
  [1478, 977, 84, 20, "建置已通過", 13.3],
];

const p5 = (): TextBox[] => P5.map(([x, y, w, h, t, f], k) => ({ id: `p5-${k}`, text: t, rect: { x, y, w, h }, confidence: 0.95, fontPx: f }));
const p5Masked = (needle: string): boolean => {
  const bs = p5(); const d = explain(bs, { frameWidth: 1920, frameHeight: 1080, dpiScale: 1 }).decisions;
  const k = bs.findIndex((b) => b.text.normalize('NFKC').replace(/[\s.·]/g, '').includes(needle.replace(/[\s.·]/g, '')));
  return k >= 0 && d[k]!.action === 'mask';
};

describe('hotfix Nh：QA 第 5 頁的真實 OCR 框', () => {
  it('na 組（帳號標頭、已知 App 的合併標頭、人名＋時間同框）在右側、下方、畫面中間的都遮', () => {
    for (const nm of ['wei.447', 'mike.77', 'chen.0912', '張家豪', '黃俊傑', 'Mary Lee', '吳淑芬', '何美玲', '許志明', '郭怡如', '歐陽小明', '蕭雅琪', 'Kevin Wu'])
      expect(p5Masked(nm), nm).toBe(true);
  });
  it('左上角的卡片（「tsaijh5·5分鐘前」、「Slack·下午4:05」下面的「李佩珊：明天見」）不在 Nh 的範圍（核心 12-17 審查、PM 裁定：移到 (4)）', () => {
    NO_LABEL_RULES.Cp = false; // 「李佩珊：明天見」另外由 Cp（聊天預覽）遮
    NO_LABEL_RULES.Nu = false; // 左上角的卡片由 Nu（(4)）遮，見下面
    NO_LABEL_RULES.Ns2 = false; // 聊天清單的人名另外由 Ns2 的 S2 遮
    for (const nm of ['tsaijh5', '李佩珊']) expect(p5Masked(nm), nm).toBe(false);
  });
  it('中段的社群貼文內文、網域標頭不遮', () => {
    for (const t of ['今天天氣很好，去河濱公園散步', '週末市集有很多手作攤位', '新開的咖啡店豆子很香', 'mail.example.com · now', 'git.example.org · 2m']) expect(p5Masked(t), t).toBe(false);
  });
  it('旗標關掉時 na 組有漏（基準）', () => {
    NO_LABEL_RULES.Nh = false; NO_LABEL_RULES.Cp = false; NO_LABEL_RULES.Ns2 = false; // Cp（聊天預覽「王小明：…」）、Ns2 另外會遮，基準只看 Nh 之前
    expect(['wei.447', 'mike.77', 'chen.0912', '張家豪', '黃俊傑', '何美玲', '許志明'].filter((nm) => !p5Masked(nm)).length).toBe(7);
  });
});

describe('hotfix Nu（(4)）：QA 第 5 頁的真實 OCR 框', () => {
  it('右側的 unknownAppTitle（「範例通訊·剛剛」下面單獨一行的「志強」和訊息）遮，標頭照舊不遮', () => {
    for (const t of ['志強', '明天早上九點開會']) expect(p5Masked(t), t).toBe(true);
    for (const t of ['範例通訊·剛剛', 'ExampleChat · 10:32']) expect(p5Masked(t), t).toBe(false);
  });
  it('左緣疊放的卡片（列距 3.9 行：ExampleChat／Nina Castell、tsaijh5）是 X7 的清單，不偵測（PM 12-17 裁定 (b)，已知限制；QA 會把它們移到右側）', () => {
    NO_LABEL_RULES.Lfn = false; // 只測 Nu 的偵測範圍；v1 Lfn 會用整框英文全名另外遮「Nina Castell」（見下一題）
    for (const t of ['Nina Castell', 'quarterly report attached', 'tsaijh5', '有3則新留言']) expect(p5Masked(t), t).toBe(false);
  });
  it('v1 Lfn（PM 12-18）：Nu 仍不偵測這張疊放卡片，但卡片裡的整框英文全名「Nina Castell」改由人名規則遮；其他框不變', () => {
    expect(p5Masked('Nina Castell')).toBe(true);
    for (const t of ['quarterly report attached', 'tsaijh5', '有3則新留言']) expect(p5Masked(t), t).toBe(false);
  });
  it('中段的社群貼文內文、網域標頭照舊不遮', () => {
    for (const t of ['今天天氣很好，去河濱公園散步', '週末市集有很多手作攤位', '新開的咖啡店豆子很香', 'mail.example.com · now', 'git.example.org · 2m']) expect(p5Masked(t), t).toBe(false);
  });
  it('旗標關掉時 unknownAppTitle 組 2/2 漏（基準）', () => {
    NO_LABEL_RULES.Nu = false;
    NO_LABEL_RULES.Lfn = false; // 基準：v1 Lfn 也關掉（它會另外遮「Nina Castell」）
    expect(['志強', 'Nina Castell'].filter((t) => !p5Masked(t)).length).toBe(2);
  });
});
