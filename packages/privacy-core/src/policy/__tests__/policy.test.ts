// 擁有者：AI 科學家。政策單元測試：只用合成假資料。
import { describe, expect, it } from 'vitest';
import type { TextBox } from '../../types.js';
import { REASON_CODES, classify, explain, isUnresolved, luhnValid, twIdValid } from '../index.js';
import { resolveSourceRegion } from '../../geometry/planMasks.js';

const ctx = { frameWidth: 1920, frameHeight: 1080 };
let n = 0;
const box = (text: string, x: number, y: number, fontPx = 16): TextBox => ({
  id: `t${n++}`,
  text,
  rect: { x, y, w: Math.max(10, [...text].length * fontPx * 0.8), h: Math.round(fontPx * 1.2) },
  confidence: 0.95,
  fontPx,
});
const maskedIds = (boxes: TextBox[]): Set<string> => new Set(classify(boxes, ctx).map((c) => c.boxId));

describe('檢查碼', () => {
  it('台灣身分證檢查碼', () => {
    expect(twIdValid('A123456789')).toBe(true); // 教科書範例號碼
    expect(twIdValid('A123456788')).toBe(false);
  });
  it('Luhn', () => {
    expect(luhnValid('4111111111111111')).toBe(true);
    expect(luhnValid('4111111111111112')).toBe(false);
  });
});

describe('個資樣式', () => {
  it('遮身分證、手機、市話、email、卡號、帳號', () => {
    const bs = [
      box('A123456789', 100, 100),
      box('0912-345-678', 100, 150),
      box('(02)2345-6789', 100, 200),
      box('someone@example.com', 100, 250),
      box('4111 1111 1111 1111', 100, 300),
      box('012-34-567890-1', 100, 350),
    ];
    const cands = classify(bs, ctx);
    expect(cands.map((c) => c.category)).toEqual(['id_number', 'phone', 'phone', 'email', 'card', 'account']);
    expect(cands.every((c) => c.reason.length > 0)).toBe(true);
  });
  it('OCR 誤讀的身分證（檢查碼不符）仍保守遮蔽', () => {
    const c = classify([box('A12345678O', 100, 100)], ctx)[0];
    expect(c?.category).toBe('id_number');
  });
  it('0800 免付費客服專線不遮；長得像帳號的訂單編號 fail-closed 要遮（PM 2026-12-14）', () => {
    const bs = [box('客服專線 0800-123-456', 100, 100), box('訂單編號', 100, 200), box('20261213000123', 220, 200)];
    const m = maskedIds(bs);
    expect(m.has(bs[0]!.id)).toBe(false);
    expect(m.has(bs[2]!.id)).toBe(true);
  });
});

describe('標籤與表單', () => {
  it('密碼欄的值（圓點）與標籤旁的姓名', () => {
    const bs = [box('姓名', 100, 100), box('王小明', 200, 100), box('密碼', 100, 150), box('●●●●●●', 200, 150)];
    const ids = maskedIds(bs);
    expect(ids.has(bs[1]!.id)).toBe(true);
    expect(ids.has(bs[3]!.id)).toBe(true);
    expect(ids.has(bs[0]!.id)).toBe(false);
  });
  it('個資填寫頁：預遮所有輸入欄位的值，提示文字與按鈕不遮', () => {
    const bs = [
      box('* 姓名', 100, 100), box('林小華', 260, 100),
      box('* 手機號碼', 100, 150), box('0987-654-321', 260, 150),
      box('職業', 100, 200), box('服務業', 260, 200),
      box('推薦碼', 100, 250), box('請輸入推薦碼', 260, 250),
      box('下一步', 100, 320),
    ];
    const { decisions, page } = explain(bs, ctx);
    expect(page.isPiiForm).toBe(true);
    const masked = new Set(decisions.filter((d) => d.action === 'mask').map((d) => d.boxId));
    expect(masked.has(bs[5]!.id)).toBe(true); // 職業的值
    expect(masked.has(bs[7]!.id)).toBe(false); // placeholder
    expect(masked.has(bs[8]!.id)).toBe(false); // 按鈕
  });
});

