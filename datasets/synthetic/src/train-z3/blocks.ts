/**
 * train-z3 content blocks. A block is a self-contained UI fragment laid out in local coordinates
 * (origin = block top-left) with a maximum width; arrangers decide where blocks go.
 * Every emitted item carries its truth kind (ANNOTATION-GUIDE v3).
 */
import { textWidth, SENSITIVE_KINDS } from '../fake.js';
import type { Rng } from '../fake.js';
import type { Rect, Truth, TruthKind } from '../schema.js';
import { Env, V, formValue, fs, sample, MEDS } from './lexicon.js';
import type { Lang, WordKey } from './lexicon.js';

export type Item = {
  text: string; x: number; y: number; f: number; kind: TruthKind;
  extra?: Partial<Truth>;
  /** kind to use instead when the final page turns out NOT to be a personal-data form */
  alt?: TruthKind;
  /** origin marker ('piiform' = field of a personal-data entry form) */
  src?: string;
  /** debug: produced by the glued-label OCR noise */
  glued?: boolean;
};
export type Block = { type: string; w: number; h: number; items: Item[]; icons: Rect[] };
export type Seg = { t: string; k: TruthKind; f?: number; ex?: Partial<Truth>; alt?: TruthKind; src?: string; glued?: boolean };
export type BF = (e: Env, maxW: number, f: number) => Block;

const charW = (ch: string, f: number): number => (/[\u0000-ÿ]/.test(ch) ? f * 0.56 : f);

/** Truncate text (with an ellipsis) so it fits `avail` px; null if almost nothing would remain. */
export function fit(text: string, f: number, avail: number): string | null {
  if (textWidth(text, f) <= avail) return text;
  let w = f; // the ellipsis
  let out = '';
  let n = 0;
  for (const ch of text) {
    const cw = charW(ch, f);
    if (w + cw > avail - 1) break;
    w += cw;
    out += ch;
    n++;
  }
  if (n < 2) return null;
  out = out.replace(/\s+$/, '');
  // never leave a partial TLD that reads as another real domain (example.co…)
  const dm = out.match(/@([^\s<>]*)$/);
  if (dm && (dm[1] as string).includes('.')) out = out.slice(0, out.length - (dm[1] as string).length + (dm[1] as string).lastIndexOf('.'));
  return out + '…';
}

/** labels and placeholders are never value fragments */
export const fragmentable = (k: TruthKind): boolean => k !== 'label' && k !== 'placeholder';

const PRIORITY: TruthKind[] = ['password', 'card', 'id_number', 'account', 'phone', 'email', 'balance_labeled', 'balance_unlabeled', 'pii_value', 'input_value', 'notification_text'];

/** In a scene that is a personal-data form page, every input value is input_value (guide). */
export function inKind(e: Env, k: TruthKind): { k: TruthKind; alt?: TruthKind } {
  if (e.piiForm && !SENSITIVE_KINDS.has(k)) return { k: 'input_value', alt: k };
  return { k };
}

export function lab(e: Env, key: WordKey, l: Lang): string {
  return e.mode === 'mix' && e.r.chance(0.25) ? e.L(key) : e.L(key, l);
}

function colonFor(e: Env, label: string): string {
  if (!e.colon) return '';
  return /[^\x00-\x7f]$/.test(label) ? '：' : ':';
}

export class BB {
  items: Item[] = [];
  icons: Rect[] = [];
  cy: number;
  right = 0;
  readonly r: Rng;
  constructor(readonly e: Env, readonly type: string, readonly maxW: number, readonly f: number, readonly pad = 12, public src?: string) {
    this.cy = pad;
    this.r = e.r;
  }
  lh(f: number): number {
    return Math.round(f * 1.2);
  }
  put(t: string, x: number, y: number, f: number, k: TruthKind, s: Partial<Seg> = {}, maxX?: number): number {
    const ft = fit(t, f, (maxX ?? this.maxW - this.pad) - x);
    if (ft === null) return -1;
    const w = textWidth(ft, f);
    const it: Item = { text: ft, x: Math.round(x), y: Math.round(y), f, kind: k };
    if (s.ex) it.extra = { ...s.ex };
    if (ft !== t && fragmentable(k)) it.extra = { ...it.extra, fragment: true };
    if (s.alt) it.alt = s.alt;
    if (s.glued) it.glued = true;
    const src = s.src ?? this.src;
    if (src) it.src = src;
    this.items.push(it);
    this.right = Math.max(this.right, Math.round(x) + w);
    return w;
  }
  row(segs: Seg[], o: { x?: number; gap?: number; lg?: number; justify?: boolean } = {}): void {
    const x0 = o.x ?? this.pad;
    const gap = o.gap ?? Math.round(this.f * 0.8);
    const lg = o.lg ?? Math.round(this.f * 0.45);
    let x = x0;
    let lineH = 0;
    segs.forEach((s, i) => {
      const f = s.f ?? this.f;
      const w = textWidth(s.t, f);
      if (x > x0 && x + w > this.maxW - this.pad) {
        this.cy += lineH + lg;
        x = x0;
        lineH = 0;
      }
      let px = x;
      if (o.justify && i === segs.length - 1 && i > 0) {
        const jx = this.maxW - this.pad - w;
        if (jx > x) px = jx;
      }
      const avail = this.maxW - this.pad - px;
      if (w > avail && fragmentable(s.k) && [...s.t].length >= 6 && this.r.chance(0.5)) {
        // value longer than the line: wrap it onto a second line (both parts are fragments)
        const chars = [...s.t];
        let acc = 0;
        let k = 0;
        while (k < chars.length && acc + charW(chars[k] as string, f) <= avail - 1) {
          acc += charW(chars[k] as string, f);
          k++;
        }
        let cut = k;
        for (let j = k; j > Math.floor(k * 0.6); j--) {
          if (/[\s,，、\-]/.test(chars[j - 1] as string)) {
            cut = j;
            break;
          }
        }
        // never leave a partial TLD on the first line (…@example.co | m): break before the domain's last dot
        const at = chars.indexOf('@');
        if (at >= 0 && cut > at && cut < chars.length) {
          const dot = chars.slice(0, cut).lastIndexOf('.');
          if (dot > at) cut = dot;
        }
        const p1 = chars.slice(0, cut).join('').trimEnd();
        const p2 = chars.slice(cut).join('').trimStart();
        if (cut >= 2 && p1 && p2) {
          const fx: Partial<Seg> = { ...s, ex: { ...s.ex, fragment: true } };
          this.put(p1, px, this.cy, f, s.k, fx);
          this.cy += Math.max(lineH, this.lh(f)) + lg;
          const w2 = this.put(p2, x0, this.cy, f, s.k, fx);
          x = x0 + Math.max(0, w2) + gap;
          lineH = w2 >= 0 ? this.lh(f) : 0;
          return;
        }
      }
      const ww = this.put(s.t, px, this.cy, f, s.k, s);
      if (ww >= 0) {
        x = px + ww + gap;
        lineH = Math.max(lineH, this.lh(f));
      }
    });
    this.cy += lineH + lg;
  }
  /** label + value pair; may become one glued box (OCR noise a) or an ordinary inline box. */
  lv(label: string, value: string, kind: TruthKind, o: { style?: 'side' | 'below' | 'justify'; f?: number; vf?: number; x?: number; glue?: string; alt?: TruthKind; src?: string; ex?: Partial<Truth> } = {}): void {
    const e = this.e;
    const r = this.r;
    const f = o.f ?? this.f;
    const vf = o.vf ?? f;
    const base: Partial<Seg> = {};
    if (o.alt) base.alt = o.alt;
    const vex: Partial<Seg> = o.ex ? { ex: { ...o.ex } } : {};
    if (o.src) base.src = o.src;
    if (r.chance(e.glueP)) {
      const l = (o.glue ?? label).replace(/[：:]\s*$/, '');
      const sep = r.pick(['', '', '', ':', '：']);
      this.row([{ t: l + sep + value, k: kind, f: vf, ex: { ...o.ex, inline: true }, glued: true, ...base }], { x: o.x });
      return;
    }
    if (r.chance(e.inlineP)) {
      this.row([{ t: label + r.pick(['：', ': ', ' ', '： ']) + value, k: kind, f: vf, ex: { ...o.ex, inline: true }, ...base }], { x: o.x });
      return;
    }
    const lt = label + colonFor(e, label);
    const style = o.style ?? 'side';
    const ls: Seg = { t: lt, k: 'label', f: style === 'below' ? fs(f * 0.85) : f };
    if (o.src) ls.src = o.src;
    if (style === 'below') {
      this.row([ls], { x: o.x, lg: 2 });
      this.row([{ t: value, k: kind, f: vf, ...base, ...vex }], { x: o.x });
    } else {
      this.row([ls, { t: value, k: kind, f: vf, ...base, ...vex }], { x: o.x, justify: style === 'justify' });
    }
  }
  /** word-wrapped paragraph; non-text segments are atomic tokens that decide the line's kind. */
  para(segs: Seg[], o: { f?: number; x?: number; kind?: TruthKind; maxLines?: number; lg?: number; value?: boolean } = {}): void {
    const f = o.f ?? this.f;
    const x0 = o.x ?? this.pad;
    const avail = this.maxW - this.pad - x0;
    const lg = o.lg ?? Math.round(f * 0.35);
    type Tok = { t: string; k: TruthKind; w: number };
    const toks: Tok[] = [];
    for (const s of segs) {
      if (s.k === 'text') {
        for (const m of s.t.match(/[\x21-\xff]+\s*|\s+|[^\s]/gu) ?? []) {
          let w = 0;
          for (const ch of m) w += charW(ch, f);
          toks.push({ t: m, k: 'text', w });
        }
      } else {
        let w = 0;
        for (const ch of s.t) w += charW(ch, f);
        toks.push({ t: s.t, k: s.k, w });
      }
    }
    const lines: Tok[][] = [];
    let cur: Tok[] = [];
    let cw = 0;
    for (const t of toks) {
      if (cur.length > 0 && cw + t.w > avail) {
        lines.push(cur);
        cur = [];
        cw = 0;
        if (/^\s+$/.test(t.t)) continue;
      }
      cur.push(t);
      cw += t.w;
    }
    if (cur.length) lines.push(cur);
    const maxLines = o.maxLines ?? 99;
    // a value (notification body, an address …) wrapped over several lines: every line is a fragment
    const valueSplit = (o.kind !== undefined || o.value === true) && lines.length > 1;
    for (const line of lines.slice(0, maxLines)) {
      const text = line.map((t) => t.t).join('').trim();
      if (!text) continue;
      let kind: TruthKind = 'text';
      let ex: Partial<Truth> | undefined;
      if (o.kind) kind = o.kind;
      else {
        const special = line.filter((t) => t.k !== 'text');
        const sens = special.filter((t) => SENSITIVE_KINDS.has(t.k)).sort((a, b) => PRIORITY.indexOf(a.k) - PRIORITY.indexOf(b.k));
        const top = sens[0];
        if (top) {
          kind = top.k;
          if (text !== top.t.trim()) ex = { inline: true };
        } else if (special.length === 1) {
          const tok = special[0] as Tok;
          const rest = text.replace(tok.t.trim(), '').replace(/[\s:：,，。.!?！？…-]/g, '');
          if (text === tok.t.trim()) kind = tok.k;
          else if ([...rest].length <= 6) {
            // "rent $1,200" / "運費 NT$ 60": a label glued to a non-sensitive amount
            kind = tok.k;
            ex = { inline: true };
          }
        }
      }
      const seg: Partial<Seg> = {};
      if (ex) seg.ex = ex;
      if (valueSplit && fragmentable(kind)) seg.ex = { ...seg.ex, fragment: true };
      this.put(text, x0, this.cy, f, kind, seg);
      this.cy += this.lh(f) + lg;
    }
  }
  icon(x: number, y: number, s: number): void {
    if (x + s > this.maxW) return;
    this.icons.push({ x: Math.round(x), y: Math.round(y), w: s, h: s });
    this.right = Math.max(this.right, x + s);
  }
  done(minW = 0): Block {
    let bottom = this.cy;
    for (const ic of this.icons) bottom = Math.max(bottom, ic.y + ic.h);
    const w = Math.min(this.maxW, Math.max(Math.ceil(this.right + this.pad), minW));
    return { type: this.type, w, h: Math.ceil(bottom + this.pad * 0.6), items: this.items, icons: this.icons };
  }
}

