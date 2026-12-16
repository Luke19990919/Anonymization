import { describe, expect, it } from 'vitest';
import { isFieldLabel } from '../src/index.js';

// 第八輪（核心 2026-12-16）：前端幾何放行 G4 用的欄位標籤判斷。寧可多判成標籤。
describe('isFieldLabel：個資與表單欄位的標籤（中英文）', () => {
  it.each([
    // 姓名
    '姓名', '持卡人姓名：', 'Full name', 'Cardholder',
    // 手機、電話
    '手機', '手機號碼*', '聯絡電話：', 'Mobile', 'Phone number', 'Tel',
    // Email、地址、生日
    '電子郵件', 'E-mail', '通訊地址', 'Address', '出生日期', 'Date of birth',
    // 身分證、護照
    '身分證字號', 'ID number', 'National ID', '護照號碼', 'Passport No.',
    // 卡號、後四碼
    '信用卡號', 'Card number', '後四碼', '末四碼', 'Last 4 digits', 'Card ending',
    // 帳號、會員編號
    '帳號', '登入帳號', 'Account no.', 'Username', '會員編號', 'Member ID',
    // 密碼、驗證碼、OTP
    '密碼', 'Password', '驗證碼', '簡訊驗證碼', 'Verification code', 'OTP', 'PIN',
    // 取件碼
    '取件碼', 'Pickup code',
    // 分機、學號、員編、車身號碼
    '分機', 'Ext.', '准考證號', 'Student No.', '員工代號', 'Employee No.', '車身號碼', 'VIN',
    // 表單欄位
    '職業', '國籍', '性別', 'Country',
    // OCR 把字母讀成數字
    'M0bile', 'Emai1',
  ])('標籤：%s', (t) => expect(isFieldLabel(t)).toBe(true));

  it.each([
    // 商品、遊戲名稱、一般內容
    '無線藍牙耳機', '古城謎案', '迷霧森林物語', '加入購物車', '特別優惠', '今天', '開始遊戲', 'Settings', 'Download', 'Weather update',
    // 金額、折扣、數值
    'NT$ 448', '-35%', '1,290 元', '32.5 小時', '18 / 42',
    // 帶值的文字（有 ≥ 3 個連續數字）
    '手機 0912345678', 'OTP 482913', '0912-345-678',
    // 空字串、太長的句子
    '', '   ', '請於收到簡訊後十分鐘內輸入驗證碼完成手機號碼與電子郵件的雙重確認程序',
  ])('不是標籤：%s', (t) => expect(isFieldLabel(t)).toBe(false));
});