describe('金額：只遮餘額', () => {
  it('有標籤的餘額遮、一般金額不遮（不會成為 Candidate）', () => {
    const bs = [
      box('可用餘額', 100, 100), box('NT$ 123,456', 200, 100),
      box('手續費', 100, 150), box('NT$ 20', 200, 150),
      box('委託價', 100, 200), box('612.00', 200, 200),
    ];
    const ids = maskedIds(bs);
    expect(ids.has(bs[1]!.id)).toBe(true);
    expect(ids.has(bs[3]!.id)).toBe(false);
    expect(ids.has(bs[5]!.id)).toBe(false);
  });
  it('無標籤餘額：帳戶卡片上下文', () => {
    const bs = [box('數位帳戶', 100, 100, 20), box('****1234', 100, 134), box('NT$ 1,234,567', 100, 180, 30)];
    const c = classify(bs, ctx).find((x) => x.boxId === bs[2]!.id);
    expect(c?.category).toBe('balance');
    expect(c?.reason).toBe('UNLABELED_ACCOUNT_CARD');
  });
  it('表格：餘額欄遮、金額欄不遮', () => {
    const bs = [
      box('日期', 100, 100), box('摘要', 300, 100), box('金額', 600, 100), box('餘額', 800, 100),
      box('2026/12/01', 100, 140), box('轉帳', 300, 140), box('-1,200', 600, 140), box('45,800', 800, 140),
      box('2026/12/02', 100, 180), box('利息', 300, 180), box('35', 600, 180), box('45,835', 800, 180),
    ];
    const ids = maskedIds(bs);
    expect(ids.has(bs[7]!.id)).toBe(true);
    expect(ids.has(bs[11]!.id)).toBe(true);
    expect(ids.has(bs[6]!.id)).toBe(false);
  });
  it('語意不明的金額預設遮蔽，並標成未決', () => {
    const c = classify([box('1,234,567', 900, 500)], ctx)[0];
    expect(c?.category).toBe('unknown_sensitive');
    expect(isUnresolved(c!.reason)).toBe(true);
  });
});

describe('通知', () => {
  it('遮寄件者與內文，App 名稱與時間不遮', () => {
    const x = 1560;
    const bs = [box('訊息', x + 56, 56, 13), box('現在', x + 290, 56, 12), box('陳大文', x + 56, 78, 15), box('晚上要不要一起吃飯？', x + 56, 102, 14)];
    const ids = maskedIds(bs);
    expect(ids.has(bs[2]!.id)).toBe(true);
    expect(ids.has(bs[3]!.id)).toBe(true);
    expect(ids.has(bs[0]!.id)).toBe(false);
    expect(ids.has(bs[1]!.id)).toBe(false);
  });
});

describe('contracts v0.5：personal_info 與 span', () => {
  it('姓名、地址用 personal_info', () => {
    const bs = [box('姓名', 100, 100), box('王小明', 200, 100), box('地址', 100, 150), box('臺北市中正區和平東路一段100號', 200, 150)];
    const cs = classify(bs, ctx);
    expect(cs.find((c) => c.boxId === bs[1]!.id)?.category).toBe('personal_info');
    expect(cs.find((c) => c.boxId === bs[3]!.id)?.category).toBe('personal_info');
  });
  it('同框「姓名：王小明」只給值的 span', () => {
    const b = box('姓名：王小明', 100, 100);
    const c = classify([b], ctx)[0];
    expect(c?.category).toBe('personal_info');
    expect(c?.span).toEqual({ start: 3, end: 6 });
    expect(b.text.slice(c!.span!.start, c!.span!.end)).toBe('王小明');
  });
  it('沒有冒號：「收款人 王小明」', () => {
    const b = box('收款人 王小明', 100, 100);
    const c = classify([b], ctx)[0];
    expect(b.text.slice(c!.span!.start, c!.span!.end)).toBe('王小明');
  });
  it('有 chars 時，planMasks 只遮值；沒有 chars 時遮整個框', () => {
    const b = box('姓名：王小明', 100, 100);
    const c = classify([b], ctx)[0]!;
    expect(resolveSourceRegion(b, c.span).mode).toBe('box');
    const withChars: TextBox = { ...b, chars: [...b.text].map((_, k) => ({ start: k, end: k + 1, rect: { x: 100 + k * 16, y: 100, w: 16, h: 19 } })) };
    const r = resolveSourceRegion(withChars, c.span);
    expect(r.mode).toBe('span');
    expect(r.rect.x).toBe(148);
  });
});