export const T = (t: string): Seg => ({ t, k: 'text' });
const S = (t: string, k: TruthKind): Seg => ({ t, k });

const BTN: readonly [readonly string[], readonly string[]] = [
  ['傳送訊息', '追蹤', '編輯', '分享', '更多', '撥打', '封鎖', '收藏', '下載'],
  ['Message', 'Follow', 'Edit', 'Share', 'More', 'Call', 'Block', 'Save', 'Download'],
];
function buttons(e: Env, l: Lang, n: number, f: number): Seg[] {
  return sample(e.r, l === 'zh' ? BTN[0] : BTN[1], n).map((t) => ({ t, k: 'text' as TruthKind, f }));
}

// ---------------------------------------------------------------------------
// sentence templates with embedded values
// ---------------------------------------------------------------------------
const PLAIN_CHAT: readonly [readonly string[], readonly string[]] = [
  ['好啊，明天見', '收到，謝謝！', '哈哈哈 真的假的', '我晚點再回你', '會議改到下午三點，地點不變', '照片我傳到群組了', '今天要加班，晚餐不用等我', '外面下大雨記得帶傘', '你到了嗎？', '我在門口', '週末要不要去爬山', '報告我改好了，再麻煩看一下', '那家店今天公休', '晚點打給你', '辛苦了', '我先睡了 晚安', '好的沒問題', '剛剛開會沒看到訊息', '等等捷運上說'],
  ['sounds good, see you tomorrow', 'thanks!!', 'lol no way', 'will reply later', 'meeting moved to 3pm, same room', 'uploaded the photos to the group', 'running late, sorry', 'bring an umbrella', 'are you here yet?', 'at the door', 'hike this weekend?', 'updated the report, can you take a look', 'that place is closed today', 'call you later', 'nice work today', 'going to bed, night', 'no problem', 'was in a meeting, just saw this', 'on the train, talk soon'],
];
export function chatSegs(e: Env, l: Lang): Seg[] {
  const r = e.r;
  if (r.chance(0.5)) return [T(r.pick(l === 'zh' ? PLAIN_CHAT[0] : PLAIN_CHAT[1]))];
  const zh: Array<() => Seg[]> = [
    () => [T('我的電話是 '), S(e.phone(), 'phone'), T('，到了打給我')],
    () => [T('寄到這個地址：'), S(e.address('zh'), 'pii_value')],
    () => [T(r.pick(['好啊，明天見', '收到，謝謝！', '哈哈哈 真的假的', '我晚點再回你', '會議改到下午三點，地點不變', '照片我傳到群組了', '今天要加班，晚餐不用等我', '外面下大雨記得帶傘']))],
    () => [T('帳號 '), S(e.bankAccount(), 'account'), T(' 戶名 '), S(e.name('zh'), 'pii_value')],
    () => [T('轉你 '), S(e.amount(100, 9000, 'zh'), 'other_amount'), T(' 了，記得查收')],
    () => [T('驗證碼是 '), S(e.otp(), 'password'), T(' 先別給別人')],
    () => [T('我戶頭只剩 '), S(e.amount(50, 3000, 'zh'), 'balance_labeled'), T(' 了…')],
    () => [T('生日是 '), S(e.birthday('zh'), 'pii_value'), T(' 喔')],
    () => [T('車牌 '), S(e.plate(), 'pii_value'), T(' 停在 B2')],
    () => [T('醫生說是 '), S(e.diagnosis('zh'), 'pii_value'), T('，要多休息')],
    () => [T('我的信箱 '), S(e.email(), 'email')],
    () => [T('身分證字號給你：'), S(e.idno(), 'id_number')],
    () => [T('這件 '), S(e.amount(99, 3000, 'zh'), 'other_amount'), T(' 要不要一起買？')],
    () => [S(e.phone(), 'phone')],
    () => [T('學號 '), S(e.studentNo(), 'account'), T(' 幫我點名')],
    () => [T('卡號 '), S(e.card(), 'card'), T(' 幫我訂一下')],
    () => [T('WiFi 密碼 '), S(e.username() + r.digits(2), 'password')],
    () => [T(r.pick(['你看一下這個連結', '明天幾點集合？', '我到了', 'OK', '好喔', '晚安～']))],
  ];
  const en: Array<() => Seg[]> = [
    () => [T('my number is '), S(e.phone(), 'phone'), T(', call when you arrive')],
    () => [T('ship it to '), S(e.address('en'), 'pii_value')],
    () => [T(r.pick(['sounds good, see you tomorrow', 'thanks!!', 'lol no way', 'will reply later', 'meeting moved to 3pm, same room', 'uploaded the photos to the group', 'running late, sorry', 'bring an umbrella']))],
    () => [T('acct '), S(e.bankAccount(), 'account'), T(' under '), S(e.name('en'), 'pii_value')],
    () => [T('sent you '), S(e.amount(5, 900, 'en'), 'other_amount'), T(' just now')],
    () => [T('code is '), S(e.otp(), 'password'), T(' don\'t share it')],
    () => [T('I only have '), S(e.amount(5, 400, 'en'), 'balance_labeled'), T(' left in checking')],
    () => [T('her birthday is '), S(e.birthday('en'), 'pii_value')],
    () => [T('plate '), S(e.plate(), 'pii_value'), T(', level B2')],
    () => [T('doc says it\'s '), S(e.diagnosis('en'), 'pii_value')],
    () => [T('email me at '), S(e.email(), 'email')],
    () => [T('my SSN is '), S(e.ssn(), 'id_number'), T(' for the form')],
    () => [T('this one is '), S(e.amount(9, 300, 'en'), 'other_amount'), T(', want one?')],
    () => [S(e.phone(), 'phone')],
    () => [T('employee id '), S(e.employeeNo(), 'account')],
    () => [T('use card '), S(e.card(), 'card')],
    () => [T('wifi password '), S(e.username() + r.digits(2), 'password')],
    () => [T(r.pick(['check this link', 'what time tomorrow?', 'here', 'ok', 'kk', 'night!']))],
  ];
  return r.pick(l === 'zh' ? zh : en)();
}

export function docSegs(e: Env, l: Lang): Seg[] {
  const r = e.r;
  if (l === 'zh') {
    return r.pick([
      () => [S(`${e.name('zh')} 您好：`, 'pii_value'), T('感謝您的訂購，訂單 '), T(e.orderNo()), T(' 已於今日出貨，預計 2 至 3 個工作天送達。')],
      () => [T('本月薪資 '), S(e.amount(30000, 90000, 'zh'), 'other_amount'), T(' 已入帳，扣除勞健保 '), S(e.amount(800, 3000, 'zh'), 'other_amount'), T(' 後實領金額請見附件。')],
      () => [T('您的帳戶目前餘額為 '), S(e.amount(1000, 500000, 'zh'), 'balance_labeled'), T('，如有疑問請洽客服。')],
      () => [T('保單號碼 '), S(e.memberNo(), 'account'), T(' 已生效，保險期間一年，保費 '), S(e.amount(1000, 30000, 'zh'), 'other_amount'), T(' 將於每月自動扣款。')],
      () => [T('依據本公司資料，申請人 '), S(e.name('zh'), 'pii_value'), T(' 聯絡電話為 '), S(e.phone(), 'phone'), T('，請再次確認。')],
      () => [T('本季營收較去年同期成長 12%，毛利率維持在 38% 左右，主要來自海外通路的擴張，下一季將持續投入新產品開發與人才招募。')],
      () => [T('會議紀錄：本週完成設計稿審查，下週一前請各組回報進度。若有延誤請提前告知專案經理。')],
      () => [T('病患主訴 '), S(e.symptom('zh'), 'pii_value'), T('，處方 '), T(r.pick(MEDS)), T('，一週後回診。')],
    ])();
  }
  return r.pick([
    () => [S(`Hi ${e.name('en')},`, 'pii_value'), T(' thanks for your order. Order '), T(e.orderNo()), T(' shipped today and should arrive in 2-3 business days.')],
    () => [T('Your salary of '), S(e.amount(2000, 9000, 'en'), 'other_amount'), T(' was deposited. Tax withheld: '), S(e.amount(100, 900, 'en'), 'other_amount'), T('.')],
    () => [T('Your current balance is '), S(e.amount(100, 90000, 'en'), 'balance_labeled'), T('. Contact support with any questions.')],
    () => [T('Policy '), S(e.memberNo(), 'account'), T(' is now active. Premium of '), S(e.amount(20, 900, 'en'), 'other_amount'), T(' will be charged monthly.')],
    () => [T('Our records show the applicant '), S(e.name('en'), 'pii_value'), T(' can be reached at '), S(e.phone(), 'phone'), T('. Please confirm.')],
    () => [T('Quarterly revenue grew 12% year over year while gross margin held near 38%, driven mostly by new overseas channels. Next quarter we keep investing in product and hiring.')],
    () => [T('Meeting notes: design review is done this week. Each team please report status before Monday and flag any delays to the project lead early.')],
    () => [T('Patient reports '), S(e.symptom('en'), 'pii_value'), T('. Prescribed '), T(r.pick(MEDS)), T(', follow up in one week.')],
  ])();
}

