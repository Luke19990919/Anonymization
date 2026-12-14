# train-z2 — forms being filled in / edited

`generate.ts` exports `generateTrainZ2(seed, count): Scene[]`. It is deterministic: every random choice comes from fake.ts `Rng`, and each scene gets its own Rng derived from `(seed, i)`. Scene ids are `z2-<seed>-<i>-<layout>` and box ids are `<sceneId>-b<n>`. `split` is always `'dev'`.

The generator was written from the annotation guide v3, `schema.ts` and `fake.ts` only. I did not look at any other generator, any output or any masking rule.

## Layouts (26, round-robin so every layout gets ~count/26 scenes)

PII forms (`isPiiForm: true`):
- `z2_signup_account`: account sign-up card. Name (or surname/given name), email, mobile, optional username, password plus confirm, birthday, gender, promo code, terms and a "verification sent to <email>" banner.
- `z2_kyc_identity`: account-opening identity step. Stepper, name, romanized name, ID/SSN, birthday, ID issue date/place/type, address (one field or split), ID-upload file name, "why we ask" side panel.
- `z2_kyc_financial`: occupation, employer, title, income, source of funds, experience, product chips, plus yes/no declaration questions.
- `z2_checkout_shipping`: contact, recipient and address (zh split or US format), delivery options with fees, invoice carrier or company tax ID, order-summary side panel with points/store-credit balance.
- `z2_checkout_payment`: saved masked cards, new card number/expiry/CVC/cardholder, instalment options with amounts, "Pay $x" button, order summary.
- `z2_checkout_review`: confirm step. Recipient, phone, address shown as stacked values, split label/value rows or inline "label：value" boxes. Masked card, carrier, delivery method, totals.
- `z2_profile_edit`: account-settings profile with a side nav and avatar. Display name, username/email (often disabled with a "Verified" badge or lock icon), phone, birthday, address, language, bio.
- `z2_address_book`: saved-address cards, with one card edited inline or a modal "edit address" dialog that hides the cards behind it.
- `z2_insurance_application`: policyholder, then either the insured person (relationship, beneficiary, plan, coverage, health question plus history/symptoms) or the vehicle (plate, model, colour). Premium quote side panel.
- `z2_loan_application`: loan-amount slider value with min/max limits, term, purpose, income, employer, disbursement bank and account. Repayment estimate panel (monthly payment, APR, fees, max amount).
- `z2_clinic_registration`: visit banner (date, session, department), chart no. or "first visit", patient data, insurance card no., symptoms, allergies, history, emergency contact, registration fee, queue number.
- `z2_school_enrollment`: student section (ID number, school, grade, pre-assigned student ID) and guardian section, plus a fee table.
- `z2_travel_passenger`: 1–3 passengers (romanized names, passport number, expiry, frequent-flyer number), contact, seat and meal. Itinerary with fare and tax.
- `z2_job_application`: job title and salary range, name, email, phone, portfolio URL, messenger ID, expected salary, start date, skill chips, cover letter, resume file name.
- `z2_gov_eservice`: fictional county e-service. Breadcrumb, case number, name, ID, household no., address, purpose, copies, pickup method, captcha, fee.
- `z2_admin_customer_dialog`: back-office customer table (dimmed background) with a modal "Edit customer <id>" form on top. Boxes under the modal are removed.
- `z2_customer_grid_edit`: spreadsheet-like grid of customer records. Formula bar shows the cell being edited (half-typed), an optional validation tooltip echoes the value, and sheet tabs.
- `z2_mobile_signup_stepper`: phone-only multi-step sign-up. Status bar, floating labels, on-screen keyboard (QWERTY or 注音) covering the lower screen, and a predictive bar that can offer the user's email, phone or name.
- `z2_event_registration`: race/event sign-up. Categories with fees, participant data, T-shirt size, blood type, emergency contact, fee panel.
- `z2_parking_permit`: residential parking permit. Plate(s), model, colour, owner, unit, household no., period, monthly fee and deposit.
- `z2_hotel_guest_details`: guest names, email, phone, country, member no., arrival time, special requests. Stay summary with per-night price, tax, total, points balance.
- `z2_contact_support_form`: name, email, phone, order number, topic, message, attachment chips. Toll-free number and recent orders side panel.

Non-PII forms (`isPiiForm: false`):
- `z2_preferences_settings`: language, time zone, date format, currency, theme, notification on/off. May show "signed in as <email>".
- `z2_signin_otp`: login (email/username plus password) or OTP step (code sent to a masked phone or email, 6 digit boxes, resend timer, backup code).
- `z2_product_admin_edit`: product name, SKU, price, sale price, cost, stock, weight, category, tags, description. Sales panel and "last edited by <name>".
- `z2_flight_search`: origin/destination with airport autocomplete, dates, travellers, cabin, fare calendar.

