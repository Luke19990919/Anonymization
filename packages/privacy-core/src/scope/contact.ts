import type { Rect, TextBox } from '../types.js';
import { compact } from '../policy/text.js';

/**
 * v1.2 公司或店家的聯絡方式（使用者 12-17 直接決定，PM 核准的設計）：在區域外放行，區域內照遮。
 *
 * - 手機（09、+886 9）一律到處遮，旁邊寫「客服」也一樣（「客服人員 王小明 0912-345-678」是人）。
 * - 免付費（0800、0809、0080、美式 1-800…）→ 公司線。
 * - 有公司線標籤的其他號碼 → 公司線。標籤在同一框的前綴，或同一列左邊、正上方的標籤框：客服、專線、服務電話、總機、傳真、門市電話、
 *   訂位專線、Hotline、Customer service…。只寫「電話」「Tel」的：同一框或同一列有店家、公司的字（門市、店、公司、有限公司、Inc、Ltd、Co.）才算。
 *   v1.3（PM 12-17 晚，F）：「公司電話」不算（客戶名片上的公司電話是那個人的辦公室號碼，常帶分機）；只寫「電話」的欄頭（表格的欄，下面有 ≥ 2 格號碼）不算，
 *   只有鍵值或頁尾的標籤才算；同一列或同一張卡片（左緣對齊、上下 3 行內）有人名（規則的 NAME_* 遮罩）時不放行（診所病患卡上的總機）。
 * - 其他沒有標籤的市話照遮（保守）。
 * - v1.5（PM 12-18 裁定 (b)）：客戶表格、抽屜、工單、表單裡的電話和 email 是 IN，免付費號碼、角色信箱也一樣。下面任何一項成立就不放行：
 *   (1) 同一列或同一張卡片有人名遮罩（v1.3 F，email 也適用）；(2) 同一列（24h 內）有個人紀錄的遮罩（證號、帳號、卡號、生日，或個人 email）；
 *   (3) 號碼或 email 本身沒有公司線標籤（同框、同列左邊），而且同一欄上下 6h 內還有 ≥ 2 個看起來是個人的電話或 email（聯絡資料的表格欄；
 *   別的公司聯絡方式不算，頁尾疊在一起的門市電話、0800、support@ 照樣放行）；(4) 句子裡的號碼（FREE_TEXT_PII）只有同框有公司線標籤才放，
 *   免付費的形狀不夠；驗證碼、簡訊的句子（「code sent to …」「驗證碼已傳送至 …」）裡的號碼是使用者自己的，不放。
 * - email：@ 前面是角色詞（support、service、info、noreply…，容許 support.tw、cs-team、tw.service 這種變形）→ 公司信箱；其他照遮。
 * 不確定就照遮：一框裡有好幾個號碼或 email 時，每一個都要符合。
 */

/** 電話類理由（v1 的 anywhere 類）。FREE_TEXT_PII 看類別。 */
const PHONE_REASONS: ReadonlySet<string> = new Set(['PHONE_MOBILE', 'PHONE_LANDLINE', 'PHONE_MASKED', 'PHONE_CHAR_CHAIN', 'SIGNATURE_PHONE', 'PHONE_EXTENSION', 'LABEL_ADJ_PHONE']);
const EMAIL_REASONS: ReadonlySet<string> = new Set(['EMAIL_PATTERN', 'LABEL_ADJ_EMAIL']);

/** 公司線標籤（緊湊形式）。 */
const COMPANY_LINE_RE = /客服|專線|服務電話|服務專線|總機|傳真|門市電話|店家電話|訂位專線|訂位電話|免付費|fax|hotline|helpline|customerservice|customersupport|customercare|tollfree|callcenter/;
/** 一般的電話標籤（只有和店家、公司的字在一起才算公司線）。 */
const GENERIC_PHONE_RE = /^(?:電話|聯絡電話|連絡電話|市話|tel|phone|telephone|☎|📞)$/;
const GENERIC_PHONE_PREFIX_RE = /^(?:電話|聯絡電話|連絡電話|市話|tel|phone|telephone|☎|📞)/;
/** 店家或公司的字（NFKC 小寫，不是緊湊形式：要看「Co.」的點）。 */
const COMPANY_WORD_RE = /門市|店|公司|有限|企業|股份|集團|\binc\b|\bltd\b|\bco\.|\bcorp\b|\bllc\b/;

