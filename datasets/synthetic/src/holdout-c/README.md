# holdout-C (independent annotator)

```
node_modules/.bin/tsx datasets/synthetic/src/holdout-c/cli.ts [seed=880123] [count=600]
# -> datasets/synthetic/out/holdout-c.json (split: holdout)
```

**FROZEN.** Do not inspect, tune against, or regenerate this set until the semantic model is done.

I wrote this generator after reading only `ANNOTATION-GUIDE.md` (v2, including ADR-006), `schema.ts` and `fake.ts`. I did not read the masking policy, the tests, or the dev, holdout or holdout-b generators or their outputs. The labels follow the guide, not what any program does.

## How it works

- Each scene gets its own `Rng`, derived from `(seed, index)`. Nothing uses `Math.random` or `Date`, so two runs produce byte-identical output.
- Layouts are assigned round-robin from a seed-dependent offset, so each layout gets about 23 scenes.
- Device: phone (4/7), tablet (1/7) or desktop (2/7), each with several real screen sizes. Desktop pages add a browser-tab title and sometimes a sidebar menu.
- Language: zh-TW (4/6), English (1/6), or mixed (1/6). In a mixed page each label randomly comes out in Chinese or English.
- Label and value arrangements:
  - label left, value right after it;
  - label left, value right-aligned;
  - label above;
  - same box, as in `標籤：值`;
  - table columns.
- Each page has a default arrangement, and about 25% of fields deviate from it. When text is too long for the width, it wraps into several OCR boxes. Each wrapped box keeps the same kind, and only the first carries `inline`.
- Font sizes stay between 12 and 32px. Big balances and totals use +8 to +15px.
- About 27% of scenes have an OS notification banner, with an app icon rect in `icons`. Other icons include optional header logos, chat avatars and profile avatars.
- About 40% of scenes get OCR noise on boxes that contain digits; labels are left alone. The noise comes from `fake.ts` `ocrNoise`: full-width digits, O/0, l/1, S/5, B/8, and an inserted space. Box widths are recomputed after noise is added.
- All brands are fictional, such as 星河銀行, 富林證券 and 樂付 LePay.
- Names, IDs and cards come from the `fake.ts` helpers. Passports are a fake `3` followed by 8 digits. Emails use example.* domains only.

## Layouts (26)

| layout | isPiiForm | notes |
|---|---|---|
| bank_home_cards | no | account cards with big **unlabeled** balances, sometimes a labeled 可用餘額; greeting with the user's name; savings goal; TD rate; 0800 hotline |
| bank_multicurrency | no | foreign-currency balances in a table (column 餘額 / 約當台幣 → balance_labeled); FX board rates → other_amount |
| bank_loan | no | 原貸金額, 本期應繳, 利率, repayment table → other_amount; 貸款餘額 → balance_labeled |
| credit_card_bill | no | card number; available credit (可用/剩餘/可動用/可用信用額度, Available/Remaining credit) → balance; 信用額度 and 預借現金額度 → other_amount; reward points → balance; transactions table |
| bank_transfer_confirm | no | from/to accounts, payee, 可用餘額, 今日剩餘轉帳額度 → balance; amount and fee → other_amount; reference no. → text |
| broker_portfolio | no | brokerage account; total market value (labeled, or a big unlabeled number); P/L and return → other_amount; holdings table |
| broker_order | no | big quote price, order book, limit price, estimate, commission → other_amount; buying power → balance; order no. → text |
| crypto_wallet | no | UID and deposit address → account; total estimate (labeled or unlabeled); per-coin holdings → balance; prices and 24h change → other_amount |
| insurance_policy | no | policy no. → account; policyholder, insured and birthday; sum insured and premium → other_amount; 保單帳戶價值 → balance |
| ewallet_home | no | big wallet balance (labeled or unlabeled), points and credits (inline balances), member ID, e-invoice carrier → account; activity table |
| telecom_bill | no | customer no., mobile number, bill items, amount due, data usage, billing address, 0800 |
| utility_bill | no | 電號/水號/用戶號碼 → account; account holder (masked or full), service address; usage in 度 → text |
| hospital_booking_form | **yes** | ID, name, DOB, mobile; visit type, department, date and session → input_value; empty fields show placeholders |
| hospital_appointment_detail | no | medical record no. → account; patient; queue no. and room → text; fees → other_amount |
| gov_eservice_profile | no | ID, name, DOB, registered and mailing addresses, mobile and landline, email, NHI card no. |
| tax_filing_form | **yes** | taxpayer and spouse names and IDs, address, refund account; salary, interest and dependents inputs → input_value; computed tax → other_amount |
| flight_passenger_form | **yes** | fare total → other_amount; surname, given name, DOB, passport (id_number), gender, nationality and expiry (input_value), phone, email, FFP no. |
| hotel_guest_form | **yes** | stay summary prices → other_amount; guest, phone, email, arrival time, requests, card, expiry, CVV (password) |
| job_application_form | **yes** | personal fields; education, school, employer, expected salary, start date, self-intro → input_value |
| payroll_slip | no | employee ID → account; name; every pay line and net pay → other_amount; deposit account |
| shop_cart | no | prices, shipping, discount, totals → other_amount; coupon → text; 可用購物金 and 點數餘額 → balance |
| shop_order_detail | no | order and tracking numbers → text; recipient, phone, address; card last-4 line → card (inline); e-invoice carrier |
| group_chat | no | sender names → pii_value; bubbles that contain a phone, address, account, email or password take that kind (inline); per-person costs → other_amount; timestamps → text |
| email_read | no | sender name and email, recipient email, salutation name, refund line containing an account, quote total → other_amount, signature name and phone |
| settings_profile | no | name, user ID, email, phone, birthday, password dots; toggles, cache size, version → text |
| bank_login_otp | no | ID, user code, password dots, "code sent to 09**-***-678" (phone, inline), OTP value → password |