describe('ADR-006：可用額度視同餘額', () => {
  it('可用額度、Available credit → balance / AVAILABLE_CREDIT；信用額度不遮', () => {
    const bs = [
      box('可用額度', 100, 100), box('NT$ 85,000', 360, 100),
      box('Available credit', 100, 150), box('$4,210.00', 360, 150),
      box('信用額度', 100, 200), box('NT$ 120,000', 360, 200),
      box('可用信用額度 NT$ 35,000', 100, 250),
    ];
    const cs = classify(bs, ctx);
    const by = (i: number) => cs.find((c) => c.boxId === bs[i]!.id);
    expect(by(1)?.reason).toBe('AVAILABLE_CREDIT');
    expect(by(1)?.category).toBe('balance');
    expect(by(3)?.reason).toBe('AVAILABLE_CREDIT');
    expect(by(5)).toBeUndefined();
    expect(by(6)?.reason).toBe('AVAILABLE_CREDIT');
  });
  it('OCR 讀錯的餘額標籤（Balanee）仍遮', () => {
    const bs = [box('Balanee', 100, 100), box('$558,382.58', 260, 100)];
    expect(classify(bs, ctx).find((c) => c.boxId === bs[1]!.id)?.category).toBe('balance');
  });
});

describe('ADR-004：dpiScale 幾何正規化', () => {
  it('同一畫面以 2 倍像素擷取（dpiScale=2）時，判定與 1 倍相同', () => {
    const one = [
      box('Email', 100, 100), box('someone@example.com', 400, 100),
      box('可用餘額', 100, 150), box('NT$ 123,456', 400, 150),
      box('手續費', 100, 200), box('NT$ 20', 400, 200),
      box('姓名', 100, 250), box('王小明', 400, 250),
    ];
    const two = one.map((b) => ({ ...b, rect: { x: b.rect.x * 2, y: b.rect.y * 2, w: b.rect.w * 2, h: b.rect.h * 2 }, fontPx: b.fontPx * 2 }));
    const a = classify(one, ctx).map((c) => [c.boxId, c.category, c.reason]);
    const b = classify(two, { frameWidth: 3840, frameHeight: 2160, dpiScale: 2 }).map((c) => [c.boxId, c.category, c.reason]);
    expect(b).toEqual(a);
    expect(a.length).toBe(3);
  });
});

describe('理由代碼：UNKNOWN_REC_UNREADABLE', () => {
  it('rec 讀不出字的代碼算「預設遮蔽、語意未確定」', () => {
    expect(REASON_CODES.UNKNOWN_REC_UNREADABLE).toBe('UNKNOWN_REC_UNREADABLE');
    expect(isUnresolved(REASON_CODES.UNKNOWN_REC_UNREADABLE)).toBe(true);
    expect(isUnresolved(REASON_CODES.UNKNOWN_AMOUNT_DEFAULT_MASK)).toBe(true);
    expect(isUnresolved(REASON_CODES.ID_TW_CHECKSUM)).toBe(false);
  });
});