function notifContent(e: Env, l: Lang): { title: string; body: string } {
  const r = e.r;
  const d4 = r.digits(4);
  if (l === 'zh') {
    return r.pick([
      () => ({ title: e.name('zh'), body: r.pick(['我到樓下了，你下來一下', '明天的會議改到十點', '剛剛轉帳給你了', '晚上一起吃飯嗎？']) }),
      () => ({ title: '轉帳通知', body: `您的帳戶 ${e.bankAccount()} 於 ${e.time('zh')} 轉出 ${e.amount(100, 50000, 'zh')}，餘額 ${e.amount(100, 300000, 'zh')}` }),
      () => ({ title: '簡訊驗證碼', body: `您的驗證碼為 ${e.otp()}，5 分鐘內有效，請勿告知他人。` }),
      () => ({ title: '包裹已送達', body: `${e.name('zh')} 您好，您的包裹已放置於管理室，取件碼 ${r.digits(6)}。` }),
      () => ({ title: '信用卡消費通知', body: `卡號末四碼 ${d4} 於 ${e.date('zh')} 消費 ${e.amount(50, 20000, 'zh')}` }),
      () => ({ title: '會議提醒', body: `${e.time('zh')} 與 ${e.name('zh')} 的會議即將開始` }),
      () => ({ title: `${e.name('zh')} 在群組中提到你`, body: chatSegs(e, 'zh').map((s) => s.t).join('') }),
    ])();
  }
  return r.pick([
    () => ({ title: e.name('en'), body: r.pick(['downstairs now, come down', 'tomorrow\'s sync moved to 10', 'just sent the money', 'dinner tonight?']) }),
    () => ({ title: 'Transfer sent', body: `Account ${e.bankAccount()} sent ${e.amount(10, 5000, 'en')}. Balance ${e.amount(10, 30000, 'en')}` }),
    () => ({ title: 'Verification code', body: `Your code is ${e.otp()}. It expires in 5 minutes. Do not share it.` }),
    () => ({ title: 'Package delivered', body: `Hi ${e.name('en')}, your package was left at the front desk.` }),
    () => ({ title: 'Card purchase', body: `Card ending ${d4} was charged ${e.amount(5, 2000, 'en')} on ${e.date('en')}` }),
    () => ({ title: 'Meeting reminder', body: `Call with ${e.name('en')} starts at ${e.time('en')}` }),
    () => ({ title: `${e.name('en')} mentioned you`, body: chatSegs(e, 'en').map((s) => s.t).join('') }),
  ])();
}

// ---------------------------------------------------------------------------
// blocks
// ---------------------------------------------------------------------------
const profile: BF = (e, maxW, f) => {
  const r = e.r;
  const l = e.lang();
  const b = new BB(e, 'profile', maxW, f);
  const av = r.chance(0.6) ? Math.round(f * 3) : 0;
  const x0 = b.pad + (av ? av + Math.round(f * 0.7) : 0);
  b.row([{ t: e.name(l), k: 'pii_value', f: fs(f * 1.35) }], { x: x0 });
  if (r.chance(0.8)) b.row([{ t: r.chance(0.5) ? `${e.job(l)} · ${e.company(l)}` : e.job(l), k: 'text', f: fs(f * 0.9) }], { x: x0 });
  if (r.chance(0.35)) b.row([{ t: e.handle(), k: 'account', f: fs(f * 0.9) }], { x: x0 });
  if (av) b.cy = Math.max(b.cy, b.pad + av + 6);
  const style = r.pick(['side', 'below', 'justify'] as const);
  for (const k of sample(r, ['email', 'phone', 'address', 'birthday', 'employee', 'member', 'location', 'student', 'plate', 'phone', 'email'] as WordKey[], r.int(1, 5))) {
    const [v, kind] = V(e, k, l);
    b.lv(lab(e, k, l), v, kind, { style, glue: e.glueLabel(k, l) });
  }
  if (r.chance(0.5)) b.row(buttons(e, l, r.int(1, 3), fs(f * 0.9)));
  return b.done(Math.round(maxW * 0.5));
};

const contact: BF = (e, maxW, f) => {
  const r = e.r;
  const l = e.lang();
  const b = new BB(e, 'contact', maxW, f, Math.round(f * 0.6));
  const name = e.name(l);
  const mode = r.int(0, 4);
  if (mode === 0) b.row([{ t: name, k: 'pii_value' }, { t: e.email(), k: 'email', f: fs(f * 0.9) }]);
  else if (mode === 1) b.row([{ t: `${name} <${e.email()}>`, k: 'email', ex: { inline: true } }]);
  else if (mode === 2) {
    b.row([{ t: name, k: 'pii_value' }]);
    b.row([{ t: e.phone(), k: 'phone', f: fs(f * 0.9) }]);
  } else if (mode === 3) b.row([{ t: e.handle(), k: 'account' }, { t: e.t(['線上', '離線', '忙碌'], ['online', 'away', 'busy'], l), k: 'text', f: fs(f * 0.8) }]);
  else b.row([{ t: name, k: 'pii_value' }, { t: e.t(['同事', '家人', '客戶', '朋友'], ['Coworker', 'Family', 'Client', 'Friend'], l), k: 'text', f: fs(f * 0.8) }]);
  return b.done();
};

export const toast: BF = (e, maxW, f) => {
  const r = e.r;
  const l = e.lang();
  const b = new BB(e, 'toast', maxW, f);
  const is = Math.round(f * 1.6);
  b.icon(b.pad, b.pad, is);
  const x0 = b.pad + is + Math.round(f * 0.6);
  b.row([{ t: e.app(l), k: 'notification_meta', f: fs(f * 0.85) }, { t: e.time(l), k: 'notification_meta', f: fs(f * 0.8) }], { x: x0, justify: r.chance(0.6) });
  const n = notifContent(e, l);
  b.row([{ t: n.title, k: 'notification_text', f: fs(f * 1.05) }], { x: x0 });
  b.para([T(n.body)], { x: x0, kind: 'notification_text', maxLines: r.int(1, 3) });
  if (r.chance(0.25)) b.row(sample(r, l === 'zh' ? ['回覆', '標示為已讀', '查看', '稍後提醒'] : ['Reply', 'Mark as read', 'View', 'Snooze'], 2).map((t) => ({ t, k: 'text' as TruthKind, f: fs(f * 0.85) })), { x: x0 });
  return b.done(Math.min(maxW, Math.round(f * 20)));
};

export function bubble(e: Env, maxW: number, f: number, l: Lang, sender: string | null, senderKind: TruthKind, out: boolean): Block {
  const r = e.r;
  const b = new BB(e, 'bubble', maxW, f, Math.round(f * 0.6));
  if (sender) b.row([{ t: sender, k: senderKind, f: fs(f * 0.8) }]);
  const n = r.chance(0.2) ? 2 : 1;
  for (let i = 0; i < n; i++) b.para(chatSegs(e, l));
  if (r.chance(0.45)) b.row([{ t: e.time(l) + (out && r.chance(0.5) ? (l === 'zh' ? ' 已讀' : ' · Read') : ''), k: 'text', f: fs(f * 0.72) }]);
  return b.done();
}

type FormSpec = { zh: string[]; en: string[]; keys: WordKey[] };
const PII_FORMS: FormSpec[] = [
  { zh: ['會員註冊', '建立帳戶', '加入會員'], en: ['Create account', 'Sign up', 'Join now'], keys: ['name', 'email', 'phone', 'birthday', 'password', 'gender', 'address'] },
  { zh: ['線上開戶', '數位帳戶申請', '開立證券戶'], en: ['Open an account', 'Account application', 'Open brokerage account'], keys: ['name', 'idno', 'birthday', 'phone', 'email', 'address', 'occupation', 'income', 'company'] },
  { zh: ['信貸申請', '貸款申請書', '小額信貸'], en: ['Loan application', 'Apply for a loan', 'Personal loan'], keys: ['name', 'idno', 'phone', 'company', 'occupation', 'income', 'applyAmount', 'email'] },
  { zh: ['訂房旅客資料', '入住登記', '旅客資訊'], en: ['Guest details', 'Traveler information', 'Check-in form'], keys: ['name', 'passport', 'nationality', 'birthday', 'phone', 'email', 'flyer', 'address'] },
  { zh: ['活動報名', '報名表', '課程報名'], en: ['Event registration', 'Registration form', 'Sign-up sheet'], keys: ['name', 'phone', 'email', 'company', 'occupation', 'student', 'emergency'] },
  { zh: ['編輯個人資料', '個人檔案設定', '修改會員資料'], en: ['Edit profile', 'Personal details', 'Update your info'], keys: ['name', 'birthday', 'phone', 'email', 'address', 'username'] },
  { zh: ['初診資料填寫', '掛號資料', '線上預約掛號'], en: ['New patient intake', 'Appointment booking', 'Patient details'], keys: ['name', 'idno', 'birthday', 'phone', 'symptom', 'address', 'emergency'] },
  { zh: ['海外所得申報', 'W-9 資料', '稅籍資料'], en: ['Tax information', 'W-9 details', 'Taxpayer info'], keys: ['name', 'ssn', 'address', 'email', 'phone', 'income'] },
];
const NONPII_FORMS: FormSpec[] = [
  { zh: ['偏好設定', '一般設定', '顯示設定'], en: ['Preferences', 'General settings', 'Display settings'], keys: ['language', 'theme', 'timezone', 'notify'] },
  { zh: ['篩選條件', '進階搜尋', '搜尋交易'], en: ['Filters', 'Advanced search', 'Search transactions'], keys: ['keyword', 'category', 'date', 'minAmount', 'status'] },
];