Variation inside every layout:
- Field subset and order (random inclusion plus adjacent swaps).
- Three or more label wordings per field, in zh and en.
- Label position per form: top, left (left- or right-aligned, with or without colon), floating, or missing with a glyph icon. About 10% of fields override the form's position.
- 1–3 columns depending on width.
- Fonts 11–28 px, scaled by frame width.
- Paddings and gaps.
- Required asterisks.
- Shell: centred card, form plus side panel (left or right), or side nav plus content.
- Header with or without nav, greeting or avatar.

Fill state follows a "progress" index: earlier fields are filled (with a few errors or disabled fields), the current field is half-typed, shows an autocomplete dropdown, shows an error or is filled, and later fields are empty (some autofilled).

Frames: desktop (1920×1080, 1440×900, 2560×1440, 1280×800, 1366×768, 1536×864, 1680×1050), tablet (1024×1366, 820×1180, 1180×820, 1366×1024) and phone (430×932, 390×844, 360×800, 414×896).

Locale: ~58% zh-TW (20% of those mix in English labels) and ~42% en-US (15% of those use a Taiwanese persona, for mixed data).

## Noise

- **(a) Glued label and value.** In ~30% of scenes, filled or disabled top/left-labelled fields are sometimes rendered as one box: `label + sep + value`, where `sep` is mostly empty, otherwise `:`, `：` or a space. Examples: `Mobile number+886 942-906-780`, `申請人姓名黃涵宗`, `CityLakemont`. Truth is the value's kind with `inline: true`.
- **(b) Character confusion.** In ~30% of scenes, ~18% of boxes get one or two swaps among I↔l↔1, O↔0, o→0, S↔5, B↔8. This applies to labels and values alike (`M0biIe`, `exampIe.c0m`, `55S 0I37`). Truth is unchanged.
- **(c) Scroll half-boxes.** In ~25% of scenes (not those with a keyboard), all content shifts up so a box is cut at the top edge, or so an overflowing box is cut at the bottom edge. Cut boxes keep a 35–90% prefix or suffix of their text, the rect is clipped to the visible height, and the width is recomputed. Inline boxes keep the suffix so the value part survives. Natural overflow past the bottom edge is clipped the same way. Truth stays the kind of the full value, plus `fragment: true` when the text was shortened.
- **(d) fake.ts `ocrNoise`.** Applied in ~20% of scenes with p = 0.06 (full-width digits, digit/letter swaps, inserted spaces).
- **Other realism.**
  - Values too long for their input are truncated to the input width.
  - Boxes fully or partly under an overlay (dropdown, modal, keyboard, grid tooltip) are removed.
  - Boxes past the right edge are truncated.

## Guide ambiguities and decisions

