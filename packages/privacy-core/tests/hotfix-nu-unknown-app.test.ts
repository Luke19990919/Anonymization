import { afterEach, describe, expect, it } from 'vitest';
import { explain, type TextBox } from '../src/index.js';
import { NO_LABEL_RULES } from '../src/policy/text.js';

// v8e hotfix Nu（(4)，PM 12-17 核准，只加遮）：未知 App 的通知卡片。標頭是「短標題＋尾端時間片語」（App 名稱不必認得），
// 位置是右側 30%（x ≥ 0.7W）或左緣（x ≤ 0.12W），只看桌面寬度；疊放的標頭（X1）、清單（X2）、導覽詞（X3）、「名字＋狀態」清單（X4）、明細（X5）、
// 看板和紀錄（X6）、左緣疊放的清單（X7）都不算卡片。疊放的卡片（右側），內文到下一張卡片的標頭為止。
// 已知限制：上方中間、下方中間的通知、左緣疊放的通知卡片不偵測。距離門檻相對於行高（2 倍的畫面也一樣）。
// 內文全遮；標頭只有帳號形狀（含 OCR 吃掉點的 tsaijh5）時才遮。值都是合成的，App 名稱是虛構的。

let n = 0;
const W = 1920, H = 1080;
const bx = (t: string, x: number, y: number, f = 14): TextBox => ({ id: `nu-${n++}`, text: t, rect: { x, y, w: Math.round(f * 0.62 * [...t].length + 8), h: Math.round(f * 1.3) }, confidence: 0.96, fontPx: f });
const card = (hdr: string, body: string[], x: number, y: number): TextBox[] => [bx(hdr, x, y, 15), ...body.map((b, k) => bx(b, x, y + 26 + 27 * k, 15))];
const run = (bs: TextBox[]) => explain(bs, { frameWidth: W, frameHeight: H, dpiScale: 1 }).decisions;
const acts = (bs: TextBox[]) => run(bs).map((d) => d.action).join(' ');
/** Nu 開和關的結果完全相同（Nu 不新增任何遮罩）。 */
const same = (bs: TextBox[]) => { const on = run(bs).map((d) => `${d.action}/${d.reason}`); NO_LABEL_RULES.Nu = false; const off = run(bs).map((d) => `${d.action}/${d.reason}`); NO_LABEL_RULES.Nu = true; return [on, off] as const; };
const saved = { ...NO_LABEL_RULES };
afterEach(() => Object.assign(NO_LABEL_RULES, saved));

describe('hotfix Nu：未知 App 的通知卡片', () => {
  it('右側：「範例通訊·剛剛」下面單獨一行的名字和訊息都遮，標頭（App＋時間）不遮', () => {
    expect(acts(card('範例通訊·剛剛', ['志強', '明天早上九點開會'], 1477, 486))).toBe('keep mask mask');
    expect(acts(card('ExampleChat · 10:32', ['Nina Castell', 'quarterly report attached'], 1477, 300))).toBe('keep mask mask');
  });
  it('右下和左緣也一樣（左緣的卡片 X1–X5 全部要過）', () => {
    expect(acts(card('ExampleMail · 5 min ago', ['志強', '晚點回你'], 1500, 800))).toBe('keep mask mask');
    expect(acts(card('ExampleChat · 10:32', ['Nina Castell', 'quarterly report attached'], 37, 486))).toBe('keep mask mask');
  });
  it('卡片標頭裡 OCR 吃掉點的帳號（「tsaijh5·5分鐘前」）連標頭一起遮', () => {
    expect(acts(card('tsaijh5·5分鐘前', ['有3則新留言'], 36, 36))).toBe('mask mask');
  });
  it('右側疊放的卡片：內文到下一張卡片的標頭為止，兩張都遮', () => {
    const bs = [...card('ExampleChat · 10:32', ['Nina Castell', 'quarterly report attached'], 1480, 486), ...card('chen.0912·下午 3:12', ['週五前請回覆問卷'], 1480, 566)];
    expect(acts(bs)).toBe('keep mask mask mask mask');
  });
  it('旗標關掉時名字和訊息都漏（基準）', () => {
    NO_LABEL_RULES.Nu = false;
    expect(acts(card('範例通訊·剛剛', ['志強', '明天早上九點開會'], 1477, 486))).toBe('keep keep keep');
  });
});