describe('ADR-014：遮蔽範圍邊界與格式型補強', () => {
  it('遮蔽後的殘留碼、外國身分號碼、北美電話、截斷 email、車牌、使用者名稱', () => {
    const texts = ['Card payment ••••8172', 'The card ending 1403 was declined', 'Savings ...1015', 'DV0***555', '924-71-2045', '•••-••-3580',
      'T: (409) 555-0100', 'Call me at +1 780 555 0103 if needed', '蔡明詩 <amy_tsai2@example.o…', '白色機車 NX-8692', 'mei_lin21', '/5ZOFF4Z',
      'Your code is 058464, do not share it', 'Door PIN 4858', 'Account 8491756', '42191333: Hannah Patel'];
    const boxes = texts.map((t, k) => box(t, 100, 40 + k * 40));
    const m = maskedIds(boxes);
    for (const b of boxes) expect(m.has(b.id), b.text).toBe(true);
  });
  it('不誤遮：日期、金額、月份縮寫', () => {
    const boxes = [box('2026-12-14', 100, 40), box('Apr 18 · 2026', 100, 80), box('DEC-2026 報表', 100, 120), box('NT$ 1,234 運費', 100, 200)];
    expect(maskedIds(boxes).size).toBe(0);
  });
  it('欄標題是個資標籤時，整欄都遮；穿過別的標籤就停', () => {
    const head = [box('客戶編號', 100, 100), box('狀態', 300, 100), box('城市', 500, 100)];
    const rows = [0, 1, 2].map((k) => [box(`CUS-7883${k}`, 100, 140 + k * 30), box('啟用', 300, 140 + k * 30), box('台中', 500, 140 + k * 30)]).flat();
    const m = maskedIds([...head, ...rows]);
    for (const r of rows.filter((b) => b.text.startsWith('CUS'))) expect(m.has(r.id)).toBe(true);
    expect(rows.filter((b) => !b.text.startsWith('CUS')).some((b) => m.has(b.id))).toBe(false);
  });
  it('驗證碼逐格輸入（部分輸入也算）與兩欄式「Passcode｜值」', () => {
    const cue = box('驗證碼已傳送至 09*****490', 24, 140, 13);
    const cells = [46, 107, 168].map((x, k) => box(String(k + 5), x, 186, 24));
    const lab = box('Passcode', 1460, 314, 13), val = box('797298', 1556, 314, 13), next = box('Dial-in', 1460, 340, 13);
    const m = maskedIds([cue, ...cells, lab, val, next]);
    for (const c of cells) expect(m.has(c.id)).toBe(true);
    expect(m.has(val.id)).toBe(true);
    expect(m.has(next.id)).toBe(false);
  });
});

describe('捲動外露修正：OCR 漏空白與 fail-closed（PM 2026-12-14）', () => {
  const variants = ['Tel0947569261', 'Tex0947569261', 'Mail0947569261', 'TeI0947569261', 'Tel0947-569-261', 'Tel 0947569261', 'TeI+886947569261', 'Tel+886-947-569-261', 'Mobile0912345678', '電話0947569261', 'IDA123456789', 'idA123456789', 'Card4111111111111111'];
  const prevLines = ['Owner Invoice 備註', '訂單編號 工單 代號', 'Invoice', 'Order Ref Tracking', ''];
  it.each(variants)('單獨一行也要依格式型類別遮：%s', (v) => {
    const b = box(v, 100, 140);
    const c = classify([b], ctx);
    expect(c.length).toBe(1);
    expect(['phone', 'id_number', 'card']).toContain(c[0]!.category);
  });
  it('上一行（或同列左側）有非敏感編號標籤時，格式型個資仍然要遮', () => {
    for (const prev of prevLines) {
      for (const v of variants) {
        const bs = [...(prev ? [box(prev, 100, 100)] : []), box(v, 100, 140), box('工單', 20, 140)];
        const target = bs.find((b) => b.text === v)!;
        expect(maskedIds(bs).has(target.id), `${prev} / ${v}`).toBe(true);
      }
    }
  });
  it('「Invoice／訂單編號」標籤不能推翻帳號樣式', () => {
    const bs = [box('Invoice', 100, 100), box('GQ81683290', 100, 140), box('訂單編號', 100, 180), box('7001234567890', 220, 180)];
    const m = maskedIds(bs);
    expect(m.has(bs[1]!.id)).toBe(true);
    expect(m.has(bs[3]!.id)).toBe(true);
  });
  it('身分證本身（字母＋數字）仍判為身分證，不被拆開', () => {
    const c = classify([box('A123456789', 100, 100)], ctx);
    expect(c[0]!.category).toBe('id_number');
  });
});

