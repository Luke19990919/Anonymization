# train-z3: free, non-grid layouts built by procedural composition

`generateTrainZ3(seed, count)` in `generate.ts` returns `Scene[]` with `split: 'dev'`. The same seed always gives the same output. Each scene gets its own `Rng`, derived from `(seed, index)`, and nothing calls `Math.random` or `Date`. Scene ids are `z3-<seed>-<i>-<arranger>`, box ids are `<sceneId>-b<n>`, and the layout name is `z3_<arranger>`.

Truth labels follow `../../ANNOTATION-GUIDE.md` **v3**, plus the project lead's **v3.1 ruling** on business addresses and role mailboxes (decision 6a below) and the `Truth.fragment` flag (decision 16). While writing this generator I read only the guide, `../schema.ts` and `../fake.ts`. I did not open other generators, the output folders, or the masking rules.

| file | contents |
|---|---|
| `lexicon.ts` | `Env` holds the rng, locale mode and noise settings. It also defines label wording (every key has at least 3 zh-TW and 3 en-US variants), short labels used for gluing, the invented app/company/place pools, and the value generators `V()` (display pages) and `formValue()` (PII forms). |
| `blocks.ts` | `BB` is the block builder (rows, label/value pairs, wrapped paragraphs with atomic sensitive tokens, icons, width-fit truncation). It also contains the block library listed below. |
| `arrangers.ts` | `Canvas` (layers, occluders, per-item clip rects) and the 25 arrangers. |
| `generate.ts` | Scene sampling (device, frame, locale, density, font, noise), `finalize()` (occlusion, clipping, half-boxes, overlap safety, PII-form resolution, noise), and the export. |

## Scene sampling
- **Device and frame**: desktop 55% (1280×800 … 2560×1600, 1366×768, 1536×864, 1680×1050, 1920×1200), tablet 17% (768×1024, 820×1180, 1024×1366 and their landscape versions), phone 28% (360×800, 375×667, 390×844, 412×915, 430×932). An arranger is picked from the ones that allow the device.
- **Locale**: zh-TW 3/7, en-US 2/7, mixed 2/7. In mixed mode each block picks its own language, and about 25% of labels inside a block switch language. `ctx.locale` for a mixed scene is zh-TW or en-US at random.
- **Density**: sparse (box budget 8–40, base font 16–28 px), medium (40–150, 13–20 px), dense (150–350, 11–15 px), very dense (350–560, 11–13 px). Blocks scale their sub-fonts from the base, so titles are about ×1.2–3.2 and meta text about ×0.7–0.85. Phones clamp the base font to 12–20 px. In the 6000-scene check the box count per scene had median 51, p90 140 and max 558.
- **Style knobs**: colon after labels or not, the probability of an ordinary inline `label：value` box (2–10%), and the form style (stacked, side-by-side, value column aligned in a grid, or justified).