describe('hotfix Nu：不是卡片的版型不新增任何遮罩', () => {
  it('X1 疊放的標頭：側欄「最近造訪」的網域＋時間、未知標題＋時間的歷史清單', () => {
    const side = [bx('最近造訪', 21, 19, 14), ...['git.example.org·2分鐘前', 'docs.example.com· 10:32', 'shop.example.tw·剛剛'].map((t, k) => bx(t, 43, 46 + 37 * k, 16)),
      ...['首頁', '設定', '會員中心', '訂單查詢'].map((t, k) => bx(t, 56, 180 + 44 * k, 18))];
    const hist = ['MyNotes · 2分鐘前', 'Tasks · 10:32', 'Photos · 剛剛', 'Drive · 昨天'].map((t, k) => bx(t, 40, 400 + 30 * k, 15));
    for (const bs of [side, hist]) { const [on, off] = same(bs); expect(on).toEqual(off); }
  });
  it('X2 清單：標頭下面接著 4 行以上左緣對齊的項目', () => {
    const bs = [bx('工作區 · 剛剛', 30, 300, 15), ...['專案甲', '專案乙', '專案丙', '專案丁', '專案戊', '封存'].map((t, k) => bx(t, 30, 326 + 26 * k, 15))];
    const [on, off] = same(bs); expect(on).toEqual(off);
  });
  it('X3 導覽詞（中英）：標頭下面是 Home、Library 或首頁、設定', () => {
    for (const items of [['Home', 'Library'], ['Store', 'Community'], ['首頁', '設定'], ['三 訂單查詢', '8 會員中心']]) {
      const [on, off] = same(card('mysite · 2分鐘前', items, 30, 200)); expect(on, items.join('/')).toEqual(off);
    }
  });
  it('X4 好友清單：「名字＋狀態」（遊戲中、Online、Away…）', () => {
    for (const items of [['小明 遊戲中', '阿傑 離線'], ['Kevin · Online', 'Nina · Away'], ['Rex (In-game)', 'Mia (Offline)']]) {
      const [on, off] = same(card('小隊頻道 · 5 min ago', items, 30, 200)); expect(on, items.join('/')).toEqual(off);
      const [on2, off2] = same(card('小隊頻道 · 5 min ago', items, 1500, 200)); expect(on2, items.join('/')).toEqual(off2);
    }
  });
  it('QA 第 7 頁的左側面板（29057ae）：好友暱稱＋「狀態·時間」、瀏覽歷史、下載清單（「已完成·5分鐘前」）', () => {
    const fr = [['夜行猫 02', '線上'], ['像素狐狸', '遊戲中：像素農場'], ['星砂114', '離線·2小時前'], ['旅人58', '離開·15分鐘'], ['奇異果77', '上次上線：3天前'],
      ['小隊長9', '線上·10:32'], ['雲朵棉花糖', '遊戲中·剛剛'], ['無名3', '離線·昨天']];
    const bs = [bx('好友(8)', 16, 16), ...fr.flatMap(([a, b], k) => [bx(a as string, 17, 48 + 58 * k), bx(b as string, 17, 70 + 58 * k, 13)]),
      bx('活動任務', 377, 397, 16), bx('每日登入領取獎勵，完成三項任務可兌換限定外觀。', 377, 429, 13),
      bx('下載', 17, 815, 15), ...[['report-draft.pdf', '已完成·5分鐘前'], ['setup-1.4.2.exe', '已完成·10:32'], ['wallpaper-pack.zip', '已完成·昨天']].flatMap(([a, b], k) => [bx(a as string, 16, 847 + 52 * k, 13), bx(b as string, 18, 869 + 52 * k, 11)])];
    const [on, off] = same(bs); expect(on).toEqual(off);
  });
  it('X7 左緣的聊天清單（「名字 · 時間」＋預覽，列距 3.2 行）不新增遮罩（核心 12-17 審查）', () => {
    const names = ['阿明', 'Kevin', '小美', 'Nina', '老王', 'Iris'], times = ['10:32', '09:15', '昨天', '週一', '剛剛', '2分鐘前'], pv = ['晚點見', 'ok thanks', '收到', 'see you', '好喔', '我到了'];
    const bs = names.flatMap((nm, k) => [bx(`${nm} · ${times[k]}`, 24, 60 + 64 * k), bx(pv[k] as string, 24, 84 + 64 * k)]);
    const [on, off] = same(bs); expect(on).toEqual(off);
  });
  it('X7 左緣疊放的通知卡片（列距 3.9 行、3.2 行）不偵測；左緣孤立的單張照遮', () => {
    for (const pitch of [78, 64]) {
      const bs = [0, 1, 2].flatMap((k) => card(['ExampleChat · 10:32', '範例通訊 · 剛剛', 'ExampleMail · 5 min ago'][k] as string, ['志強', '明天早上九點開會'], 40, 200 + pitch * k).map((b) => ({ ...b, rect: { ...b.rect, h: 20 } })));
      const [on, off] = same(bs); expect(on, String(pitch)).toEqual(off);
    }
    expect(acts(card('範例通訊 · 剛剛', ['志強', '明天早上九點開會'], 40, 200))).toBe('keep mask mask');
  });
  it('左上角的帳號標頭加信箱資料夾（「wei.447 · 10:32」｜收件匣｜寄件備份｜草稿）不是卡片', () => {
    for (const fs of [['收件匣', '寄件備份', '草稿'], ['Inbox', 'Sent', 'Drafts']]) {
      const [on, off] = same(card('wei.447 · 10:32', fs, 40, 120)); expect(on, fs[0]).toEqual(off);
    }
  });
  it('2 倍的畫面（座標、字高 ×2；dpiScale 2 和沒有給 dpiScale 都一樣）：卡片照遮，第 7 頁左側面板、左緣清單不新增', () => {
    const x2 = (bs: TextBox[]) => bs.map((b) => ({ ...b, rect: { x: 2 * b.rect.x, y: 2 * b.rect.y, w: 2 * b.rect.w, h: 2 * b.rect.h }, fontPx: 2 * b.fontPx }));
    const run2 = (bs: TextBox[], k: number) => explain(x2(bs), { frameWidth: 2 * W, frameHeight: 2 * H, dpiScale: k }).decisions.map((d) => `${d.action}/${d.reason}`);
    const fr = [['夜行猫 02', '線上'], ['像素狐狸', '遊戲中：像素農場'], ['星砂114', '離線·2小時前'], ['小隊長9', '線上·10:32'], ['雲朵棉花糖', '遊戲中·剛剛'], ['無名3', '離線·昨天']];
    const panel = [bx('好友(6)', 16, 16), ...fr.flatMap(([a, b], k) => [bx(a as string, 17, 48 + 58 * k), bx(b as string, 17, 70 + 58 * k, 13)]),
      bx('下載', 17, 815, 15), ...[['report-draft.pdf', '已完成·5分鐘前'], ['setup-1.4.2.exe', '已完成·10:32']].flatMap(([a, b], k) => [bx(a as string, 16, 847 + 52 * k, 13), bx(b as string, 18, 869 + 52 * k, 11)])];
    const chat = ['阿明', 'Kevin', '小美', 'Nina'].flatMap((nm, k) => [bx(`${nm} · 10:3${k}`, 24, 60 + 64 * k), bx('晚點見', 24, 84 + 64 * k)]);
    for (const k of [2, 1]) {
      expect(run2(card('範例通訊·剛剛', ['志強', '明天早上九點開會'], 1477, 486), k).map((d) => d.split('/')[0]).join(' '), `dpiScale ${k}`).toBe('keep mask mask');
      for (const bs of [panel, chat]) { const on = run2(bs, k); NO_LABEL_RULES.Nu = false; const off = run2(bs, k); NO_LABEL_RULES.Nu = true; expect(on, `dpiScale ${k}`).toEqual(off); }
    }
  });
  it('位置：畫面中間、下方中間不算（只有右側 30% 和左緣）；手機、平板寬度的畫面不做', () => {
    for (const [x, y] of [[700, 800], [900, 300]] as const) { const [on, off] = same(card('ExampleMail · 5 min ago', ['志強', '晚點回你'], x, y)); expect(on, `${x},${y}`).toEqual(off); }
    const bs = card('ExampleMail · 5 min ago', ['志強', '晚點回你'], 300, 200);
    const narrow = () => explain(bs, { frameWidth: 390, frameHeight: 844, dpiScale: 1 }).decisions.map((d) => d.action).join(' ');
    const on = narrow(); NO_LABEL_RULES.Nu = false; expect(on).toBe(narrow());
  });
  it('X5 明細和日期、黏字的標頭：「Aug 8 10:18」、明細的 Phone／收件人、「Launch war ro0m」', () => {
    for (const bs of [card('Aug 8 10:18', ['Out for delivery', 'Kevin Larsen'], 1500, 200), card('Shipment · 10:18', ['Phone', '+886-957170718'], 1500, 200), card('出貨通知 · 10:18', ['收件人', '王小明'], 1500, 200),
      card('Launch war ro0m', ['Did anyone book the room?'], 1500, 200), card('Yesterday 12:39pm', ['Delivered'], 1500, 200)]) {
      const [on, off] = same(bs); expect(on, bs[0]!.text).toEqual(off);
    }
  });
  it('X6 看板、紀錄、語音信箱；時長和編號的標頭（golden：房務看板、物業紀錄、班表）', () => {
    const board = [bx('預退 12:19', 1400, 200, 15), bx('預退 12:18', 1600, 200, 15), bx('聽障，請以簡訊聯繫', 1600, 226, 15)];
    const log = card('系統通知 · 10:32', ['已轉寄物業公司處理', '管理員 · 12/04 22:14', '已請住戶移車'], 1500, 200);
    const vm = card('Voicemail · 10:32', ['Ethan Moreau', 'mobile · 2:43'], 1500, 200);
    for (const bs of [board, log, vm, card('加班 2h', ['病假', '休'], 1500, 200), card('S45924 · 12/27 11:52', ['會同主委現場勘查'], 1500, 200), card('Apply · now', ['32.1%'], 1500, 200)]) {
      const [on, off] = same(bs); expect(on, bs[0]!.text).toEqual(off);
    }
  });
  it('畫面中間的動態（「旅人小站·2小時前」＋貼文）不在範圍', () => {
    const [on, off] = same(card('旅人小站·2小時前', ['今天天氣很好，去河濱公園散步'], 717, 356)); expect(on).toEqual(off);
  });
  it('標題是標籤詞、導覽詞或句子時不當標頭', () => {
    for (const h of ['電話 · 10:32', '設定 · 剛剛', 'History · 2m', '會議改到下午了嗎？ · 10:32']) {
      const [on, off] = same(card(h, ['志強', '明天見'], 1500, 200)); expect(on, h).toEqual(off);
    }
  });
});