describe('ADR-014 補充 B：第三輪規則修正（R0a–R0c、R1–R7、第 9 類）', () => {
  const alone = (t: string) => maskedIds([box(t, 100, 100)]).size === 1;
  const FORMAT_VALUES = ['0947-569-261', '+886 912 345 678', 'amy.lin@example.com', 'F200000008', '4111 1111 1111 1111', '123-456-7890123', '(312) 555-0129'];

  it('R0a 通則：任何「整框不遮」的捷徑（placeholder 提示詞開頭），只要框裡有格式型的值就照樣遮', () => {
    for (const cue of ['請輸入', '請填寫', '請選擇', 'Enter', 'Select', 'Choose', 'Enter the 6-digit code sent to']) {
      for (const v of FORMAT_VALUES) expect(alone(`${cue} ${v}`), `${cue} ${v}`).toBe(true);
    }
  });
  it('R0a：明確的範例提示仍然不遮', () => {
    for (const t of ['例：0912-345-678', 'e.g. you@example.com', '例如 A123456789']) expect(alone(t), t).toBe(false);
  });
  it('R1：數字裡混了字母、email 網域的 c0m／0rg', () => {
    for (const t of ['971.5SS.0133', '0943-SSB-398', 'sIarsen@example.c0m', 'ken.49I@exampIe.0rg', '您的信用卡 末四碼 SS77 消費']) expect(alone(t), t).toBe(true);
  });
  it('R2：@handle 與「加我／add me／我的帳號是」', () => {
    for (const t of ['@yuchen78', '@u3486652', '@peiyu.jason', 'Add me: tony_tsai', '加我 M31225', '我的帳號是 yating.tingwei81']) expect(alone(t), t).toBe(true);
    for (const t of ['Add members', 'See you @ 3pm', 'Email us @ support', 'Privacy Policy']) expect(alone(t), t).toBe(false);
  });
  it('R3：句中的驗證碼、取件碼、門禁碼', () => {
    for (const t of ['057265 is your 快遞鳥 sign-in code.', 'Pickup code: 3664', 'Harbor Bank: use 977214 to confirm', 'is 9834. It expires in 4 minutes.', 'Copy "352677"', '門禁 472979', 'door code 377243', 'wifi pw: wei_50', '會議密碼●●●●●●', 'code is 3686', '確認碼 6078', '62059705，8 分鐘內有效，請勿提供', '複製「5462」', 'Security code for Cartwheel: 540724', 'WiFi 密碼 olivia_hsu92']) expect(alone(t), t).toBe(true);
    for (const t of ['Pickup at 3pm', 'Door opens at 10:00', '請輸入驗證碼']) expect(alone(t), t).toBe(false);
  });
  it('R4：遮蔽殘留', () => {
    for (const t of ['my SSN is XXX-XX-8914 for the form', 'SSNXXX-XX-4253', 'Enter the code sent to •••-•••-0154', 'Transfer of $879 from account •••', 'E23**']) expect(alone(t), t).toBe(true);
    for (const t of ['卡號 *', '銀行帳號 *']) expect(alone(t), t).toBe(false);
  });
  it('R5：截斷（省略號、不完整網域、只剩號碼開頭）', () => {
    for (const t of ['+886-97143…', '0992 986…', '06-5972…', 'daniel.lee@…', 'haochuntsai997@', '"junpo.wu40@example.c" is not a valid email address', '黃柏雅 <yuchencarter79…', '(883) 555-0', '+886 965-28', '轉帳到 919-42…', 'Call me at +88…']) expect(alone(t), t).toBe(true);
  });
  it('R6：OTP 格子（含圓點；只剩一格時要在提示語正下方）', () => {
    const cells = [box('Enter verification code', 100, 100), box('5', 100, 150), box('•', 140, 150), box('•', 180, 150)];
    const m = maskedIds(cells);
    for (const c of cells.slice(1)) expect(m.has(c.id)).toBe(true);
    const one = [box('Enter the 6-digit code', 100, 100), box('•', 100, 130)];
    expect(maskedIds(one).has(one[1]!.id)).toBe(true);
  });
  it('R7：換行拆開的號碼兩行都遮；號碼上方的標籤或時間不跟著遮', () => {
    const wrap = [box('有事請撥打我的手機 +886', 100, 100), box('923-849-097 或直接回信。', 100, 122)];
    const m = maskedIds(wrap);
    expect(m.has(wrap[0]!.id)).toBe(true);
    expect(m.has(wrap[1]!.id)).toBe(true);
    const lab = [box('聯絡電話', 100, 100), box('0912-345-678', 100, 122)];
    const m2 = maskedIds(lab);
    expect(m2.has(lab[0]!.id)).toBe(false);
    expect(m2.has(lab[1]!.id)).toBe(true);
    const time = [box('上午 7:34', 100, 100), box('0912-345-678', 100, 122)];
    expect(maskedIds(time).has(time[0]!.id)).toBe(false);
  });
  it('R0b：可識別個人的編號標籤；「Policy」只在保單號碼欄位觸發', () => {
    for (const [lab, v] of [['Travel document no.', 'YSB740033'], ['Membership number', '21557337'], ['Student no.', '11032428'], ['學籍編號', 'B10680392'], ['Badge ID', 'E17933'], ['客編', 'Q27851']] as const) {
      const bs = [box(lab, 100, 100), box(v, 320, 100)];
      expect(maskedIds(bs).has(bs[1]!.id), lab).toBe(true);
    }
    for (const t of ['employee id E46727', 'member # CX-428055', 'Member no.3379165604', 'Medical record no.：MRN-3746158']) expect(alone(t), t).toBe(true);
    const pp = [box('Privacy Policy', 100, 100), box('Updated 2026', 320, 100)];
    expect(maskedIds(pp).size).toBe(0);
  });
  it('R0c：備用碼頁面（提示語不一定寫「備用碼」；接受 8 碼數字與純字母 4-4）', () => {
    const bs = [box('請將這些代碼存放在安全的地方。', 100, 100), box('95419286', 100, 140), box('482r-9ttu', 300, 140), box('cynf-jnnf', 500, 140), box('Full name', 100, 200)];
    const m = maskedIds(bs);
    for (const b of bs.slice(1, 4)) expect(m.has(b.id), b.text).toBe(true);
    expect(m.has(bs[4]!.id)).toBe(false);
  });
  it('第 9 類：形狀像證件或帳號的獨立字串（1–3 個英文字母接 6–9 位數字）不看標籤就遮', () => {
    for (const t of ['C846155', 'S82281179', 'YSB740033', 'B10870134']) expect(alone(t), t).toBe(true);
    for (const t of ['Q4', 'ISO 27001', 'COVID-19']) expect(alone(t), t).toBe(false);
  });
  it('PM 裁定的不看標籤規則：A 純數字 6–9 碼、C 連字號版本、D ddd-dddd(d)；B（1–3 字母＋4–5 碼）不啟用', () => {
    for (const t of ['11026407', '228928', '271521817', 'MRN-2866466', 'CX-615616', '977-89742', '555-0100']) expect(alone(t), t).toBe(true);
    for (const t of ['E61564', 'Q87805', '20240315', '12345', 'COVID-19', 'CX-61561']) expect(alone(t), t).toBe(false);
  });
});

