/**
 * 幣別記號的正規式來源字串（v1 數字片段例外用：標了幣別的金額不算數字片段；前端 lines.ts 用它組正規式）。
 *
 * **必須和 policy/text.ts 的 `const CUR` 字面值相同**：text.ts 在規則指紋的閉包裡，多一個 export 會改指紋，
 * 所以不從那裡匯出，改由 tests/scope-v1.test.ts 讀 text.ts 原始碼比對字面值，不同就失敗。下一個規則版本可以改成 text.ts 直接 export。
 * 用法：new RegExp(CURRENCY_PATTERN, 'i')（text.ts 的比對對象是小寫化的文字）。
 */
export const CURRENCY_PATTERN = '(?:nt\\$|ntd|twd|usd|us\\$|hk\\$|jpy|eur|\\$|¥|€|£)';