/** 電話號碼片段（可以有遮掉的字：「0912-***-678」）。 */
const PHONE_SEG_RE = /\+?\(?\d[\d\s().\-*＊xX]{5,}[\d*＊xX]/g;

function phoneSegments(t: string): string[] {
  return (t.match(PHONE_SEG_RE) ?? []).filter((s) => s.replace(/[^\d*＊xX]/g, '').length >= 6);
}
const squash = (s: string): string => s.replace(/[\s().\-]/g, '');
/** 手機：09 開頭、+886 9、886 9、或 9 開頭的 9 碼（省略開頭 0 的寫法）。 */
function isMobileSeg(seg: string): boolean {
  const s = squash(seg);
  return /^(?:\+?886|00886)0?9/.test(s) || /^09/.test(s) || /^9\d{8}$/.test(s);
}
/** 免付費：台灣 0800、0809、0080（國際免付費）；+886 800；美式 1-800／833／844／855／866／877／888。 */
function isTollFreeSeg(seg: string): boolean {
  const s = squash(seg);
  return /^(?:0800|0809|0080|\+?886800|\+?886809)/.test(s) || /^\+?1?8(?:00|33|44|55|66|77|88)\d{7}$/.test(s);
}

/** 角色信箱的 @ 前面（小寫）。 */
const ROLE_LOCAL_RE =
  /^(?:[a-z]{2}[._-])?(?:service|services|support|info|information|contact|contactus|help|helpdesk|sales|noreply|no-reply|donotreply|do-not-reply|cs|customer|customerservice|customercare|care|hello|newsletter|news|marketing|billing|admin|office|team|hr|jobs|careers|press|media|pr|feedback|enquiries|enquiry|inquiry|webmaster|postmaster|notifications?|notify|alerts?|mailer|orders?|reservations?|booking|bookings)\d*(?:[._+-][a-z0-9]+)*$/;
const EMAIL_RE = /([a-z0-9._%+-]+)\s?[@＠]\s?[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;

function emailLocals(t: string): string[] {
  return [...t.matchAll(EMAIL_RE)].map((m) => (m[1] as string).toLowerCase());
}
const norm = (t: string): string => t.normalize('NFKC').toLowerCase();

/** 拿掉號碼後的文字（同框標籤）。 */
const withoutSegs = (t: string, segs: readonly string[]): string => segs.reduce((s, g) => s.replace(g, ' '), t);

/** 同框的文字是不是公司線（只看這一框）。line：同一列其他框的文字（看店家、公司的字）。 */
function companyLineText(rest: string, line = ''): boolean {
  const c = compact(rest);
  if (COMPANY_LINE_RE.test(c)) return true;
  return (GENERIC_PHONE_RE.test(c) || GENERIC_PHONE_PREFIX_RE.test(c)) && (COMPANY_WORD_RE.test(rest) || COMPANY_WORD_RE.test(line));
}

/**
 * 只看一框文字的公司聯絡方式：免付費號碼、同框有公司線標籤的非手機號碼，或全部是角色信箱。前端的鄰框路徑可以用（v1 前端決定不用）。
 * 鄰框的標籤（同一列左邊、正上方）要幾何，在 scope 裡判斷（publicContactJudge）。
 */
export function isOrgContactText(text: string): boolean {
  const t = norm(text);
  const segs = phoneSegments(t);
  if (segs.length) {
    if (segs.some(isMobileSeg)) return false;
    const rest = withoutSegs(t, segs);
    const labeled = companyLineText(rest);
    return segs.every((s) => isTollFreeSeg(s) || labeled);
  }
  const locals = emailLocals(t);
  return locals.length > 0 && locals.every((l) => ROLE_LOCAL_RE.test(l));
}

const right = (r: Rect): number => r.x + r.w;
const bottom = (r: Rect): number => r.y + r.h;
const vOverlap = (a: Rect, b: Rect): number => (Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y)) / Math.max(1e-9, Math.min(a.h, b.h));
const xOverlap = (a: Rect, b: Rect): boolean => a.x < right(b) && b.x < right(a);

/** 電話或 email 類的候選是不是公司聯絡方式（在區域外放行）。依框快取；索引第一次用到時才建。 */
export type ContactJudge = (box: TextBox, reason: string, category?: string) => boolean;

/** v1.5 (4)：驗證碼、簡訊的句子（號碼是收件人自己的）。 */
const OTP_CUE_RE = /驗證碼|認證碼|簡訊|otp|passcode|verification|\bcode\b|sentto|senttoyour|傳送至|寄送至|發送至/;
/** v1.5：個人紀錄的遮罩理由（同一列有這些 → 這一列是某個人的資料）。 */
const PERSON_RECORD_RE = /^(?:ID_|ACCOUNT_|CARD_|LABEL_ADJ_(?:ID|ACCOUNT|CARD|BIRTHDAY)$|UNLABELED_ACCOUNT_CARD$|ROLE_ID_CODE$|RESIDENCE_UNIT$)/;
/** 規則的遮罩 → 個人紀錄的框（v1.5 的列否決用）。email 類另外看是不是個人信箱。 */
export function personRecordIds(masks: readonly { boxId: string; reason: string }[], boxes: readonly TextBox[]): Set<string> {
  const byId = new Map(boxes.map((b) => [b.id, b]));
  const out = new Set<string>();
  for (const m of masks) {
    if (PERSON_RECORD_RE.test(m.reason)) out.add(m.boxId);
    else if (EMAIL_REASONS.has(m.reason)) {
      const locals = emailLocals(norm(byId.get(m.boxId)?.text ?? ''));
      if (locals.length && !locals.every((l) => ROLE_LOCAL_RE.test(l))) out.add(m.boxId);
    }
  }
  return out;
}

export function publicContactJudge(boxes: readonly TextBox[], names: ReadonlySet<string> = new Set(), personal: ReadonlySet<string> = new Set()): ContactJudge {
  let byY: TextBox[] | undefined;
  let ys: number[] = [];
  let maxH = 0;
  const memo = new Map<string, boolean>();
  const band = (y0: number, y1: number): TextBox[] => {
    if (!byY) {
      byY = boxes.slice().sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      ys = byY.map((b) => b.rect.y);
      maxH = boxes.reduce((m, b) => Math.max(m, b.rect.h), 0);
    }
    let lo = 0, hi = ys.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if ((ys[m] as number) < y0 - maxH) lo = m + 1;
      else hi = m;
    }
    const out: TextBox[] = [];
    for (let i = lo; i < ys.length && (ys[i] as number) <= y1; i++) out.push(byY[i] as TextBox);
    return out;
  };
  const isLabelBox = (o: TextBox): boolean => {
    const c = compact(norm(o.text ?? ''));
    return c.length > 0 && c.length <= 16 && /[\p{L}]/u.test(c) && phoneSegments(norm(o.text ?? '')).length === 0;
  };
  /** v1.3 F：同一列（24h 內）或同一張卡片（左緣差 ≤ 2h、上下 5h 內）有人名遮罩 → 這支電話可能是那個人的，不放行。 */
  const nameNear = (b: TextBox): boolean => {
    if (!names.size) return false;
    const h = Math.max(1, b.rect.h);
    return band(b.rect.y - 5 * h, bottom(b.rect) + 5 * h).some((o) => o !== b && names.has(o.id) && (
      (vOverlap(o.rect, b.rect) >= 0.5 && Math.min(Math.abs(o.rect.x - right(b.rect)), Math.abs(b.rect.x - right(o.rect))) <= 24 * h) ||
      (Math.abs(o.rect.x - b.rect.x) <= 2 * h && Math.abs(o.rect.y - b.rect.y) <= 5 * h)));
  };
  /** v1.5 (2)：同一列（24h 內）有個人紀錄的遮罩。 */
  const recordRow = (b: TextBox): boolean => {
    if (!personal.size) return false;
    const h = Math.max(1, b.rect.h);
    return band(b.rect.y, bottom(b.rect)).some((o) => o !== b && personal.has(o.id) && vOverlap(o.rect, b.rect) >= 0.5 &&
      Math.min(Math.abs(o.rect.x - right(b.rect)), Math.abs(b.rect.x - right(o.rect))) <= 24 * h);
  };
  /**
   * v1.5 (3)：同一欄（x 重疊 ≥ 窄的一半）上下 6h 內還有 ≥ 2 個「看起來是個人的」電話或 email → 聯絡資料的表格欄。
   * 公司聯絡方式（isOrgContactText：免付費、同框有公司線標籤、角色信箱）不算：頁尾的「門市電話／0800／support@」疊在一起不是客戶表格。
   */
  const contactColumn = (b: TextBox): boolean => {
    const h = Math.max(1, b.rect.h);
    let n = 0;
    for (const o of band(b.rect.y - 6 * h, bottom(b.rect) + 6 * h)) {
      if (o === b) continue;
      const ov = Math.min(right(o.rect), right(b.rect)) - Math.max(o.rect.x, b.rect.x);
      if (ov < 0.5 * Math.min(o.rect.w, b.rect.w)) continue;
      const t = norm(o.text ?? '');
      if ((phoneSegments(t).length || emailLocals(t).length) && !isOrgContactText(o.text ?? '')) n++;
      if (n >= 2) return true;
    }
    return false;
  };
  /** v1.3 F：欄頭（下面 6h 內、x 有重疊的帶數字框 ≥ 2）。 */
  const columnHeader = (o: TextBox): boolean => {
    const h = Math.max(1, o.rect.h);
    return band(bottom(o.rect), bottom(o.rect) + 6 * h).filter((q) => q !== o && q.rect.y >= bottom(o.rect) - 0.25 * h && xOverlap(q.rect, o.rect) && /\d{3}/.test(q.text ?? '')).length >= 2;
  };
  const phone = (b: TextBox, sentence: boolean): boolean => {
    const t = norm(b.text ?? '');
    const segs = phoneSegments(t);
    if (!segs.length || segs.some(isMobileSeg)) return false;
    if (nameNear(b) || recordRow(b)) return false;
    // v1.5 (4)：驗證碼、簡訊的句子
    if (OTP_CUE_RE.test(t) || OTP_CUE_RE.test(compact(t))) return false;
    const h = Math.max(1, b.rect.h);
    const row = band(b.rect.y, bottom(b.rect)).filter((o) => o !== b && vOverlap(o.rect, b.rect) >= 0.5);
    const line = row.map((o) => norm(o.text ?? '')).join(' ');
    if (companyLineText(withoutSegs(t, segs), line)) return true;
    // 同一列左邊最近的標籤框；正上方的標籤框（x 有重疊、間距 ≤ 1.5h）
    const left = row.filter((o) => right(o.rect) <= b.rect.x + 0.25 * h && b.rect.x - right(o.rect) <= 12 * h && isLabelBox(o)).sort((p, q) => right(q.rect) - right(p.rect))[0];
    if (left && companyLineText(norm(left.text ?? ''), line)) return true;
    // 以下沒有同框或左邊的公司線標籤：句子裡的號碼不放（v1.5 (4)）、聯絡資料的表格欄裡的不放（v1.5 (3)）
    if (sentence || contactColumn(b)) return false;
    if (segs.every(isTollFreeSeg)) return true;
    const above = band(b.rect.y - 3 * h, b.rect.y)
      .filter((o) => o !== b && bottom(o.rect) <= b.rect.y + 0.25 * h && b.rect.y - bottom(o.rect) <= 1.5 * h && xOverlap(o.rect, b.rect) && isLabelBox(o))
      .sort((p, q) => bottom(q.rect) - bottom(p.rect))[0];
    if (above) {
      const aboveLine = band(above.rect.y, bottom(above.rect)).filter((o) => o !== above && vOverlap(o.rect, above.rect) >= 0.5).map((o) => norm(o.text ?? '')).join(' ');
      if (columnHeader(above)) return COMPANY_LINE_RE.test(compact(norm(above.text ?? ''))); // 欄頭：只有明寫公司線的標籤才算
      if (companyLineText(norm(above.text ?? ''), `${line} ${aboveLine}`)) return true;
    }
    return false;
  };
  const email = (b: TextBox): boolean => {
    const locals = emailLocals(norm(b.text ?? ''));
    if (!(locals.length > 0 && locals.every((l) => ROLE_LOCAL_RE.test(l)))) return false;
    // v1.5：人名、個人紀錄的列、聯絡資料的表格欄（客戶的公司信箱也是 IN）
    return !nameNear(b) && !recordRow(b) && !contactColumn(b);
  };
  return (box, reason, category) => {
    const kind = PHONE_REASONS.has(reason) || (reason === 'FREE_TEXT_PII' && category === 'phone') ? 'p' : EMAIL_REASONS.has(reason) || (reason === 'FREE_TEXT_PII' && category === 'email') ? 'e' : '';
    if (!kind) return false;
    const sentence = reason === 'FREE_TEXT_PII';
    const key = `${kind}:${sentence ? 's' : ''}:${box.id}`;
    let v = memo.get(key);
    if (v === undefined) {
      v = kind === 'p' ? phone(box, sentence) : email(box);
      memo.set(key, v);
    }
    return v;
  };
}

/** 公司線標籤（detectFields 用：這種標籤的欄位在個資表單頁以外不算要遮的欄位）。 */
export function isCompanyLineLabel(text: string): boolean {
  return COMPANY_LINE_RE.test(compact(norm(text)));
}