describe('第四輪規則（§K；ADR-014 §7）', () => {
  const alone = (t: string) => maskedIds([box(t, 100, 100)]).size === 1;
  it('P：句中的保單代號要遮；「Privacy Policy」「Policy updated」不遮', () => {
    for (const t of ['您好，保單 GM-981239 已續約', 'Your policy CX-206939 was renewed', 'policy #KX48213 renewal notice']) expect(alone(t), t).toBe(true);
    for (const t of ['Privacy Policy', 'Policy updated on 2026/12/01', 'Refund policy', 'Policy 2024 changes']) expect(alone(t), t).toBe(false);
  });
  it('E、F：OCR 多一個空白的號碼、u 開頭的使用者代號', () => {
    for (const t of ['6 5617787', '4 08696', 'u0558897', 'U6054748']) expect(alone(t), t).toBe(true);
    for (const t of ['3 items', '12 345', 'u2', 'up 1234567']) expect(alone(t), t).toBe(false);
  });
  it('Bn：1–3 字母＋4–5 碼的代號，同一列或同一張卡片有人名才遮；旁邊是商品名稱就不遮', () => {
    const row = [box('陳雅婷', 100, 100), box('E74053', 220, 100)];
    expect(maskedIds(row).has(row[1]!.id)).toBe(true);
    const card = [box('Kevin Chen', 100, 100), box('KX4821', 100, 130)];
    expect(maskedIds(card).has(card[1]!.id)).toBe(true);
    const product = [box('Standing desk', 100, 100), box('SD4821', 100, 130)];
    expect(maskedIds(product).has(product[1]!.id)).toBe(false);
    expect(alone('E74053')).toBe(false);
  });
  it('員工／職員編號的標籤變體與黏在一起的密碼', () => {
    const col = [box('Staff no.', 100, 100), box('E23781', 100, 130)];
    expect(maskedIds(col).has(col[1]!.id)).toBe(true);
    for (const t of ['Pas5word659843', 'Matriculation no. B10668313']) expect(alone(t), t).toBe(true);
  });
});