export function placeholderFor(e: Env, key: WordKey, label: string, l: Lang): string {
  const r = e.r;
  if (l === 'zh') {
    if (key === 'phone') return r.pick(['例：0912-345-678', '請輸入手機號碼', '09xx-xxx-xxx']);
    if (key === 'email') return r.pick(['name@example.com', '請輸入電子郵件', '例：abc@example.com']);
    if (key === 'birthday' || key === 'date') return r.pick(['YYYY/MM/DD', '請選擇日期', '例：1990/01/01']);
    if (key === 'idno') return r.pick(['例：A123456789', '請輸入身分證字號', '首字大寫英文']);
    return r.pick([`請輸入${label}`, `輸入${label}`, '請填寫', '選填']);
  }
  if (key === 'phone') return r.pick(['e.g. 0912 345 678', 'Enter phone number', '+886 9xx xxx xxx']);
  if (key === 'email') return r.pick(['you@example.com', 'Enter your email', 'name@example.org']);
  if (key === 'birthday' || key === 'date') return r.pick(['MM/DD/YYYY', 'Select a date', 'e.g. 01/31/1990']);
  return r.pick([`Enter ${label.toLowerCase()}`, `Your ${label.toLowerCase()}`, 'Optional', 'Type here…']);
}

export function nonPiiValue(e: Env, key: WordKey, l: Lang): [string, TruthKind] {
  switch (key) {
    case 'language': return [e.t(['繁體中文', 'English', '日本語'], ['English (US)', '繁體中文', 'Español'], l), 'text'];
    case 'theme': return [e.t(['深色', '淺色', '跟隨系統'], ['Dark', 'Light', 'System'], l), 'text'];
    case 'timezone': return [e.t(['GMT+8 台北', 'GMT+9 東京', 'UTC'], ['GMT+8 Taipei', 'UTC-5 Eastern', 'UTC'], l), 'text'];
    case 'notify': return [e.t(['開啟', '關閉', '僅重要通知'], ['On', 'Off', 'Important only'], l), 'text'];
    case 'keyword': return [e.product(l), 'text'];
    case 'category': return [e.t(['餐飲', '交通', '購物', '全部'], ['Dining', 'Transport', 'Shopping', 'All'], l), 'text'];
    case 'date': return [`${e.date(l)} – ${e.date(l)}`, 'text'];
    case 'minAmount': return [e.amount(100, 5000, l), 'other_amount'];
    default: return V(e, key, l);
  }
}

/** a form; personal-data form when the scene is a PII-form scene (decided before building). */
export function form(e: Env, maxW: number, f: number, forcePii?: boolean): Block {
  const r = e.r;
  const l = e.lang();
  const pii = forcePii ?? e.piiForm;
  const spec = r.pick(pii ? PII_FORMS : NONPII_FORMS);
  const b = new BB(e, 'form', maxW, f, Math.round(f * 0.9), pii ? 'piiform' : undefined);
  b.row([{ t: e.t(spec.zh, spec.en, l), k: 'text', f: fs(f * 1.3) }]);
  if (r.chance(0.35)) b.para([T(e.t(['請填寫以下資料，標示 * 為必填。', '資料僅用於本次申請，不會公開。', '請確認資料正確後再送出。'], ['Fields marked * are required.', 'We only use this to process your request.', 'Please double-check before submitting.'], l))], { f: fs(f * 0.85) });
  const keys = spec.keys.slice(0, Math.max(3, r.int(3, spec.keys.length)));
  const style = r.pick(['below', 'below', 'side', 'grid', 'justify'] as const);
  const labels = keys.map((k) => lab(e, k, l) + (pii && r.chance(0.25) ? ' *' : ''));
  const colW = Math.max(...labels.map((t) => textWidth(t, f))) + Math.round(f * 1.2);
  keys.forEach((k, i) => {
    const label = labels[i] as string;
    const empty = r.chance(pii ? 0.18 : 0.25);
    let v: string;
    let kind: TruthKind;
    let alt: TruthKind | undefined;
    if (empty) {
      v = placeholderFor(e, k, label.replace(' *', ''), l);
      kind = 'placeholder';
    } else if (pii) {
      [v, kind] = formValue(e, k, l);
      if (k === 'password') v = e.password();
    } else {
      const [vv, kk] = nonPiiValue(e, k, l);
      const ik = inKind(e, kk);
      v = vv;
      kind = ik.k;
      alt = ik.alt;
    }
    if (style === 'grid') {
      const y = b.cy;
      b.put(label + colonFor(e, label), b.pad, y, f, 'label');
      const s: Partial<Seg> = {};
      if (alt) s.alt = alt;
      b.put(v, b.pad + colW, y, f, kind, s);
      b.cy += b.lh(f) + Math.round(f * 0.9);
    } else if (empty) {
      b.row([{ t: label, k: 'label', f: style === 'below' ? fs(f * 0.85) : f }], { lg: 2 });
      b.row([{ t: v, k: 'placeholder' }], { x: b.pad + 6 });
      b.cy += Math.round(f * 0.4);
    } else {
      const o: Parameters<BB['lv']>[3] = { style, glue: e.glueLabel(k, l) };
      if (alt) o.alt = alt;
      b.lv(label, v, kind, o);
      b.cy += Math.round(f * 0.4);
    }
  });
  if (r.chance(0.4)) b.row([T(e.t(['我已閱讀並同意服務條款', '記住我的資料', '訂閱電子報'], ['I agree to the Terms', 'Remember my details', 'Subscribe to updates'], l))], {});
  if (r.chance(0.2)) b.row([T(e.t(['手機格式不正確', '此欄位為必填', 'Email 格式錯誤'], ['Invalid phone format', 'This field is required', 'Enter a valid email'], l))], {});
  b.row(sample(r, l === 'zh' ? ['送出', '下一步', '取消', '儲存', '返回'] : ['Submit', 'Continue', 'Cancel', 'Save', 'Back'], r.int(1, 2)).map((t) => ({ t, k: 'text' as TruthKind })));
  return b.done(Math.round(maxW * 0.55));
}

const formBlock: BF = (e, maxW, f) => form(e, maxW, f);

const KV_THEMES: Array<{ zh: string[]; en: string[]; keys: WordKey[] }> = [
  { zh: ['帳戶資訊', '我的帳戶', '存款帳戶'], en: ['Account info', 'My account', 'Deposit account'], keys: ['name', 'account', 'branch', 'balance', 'transferLeft', 'date'] },
  { zh: ['會員資料', '會員中心', '我的會員卡'], en: ['Membership', 'Member center', 'My card'], keys: ['name', 'member', 'tier', 'points', 'storedValue', 'birthday', 'phone'] },
  { zh: ['員工資料', '人事資料', '個人檔案'], en: ['Employee record', 'HR profile', 'Staff details'], keys: ['name', 'employee', 'dept', 'salary', 'email', 'phone', 'address'] },
  { zh: ['學生資料', '學籍資料', '學生證'], en: ['Student record', 'Enrollment', 'Student card'], keys: ['name', 'student', 'email', 'phone', 'birthday'] },
  { zh: ['行程資訊', '登機資訊', '訂位明細'], en: ['Trip details', 'Boarding info', 'Booking summary'], keys: ['name', 'passport', 'flyer', 'bookingRef', 'seat', 'date'] },
  { zh: ['稅務資料', 'W-9 摘要', '申報人資料'], en: ['Tax profile', 'W-9 summary', 'Filer details'], keys: ['name', 'ssn', 'address', 'email', 'income'] },
  { zh: ['停車紀錄', '車輛資料', '月租車位'], en: ['Parking record', 'Vehicle', 'Monthly parking'], keys: ['plate', 'name', 'phone', 'date', 'fee'] },
  { zh: ['訂單明細', '出貨資訊', '收件資訊'], en: ['Order details', 'Shipping info', 'Delivery'], keys: ['orderNo', 'tracking', 'recipient', 'phone', 'address', 'total', 'fee', 'status'] },
  { zh: ['就醫紀錄', '門診紀錄', '病歷摘要'], en: ['Visit summary', 'Clinic record', 'Medical summary'], keys: ['name', 'mrn', 'dept', 'diagnosis', 'medicine', 'dose', 'nextVisit'] },
  { zh: ['電費帳單', '水費帳單', '繳費資訊'], en: ['Electric bill', 'Water bill', 'Bill details'], keys: ['household', 'name', 'address', 'amountDue', 'due'] },
  { zh: ['證券總覽', '投資組合', '庫存摘要'], en: ['Brokerage overview', 'Portfolio', 'Holdings summary'], keys: ['broker', 'marketValue', 'pnl', 'totalAssets', 'deposit'] },
  { zh: ['信用卡資訊', '卡片管理', '帳單摘要'], en: ['Card info', 'Manage card', 'Statement summary'], keys: ['card', 'creditLimit', 'availCredit', 'amountDue', 'due'] },
  { zh: ['登入資訊', '帳號安全', '安全設定'], en: ['Sign-in info', 'Account security', 'Security'], keys: ['username', 'email', 'phone', 'password', 'date'] },
];

