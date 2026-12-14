# train-y — synthetic training scenes (independent annotator Y)

`generate.ts` exports `generateTrainY(seed, count): Scene[]`. Scenes follow
`../schema.ts` and are labelled according to `../../ANNOTATION-GUIDE.md` (v2).
The author read only the guide, `schema.ts` and `fake.ts`, and no other generator.

```bash
node_modules/.bin/tsx datasets/synthetic/src/train-y/cli.ts   # integrity check, writes no files
```

`cli.ts` generates seed 1 × 400 scenes and checks the following:
- every box has a truth entry and there are no orphan truth entries;
- box ids are unique;
- boxes and icons lie inside the frame;
- the `sensitive` flag matches the kind, and `inline` appears only on sensitive kinds;
- ids are `ty-<n>`, split is `dev`, `ctx` matches the frame, the locale is valid, and each scene has 20–150 boxes;
- email domains and URL hosts use only example.com/.org/.net;
- output is deterministic.

It then prints counts per kind and per layout, and exits 1 on any error.

## Seed policy

- **Training only.** The `split` value is `'dev'` only because the schema has no `train` value. Do not use these scenes for evaluation or for threshold tuning.
- Output is fully deterministic per `(seed, count)` and uses only `Rng` from `fake.ts` (no `Math.random` or `Date`). Layouts are dealt round-robin with a per-round shuffle, so every layout gets about `count / 24` scenes.
- Use seeds ≥ 1 for training batches; seed 1 is the CLI reference. Never reuse a seed across a train and eval boundary.
- About 22% of scenes get `ocrNoise` from `fake.ts`. About 15% get extra custom confusions:
  - `:`↔`：`;
  - `@`→`(a)`;
  - `-`→`一` / `_`;
  - `rn`↔`m`;
  - a dropped character;
  - a thousands comma read as `.` or `，`.

  Truth is unchanged by the noise. Letter-level noise is never applied to text that contains an example domain.

## Layouts (24)

Frames:
- **desktop:** 1920×1080, 1680×1050, 1366×768, 1440×900, 2560×1440;
- **mobile:** 390×844, 412×915, 393×852, 360×800.

Languages:
- `zh` gives locale zh-TW;
- `en` gives locale en-US;
- `mix` gives locale zh-TW, with labels and values chosen per box from either language.

| layout | frame | notes |
|---|---|---|
| email_inbox | desktop | folder list and rows: sender (name, email or role sender), subject, snippet, time; optional reading pane |
| email_open | desktop | From/To/Cc variants, body sentences, signature (name, title, company, T:/M: phones, E: email, optional address), quoted reply |
| email_mobile | mobile | inbox list or open message; optional notification banner |
| sheet_members | desktop | spreadsheet: column letters, row numbers, header row, member data; formula bar echoes the selected cell |
| crm_admin | desktop | customer table and detail panel (masked ID, birthday, address, credit limit vs available credit, store credit, refund account), activity log |
| helpdesk_ticket | desktop | ticket header, customer/agent thread, internal note, requester panel, related orders |
| chat_group | desktop | channels, DM list, messages with sender names, join events, member list |
| chat_dm_mobile | mobile | bubbles, read receipts, in-chat transfer cards |
| calendar_invite | desktop | week grid and event popover (organizer, join link, meeting ID, passcode, dial-in, guests) |
| ewallet_home | mobile | greeting, hero balance (labelled, unlabelled or inline), points/credits, transfer history |
| ewallet_qrpay | mobile | payment barcode number, pay-with source, carrier code, member card |
| crypto_wallet | desktop | estimated balance (sometimes unlabelled), asset table, market prices, deposit address, TxIDs |
| broker_en | desktop | net liquidation, buying power, cash vs P&L, positions, watchlist quotes, order ticket |
| forex_terminal | desktop | market watch, chart price axis, trade terminal, balance/equity/margin row |
| bank_en_overview | desktop | checking/savings/card tiles, transactions with running balance, quick transfer |
| airline_passenger_form | desktop | **isPiiForm**: passenger grid (passport, DOB, FF number), contact, fare summary |
| boarding_pass | mobile | passenger name, flight grid, booking ref, e-ticket, FF tier, masked passport |
| hotel_guest_form | desktop and mobile | **isPiiForm**: guest, contact, arrival, requests, invoice, card/CVC, plus a price summary |
| seller_orders | desktop | KPIs (sales vs withdrawable), orders table (buyer, address, phone vs item, qty, amount), order detail |
| password_manager | desktop | vault list, login item (username, password dots/plain, TOTP, notes PIN) or card item |
| account_security | desktop and mobile | profile, password, 2FA, backup codes, recent sign-ins; mobile OTP entry screen |
| video_conf | desktop | tile names (You/Host), screen-share banner, participants or chat panel, invite passcode |
| signup_form | mobile | **isPiiForm**: ID, phone, SMS code, password, occupation, income |
| account_open_form | desktop | **isPiiForm**: brokerage/exchange KYC (ID/ITIN, employment, income, net worth, settlement account) |