## Arrangers (25 layout names)
| layout | what it does |
|---|---|
| `z3_masonry` | Card wall. Each block goes into the currently shortest column; column width is random (190–440 px) with column top jitter. |
| `z3_misaligned` | 2–5 columns of random width, each with its own top offset, horizontal jitter and gap size. |
| `z3_timeline` | A vertical axis. Entries alternate sides on wide frames (each side has its own y cursor) or sit on one side with dates in a left gutter. |
| `z3_chat` | Optional conversation list pane, conversation header, bottom-anchored bubbles placed left or right (so older ones are cut off at the top), date separators, and a composer showing a placeholder or a typed message. Group chats show sender names. |
| `z3_modal` | Background page (header plus stack/masonry/flow) on layer 0, a dialog on layer 1 (form, transfer, 2FA codes, login, profile …), and sometimes a nested confirm dialog on layer 2. |
| `z3_windows` | Desktop: menubar, dock icons, desktop files, and 2–4 overlapping app windows. Each window has a title bar with an app icon and is filled by a sub-arranger or a chat pane, clipped to the window. |
| `z3_split` | 2–3 panes at random ratios: list pane(s), sometimes scrolled so the first row is cut, plus a detail pane. |
| `z3_sidebar` | Navigation sidebar with a user chip, then breadcrumb, toolbar and a content region. |
| `z3_stickies` | Board of sticky notes at random positions. Notes may overlap; each note is its own layer. |
| `z3_scrolled` | List scrolled to a random offset: a ledger whose header has scrolled away, or a stacked list. This arranger always enables half-boxes. |
| `z3_toasts` | Page plus a stack of 1–5 notification toasts (top-right, bottom-right or top-centre) on an upper layer. |
| `z3_bento` | Guillotine-split dashboard. Tiles of unequal size each hold one block or a stack, clipped to the tile. |
| `z3_feed` | Social/news feed column with optional right rail (ads, contacts) and left nav. |
| `z3_kanban` | 3–7 columns of cards. Columns past the right frame edge get cut. |
| `z3_floating` | Page plus 1–3 floating inspector panels or popovers. |
| `z3_map` | Collision-free street and POI labels (some with the POI's address), home/work pins with addresses, a search box, and a ride card. |
| `z3_calendar` | Week grid with day headers, hour gutter, optional mini-month, and events sized by duration and clipped to their slot. |
| `z3_receipt` | 1–4 receipts (or receipt + pay code) at staggered heights. |
| `z3_mail` | Folder nav, message list, and a reading pane with from/to, body and a signature. |
| `z3_popover` | Page plus dropdown menus, contact autocomplete, tooltips or date pickers on upper layers. |
| `z3_landing` | Marketing page: hero, feature/pricing/testimonial columns, and a footer with a hotline, a service mailbox and a head-office address. |
| `z3_sheet` | Phone/tablet screen with a bottom sheet (transfer confirmation, pay code, share contact, form …). |
| `z3_thread` | A post followed by nested comments (indent depth 0–3). |
| `z3_scatter` | Collage of blocks at random non-colliding positions. |
| `z3_formflow` | Long multi-step form: step indicator, sections, 1–3 fields per row with uneven widths, inline errors, consent line, and an optional side summary. |

Blocks never overlap within a layer. Overlap happens only between layers (windows, dialogs, stickies, popovers, sheets, toasts). Any box whose full rect touches the rect of a higher layer is dropped, and so are icons there. A final spatial-hash pass guarantees that no two surviving boxes overlap; in the 6000-scene check it dropped 0 boxes. Icons never sit under a text box.

## Block types (26)
`profile` (person card), `contact` (chip; sometimes `Name <email>` in one box), `toast` (notification card with app icon), `form` (PII or non-PII), `kv` (13 themes: bank, membership, HR, student, trip, W-9 tax, parking, order/shipping, clinic, utility bill, brokerage, credit card, sign-in security), `table` (7 themes: transactions with running balance, customers, orders, holdings, payroll, patients, shipments), `timeline` (delivery, security events, clinic visits, order steps, payments, project notes), `receipt`, `account` (bank, credit card, wallet, brokerage, ambiguous overview tile, FX rates), `slot` (calendar event), `kanban`, `comment`, `breadcrumb`, `toolbar`, `ad`, `para` (paragraphs with embedded names, phones, policy numbers, balances, salaries, symptoms), `stat`, `twofa` (backup codes), `paycode`, `rx` (prescription), `nav`, `mailrow`, `login`, `transfer` (confirmation), `chart` (axis ticks, legend, highlighted value), `sticky`. Arranger-specific fragments: chat bubbles, chat list rows, the conversation header, the ride card, the mail reader and signature, the header bar, the status bar, and the menubar/dock.

All personal values come from `fake.ts` helpers or random combinations of first and last names. Emails use only `example.com`, `example.org` or `example.net`, and I also made sure noise and truncation never turn the domain into anything else. App and company names are invented. Card numbers use the test BINs in `fake.ts`. US-style numbers use the ITIN range (9XX-7X-XXXX) or masked forms.

## OCR noise (applied to a random subset of scenes; truth unchanged)
- **a. Glued label+value**: in about 30% of scenes, each label/value pair is glued with probability 0.12–0.47 into one box with no space, e.g. `Tel0947569261`, `Acct4821…`, `Email:amy.lin@example.com`, `姓名王小明`, `Primary diagnosisLumbar disc herniation`. Short abbreviated labels (`Tel`, `Ph`, `A/C`, `Acct#`, `IDNo`, `DOB`, `Bal` …) are used 60% of the time. The truth is the value's kind with `inline: true`. Count in the 6000-scene check: 4,415 glued boxes, out of 26,032 inline boxes in total.
- **b. Character confusion**: in about 30% of scenes, 4–24% of boxes have I/l/1, O/o/0, S/s/5, B/8 swapped, in labels and values alike, and their confidence lowered by 0.1. The domain part of an email is never touched. 10,322 boxes were affected.
- **c. Scroll half-boxes**: in about 50% of scenes (100% of `z3_scrolled`), boxes crossing the top or bottom edge of the frame or of a scrolled pane, window or tile are kept when at least 30% of the line height is visible. The rect is clipped to the visible part, and only a contiguous run of characters is kept: a prefix or suffix covering about (30% + 70% × visible fraction) of the text, with the rect x and w adjusted to match. The truth stays the kind of the full value (e.g. `+$13` from `+$13,402` stays `other_amount`; `$11` from the running-balance column stays `balance_unlabeled`). In the other scenes edge-crossing boxes are dropped. 2,388 half-boxes appeared in the 6000-scene check. Every half-box gets `fragment: true`. Boxes cut at a left or right edge keep the characters that fit, but are dropped if less than 40% of the text would remain.
- **d.** `ocrNoise()` from `fake.ts` runs in about 25% of scenes with p = 0.03–0.11.
- Width truncation inside blocks adds an ellipsis (`amy.lin@exam…`) and keeps the value's kind, with `fragment: true`. A cut never leaves a partial TLD such as `example.co`.
- **Wrap splits**: in `BB.row`, a value longer than the whole line wraps onto a second line half the time instead of being truncated. It breaks at a space, comma or hyphen when it can, and never inside an email TLD. Both parts get the value's kind plus `fragment: true`.

## Guide ambiguities and the decisions taken
1. **`notification_meta` and `optional`.** The schema comment cites notification app name and time as an example of `optional`, but the guide's table only says they are not masked, and the guide uses `optional` solely for undecidable balances. I followed the guide: `notification_meta` has no `optional` flag. Action buttons inside a toast (Reply, View) are `text`; they are not sender, title or body.
2. **`inline` for non-sensitive pairs.** The guide says a box holding a label and a value takes the value's kind plus `inline: true`. I applied this literally to non-sensitive values too: `訂單編號：#123` is `text` + inline, `Payment due：18,301` is `other_amount` + inline, `免付費專線 0800-…` is `text` + inline.
3. **Sentences with an embedded value.** An OCR line inside a paragraph, chat bubble, comment or sticky that contains a sensitive token takes that token's kind plus `inline: true` (e.g. `我的電話是 0912-…，到了打給我` is `phone` + inline). If a line holds several sensitive tokens, the kind is chosen by priority: password > card > id_number > account > phone > email > balance_labeled > balance_unlabeled > pii_value. A line whose only special token is a non-sensitive amount is `other_amount` + inline when the rest is a short label of 6 characters or fewer (`rent $1,200`); otherwise it is `text` (`this one is $9, want one?`). A line that is only the token gets the bare kind.
4. **Chat messages and email rows are not system notifications.** They get `text` or embedded kinds, never `notification_text`. Chat previews inside a toast are notification cards, so they get `notification_text`.
5. **`Name <email>` in one box** is `email` + inline. Greetings with a person's name (`Hi, Hana`, `芬均，您好`, `王小明 您好：…`) are `pii_value` + inline. A breadcrumb in one box that contains a customer name is `pii_value` + inline.
6. **Business phone numbers.** The guide's `phone` row only excludes 0800 toll-free lines, so a store's landline on a receipt is `phone`, while 0800 numbers are `text`.
6a. **v3.1 ruling: role mailboxes and business addresses.** This replaces my earlier decision to label role mailboxes `text`.
    - **Organization role / service mailboxes** (`noreply@`, `no-reply@`, `support@`, `service@`, `info@`, `help@`, `billing@`, `hr@`, `team@`, `hello@`, `orders@`, `cs@` on example.*) are `email` + `optional: true`. They appear in landing footers, receipts, work signatures and as mail-list senders. Glued or inline forms (`客服信箱support@example.org`) are `email` + inline + optional. Personal emails stay `email` without `optional`.
    - **Addresses of businesses and public places** are `text`, not sensitive. This covers store and pickup-store addresses on receipts and orders, hotel addresses on trip summaries, bank branch addresses, clinic addresses on prescriptions, head-office addresses in footers, the office address in a work email signature, map POI addresses, a "Work/Office/Gym" map pin, and a search box showing a POI with its address.
    - **A person's own address** stays `pii_value`: home, delivery-to and recipient addresses, mailing addresses on profiles, HR, tax and utility records, form inputs, a person's ride pickup point, the "Home/Mom's" map pins, and a search box showing the saved `Home · <address>` entry (`pii_value` + inline).
    - Business addresses use the same street format as personal ones (minus the apartment number), so context alone decides the label.
    - Scroll half-boxes of either kind keep the full value's kind, as before.
7. **Balances.** A running-balance column under a visible `餘額/Balance` header is `balance_labeled`. When the header has scrolled away (`z3_scrolled` ledgers, headerless table fragments) the values are `balance_unlabeled`, because the layout makes clear what they are. A big figure on an overview tile titled `總覽/This month/Wallet/Summary` could be either spending or a balance; it is `balance_unlabeled` + `optional: true`. Apart from role mailboxes (6a), this is the only use of `optional`. Available credit, remaining credit, today's remaining transfer limit, points, stored value or store credit, market value, total assets, deposits and "balance after transfer" are `balance_labeled`. Credit limit, amount due, fees, prices, totals, signed transaction amounts, P&L, salary, tax, FX rate, revenue and chart values are `other_amount`. "Points earned this time" (`本次累積 12 點`) is a count rather than a balance, so it is `text`.
8. **Identifiers.** Policy no., member no., customer no., student no., employee no., MRN, household/utility no., frequent-flyer no., username or @handle, and mobile barcode (`/AB12+CD`) are `account`. Order no., invoice no., tracking no., ticket no., booking reference, seat, promo code, meeting ID and parcel pickup codes outside notifications are `text`. Meeting passcode, OTP, door code, Wi-Fi password, 2FA backup codes and payment barcode digits are `password`. Passport numbers (including `DV0***555`-style masks) and SSN/ITIN (including `•••-••-1234` and `XXX-XX-1234`) are `id_number`. Masked remnants (`••••5574`, `ending 1403`, `尾號 1234`, `Card ending 4242`) keep their original kind.
9. **Personal attributes outside forms.** On display pages, job title, company and city of a person are `text`. Income in a tax profile is `other_amount`, following the guide's "薪資" rule. Gender and nationality appear only inside PII forms, where they are `input_value`. Department, medicine and dosage are `text`. Diagnosis, symptoms and injury course are `pii_value`. A vehicle plate is `pii_value` everywhere, including in a ride card.
10. **`isPiiForm` and `input_value`.** Scene-level: before building, the scene decides whether it shows a personal-data entry form (registration, account opening, loan, guest/traveller details, event sign-up, profile edit, patient intake, tax info). Probability depends on the arranger: 85% for `z3_formflow`, 35% for `z3_modal`, 25% for `z3_sheet`, 0–12% for the others. If that form is visible after occlusion and clipping (at least 2 of its boxes survive), `isPiiForm = true`. Every input value on the page then becomes `input_value` unless it has its own sensitive kind (a name stays `pii_value`, a phone stays `phone` …); this includes search-box text and typed chat composers elsewhere on the frame, since the guide says 所有輸入欄位的值. If the form ends up hidden, those values revert to their plain kinds. Login forms, settings, preferences and search filters are not PII forms (e.g. login username is `account`, password is `password`, filter values are `text` / `other_amount`). Check: 546 PII-form scenes; 0 `input_value` boxes in non-PII scenes.
11. **Placeholders that look like data** (`例：0912-345-678`, `you@example.com`, `例：A123456789`, `YYYY/MM/DD`) are `placeholder`.
12. **Maps.** Street names, POI names and POI addresses are `text`. Home and family pin addresses, a saved-home search entry, a person's pickup address, the driver's name and the plate are `pii_value`. A Work/Office/Gym pin address is `text` under the v3.1 ruling.
13. **Calendar.** Day headers are `label`. Hour gutter, mini-month numbers and event titles are `text`. An attendee or interviewee name in an event title is `pii_value` + inline. Chart axis ticks and legends are `text`.
14. **Truncated or clipped values** keep the kind of the full value, however few characters remain. The minimums are 2 characters, at least 30% of the line height for half-boxes, and at least 40% of the characters for side cuts. Below that the box is dropped rather than labeled.
15. **Window titles, desktop file names, menubar items, status-bar time and battery** are `text`. App icons (toast, header, nav, toolbar, window title bar, dock, desktop files) go in `icons`.
16. **`fragment: true`** (schema `Truth.fragment`, v3.1) marks a box that holds only part of a value. The kind stays the full value's kind. It is set in these cases:
    - **(a) Edge cuts**: boxes cut at a frame, pane, window or tile edge. This covers scroll half-boxes, even when every character survived the vertical cut, and boxes cut at a left or right edge.
    - **(b) Ellipsis truncation**: values truncated with an ellipsis (`fit()` in blocks, and `Canvas.text` with a max width).
    - **(c) Container cuts**: values cut to a container width, such as table cells and side cuts.
    - **(d) Wrap splits**: both parts of a value wrapped onto two lines.
    - **(e) Multi-line values**: every line of a value paragraph that wraps over more than one line, i.e. a notification body or a store address. This also applies when `maxLines` hides the rest of the value.

    It is never set on labels or placeholders, and never on complete values, however short (a whole 2-character name, a whole 4-digit code). Ordinary prose wrapped over several lines (paragraphs, chat bubbles, comments) is not a value, so its lines are not fragments. Atomic sensitive tokens inside prose are never split by wrapping; when a prose line is cut by an edge or an ellipsis it does get the flag. An ellipsis that is part of the original text (`Move to…`, `typing…`, `我戶頭只剩 … 了…`) is not a truncation, so it does not set the flag. Whether short fragments count as optional is decided downstream, as the schema comment says; the generator only marks them.

## Self-check (seed 1, 6000 scenes, after the v3.1 update)
Generation took about 1.2 s. All checks pass:
- unique scene and box ids, and a truth entry for every box (none extra);
- `sensitive` consistent with the kind;
- every rect and icon inside the frame, 0 overlapping boxes, 0 icons under a text box;
- only example.* email domains;
- every role mailbox `optional`, and no personal email `optional`;
- every half-box and every truncation ellipsis flagged as `fragment`, and no fragment on a label or placeholder;
- identical output for two runs with the same seed.

There are 25 layout names, between 135 and 369 scenes each, and 421,002 boxes in total.

Box counts by kind: text 227,851 · label 50,813 · pii_value 44,584 · other_amount 27,699 · account 17,051 · phone 9,848 · email 8,955 (1,176 of them role mailboxes with `optional`) · balance_labeled 7,578 · password 6,898 · notification_text 6,110 · notification_meta 5,478 · placeholder 2,312 · balance_unlabeled 2,208 · card 1,863 · id_number 954 · input_value 800.

`optional` appears on 1,555 boxes. `fragment` appears on 10,260 boxes: 5,062 sensitive and 5,198 not. By cause, 2,095 are top/bottom half-boxes, 3,147 ellipsis truncations, and 5,018 wrap splits, side cuts or multi-line values. Address-like boxes split about 1,000 `text` (business) and about 2,000 `pii_value` (personal).

The strict `tsc` check (`--strict --module nodenext --moduleResolution nodenext --target es2022`) is clean.