const kv: BF = (e, maxW, f) => {
  const r = e.r;
  const l = e.lang();
  const th = r.pick(KV_THEMES);
  const b = new BB(e, 'kv', maxW, f);
  if (r.chance(0.8)) b.row([{ t: e.t(th.zh, th.en, l), k: 'text', f: fs(f * 1.2) }]);
  const style = r.pick(['side', 'below', 'justify', 'justify'] as const);
  const keys = th.keys.filter(() => r.chance(0.8));
  for (const k of keys.length ? keys : th.keys) {
    const [v, kind] = V(e, k, l);
    b.lv(lab(e, k, l), v, kind, { style, glue: e.glueLabel(k, l) });
  }
  // v3.1: addresses of businesses / public places are plain text
  if (th.keys.includes('tracking') && r.chance(0.35)) b.lv(e.t(['取貨門市', '超商取貨', '自取門市'], ['Pickup store', 'Collect at', 'Pickup location'], l), `${e.bizPlace(l, 'store')} ${e.bizAddress(l)}`, 'text', { style });
  if (th.keys.includes('bookingRef') && r.chance(0.4)) b.lv(e.t(['飯店地址', '住宿地點', '入住飯店'], ['Hotel address', 'Stay at', 'Hotel'], l), `${e.bizPlace(l, 'hotel')} · ${e.bizAddress(l)}`, 'text', { style });
  if (th.keys.includes('branch') && r.chance(0.3)) b.lv(e.t(['分行地址', '服務據點', '營業地址'], ['Branch address', 'Branch location', 'Office address'], l), e.bizAddress(l), 'text', { style });
  if (r.chance(0.3)) b.row(buttons(e, l, 2, fs(f * 0.9)));
  return b.done(Math.round(maxW * 0.55));
};

const MERCHANTS: readonly [readonly string[], readonly string[]] = [
  ['麥穗外送', '捷運加值', '栗光商城', '跨行轉帳', '薪資入帳', '電費代繳', '超商 店號 1023', 'ATM 提款', '利息'],
  ['Mossline Grocer', 'Metro top-up', 'Pinecove Market', 'Interbank transfer', 'Payroll', 'Utility autopay', 'Corner Store #1023', 'ATM withdrawal', 'Interest'],
];

const table: BF = (e, maxW, f) => {
  const r = e.r;
  const l = e.lang();
  const b = new BB(e, 'table', maxW, f);
  const theme = r.int(0, 6);
  const cols: WordKey[] = [
    ['date', 'desc', 'amount', 'balance'],
    ['name', 'phone', 'email', 'member', 'tier'],
    ['orderNo', 'product', 'qty', 'price', 'status'],
    ['symbol', 'qty', 'price', 'pnl', 'marketValue'],
    ['employee', 'name', 'dept', 'salary'],
    ['mrn', 'name', 'dept', 'nextVisit'],
    ['tracking', 'recipient', 'address', 'status'],
  ][theme] as WordKey[];
  const header = r.chance(0.8);
  const nRows = r.int(2, 14);
  const TITLES: Array<[string[], string[]]> = [
    [['近期交易', '交易明細', '存款明細'], ['Recent activity', 'Transactions', 'Account history']],
    [['客戶清單', '會員列表', '聯絡人'], ['Customers', 'Members', 'Contacts']],
    [['訂單', '訂單列表', '待出貨'], ['Orders', 'Order list', 'To ship']],
    [['庫存', '持股明細', '我的持股'], ['Holdings', 'Positions', 'My stocks']],
    [['薪資明細', '本月薪資', '薪資發放'], ['Payroll', 'Pay run', 'Salaries']],
    [['門診名單', '今日病患', '候診清單'], ['Patients', 'Today\'s patients', 'Waiting list']],
    [['出貨追蹤', '物流狀態', '配送清單'], ['Shipments', 'Deliveries', 'Tracking']],
  ];
  const tt = TITLES[theme] as [string[], string[]];
  if (r.chance(0.5)) b.row([{ t: e.t(tt[0], tt[1], l), k: 'text', f: fs(f * 1.2) }]);
  const heads = cols.map((c) => (c === 'dept' && theme === 4 ? e.t(['部門', '所屬部門', '單位'], ['Department', 'Team', 'Division'], l) : lab(e, c, l)));
  const rows: Array<Array<[string, TruthKind]>> = [];
  for (let i = 0; i < nRows; i++) {
    rows.push(cols.map((c): [string, TruthKind] => {
      if (c === 'desc') return [e.tp(MERCHANTS, l), 'text'];
      if (c === 'amount') return [e.amount(20, 60000, l, true), 'other_amount'];
      if (c === 'balance') return [e.amount(100, 400000, l), header ? 'balance_labeled' : 'balance_unlabeled'];
      if (c === 'dept' && theme === 4) return [e.t(['研發部', '業務部', '財務部', '客服部'], ['R&D', 'Sales', 'Finance', 'Support'], l), 'text'];
      return V(e, c, l);
    }));
  }
  const gap = Math.round(f * 1.4);
  let widths = cols.map((_, ci) => Math.max(header ? textWidth(heads[ci] as string, f) : 0, ...rows.map((row) => textWidth((row[ci] as [string, TruthKind])[0], f))));
  let n = cols.length;
  const inner = maxW - 2 * b.pad;
  while (n > 2 && widths.slice(0, n).reduce((a, c) => a + c, 0) + gap * (n - 1) > inner) n--;
  widths = widths.slice(0, n);
  const total = widths.reduce((a, c) => a + c, 0) + gap * (n - 1);
  if (total > inner) {
    const scale = inner / total;
    widths = widths.map((w) => Math.max(f * 2, Math.floor(w * scale)));
  }
  const xs: number[] = [];
  let x = b.pad;
  for (const w of widths) {
    xs.push(x);
    x += w + gap;
  }
  const numeric = (k: TruthKind): boolean => k === 'other_amount' || k === 'balance_labeled' || k === 'balance_unlabeled';
  const rowH = b.lh(f) + Math.round(f * r.pick([0.4, 0.7, 1.0]));
  if (header) {
    for (let ci = 0; ci < n; ci++) b.put(heads[ci] as string, xs[ci] as number, b.cy, f, 'label', {}, (xs[ci] as number) + (widths[ci] as number));
    b.cy += rowH;
  }
  for (const row of rows) {
    for (let ci = 0; ci < n; ci++) {
      const [v, k] = row[ci] as [string, TruthKind];
      const cx = xs[ci] as number;
      const cw = widths[ci] as number;
      const vw = textWidth(v, f);
      const px = numeric(k) && vw < cw ? cx + cw - vw : cx;
      b.put(v, px, b.cy, f, k, {}, cx + cw);
    }
    b.cy += rowH;
  }
  return b.done();
};

const timelineEntry: BF = (e, maxW, f) => {
  const r = e.r;
  const l = e.lang();
  const b = new BB(e, 'timeline', maxW, f);
  b.row([{ t: `${e.date(l)} ${e.time(l)}`, k: 'text', f: fs(f * 0.8) }]);
  const zh = l === 'zh';
  const kind = r.int(0, 5);
  if (kind === 0) {
    b.row([T(zh ? '包裹已送達' : 'Delivered')]);
    b.para([T(zh ? '簽收人 ' : 'Signed by '), S(e.name(l), 'pii_value')], { f: fs(f * 0.9) });
  } else if (kind === 1) {
    b.row([T(zh ? r.pick(['新裝置登入', '密碼已變更', '已綁定新手機']) : r.pick(['New sign-in', 'Password changed', 'New phone linked']))]);
    b.para([T(zh ? `${e.city(l)} · 若非本人操作請聯絡客服` : `${e.city(l)} · not you? contact support`)], { f: fs(f * 0.85) });
  } else if (kind === 2) {
    b.row([T(zh ? `${e.dept(l)} 門診` : `${e.dept(l)} visit`)]);
    b.lv(lab(e, 'diagnosis', l), e.diagnosis(l), 'pii_value', { f: fs(f * 0.9), glue: e.glueLabel('diagnosis', l) });
  } else if (kind === 3) {
    b.row([T(zh ? r.pick(['訂單成立', '已出貨', '配送中', '退款完成']) : r.pick(['Order placed', 'Shipped', 'Out for delivery', 'Refunded']))]);
    b.lv(lab(e, 'orderNo', l), e.orderNo(), 'text', { f: fs(f * 0.85) });
    if (r.chance(0.5)) b.lv(lab(e, 'total', l), e.amount(100, 9000, l), 'other_amount', { f: fs(f * 0.85) });
  } else if (kind === 4) {
    b.row([T(zh ? r.pick(['付款成功', '自動扣款', '退費入帳']) : r.pick(['Payment made', 'Autopay', 'Refund posted']))]);
    b.para([T(zh ? '扣款卡 ' : 'Charged to '), S(e.card(), 'card')], { f: fs(f * 0.85) });
  } else {
    b.row([T(zh ? r.pick(['專案啟動', '設計審查', '版本上線', '季度回顧']) : r.pick(['Kickoff', 'Design review', 'Release', 'Quarterly review']))]);
    b.para(docSegs(e, l), { f: fs(f * 0.85), maxLines: 3 });
  }
  return b.done(Math.round(maxW * 0.5));
};

const receipt: BF = (e, maxW, f) => {
  const r = e.r;
  const l = e.lang();
  const b = new BB(e, 'receipt', maxW, f);
  b.row([{ t: e.app(l), k: 'text', f: fs(f * 1.2) }]);
  if (r.chance(0.5)) b.lv(lab(e, 'phone', l), e.phone(), 'phone', { glue: e.glueLabel('phone', l), f: fs(f * 0.85) });
  if (r.chance(0.4)) {
    const sa = `${e.bizPlace(l, 'store')} ${e.bizAddress(l)}`;
    if (r.chance(0.5)) b.para([T(sa)], { f: fs(f * 0.8), value: true });
    else b.lv(e.t(['門市地址', '地址', '店址'], ['Store address', 'Address', 'Location'], l), e.bizAddress(l), 'text', { f: fs(f * 0.8) });
  }
  if (r.chance(0.25)) b.lv(e.t(['客服信箱', '服務信箱', '聯絡信箱'], ['Support', 'Questions?', 'Contact'], l), e.roleEmail(), 'email', { f: fs(f * 0.8), ex: { optional: true } });
  b.row([{ t: `${e.date(l)} ${e.time(l)}`, k: 'text', f: fs(f * 0.85) }]);
  if (r.chance(0.6)) b.lv(lab(e, 'invoiceNo', l), e.invoiceNo(), 'text', { f: fs(f * 0.85) });
  const n = r.int(1, 8);
  for (let i = 0; i < n; i++) b.row([{ t: `${e.product(l)}${r.chance(0.3) ? ` x${r.int(2, 5)}` : ''}`, k: 'text' }, { t: e.amount(20, 3000, l), k: 'other_amount' }], { justify: true });
  for (const k of sample(r, ['total', 'fee', 'tax'] as WordKey[], r.int(1, 3))) b.lv(lab(e, k, l), V(e, k, l)[0], 'other_amount', { style: 'justify' });
  const extras = sample(r, ['card', 'member', 'points', 'barcode', 'payCode', 'earned'] as const, r.int(1, 3));
  for (const x of extras) {
    if (x === 'earned') b.row([T(l === 'zh' ? `本次累積 ${r.int(1, 90)} 點` : `Earned ${r.int(1, 90)} pts`)]);
    else {
      const [v, k] = V(e, x, l);
      b.lv(lab(e, x, l), v, k, { style: r.pick(['side', 'justify'] as const), glue: e.glueLabel(x, l) });
    }
  }
  if (r.chance(0.5)) b.row([T(e.t(['謝謝光臨', '請保留收據', '歡迎再度光臨'], ['Thank you!', 'Keep this receipt', 'See you again'], l))]);
  return b.done(Math.round(maxW * 0.5));
};

