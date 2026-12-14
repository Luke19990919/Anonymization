# Holdout synthetic scenes

An independent annotator wrote this generator without reading the classifier policy, the dev generator, or the routing-recall tests.

- Entry: `generateHoldout(seed, count)` in `generate.ts`.
- CLI: `npx -y tsx datasets/synthetic/src/holdout/cli.ts` writes `datasets/synthetic/out/holdout.json` (seed 20261213, 600 scenes) and prints counts per kind and per layout, plus an integrity check.
- Frame: 1920x1080. `ctx.locale` is `zh-TW` or `en-US`.
- Layouts rotate round-robin. About 25% of scenes get an OS or browser notification toast on top. Each scene then gets `ocrNoise(rng, boxes, 0.08)`.
- All data is random. Emails use only example.com/.org/.net. No real brand names are used.

## Layouts

| layout | lang | notes |
|---|---|---|
| `ewallet_app` | zh/en | Phone-mirror window. The wallet hero is either labelled (錢包餘額) or **unlabelled** (a big number under `連結帳戶 ****1234`). Also points, a promo sentence with an amount, and a transaction list. |
| `insurance_policy` | zh/en | Policy detail with labels on the left or inline (`要保人：王小明`). Has a policy-value section and a recommended-products column with premiums and coverage amounts. |
| `payroll_slip` | zh/en | Earnings and deductions in two columns, gross, net, PTO days, and pension/ESPP accumulations. |
| `credit_card_bill` | zh/en | Summary tiles, a personal payment (virtual) account, and a transaction table. |
| `holdings_en` | en | English broker positions table and summary cards, plus a watchlist. |
| `gov_eservice_form` | zh/en | **PII form**, labels ABOVE the inputs, some empty inputs that show placeholders, captcha, fee. |
| `quote_board` | zh/en | Quote grids of 14–40 rows (many prices, tickers, volumes). Sometimes a small "我的庫存" panel. |
| `crypto_fx` | zh/en | Crypto: pairs, order book, order form, and an assets panel. FX: rate board and foreign-currency account cards. |
| `utility_bill` | zh/en | Electricity, water or gas bill: customer number, address, line items, barcode strings. |
| `hotel_checkout` | zh/en | **PII form** (guest and payment inputs) with a price summary and a points-redeem line. |
| `account_settings` | zh/en | Display page with partially masked data and "變更" buttons. Values sit right of or below the labels. |
| `chat_pane` | zh/en | Contact list with previews and bubbles. Sensitive values sit inside sentences (`inline: true`). |
| `email_reader` | zh/en | Message list, From/To lines, body sentences, signature with phones. |
| `asset_dashboard` | zh/en | Hero total, allocation list, and account cards. All are **unlabelled** balances. |
| `statement_scroll` | zh/en | 14–22 rows. The 結餘/Balance header is far above most rows. Sometimes a labelled 期末餘額 at the bottom. |
| `product_grid` | zh/en | Large product prices, a gift-card tile, instalments, mini-cart Total, 購物金餘額, order and tracking numbers. |
| `job_ad` | zh/en | Public salary ranges (月薪/年薪/時薪). |

Toasts come in three styles: macOS top-right, Windows bottom-right above the taskbar, and a browser toast (top-right or bottom-left).

- The icon (32–48 px, left of the text) goes in `Scene.icons`.
- The app name, site domain and time are `notification_meta` with `optional: true`.
- The sender/title and body are `notification_text`, even when the body is harmless.
- Page boxes covered by the toast are removed, because OCR cannot see them.

## Labelling decisions

**Balances (sensitive)**

- **Payroll slip**: every pay line item, gross pay, deductions and **net pay (實發金額) are `other_amount`**. They are income and transaction amounts, not balances, and the brief says to mask only balances. The exceptions are accumulated holdings: 勞退個人專戶累計 and 員工持股信託累計市值 are `balance_labeled`.
- **Credit-card bill**: the bill amounts are `other_amount`. This covers 本期應繳總額, 最低應繳, transaction amounts, and the **credit limit (信用額度)**, which is a contract term. **可用額度 / Available credit** is `balance_labeled`. 紅利點數 is `balance_labeled` because the points can be redeemed for money. The English bill deliberately avoids the phrase "statement balance".
- **Points and store credit** (wallet points, 可折抵 NT$, hotel "pts available", 購物金餘額) are `balance_labeled`.
- **Holdings**: per-row Market value is `balance_unlabeled` (the header is far away). The same goes for crypto coin quantities and their fiat value, FX account cards, dashboard allocations and hero totals, and the running-balance column of a statement. Total assets, Buying power, 庫存市值, 交割款/Settlement, 可用/Avbl and 保單帳戶價值/解約金 are `balance_labeled`.
- In chat, "我帳戶只剩 N 元了" is `balance_labeled` with `inline: true`.

**Other amounts (keep)**

- P/L (today and unrealized), avg cost, last price, bid/ask, order price and total, sum insured, premiums, total premiums paid, utility charges and amount due, checkout Total, promo thresholds, fund NAV, 成交金額, upcoming debits, and job-ad salaries are all `other_amount`.

**Identifiers**

- **account** covers bank, broker and login IDs, plus contract identifiers that you pay against: the insurance policy number, the utility customer number (用戶編號), and the card's personal payment account.
- **text** covers employee IDs, order, booking, invoice, receipt, case and tracking numbers, barcode strings, tickers, index levels and quantities.
- Company **0800 support numbers** are `text`, because they are not personal data.

**Names and inline values**

- Names of other people (chat contacts, email senders, beneficiaries, transfer counterparties) are `pii_value`.
- Masked values keep their kind: `A12****789`, `0912-***-678`, `a***@example.com`, `**** 1234` and `王○明`.
- When a sentence contains a sensitive value, the box is labelled with that value's kind and `inline: true`.

**PII forms**

- On PII forms (`gov_eservice_form`, `hotel_checkout`), every input value is sensitive. Inputs with no more specific kind are `input_value`: occupation, income band, reason, captcha, country, arrival time, expiry and special requests.
- A CVC shown as dots is `password`.
- Placeholders are `placeholder`.
- Static fee and price text on these pages stays `other_amount`.
