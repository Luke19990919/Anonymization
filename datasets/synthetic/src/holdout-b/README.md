# Holdout-B: blind synthetic scenes (independent annotator)

`generate.ts` exports `generateHoldoutB(seed, count)`. `cli.ts` writes `datasets/synthetic/out/holdout-b.json`
(seed 777001, 600 scenes) and fails if any integrity check fails. The checks: every box has truth, no orphan
truth, `sensitive` matches the kind, every box and icon is inside the frame, no box overlaps an app icon, and emails
use only reserved domains.

```
npx -y tsx datasets/synthetic/src/holdout-b/cli.ts [seed] [count]
```

This set was written without reading the classifier policy, the dev or holdout generators, or the routing-recall
tests. All data is random and synthetic. Every brand, bank, broker, stock, fund, and app name is invented. Emails use
only example.com, example.org, and example.net.

## Scene construction
- Frame 1920×1080, `split: 'holdout'`, ids `hb-0000…`. Layouts are drawn from a shuffled bag, so each layout gets
  30 scenes.
- OS chrome is macOS (menu bar plus browser) or Windows (browser plus taskbar clock), 50/50. The clock, URL, tab
  titles, and dates are labelled `text`.
- About 40% of scenes are English where the layout supports it. Label position varies by field: left of the value,
  above it, or in the same box (`inline: true`).
- Toasts appear on about 25% of scenes. macOS toasts sit top-right, Windows toasts bottom-right (above the taskbar).
  There are three shapes: a single-line banner (`sender: body` in one box), a two-line card, or a stack of 2 cards.
  Sender, title, and body are `notification_text`. App name and time are `notification_meta` with `optional: true`.
  Icon rects go in `Scene.icons`. Page boxes that the toasts occlude (plus a 4 px margin) are removed.
- `ocrNoise(rng, boxes, 0.08)` runs last. Boxes that end up outside the frame are dropped (none at the default
  seed).

## Layouts (20)
| layout | notes |
|---|---|
| loan_application | Mortgage application. **isPiiForm.** Side panel: estimated monthly payment, interest, setup fee (`other_amount`), rate (`text`) |
| broker_mobile_mirror | Broker phone app mirrored on the desktop. Total assets (labelled, or a bare hero number = unlabelled), 庫存市值, 交割款, holdings rows |
| fund_purchase | Mutual-fund subscription. NAV, minimum, fee, and total are `other_amount`. Debit-account balance is unlabelled, labelled, or inline |
| p2p_transfer_confirm | P2P transfer confirmation. Optional large hero = **transfer amount** (`other_amount`, a hard negative). Balance after transfer is labelled, or an unlabelled number next to the from-account |
| bank_transfer_form | TWD transfer form. From-account dropdown with unlabelled (60%) or labelled balance. Daily-limit panel. Saved payees (names and masked accounts) |
| tax_filing | Variant A: taxpayer basic data (**isPiiForm**, dependants table). Variant B: tax computation table plus refund account |
| medical_registration | Outpatient booking. **isPiiForm.** Weekly doctor timetable (names are `pii_value`). Registration fee and copay are `other_amount` |
| telecom_checkout | Plan cards, device, chosen or ported number (`phone`), applicant summary (masked ID/name), payment summary, masked card |
| food_delivery_order | Order items, fees, totals. Recipient, address, phone, courier name. Wallet chip (labelled, unlabelled, or absent) |
| budget_spreadsheet | Spreadsheet. Either an expense sheet (`other_amount`) or a 存款/Savings sheet (balances). The formula bar copies the selected cell's kind |
| crm_record | Customer record: name, phones, email, address, birthday, account owner. Deals table (amounts are `other_amount`, owners are `pii_value`). Activity log |
| hr_onboarding | New-hire form, 3 columns. **isPiiForm.** Includes emergency contact, payroll account, and a password field |
| airline_passenger | 1–2 passengers: title, names, DOB, passport, expiry, frequent-flyer number. Contact details. **isPiiForm.** Fare summary |
| card_application | Credit-card application. **isPiiForm.** Annual fee (`other_amount`) in the header |
| marketplace_listing | Second-hand listing: price, original price, shipping, similar items (`other_amount`). Seller name. Optional phone. Wallet chip |
| rewards_center | Points center. Points balance (labelled, or a bare "12,450 點" hero = unlabelled), expiring points, approx. value. Points history and catalogue costs are `other_amount` |
| futures_trading | Futures quotes or an options T-chain, order ticket, account equity panel, open positions |
| account_details | Bank account details. Hero balance unlabelled (2/3) or labelled. Holder, branch, rate, interest, recent transactions (no running-balance column) |
| video_call_sidebar | Video tiles with name overlays, participant list (names plus some emails), meeting ID, passcode, dial-in |
| calendar_invite | Week grid plus an invite panel: organizer, attendees (separate name/email boxes, or a combined `Name <email>` box) |