const accountTile: BF = (e, maxW, f) => {
  const r = e.r;
  const l = e.lang();
  const b = new BB(e, 'account', maxW, f);
  const v = r.int(0, 5);
  const big = fs(f * r.pick([1.6, 2, 2.4]));
  if (v === 0) {
    b.row([T(e.t(['活存帳戶', '數位帳戶', '外幣帳戶', '薪轉戶'], ['Everyday Checking', 'Savings', 'FX Account', 'Payroll account'], l)), { t: e.bankAccount(), k: 'account', f: fs(f * 0.85) }]);
    if (r.chance(0.5)) {
      b.row([{ t: lab(e, 'balance', l), k: 'label', f: fs(f * 0.85) }], { lg: 2 });
      b.row([{ t: e.amount(100, 900000, l), k: 'balance_labeled', f: big }]);
    } else b.row([{ t: e.amount(100, 900000, l), k: 'balance_unlabeled', f: big }]);
    if (r.chance(0.4)) b.row(buttons(e, l, 2, fs(f * 0.85)).map((s) => s));
  } else if (v === 1) {
    b.row([T(`${e.app(l)} ${e.t(['鈦金卡', '御璽卡', '現金回饋卡'], ['Titanium', 'Cashback', 'Rewards'], l)}`), { t: e.card(), k: 'card', f: fs(f * 0.85) }]);
    for (const k of sample(r, ['amountDue', 'availCredit', 'creditLimit', 'due'] as WordKey[], r.int(2, 4))) {
      const [vv, kk] = V(e, k, l);
      b.lv(lab(e, k, l), vv, kk, { style: 'justify' });
    }
  } else if (v === 2) {
    b.row([T(e.app(l))]);
    for (const k of sample(r, ['storedValue', 'points'] as WordKey[], r.int(1, 2))) {
      const [vv, kk] = V(e, k, l);
      b.lv(lab(e, k, l), vv, kk, { style: 'below', vf: big });
    }
  } else if (v === 3) {
    b.row([T(e.t(['證券帳戶', '複委託', '定期定額'], ['Brokerage', 'Global stocks', 'Auto-invest'], l)), { t: e.brokerAccount(), k: 'account', f: fs(f * 0.85) }]);
    b.lv(lab(e, 'marketValue', l), V(e, 'marketValue', l)[0], 'balance_labeled', { style: 'below', vf: big });
    b.lv(lab(e, 'pnl', l), V(e, 'pnl', l)[0], 'other_amount', { style: 'side' });
  } else if (v === 4) {
    // ambiguous: a big figure on an overview tile; could be a balance or a spend total
    b.row([T(e.t(['總覽', '本月', '我的錢包', '概況'], ['Overview', 'This month', 'Wallet', 'Summary'], l))]);
    b.row([{ t: e.amount(100, 90000, l), k: 'balance_unlabeled', f: big, ex: { optional: true } }]);
    if (r.chance(0.5)) b.row([{ t: `${r.chance(0.5) ? '+' : '-'}${r.int(1, 30)}%`, k: 'text', f: fs(f * 0.8) }]);
  } else {
    b.row([T(e.t(['匯率', '外幣牌告', '即時匯率'], ['FX rates', 'Exchange', 'Live rates'], l))]);
    for (let i = 0; i < r.int(2, 4); i++) b.row([T(r.pick(['USD/TWD', 'JPY/TWD', 'EUR/TWD', 'TWD/USD'])), { t: V(e, 'rate', l)[0], k: 'other_amount' }], { justify: true });
  }
  return b.done(Math.round(Math.min(maxW, f * 16)));
};

export function slotAt(e: Env, maxW: number, f: number, time?: string): Block {
  const r = e.r;
  const l = e.lang();
  const b = new BB(e, 'slot', maxW, f, Math.round(f * 0.5));
  const h0 = r.int(7, 19);
  const m0 = r.pick(['00', '15', '30', '45']);
  b.row([{ t: time ?? (r.chance(0.5) ? `${h0}:${m0} – ${h0 + r.int(1, 2)}:${m0}` : `${String(h0).padStart(2, '0')}:${m0}`), k: 'text', f: fs(f * 0.8) }]);
  const c = r.int(0, 4);
  if (c === 0) b.para([T(l === 'zh' ? '與 ' : '1:1 with '), S(e.name(l), 'pii_value'), T(l === 'zh' ? ' 一對一' : '')]);
  else if (c === 1) b.para([T(e.t(['週會', '設計審查', '季度規劃', '午餐', '健身'], ['Weekly sync', 'Design review', 'Quarterly planning', 'Lunch', 'Gym'], l))]);
  else if (c === 2) b.para([T(e.t(['牙醫回診', '健康檢查', '復健'], ['Dentist follow-up', 'Check-up', 'Physio'], l))]);
  else if (c === 3) b.para([T(l === 'zh' ? '面試：' : 'Interview: '), S(e.name(l), 'pii_value')]);
  else b.para([T(e.t(['客戶簡報', '專案檢討', '讀書會'], ['Client pitch', 'Retro', 'Book club'], l))]);
  if (r.chance(0.4)) b.row([{ t: e.t(['會議室 A', '3F 大會議室', '線上'], ['Room A', '3F Boardroom', 'Online'], l), k: 'text', f: fs(f * 0.8) }]);
  if (r.chance(0.3)) {
    b.lv(lab(e, 'meetingId', l), V(e, 'meetingId', l)[0], 'text', { f: fs(f * 0.8) });
    b.lv(lab(e, 'meetingPw', l), V(e, 'meetingPw', l)[0], 'password', { f: fs(f * 0.8) });
  }
  return b.done();
}
const slot: BF = (e, maxW, f) => slotAt(e, maxW, f);

const kanbanCard: BF = (e, maxW, f) => {
  const r = e.r;
  const l = e.lang();
  const b = new BB(e, 'kanban', maxW, f, Math.round(f * 0.7));
  b.row([{ t: e.ticketNo(), k: 'text', f: fs(f * 0.8) }, { t: e.t(['高', '中', '低'], ['High', 'Med', 'Low'], l), k: 'text', f: fs(f * 0.8) }]);
  const c = r.int(0, 3);
  if (c === 0) b.para([T(l === 'zh' ? '回電給客戶 ' : 'Call back customer '), S(e.phone(), 'phone')]);
  else if (c === 1) b.para([T(l === 'zh' ? '更新 ' : 'Update address for '), S(e.name(l), 'pii_value')]);
  else b.para([T(e.t(['修正登入頁跑版', '匯出報表加入篩選', '優化圖片載入', '撰寫 API 文件', '整理 Q3 預算'], ['Fix login layout bug', 'Add filters to export', 'Lazy-load images', 'Write API docs', 'Q3 budget cleanup'], l))]);
  if (r.chance(0.5)) b.row(sample(r, l === 'zh' ? ['前端', '後端', '設計', '緊急', '客訴'] : ['frontend', 'backend', 'design', 'urgent', 'support'], r.int(1, 2)).map((t) => ({ t, k: 'text' as TruthKind, f: fs(f * 0.75) })));
  const foot: Seg[] = [];
  if (r.chance(0.6)) foot.push({ t: e.name(l), k: 'pii_value', f: fs(f * 0.8) });
  if (r.chance(0.6)) foot.push({ t: e.date(l), k: 'text', f: fs(f * 0.8) });
  if (foot.length) b.row(foot);
  return b.done(Math.round(maxW * 0.9));
};

const comment: BF = (e, maxW, f) => {
  const r = e.r;
  const l = e.lang();
  const b = new BB(e, 'comment', maxW, f);
  const handle = r.chance(0.35);
  b.row([{ t: handle ? e.handle() : e.name(l), k: handle ? 'account' : 'pii_value', f: fs(f * 0.95) }, { t: e.time(l), k: 'text', f: fs(f * 0.8) }]);
  b.para(r.chance(0.5) ? chatSegs(e, l) : docSegs(e, l), { maxLines: r.int(1, 4) });
  if (r.chance(0.7)) b.row([{ t: l === 'zh' ? `讚 ${r.int(0, 300)}` : `${r.int(0, 300)} likes`, k: 'text', f: fs(f * 0.8) }, { t: e.t(['回覆', '分享', '檢舉'], ['Reply', 'Share', 'Report'], l), k: 'text', f: fs(f * 0.8) }]);
  return b.done(Math.round(maxW * 0.6));
};

const breadcrumb: BF = (e, maxW, f) => {
  const r = e.r;
  const l = e.lang();
  const b = new BB(e, 'breadcrumb', maxW, f, Math.round(f * 0.4));
  const segs: Seg[] = [T(e.t(['首頁', '主控台', '工作區'], ['Home', 'Dashboard', 'Workspace'], l)), T(e.t(['客戶管理', '帳戶', '訂單', '病患'], ['Customers', 'Accounts', 'Orders', 'Patients'], l))];
  if (r.chance(0.5)) segs.push({ t: e.name(l), k: 'pii_value' });
  segs.push(T(e.t(['明細', '帳單', '編輯', '紀錄'], ['Details', 'Billing', 'Edit', 'History'], l)));
  const sep = r.pick(['/', '>', '›']);
  if (r.chance(0.5)) {
    const text = segs.map((s) => s.t).join(` ${sep} `);
    const hasName = segs.some((s) => s.k === 'pii_value');
    b.row([hasName ? { t: text, k: 'pii_value', ex: { inline: true } } : T(text)]);
  } else {
    const out: Seg[] = [];
    segs.forEach((s, i) => {
      if (i) out.push(T(sep));
      out.push(s);
    });
    b.row(out, { gap: Math.round(f * 0.5) });
  }
  return b.done();
};