## Borderline decisions

1. **Notification app name and time** are `notification_meta` with `optional: true`. The schema documents this case as allowed either way. Sender, title and body are always `notification_text`, even when the body is only "收到了，謝謝！".
2. **Available credit vs limit (ADR-006).** These are balances: 可用額度, 剩餘額度, 可動用額度, 可用信用額度, Available/Remaining credit, and 今日/非約定轉帳剩餘額度. These are general amounts: 信用額度, 信用卡額度, 總額度, Credit limit/line, and **預借現金額度** (a ceiling, not what is left).
3. **貸款餘額 (outstanding loan balance)** is `balance_labeled`. It is the current balance of the user's loan account. 原貸金額 is the original principal, a fixed contract figure, so it is `other_amount`.
4. **保險金額 / Sum insured** is `other_amount`, because it is a payout ceiling and works like a limit. **保單帳戶價值** is `balance_labeled`, because it is the account's current value.
5. **Per-holding market value (市值 column)** and **crypto holdings quantity (持有 column)** are `balance_labeled`, since they are what the user currently holds. **Share count (股數)** is `other_amount` with `optional: true`. It is not money, but it reveals the position size, so it is genuinely ambiguous.
6. **Savings-goal progress** ("32,000 / 100,000") is `balance_unlabeled` with `optional: true`. It is unclear whether a goal tracker is an account balance.
7. **Unlabeled vs labeled.** A big number on an account card with no balance word nearby is `balance_unlabeled`. When a small 錢包餘額/Balance label sits right above it, it becomes `balance_labeled`. A big unlabeled stock quote price is `other_amount`, a hard negative.
8. **PII-form pages.** These are hospital booking, tax filing, flight passenger, hotel guest and job application, all with `isPiiForm = true`. On these pages every input value is masked. Personal fields keep their specific kind (`pii_value`, `id_number`, `phone`, `email`, `account`, `card`, `password`). All other inputs are `input_value`, which covers salary, expected salary, arrival time, dates, dropdowns and free text.
9. **Display-only amounts on PII-form pages** are `other_amount`, not `input_value`, because they are not input fields. Examples are the hotel price summary, the flight fare, and the computed tax.
10. **Salary.** On a payslip, base pay and net pay are `other_amount`, as the guide says. The same figure typed into the tax or job form is `input_value`, because of the form rule.
11. **Login and OTP pages** and the **transfer confirmation** page are **not** PII-form pages. The guide's list is registration, account opening, application, sign-up and booking guest details. Their sensitive values are labeled individually.
12. **Identifiers counted as `account`.** This covers medical record no., employee ID, member ID, NHI card no., UID, crypto deposit address, utility 電號/水號, policy no., and e-invoice mobile carrier (手機條碼). Each one identifies a person.
13. **Identifiers counted as `text`.** This covers order no., transaction reference, tracking no., store no., queue no., and broker order no. These are hard negatives.
14. **0800 numbers** are `text`, whether on their own or inline with 客服專線. No business landlines are generated, so every non-0800 phone is personal.
15. **Masked values stay sensitive**, for example 王*明, 09**-***-678, A12****789, ****1234, 尾號 1234, and 末四碼 1234.
16. **Mixed sentences.** When a chat bubble or email line contains both a general amount and an account, it takes the sensitive kind (`account`, inline). An example is "退款金額 NT$ 1,280 將退回帳戶 ****1234". A bubble whose only number is a per-person cost is `other_amount`.
17. **Greeting with name** ("早安，陳怡君", "王小明 您好：") is `pii_value` with `inline: true`.
18. **Doctor line** ("內科 陳醫師"): a surname plus title for a professional is `text`, not a personal value.
19. **Dates.** Transaction, due, billing and appointment dates are `text`. Birthdays are `pii_value`. On PII forms, a date the user typed (visit date, passport expiry, start date) is `input_value`.
20. **Chat/Wi-Fi/door passwords** inside chat bubbles are `password` (inline). The CVV on the hotel form is `password`, and the card expiry is `input_value`.