Value positions are mixed:
- label-left (aligned `labelW` column) and label-above;
- table column headers;
- inline `Label: value` in one box;
- unlabelled hero balances;
- values embedded in sentences.

## Annotation decisions (where the guide is silent or ambiguous)

**Inline and embedded values**
- **Label and sensitive value in one box:** the whole box gets the value's kind with `inline: true`, as the guide says. I extend this to **sentences that embed a sensitive value**. Examples:
  - "Sent $120 to Amy Chen" and 「轉帳給 王小明 NT$500」 are `pii_value` + inline;
  - "Call me at …" is `phone` + inline.
- **Several sensitive values in one box** use the most specific kind. For example, "Name <email>" is `email`.
- **`inline` is never set on keep kinds.** A box such as "Credit limit $8,000" is just `other_amount`.
- **Keep amounts:**
  - a box with only a label and a keep amount (for example "Withdrawal fee 0.0005 BTC" or "Taxes & fees: $64") is `other_amount`;
  - a full sentence that happens to mention a keep amount or an order number is `text`.

**Names and contact details**
- **Names are always `pii_value`.** This includes employee and agent names, CRM owners, email senders, chat senders, meeting tiles, and "Hi, 王小明" greetings (inline).
- **Role mailboxes and senders** (support@, noreply@, billing@, "XX 客服中心") are `text`. The guide masks *personal* email only.
- **Phones:**
  - 0800 and US 1-800/888/877 toll-free numbers are `text`;
  - every other phone, including company landlines in signatures and non-toll-free meeting dial-in numbers, is `phone` (literal reading of the guide).
- **All street addresses are `pii_value`,** including office addresses in signatures. They cannot be told apart reliably.
- **IP addresses** in sign-in history are `text` with `optional: true`.

**Travel**
- **Passport numbers** (full or masked) are `id_number`.
- **Booking references, e-ticket numbers, flight, gate and seat** are `text` (treated like order numbers).
- **Frequent-flyer numbers** are `account` (member number).

**Meetings and one-time codes**
- **Meeting ID** is `text`.
- **Meeting passcode** is `password`. A join URL that contains `?pwd=` is `password` + inline; a URL without it is `text`.
- **One-time codes:** 2FA/TOTP codes, SMS codes, backup codes, single OTP digit boxes, CVC, PIN and security answers are all `password`. The **dynamic payment barcode number** in QR pay is also `password` (a one-time payment credential).
- **Carrier barcodes (手機條碼), member card numbers, UIDs, user IDs/handles, buyer usernames and crypto deposit addresses** are `account`. TxIDs, order numbers, tracking numbers and ticket numbers are `text`.

**Balances**
- **Labelled balances** are `balance_labeled`. Examples:
  - available balance, current balance, savings;
  - points, store credit, wallet balance;
  - net liquidation, buying power, cash;
  - position market value (持有市值);
  - crypto holdings, including "In Order" amounts;
  - forex balance, equity and free margin;
  - seller "可提領金額", available credit, and daily transfer limit remaining.
- **Running balance column** in bank transactions is `balance_labeled` (the column header is the label).
- **Not balances:** used margin, P&L, quotes, credit limit, statement balance and minimum due are `other_amount`. Statement balance and minimum due count as amounts due (應繳金額).
- **Unlabelled balances:**
  - hero amounts on wallet, crypto or savings cards with no label are `balance_unlabeled`;
  - a small amount on a "linked card" row is plausibly a balance but uncertain, so it is `balance_unlabeled` + `optional: true`.
- **Quantities** (shares, lots, item qty) are `text`. Trade-ticket inputs on non-PII pages (qty, limit price) stay keep.

**Forms and other screens**
- **PII forms** (`isPiiForm: true`) have every input value sensitive:
  - name, address and DOB are `pii_value`;
  - ID and passport are `id_number`;
  - phone, email, card, password and account use their own kinds;
  - everything else is `input_value` (title, gender, nationality, passport expiry, card expiry, arrival time, requests, invoice company, tax ID, employment, income, initial deposit).

  Empty inputs show `placeholder` text. The read-only price summary on those pages stays `other_amount` / `text`.
- **Spreadsheet formula bar:** the selected cell's content is labelled with that cell's kind, without inline.
- **Notification banners:**
  - app name and time are `notification_meta` with `optional: true`;
  - title and body are `notification_text`;
  - the app icon is added to `icons`.
- **Icons:** app logos, tab-bar icons, quick-action icons, vault item icons and chat avatars are recorded in `icons`.