const toolbar: BF = (e, maxW, f) => {
  const r = e.r;
  const l = e.lang();
  const b = new BB(e, 'toolbar', maxW, f, Math.round(f * 0.5));
  const is = Math.round(f * 1.3);
  const nIcons = r.int(0, 4);
  let x = b.pad;
  for (let i = 0; i < nIcons; i++) {
    b.icon(x, b.pad, is);
    x += is + Math.round(f * 0.6);
  }
  const segs: Seg[] = sample(r, l === 'zh' ? ['新增', '匯入', '匯出', '篩選', '排序', '重新整理', '設定', '說明'] : ['New', 'Import', 'Export', 'Filter', 'Sort', 'Refresh', 'Settings', 'Help'], r.int(2, 5)).map((t) => T(t));
  if (r.chance(0.6)) {
    if (r.chance(0.6)) segs.push({ t: e.t(['搜尋…', '搜尋聯絡人', '輸入關鍵字'], ['Search…', 'Search contacts', 'Type to search'], l), k: 'placeholder' });
    else {
      const ik = inKind(e, 'text');
      const s: Seg = { t: e.product(l), k: ik.k };
      if (ik.alt) s.alt = ik.alt;
      segs.push(s);
    }
  }
  b.row(segs, { x: x });
  return b.done();
};

const ad: BF = (e, maxW, f) => {
  const r = e.r;
  const l = e.lang();
  const b = new BB(e, 'ad', maxW, f);
  b.row([{ t: e.t(['限時優惠', '年終特賣', '新戶好禮', '週末快閃'], ['Limited offer', 'Year-end sale', 'New member perk', 'Weekend flash deal'], l), k: 'text', f: fs(f * 0.8) }]);
  b.para([T(e.t([`${e.product(l)} 第二件 5 折`, '刷卡滿額享 3% 回饋', '開戶即送 200 點', '機票早鳥 7 折起'], [`${e.product(l)}: 2nd item half off`, '3% back on qualifying spend', 'Open an account, get 200 pts', 'Early-bird fares from 30% off'], l))], { f: fs(f * 1.4) });
  if (r.chance(0.7)) b.row([{ t: e.amount(99, 9999, l), k: 'other_amount', f: fs(f * 1.3) }, { t: e.amount(120, 12000, l), k: 'other_amount', f: fs(f * 0.85) }]);
  if (r.chance(0.4)) b.lv(e.t(['免付費專線', '客服專線', '訂購專線'], ['Toll-free', 'Hotline', 'Call free'], l), `0800-${r.digits(3)}-${r.digits(3)}`, 'text', { f: fs(f * 0.85) });
  if (r.chance(0.3)) b.row([T(l === 'zh' ? `輸入優惠碼 SAVE${r.int(10, 50)}` : `Use code SAVE${r.int(10, 50)}`)]);
  b.row([T(e.t(['立即購買', '了解更多', '馬上申辦'], ['Shop now', 'Learn more', 'Apply now'], l))]);
  return b.done(Math.round(maxW * 0.6));
};

const para: BF = (e, maxW, f) => {
  const r = e.r;
  const l = e.lang();
  const b = new BB(e, 'para', maxW, f);
  if (r.chance(0.6)) b.row([{ t: e.t(['公告', '服務通知', '說明', '會議紀錄', '病歷摘要', '重要提醒'], ['Notice', 'Service update', 'About', 'Minutes', 'Clinical note', 'Reminder'], l), k: 'text', f: fs(f * 1.3) }]);
  for (let i = 0; i < r.int(1, 3); i++) {
    b.para(docSegs(e, l));
    b.cy += Math.round(f * 0.5);
  }
  return b.done(Math.round(maxW * 0.7));
};

const stat: BF = (e, maxW, f) => {
  const r = e.r;
  const l = e.lang();
  const b = new BB(e, 'stat', maxW, f);
  const big = fs(f * r.pick([1.5, 1.9, 2.3]));
  const c = r.int(0, 5);
  if (c === 0) b.lv(e.t(['訪客數', '活躍用戶', '新註冊'], ['Visitors', 'Active users', 'Sign-ups'], l), r.int(100, 99999).toLocaleString('en-US'), 'text', { style: 'below', vf: big });
  else if (c === 1) b.lv(e.t(['營收', '本月銷售額', '平均客單價'], ['Revenue', 'Sales this month', 'Avg order value'], l), e.amount(1000, 9000000, l), 'other_amount', { style: 'below', vf: big });
  else if (c === 2) b.lv(lab(e, 'transferLeft', l), V(e, 'transferLeft', l)[0], 'balance_labeled', { style: 'below', vf: big });
  else if (c === 3) b.lv(e.t(['轉換率', '退貨率', '完成率'], ['Conversion', 'Return rate', 'Completion'], l), `${(r.next() * 40).toFixed(1)}%`, 'text', { style: 'below', vf: big });
  else if (c === 4) b.lv(lab(e, 'totalAssets', l), V(e, 'totalAssets', l)[0], 'balance_labeled', { style: 'below', vf: big });
  else b.lv(e.t(['本月支出', '待付款', '本期帳單'], ['Spent this month', 'Pending payment', 'Current bill'], l), e.amount(100, 90000, l), 'other_amount', { style: 'below', vf: big });
  if (r.chance(0.5)) b.row([{ t: `${r.chance(0.5) ? '▲' : '▼'} ${r.int(1, 40)}%`, k: 'text', f: fs(f * 0.8) }, { t: e.t(['較上月', '較上週', '年增'], ['vs last month', 'vs last week', 'YoY'], l), k: 'text', f: fs(f * 0.8) }]);
  return b.done();
};

const twofa: BF = (e, maxW, f) => {
  const r = e.r;
  const l = e.lang();
  const b = new BB(e, 'twofa', maxW, f);
  b.row([{ t: lab(e, 'backup', l), k: 'text', f: fs(f * 1.2) }]);
  b.para([T(e.t(['每組備用碼只能使用一次，請妥善保存。', '遺失手機時可用備用碼登入。', '請將這些代碼存放在安全的地方。'], ['Each code can be used once. Keep them safe.', 'Use these if you lose your phone.', 'Store these somewhere safe.'], l))], { f: fs(f * 0.85) });
  const n = r.pick([6, 8, 10]);
  const cw = textWidth('xxxx-xxxx', f) + f * 2;
  const perRow = Math.max(1, Math.min(2, Math.floor((maxW - 2 * b.pad) / cw)));
  for (let i = 0; i < n; i += perRow) {
    const segs: Seg[] = [];
    for (let j = 0; j < perRow && i + j < n; j++) segs.push({ t: e.backupCode(), k: 'password' });
    b.row(segs, { gap: Math.round(f * 2) });
  }
  b.row(buttons(e, l, 1, fs(f * 0.9)).concat([T(e.t(['列印', '複製', '重新產生'], ['Print', 'Copy', 'Regenerate'], l))]));
  return b.done();
};

const paycode: BF = (e, maxW, f) => {
  const r = e.r;
  const l = e.lang();
  const b = new BB(e, 'paycode', maxW, f);
  b.row([{ t: `${e.app(l)} ${lab(e, 'payCode', l)}`, k: 'text', f: fs(f * 1.15) }]);
  b.cy += Math.round(f * 2.5); // barcode graphic
  b.row([{ t: e.payCode(), k: 'password', f: fs(f * 0.95) }]);
  b.row([{ t: e.t(['每 60 秒自動更新', '請出示給店員掃描', '付款碼僅限本人使用'], ['Refreshes every 60s', 'Show this to the cashier', 'For your use only'], l), k: 'text', f: fs(f * 0.8) }]);
  if (r.chance(0.6)) b.lv(lab(e, 'barcode', l), e.mobileBarcode(), 'account', { glue: e.glueLabel('barcode', l) });
  if (r.chance(0.6)) b.lv(lab(e, 'storedValue', l), V(e, 'storedValue', l)[0], 'balance_labeled', { style: 'justify' });
  return b.done(Math.round(maxW * 0.5));
};

const rx: BF = (e, maxW, f) => {
  const r = e.r;
  const l = e.lang();
  const b = new BB(e, 'rx', maxW, f);
  b.row([{ t: e.t(['處方箋', '藥袋資訊', '用藥紀錄'], ['Prescription', 'Medication label', 'Medication history'], l), k: 'text', f: fs(f * 1.2) }]);
  b.lv(lab(e, 'name', l), e.name(l), 'pii_value', { glue: e.glueLabel('name', l) });
  if (r.chance(0.6)) b.lv(lab(e, 'mrn', l), e.mrn(), 'account');
  if (r.chance(0.7)) b.lv(lab(e, r.chance(0.5) ? 'diagnosis' : 'symptom', l), r.chance(0.5) ? e.diagnosis(l) : e.symptom(l), 'pii_value');
  for (let i = 0; i < r.int(1, 3); i++) b.row([T(r.pick(MEDS)), { t: V(e, 'dose', l)[0], k: 'text', f: fs(f * 0.85) }]);
  if (r.chance(0.5)) b.lv(lab(e, 'dept', l), e.dept(l), 'text');
  if (r.chance(0.3)) {
    b.row([{ t: e.bizPlace(l, 'clinic'), k: 'text', f: fs(f * 0.85) }]);
    b.lv(e.t(['院所地址', '診所地址', '地址'], ['Clinic address', 'Address', 'Location'], l), e.bizAddress(l), 'text', { f: fs(f * 0.8) });
  }
  return b.done(Math.round(maxW * 0.5));
};