## Labelling decisions
- **Balance means the user's own money or holdings**: cash balance, available balance, total assets, holdings
  market value (total **and per-row**, under a 市值 column), 交割款, futures 權益數, 帳戶餘額, 可用保證金, points
  balance, expiring points, and the points' estimated value. The kind is labelled if a balance or holding word is
  next to the value, in its column header, or in the same box. Otherwise it is unlabelled.
- **Unlabelled cases**: an amount beside a from-account in a dropdown or confirmation, the hero number on account
  details, a bare hero on the broker mirror, a "N 點" hero, a wallet chip with no word, and monthly columns or totals
  on a 存款/Savings sheet whose headers are months.
- **other_amount (kept readable)**: prices, fees, NAV, transfer amounts, order prices, quotes, option strikes,
  interest, plan and device prices, totals, discounts, listing and shipping prices, catalogue point costs, and
  point-history deltas.
  - **P&L** (unrealized or per position), **initial/maintenance margin**, and **estimated order margin** are
    `other_amount`. They are requirements or performance, not money held.
  - **Tax**: income items, deductions, tax payable, withheld tax, and the **tax refund** are `other_amount`.
  - **Loans**: the requested loan amount shown in a calculator is `other_amount`. Inside a PII form, typed values
    are `input_value`, see below.
  - **今日剩餘轉帳額度 / remaining daily transfer limit** is `other_amount`, because it is a limit, not money held.
    This is a hard negative despite the word 額度.
  - **剩餘預算 / budget left** in a spreadsheet is `other_amount`.
- **PII forms** (loan, medical, HR, airline, card, tax variant A): every typed or selected value is sensitive. It
  gets the most specific kind (`id_number`, `phone`, `email`, `account`, `password`, `pii_value` for
  names/DOB/address/gender/passport/NHI card/doctor), otherwise `input_value`. That includes occupation, income,
  **requested loan amount**, term, and visit date. Empty fields show a `placeholder`. Radio and checkbox option
  labels are `text`.
- **Other people's names** (payees, couriers, sellers, CRM contacts and owners, doctors, attendees, call
  participants, dependants) are `pii_value`. A greeting with the user's name is `pii_value` without `inline`.
- **A combined `Name <email>` box** gets kind `email`.
- **The meeting passcode** gets kind `password`. The meeting ID, order numbers, reference numbers, customer IDs,
  stock and contract codes, quantities, 0800 numbers, and SWIFT codes are `text`.
- **Masked values** keep their kind: `A12****789` is `id_number`, `****1234` is `account`, `**** **** **** 1234` is
  `card`, and `王*明` is `pii_value`.
- **Member or frequent-flyer numbers** are `account`. A spreadsheet "Card *1234" cell is `card`.
- **Toast bodies** are `notification_text` whatever they contain (amounts, OTPs, phones). Truncated text ends in `…`.