1. **Values on a PII form page.** A value with a specific sensitive kind keeps it: name, birthday and address → `pii_value`, plus `phone`, `email`, `id_number`, `card`, `account`, `password`. Every other value typed or selected into an input → `input_value`. This includes gender, nationality, marital status, country, occupation, delivery method, promo code, captcha, quantity of copies and the selected 科别.
2. **Order number typed into a support form** → `input_value`. Rule "all input values on a PII form" wins over v3 #1. Displayed order, cart, flight and case numbers → `text`.
3. **科別.** As a selected input value → `input_value`. In the clinic info banner → `text` (v3 #3).
4. **Amounts in inputs.** On PII forms (loan amount, income, coverage, expected salary) → `input_value`. Displayed amounts (premium, fees, totals, job-ad salary range, slider min/max, "max loan amount" limits) → `other_amount`. On non-PII forms (product price, sale price, cost) → `other_amount`. Other values on non-PII forms → `text`.
5. **Address parts** (ZIP, city, state/district, street, line 2, unit) → `pii_value`. Country → `input_value`.
6. **Health data.** Symptoms, allergies and medical history → `pii_value`. Blood type is not listed in the guide → `input_value` (still masked on the PII page).
7. **Dropdown and autocomplete entries.** Generic options from a fixed list (cities, occupations, airports, gender, plans) → `text`. Suggestions that are personal data (saved addresses, email completions, saved phones, saved names, username suggestions, keyboard autofill) → their own kind. "Use current location" and "Manage saved info…" → `text`.
8. **Radio and checkbox option texts** (是/否, shipping methods, race categories, instalments) → `text`. Prices next to them → `other_amount`.
9. **Validation errors.** An error that echoes the value ("「x」不是有效的電子郵件地址", "Card ... declined", grid tooltip) → the value's kind with `inline: true`. Generic errors → `text`. A malformed value (missing `@`, missing digit, bad check digit) keeps its kind.
10. **Half-typed values.** The typed part (optionally with a caret `|`) → value kind. The remaining input-mask text (`-xxx-xxx`, `/DD`, `0000`) → `placeholder`. An inline autocomplete ghost (the rest of the user's own value) → value kind.
11. **Placeholders with example data** (`例：A123456789`, `例：王小明`, `name@example.com`, `(555) 000-0000`, `0000 0000 0000 0000`) → `placeholder`. Helper lines under a field starting with `例：` or `e.g.` → `placeholder`. Other helper lines → `text`.
12. **Floating label on an empty field.** The label sits inside the input → `label`, not `placeholder`.
13. **`password` kind** covers password dots, revealed password text, each OTP digit box (also when shown as `•`), CVC/CVV, and 2FA backup codes.
14. **Card fields.** Expiry → `input_value`. Cardholder → `pii_value`. "Visa •••• 1234" and "末四碼 1234" → `card` with `inline: true`. Bare "•••• 1234" and "**** **** **** 1234" → `card` without `inline`.
15. **Identifiers → `account`:** portfolio/profile URL containing the username, LINE/messenger handle, e-invoice mobile barcode, health-insurance card no., household no., member/student/chart/frequent-flyer no., customer id in a dialog title. Company tax ID (統編) and bank code identify a company or bank, not a person → `input_value`. Bank account → `account`.
16. **Name or value embedded in other text.** Greetings ("嗨，怡君", "Signed in as Zoe"), "Last edited by <name> · date", "寄送至：<address>", "Code sent to <phone/email>" and file names containing a name (`Resume_Iris_Novak.pdf`, `身分證正面_王小明.jpg`) → the value's kind with `inline: true`. File names without personal data → `text`.
17. **Review/confirm step** is part of the PII form flow → `isPiiForm: true`. The entered values shown there are labelled as on the form (specific kind or `input_value`).
18. **isPiiForm.** True for sign-up, KYC, checkout steps, profile edit, address book, applications, registrations, back-office customer edit (dialog and grid) and the contact form. False for login/OTP (credentials, not a personal-data fill-in), preferences, product admin and flight search. Sensitive values on these pages are still labelled by kind (email, OTP, "last edited by" name).
19. **Balances.** Store credit, points and reward balances on checkout or hotel pages → `balance_labeled`. Applied discounts → `other_amount`. "Lifetime spend" in the admin table is a sum of transactions → `other_amount`. Interest rate/APR → `other_amount` (treated like 匯率).
20. **Captcha.** Image text → `text`. The typed captcha → `input_value` (a challenge, not a credential like an OTP).
21. **Toll-free numbers** (0800-…, 1-800-555-01xx) → `text`.
22. **Glued label and value on a non-PII form** (value kind `text`) → `text` with `inline: true`. This is the guide's rule applied literally.
23. **Other non-sensitive text.** Section headings, steppers, buttons, nav, keyboard keys, spreadsheet row numbers and column letters → `text`. Field labels, table column headers and summary-row labels (小計, Total) → `label`. Quantities, SKU, stock, dates of trips or stays, flight numbers → `text`.
24. **Third parties.** Emergency contact, beneficiary, guardian and recipient names and phones are personal data of another person → `pii_value` / `phone`. Display name and nickname → `pii_value`.
25. **Icons.** App logos, avatars, field glyph icons (when a label is missing), lock icons on disabled fields, checkbox/radio glyphs and card-brand logos go into `icons`. They are graphics that must stay unmasked. They are placed beside, not under, text (2 of ~15k icons touch a text box in the 6000-scene check).
26. **Half-boxes.** A half-box keeps the kind of the full value even when only one character remains, which matches the instruction for clipped boxes.
27. **Occlusion.** Boxes partly covered by an overlay are dropped entirely (OCR would not read a clean box).
28. **`fragment: true`** (guide v3.1, `Truth.fragment`) is set on a box only when its text is a part of a value. The kind stays the full value's kind. It is set for:
    - scroll half-boxes whose text was shortened at the top or bottom frame edge, including inline boxes;
    - boxes truncated at the right frame edge;
    - values truncated to their container: input width (also glued label+value boxes and echoed errors), table and grid cells, review rows, side-panel lines, dropdown suggestions;
    - values wrapped across lines: multi-line fields and address-book addresses, with every line marked;
    - a typed half plus its inline-autocomplete ghost remainder, both marked.

    It is not set on:
    - labels and placeholders, which are not values;
    - complete values, however short (a 2-character name, a single OTP digit cell, a 4-character captcha);
    - a half-typed value, because that box holds the field's whole current content and is not cut;
    - a single-character box that is clipped vertically but whose text is unchanged.

    The generator never uses an ellipsis (…); inputs and cells cut text off silently. Truncated `text`/`other_amount` values, such as a product name or a cell amount, are marked too.
29. **Guide v3.1 address and mailbox rules.** These need nothing in this generator.
    - Every address it emits is a person's own (home, shipping-to, mailing, saved address, customer record). Places (hotel, clinic, event, pickup option, government office) appear only by name, never with an address.
    - Every email is a personal name-based address. There are no role or service mailboxes (noreply@, support@…), so `optional` is never set.