const nav: BF = (e, maxW, f) => {
  const r = e.r;
  const l = e.lang();
  const b = new BB(e, 'nav', maxW, f);
  const items = sample(r, l === 'zh' ? ['首頁', '收件匣', '已傳送', '草稿', '帳戶總覽', '轉帳', '繳費', '投資', '報表', '設定', '說明中心', '團隊', '專案', '日曆'] : ['Home', 'Inbox', 'Sent', 'Drafts', 'Accounts', 'Transfers', 'Pay bills', 'Invest', 'Reports', 'Settings', 'Help', 'Team', 'Projects', 'Calendar'], r.int(4, 10));
  const is = Math.round(f * 1.1);
  const withIcons = r.chance(0.5);
  for (const t of items) {
    const x = withIcons ? b.pad + is + Math.round(f * 0.6) : b.pad;
    if (withIcons) b.icon(b.pad, b.cy, is);
    const segs: Seg[] = [T(t)];
    if (r.chance(0.2)) segs.push({ t: String(r.int(1, 99)), k: 'text', f: fs(f * 0.8) });
    b.row(segs, { x, lg: Math.round(f * r.pick([0.5, 0.9, 1.3])) });
  }
  return b.done(Math.round(maxW * 0.8));
};

const mailRow: BF = (e, maxW, f) => {
  const r = e.r;
  const l = e.lang();
  const b = new BB(e, 'mailrow', maxW, f, Math.round(f * 0.6));
  const sk = r.next();
  const sender: Seg = sk < 0.7 ? { t: e.name(l), k: 'pii_value' } : sk < 0.85 ? { t: e.email(), k: 'email' } : { t: e.roleEmail(), k: 'email', ex: { optional: true } };
  b.row([{ ...sender, f: fs(f * 1.0) }, { t: e.time(l), k: 'text', f: fs(f * 0.8) }], { justify: true });
  b.row([T(e.t(['週五會議資料', '您的訂單已出貨', '本月電子帳單', '面試時間確認', '合約修訂版', '請協助簽核'], ['Friday meeting deck', 'Your order has shipped', 'Your monthly statement', 'Interview time', 'Contract revision', 'Approval needed'], l))]);
  if (r.chance(0.7)) b.para(r.chance(0.6) ? chatSegs(e, l) : docSegs(e, l), { f: fs(f * 0.85), maxLines: 1 });
  return b.done(maxW);
};

const login: BF = (e, maxW, f) => {
  const r = e.r;
  const l = e.lang();
  const b = new BB(e, 'login', maxW, f);
  b.row([{ t: e.t(['登入', '歡迎回來', '會員登入'], ['Sign in', 'Welcome back', 'Log in'], l), k: 'text', f: fs(f * 1.4) }]);
  const useEmail = r.chance(0.5);
  const key: WordKey = useEmail ? 'email' : 'username';
  if (r.chance(0.2)) {
    b.row([{ t: lab(e, key, l), k: 'label', f: fs(f * 0.85) }], { lg: 2 });
    b.row([{ t: useEmail ? r.pick(['you@example.com', 'name@example.org']) : e.t(['請輸入帳號', '使用者名稱'], ['Enter username', 'Your user ID'], l), k: 'placeholder' }]);
  } else b.lv(lab(e, key, l), useEmail ? e.email() : e.username(), useEmail ? 'email' : 'account', { style: 'below', glue: e.glueLabel(key, l) });
  b.lv(lab(e, 'password', l), e.password(), 'password', { style: 'below' });
  b.row([T(e.t(['記住我', '保持登入'], ['Remember me', 'Stay signed in'], l)), T(e.t(['忘記密碼？', '無法登入？'], ['Forgot password?', 'Trouble signing in?'], l))], { justify: true });
  b.row([T(e.t(['登入', '繼續', '下一步'], ['Sign in', 'Continue', 'Next'], l))]);
  return b.done(Math.round(maxW * 0.6));
};

const transfer: BF = (e, maxW, f) => {
  const r = e.r;
  const l = e.lang();
  const b = new BB(e, 'transfer', maxW, f);
  b.row([{ t: e.t(['確認轉帳', '轉帳明細', '付款確認'], ['Confirm transfer', 'Transfer details', 'Review payment'], l), k: 'text', f: fs(f * 1.3) }]);
  const style = r.pick(['justify', 'side', 'below'] as const);
  for (const k of ['recipient', 'bank', 'account', 'amount', 'fee', 'note', 'balance', 'transferLeft'] as WordKey[]) {
    if ((k === 'note' || k === 'balance' || k === 'transferLeft' || k === 'fee') && !r.chance(0.5)) continue;
    let [v, kind] = V(e, k, l);
    if (k === 'note') [v, kind] = [e.t(['房租', '聚餐分攤', '貨款', '學費'], ['Rent', 'Dinner split', 'Invoice payment', 'Tuition'], l), 'text'];
    const label = k === 'balance' ? e.t(['轉帳後餘額', '轉出後可用餘額', '交易後餘額'], ['Balance after', 'Remaining balance', 'Balance after transfer'], l) : lab(e, k, l);
    b.lv(label, v, kind, { style, glue: e.glueLabel(k, l) });
  }
  if (r.chance(0.4)) b.lv(lab(e, 'otp', l), e.otp(), 'password', { style });
  b.row(sample(r, l === 'zh' ? ['確認', '取消', '返回修改'] : ['Confirm', 'Cancel', 'Edit'], 2).map((t) => T(t)));
  return b.done(Math.round(maxW * 0.6));
};

const chart: BF = (e, maxW, f) => {
  const r = e.r;
  const l = e.lang();
  const b = new BB(e, 'chart', maxW, f);
  const sf = fs(f * 0.75);
  b.row([{ t: e.t(['每月支出', '營收趨勢', '流量', '資產配置'], ['Monthly spending', 'Revenue trend', 'Traffic', 'Allocation'], l), k: 'text', f: fs(f * 1.1) }]);
  const top = b.cy;
  const ticks = r.int(3, 6);
  const step = r.pick([5, 10, 20, 50]);
  const gh = Math.max(ticks * b.lh(sf) * 1.6, f * 6);
  for (let i = 0; i < ticks; i++) b.put(`${(ticks - 1 - i) * step}${r.chance(0.5) ? 'k' : ''}`, b.pad, top + (i * gh) / ticks, sf, 'text');
  const plotX = b.pad + textWidth('000k', sf) + f;
  if (r.chance(0.6)) b.put(e.amount(100, 90000, l), plotX + Math.round((maxW - plotX) * 0.3), top + gh * 0.25, fs(f * 0.85), 'other_amount');
  b.cy = top + gh + 4;
  const months = l === 'zh' ? ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月'] : ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug'];
  const n = r.int(3, 8);
  const span = Math.max(textWidth('Mar', sf) + 6, (maxW - b.pad - plotX) / n);
  let x = plotX;
  for (let i = 0; i < n; i++) {
    if (b.put(months[i] as string, x, b.cy, sf, 'text') < 0) break;
    x += span;
  }
  b.cy += b.lh(sf) + 6;
  if (r.chance(0.6)) b.row(sample(r, l === 'zh' ? ['收入', '支出', '目標', '去年'] : ['Income', 'Expenses', 'Target', 'Last year'], 2).map((t) => ({ t, k: 'text' as TruthKind, f: sf })));
  return b.done(Math.round(maxW * 0.8));
};

export const sticky: BF = (e, maxW, f) => {
  const r = e.r;
  const l = e.lang();
  const b = new BB(e, 'sticky', maxW, f);
  const n = r.int(1, 4);
  for (let i = 0; i < n; i++) {
    const c = r.int(0, 6);
    if (c === 0) b.para([T(l === 'zh' ? '打給 ' : 'call '), S(e.name(l), 'pii_value')]);
    else if (c === 1) b.para([S(e.phone(), 'phone')]);
    else if (c === 2) b.para([T(l === 'zh' ? 'WiFi 密碼: ' : 'wifi pw: '), S(e.username(), 'password')]);
    else if (c === 3) b.para([T(l === 'zh' ? '繳房租 ' : 'rent '), S(e.amount(5000, 30000, l), 'other_amount')]);
    else if (c === 4) b.para([T(e.t(['TODO 寄合約', '買牛奶', '週四交報告', '記得澆花'], ['TODO send contract', 'buy milk', 'report due Thu', 'water plants'], l))]);
    else if (c === 5) b.para([T(l === 'zh' ? '會員號 ' : 'member # '), S(e.memberNo(), 'account')]);
    else b.para([T(l === 'zh' ? '門禁 ' : 'door code '), S(e.otp(), 'password')]);
  }
  return b.done(Math.round(Math.min(maxW, f * 12)));
};

export const BLOCKS: Record<string, BF> = {
  profile, contact, toast, form: formBlock, kv, table, timeline: timelineEntry, receipt, account: accountTile, slot,
  kanban: kanbanCard, comment, breadcrumb, toolbar, ad, para, stat, twofa, paycode, rx, nav, mailrow: mailRow,
  login, transfer, chart, sticky,
};
export type BlockName = keyof typeof BLOCKS;

const DEFAULT_POOL: Array<[string, number]> = [
  ['profile', 6], ['contact', 4], ['toast', 3], ['form', 4], ['kv', 8], ['table', 6], ['timeline', 3], ['receipt', 3],
  ['account', 6], ['slot', 2], ['kanban', 3], ['comment', 5], ['breadcrumb', 2], ['toolbar', 2], ['ad', 3], ['para', 5],
  ['stat', 4], ['twofa', 1], ['paycode', 1], ['rx', 2], ['mailrow', 3], ['login', 1], ['transfer', 2], ['chart', 3], ['sticky', 1],
];

export function pickName(r: Rng, pool?: readonly string[]): string {
  if (pool && pool.length) return r.pick(pool);
  let tot = 0;
  for (const [, w] of DEFAULT_POOL) tot += w;
  let x = r.next() * tot;
  for (const [n, w] of DEFAULT_POOL) {
    x -= w;
    if (x <= 0) return n;
  }
  return 'para';
}

export function makeBlock(e: Env, name: string, maxW: number, f: number): Block {
  const fn = BLOCKS[name] ?? para;
  return fn(e, Math.max(60, Math.floor(maxW)), f);
}
