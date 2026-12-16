# train-z13：旅行社與團體旅遊後台（盲測撰寫者 z13）

## 進度

- [x] 建立目錄與 README
- [x] kit.ts（版面工具：Page、截斷、換行、表格、碰撞檢查）
- [x] data.ts（旅遊業假資料）
- [x] 第一批 6 個版型（layouts-a.ts）+ generate.ts
- [x] cli.ts 自我檢查通過（16 個版型時）
- [x] 第二批 10 個版型（layouts-b.ts）
- [x] 第三批 14 個版型（layouts-c.ts）已寫完
- [x] 30 個版型的自我檢查通過（QA 基準期間暫停，恢復後 11:30 執行；修正 cli 對截斷 email 片段的網域判斷）
- [x] README 版型表與判斷紀錄

## 檔案

| 檔案 | 內容 |
|---|---|
| `generate.ts` | `generateTrainZ13(seed, count): Scene[]`；版型依 seed 決定的排列輪流，每個 scene 的亂數只由 (seed, index) 導出 |
| `cli.ts` | 自我檢查（見下）；不寫檔 |
| `kit.ts` | `Page`（包 SceneBuilder）：截斷／裁切時自動標 `fragment`、碰撞檢查、句子換行（逐行決定 kind）、表格（可水平捲動）、裝置尺寸 |
| `chrome.ts` | 桌面頂列與側欄、手機狀態列、分頁列 |
| `data.ts` | 旅遊業假資料（虛構旅行社、航空、飯店、團名；護照、PNR、票號、常客號、車牌……） |
| `layouts-a.ts`、`layouts-b.ts`、`layouts-c.ts` | 30 個版型 |

執行：`node_modules/.bin/tsx datasets/synthetic/src/train-z13/cli.ts`（從 repo 根目錄）。

## 領域

旅行社、團體旅遊業者、簽證／票務櫃台的**員工後台**（不是客人用的 App）：團控、業務、票務、簽證、領隊、財務、分公司主管會看的畫面。
所有旅行社、分公司、航空公司、飯店、供應商、銀行名稱都是虛構的；姓名、證件、電話、帳號、卡號都是隨機組合（卡號用測試 BIN 並符合 Luhn，身分證檢查碼正確），email 只用 example.com／example.org／example.net（不用子網域）。

裝置：phone（360–430 寬）、tablet（768–1366）、desktop（1280–1920）。語言：zh-TW、English、混合（mix 時每個標籤隨機選中或英）。
OCR 雜訊用 fake.ts 的 `ocrNoise`（大多數版型 p = 0.06，終端機與日誌較低）。

## 版型

| # | layout | 裝置 | 畫面 | 主要的敏感類別 | 個資填寫頁 |
|---|---|---|---|---|---|
| 1 | `z13_group_booking_list` | desktop / tablet | 團體訂單列表：篩選列、搜尋框（可能已輸入姓名／電話／團號）、11 欄表格；30% 表頭已捲出畫面；30% 疊一個「訂單快速檢視」modal（被 modal 擋住的背景文字不出框） | pii_value、phone、email、balance_labeled（尚欠） | 否 |
| 2 | `z13_pax_manifest` | desktop / tablet | 旅客名單：中英文姓名、性別、生日、護照、效期、身分證、房型、備註；40% 水平捲動，左右欄被裁成片段；有時從中間列開始 | pii_value、id_number | 否 |
| 3 | `z13_pnr_terminal` | desktop | GDS 訂位終端（等寬字、每行一框）：名字行、航段、AP/APM/APE、SSR DOCS/FQTV/CTCM/CTCE/WCHR、FA、FP、RM、運價、指令列 | id_number、phone、email、card、account（inline） | 否 |
| 4 | `z13_staff_chat` | phone / desktop / tablet | 團控群組聊天：泡泡換行、發話者姓名、桌面版頻道列表的單行預覽（截斷） | pii_value、phone、id_number、password、account、balance_labeled（inline） | 否 |
| 5 | `z13_lockscreen` | phone | 鎖定畫面通知：代理人平台驗證碼、新訂單、司機新號碼、簽證通知、護照上傳、入帳、登入提醒、天氣 | notification_text、password／phone／id_number／account（inline） | 否 |
| 6 | `z13_refund_form` | desktop / tablet | 退費申請：唯讀摘要（團費、已收、可退）＋申請人、身分證、電話、email、原因、金額、銀行帳號、說明文字框 | input_value | **是** |
| 7 | `z13_departure_calendar` | desktop / tablet | 出團月曆：月格內的團號與售位；右側出團明細（團費、房差、領隊、業務分機） | pii_value、phone（少） | 否 |
| 8 | `z13_rooming_list` | tablet / desktop | 飯店分房表：飯店地址電話、確認號碼、房號、房型、旅客、備註（無障礙、術後低樓層） | pii_value | 否 |
| 9 | `z13_visa_checklist` | desktop / tablet | 簽證／證件檢核卡片：姓名、護照、效期、簽證種類、文件勾選、簽證號碼或收件編號、補件狀態 | pii_value、id_number、account（簽證號碼） | 否 |
| 10 | `z13_ticket_queue` | desktop | 開票佇列：KPI（BSP 預付餘額、本期應繳）、PNR 表格、右側 PNR 抽屜（票號、常客號、付款卡） | balance_labeled、pii_value、account、card | 否 |
| 11 | `z13_payment_records` | desktop / tablet | 收款紀錄：團費合計／已收／尚欠、付款明細（卡號末四碼、虛擬帳號、末五碼）、匯款資訊 | balance_labeled、card、account | 否 |
| 12 | `z13_customer_profile` | desktop / tablet | 客戶資料頁（檢視）：會員／客戶編號、旅遊金、點數、身分證、生日、地址、護照、常客號、健康備註、緊急聯絡人、CRM 備註 | 幾乎所有個資類別 | 否 |
| 13 | `z13_insurance_optin` | desktop / tablet | 旅平險加保名單（單純名單）：姓名、身分證、生日、是否加保、保額、保費、保單號碼、受益人 | pii_value、id_number、account（保單號碼） | 否 |
| 14 | `z13_leader_handover` | tablet / phone | 領隊交接單：分節條列的自由文字（健康狀況、司機與車牌、導遊通訊 ID、零用金剩餘、護照保管） | inline 的 pii_value、phone、id_number、account、balance_labeled | 否 |
| 15 | `z13_emergency_contacts` | desktop / phone / tablet | 緊急聯絡資訊：0800 急難專線、公司電話、領隊手機、當地報案短碼；旅客與聯絡人表格（手機版是卡片列表） | pii_value、phone、email | 否 |
| 16 | `z13_loyalty_lookup` | phone / tablet | 會員查詢：搜尋框（電話／會員號／身分證／空白）、會員卡、可用點數、旅遊金、即將到期點數、點數紀錄 | balance_labeled、account、phone | 否 |
| 17 | `z13_supplier_invoices` | desktop | 供應商帳單：表格（含匯款帳號）＋明細抽屜（聯絡人、電話、個人與帳務信箱、品項、匯率、受款帳號） | account、pii_value、phone、email | 否 |
| 18 | `z13_coach_allocation` | tablet / desktop | 派車卡片：車行、車隊編號、車牌、司機、司機編號、司機電話、上車地點 | pii_value（車牌、司機）、account、phone | 否 |
| 19 | `z13_hotel_allocation` | desktop | 飯店配房看板（團 × 夜）：飯店、房數、OK/RQ/WL；右側飯店窗口 | 少（窗口姓名、電話、email） | 否 |
| 20 | `z13_eticket_receipt` | desktop / tablet | 電子機票收據 PDF：旅客、票號、訂位代號、常客號、航段表、運價、付款方式、背書 | pii_value、account、card | 否 |
| 21 | `z13_audit_log` | desktop | 系統稽核日誌（等寬字）：登入、匯出、護照更新、簡訊、刷卡、寄信、webhook secret | account、id_number、phone、card、email、password（inline） | 否 |
| 22 | `z13_airport_checkin` | phone | 機場集合（領隊手機）：報到狀態、座位、行李件數與行李條；未到者顯示手機 | pii_value、phone | 否 |
| 23 | `z13_coach_seating` | tablet / desktop | 遊覽車座位表：車牌、司機、領隊、座位格內的姓名（窄格會截斷） | pii_value | 否 |
| 24 | `z13_passport_custody` | desktop / tablet | 護照保管登記：收件日、團號、旅客、護照號碼、收件人、保險櫃位置、歸還、簽收 | pii_value、id_number | 否 |
| 25 | `z13_itinerary_editor` | desktop / tablet | 行程編輯：每日行程、航班、餐食、飯店與地址；右側產品資訊（售價、產品經理、分機） | 少（負樣本為主） | 否 |
| 26 | `z13_branch_dashboard` | desktop / tablet | 分公司營運儀表板：營收、訂單數、成團率、客單價、零用金餘額、圖表軸標籤、業務排行（姓名、員工編號） | pii_value、account、balance_labeled | 否 |
| 27 | `z13_booking_entry_form` | desktop / tablet | 新增旅客（個資填寫頁）：16 個欄位，部分空白顯示提示文字 | input_value | **是** |
| 28 | `z13_change_requests` | desktop | 異動／退團申請列表：類型、原因（個人情況 vs. 作業原因）、退款金額、承辦 | pii_value | 否 |
| 29 | `z13_staff_login` | phone / desktop / tablet | 員工登入（帳號、密碼圓點）或兩步驟驗證（遮蔽手機、逐格 OTP、備用碼） | account、password、phone | 否 |
| 30 | `z13_import_preview` | desktop | 名單匯入預覽（試算表）：欄字母、列號、可能捲過表頭、水平捲動裁切、驗證訊息 | pii_value、id_number、phone、email | 否 |

## 標註判斷紀錄（依 v3.5；各版衝突時以較新的一節為準）

### 編號

1. **護照號碼**（本國 9 碼、外國字母＋數字，含部分遮蔽）→ `id_number`（指引明列）。
2. **簽證號碼**（已核發的簽證號）→ `account`。指引沒有明列簽證；它是發給特定個人的證件編號，比照 v3.2 第 3 條「工作許可或居留許可的函號」。**簽證申請收件編號**（VA26-…、ETA-…）→ `text`：指向一份申請（一次性文件，v3.5 第 4 條），查詢還需要護照號碼等本人資料（比照 v3.3 第 4 條例外）。
3. **電子機票票號**（781-2401234567）→ `text`：一張票是一次性的交易文件（v3.5 第 4 條），不是持續關係。**PNR／訂位代號、訂單編號、收據、發票、異動申請單號、飯店確認號碼、供應商發票號、旅遊團號、產品代碼** → `text`。
4. **行李條號碼** → `text`（指向一件物件，v3.5 第 4 條）。
5. **常客號、會員編號、客戶編號** → `account`（指引明列）。**司機編號** → `account`（v3.3 第 9 條）。**員工帳號（username）、員工編號** → `account`。**導遊的通訊軟體 ID** → `account`（使用者名稱）。
6. **保單號碼**（旅平險）→ `account`（指引明列；也是 v3.5 第 4 條的持續關係契約）。
7. **銀行帳號一律 `account`，不分個人或公司**：旅行社自己的收款專屬帳號／虛擬帳號、供應商的匯款帳號（含 IBAN 形式與 `****1234` 遮蔽殘留）。指引的「銀行帳號」沒有區分，採寧可多遮。轉帳的「末五碼 12345」→ `account`（v3 第 6 條殘留碼）。
8. **Office ID（TPE1A0xxx）、IATA 代號、統一編號／稅號、刷卡授權碼** → `text`（組織或交易，v3.3 第 9 條）。
9. **車牌**（台灣、日本格式，包括遊覽車公司的車）→ `pii_value`（v3 第 2 條沒有區分公司車）；**車隊編號**（#B-17、F-08、Unit 27）→ `text`。
10. **旅館房號、機位（34K）、遊覽車座位（3A）、保險櫃位置（保險櫃 A-03）、會議室** → `text`（v3.4 第 2 條）。

### 個資與健康

11. **員工的真名**（登入者、業務、承辦、領隊、司機、導遊、聊天發話者）→ `pii_value`（v3.3 第 7 條例子）。
12. **性別、國籍** → `text`：單獨不能指向特定個人（v3.4 開頭的判斷問題）。**與旅客的關係**（配偶、女兒）→ `text`。**受益人「法定繼承人」** → `text`（不是人名）；受益人是人名時 → `pii_value`。
13. **健康資料** → `pii_value`：過敏、糖尿病、氣喘、懷孕、輪椅／行動不便、術後、發燒、骨折等。**飲食偏好**（素食、不吃牛、兒童餐）、座位偏好、嬰兒提籃、蜜月 → `text`。PNR 的 **SSR WCHR**（輪椅服務）→ `pii_value`（透露行動障礙）；**SSR VGML**（素食餐）→ `text`。
14. 名單備註「生日 12/27 慶生」→ `pii_value`（含生日）。
15. **異動／退團原因**：旅客個人情況的自由文字（健康、家中長輩過世、工作調動）→ `pii_value`，比照 v3.2 第 7 條「請假原因的自由文字」；作業性原因（航班取消、改期至下一梯次、加購單人房）→ `text`。「改名為 王小明」→ `pii_value` + inline。
16. **地址**：飯店、上車地點、車站出口 → `text`（v3.1 第 2 條）；客戶通訊地址 → `pii_value`。
17. **證件效期、出發日、入住日** → `text`（v3.2 第 6 條，只在檢視頁）；在個資填寫頁上的效期輸入 → `input_value`（v3.3 第 2 條）。

### 電話與 email

18. **機構的一般電話**（飯店櫃台、旅行社總機、供應商、機構市話）→ `phone`。指引只排除 0800 免付費專線，沒有排除機構市話，採寧可多遮。**0800 急難專線** → `text`。**當地報案／救護短碼**（110 / 119、112、999）→ `text`：不是手機或市話號碼，是公共緊急短碼（自己的判斷）。分機（#537、ext. 2231）→ `phone`（v3.2 第 1 條）。
19. **組織角色信箱**（service@、ticketing@、accounting@、noreply@…）→ `email` + `optional`（v3.1 第 3 條）；個人信箱 → `email`。PNR 的 CTCE 寫法（`AMY.CHEN//EXAMPLE.COM`）也是 `email`。

### 金額

20. **訂單上的「尚欠／Balance due」** → `balance_labeled`（比照 v3.4 第 5 條帳單的「尚欠」）。**團費總額、已收、訂金、單價、房差、稅金、佣金、累計消費** → `other_amount`。
21. **表頭已捲出畫面時的「尚欠」欄** → `balance_unlabeled` + `optional`：畫面上看不到標籤，三個金額欄無法分辨（邊界規則「真的無法判斷」）。
22. **BSP 預付餘額**（旅行社在航空結算的預付帳戶）→ `balance_labeled`（v3.3 第 6 條企業預付帳戶）；**本期 BSP 應繳** → `other_amount`（v3.4 第 5 條）。
23. **零用金剩餘／零用金餘額** → `balance_labeled`（還能用多少）。
24. **旅遊金餘額、紅利點數、可用點數** → `balance_labeled`；**即將到期點數**（「即將到期 2,712 點（…）」整框）→ `balance_labeled` + inline（仍是目前可用點數的一部分）。**點數紀錄裡單筆的 +1,069／-1,542** → `other_amount`（交易變動，不是目前餘額）。
25. **可退金額、退費金額、取消手續費** → `other_amount`（v3.3 第 6 條）。**保額** → `other_amount`（上限類，比照信用額度）；**保費** → `other_amount`。**匯率** → `other_amount`（指引明列）。
26. 句子裡只夾一般金額（「自費行程收款 NT$12,000」）→ 整行 `text`（沒有敏感值）。

### 頁面與框

27. **個資填寫頁**：退費申請（申請人、身分證、帳號）與新增旅客 → `isPiiForm: true`，所有輸入欄的值都是 `input_value`（包括退費金額、退款方式、原因、說明文字框、性別、餐食、護照效期、上傳檔名）。頁首的唯讀摘要（團號、團費、已收、可退）不是輸入欄，依自己的類別標（v3.3 第 1 條）。空白輸入框的提示文字 → `placeholder`。輸入欄裡的「無」／None → `text`（v3.5 第 2 條，即使在個資欄）。多行說明文字框被拆成多行時，每行標 `fragment`。
28. **搜尋框裡已輸入的值**依值本身的類別（電話 → `phone`、姓名 → `pii_value`、會員編號 → `account`、身分證 → `id_number`、團號 → `text`）；搜尋頁不算個資填寫頁（不是在填寫個人資料）。
29. **員工登入頁**：帳號 → `account`、密碼圓點 → `password`、逐格 OTP 每一格 → `password`（完整的單一 OTP 格不是片段，v3.1 第 1 條）、備用碼 → `password`（v3 第 4 條）。不算個資填寫頁。
30. **句子（聊天、交接、PNR 行、日誌、通知）**照 v3.3 第 7 條：每一行整框標成該行最敏感的值，格式型優先（password > id_number > card > account > phone > email），沒有格式型才用 `pii_value`；行內除了值還有其他字 → `inline`。值被換行拆開時，含部分值的行標 `fragment`。沒有任何值的行 → `text`。
31. **PNR 終端**：一行一框。名字行 → `pii_value` inline；`AP` 旅行社電話、`APM`／`SSR CTCM` → `phone` inline；`APE`／`SSR CTCE` → `email` inline；`SSR DOCS`（護照＋生日＋姓名）→ `id_number` inline；`SSR FQTV` → `account` inline；`FP CC…`（完整卡號或 XXXX 遮蔽）→ `card` inline；`FA` 票號行、航段、TK、OSI → `text`；運價行 → `other_amount`；`NM1` 指令 → `pii_value` inline。
32. **通知卡片**：App 名稱、時間 → `notification_meta` + `optional`（v3.2 第 8 條）；寄件者、標題、內文 → `notification_text`。內文夾帶格式型值（驗證碼、電話、護照、虛擬帳號、員工帳號）→ 該類別 + inline（v3.4 第 4 條）；只夾姓名或健康描述 → 照舊 `notification_text`。寄件者本身是電話號碼 → `phone`（整框就是值，不是 inline）；寄件者是角色信箱 → `email` + `optional`。沒有個資的通知（天氣、行事曆）→ `notification_text`（v3.3 第 9 條）。
33. **日誌**：`user=… ip=…`、`by tc_lin07`、`customer C12345678` → `account` inline；`passport … new=…` → `id_number`；`sent to 09**-***-678` → `phone`；`card ****1111` → `card`；`to amy@example.com` → `email`；`whsec_…` → `password`（v3.3 第 9 條 webhook secret）。
34. **截斷與裁切**：值被省略號截斷，或因水平捲動被裁掉一部分 → `fragment: true`，kind 照完整值（v3.1 第 1 條、v3.5 第 5 條）；短片段是否 optional 交給評測端判斷。截斷後**只剩遮蔽記號或卡別**（「•••• ••…」「VISA ****…」）→ 另加 `optional`（v3.3 第 8 條）。
35. 分房表的「TL CHEN/YICHUN MS」、e-ticket 的「Passenger name: …」這類標籤與值同框 → 值的類別 + inline。
36. 試算表的表頭列 → `label`；欄字母、列號 → `text`。檔名在標題列（「檔案：旅客名單_….xlsx」）→ `text`。
37. 空白格佔位符號（—、N/A、無、未填）→ `text`（v3.5 第 2 條）。

## 自我檢查（cli.ts）

產生 seed 1 × 300 個 scene，檢查：每個框都有真值、沒有孤兒真值；框 id 唯一（也跨 scene）；框與圖示都在畫面內；框之間不重疊、框不蓋到圖示；`sensitive` 與 kind 一致；`inline` 只在敏感類別；`fragment` 只在值類別；`optional` 只在指引允許的地方（notification_meta、角色信箱、無法判斷的餘額、片段）；notification_meta 一定 optional；同一 (seed, count) 輸出逐位元相同；較小的 count 是較大 count 的前綴；每個 scene 最多 600 框；email 網域只有 example.com／.org／.net（含 `//` 寫法）；每個版型都有出現。印出各類別與各版型的數量，有錯就 exit 1。

截斷成片段的 email（`iris.chen293@example…`）：可見的網域部分必須是允許網域的開頭。

結果（seed 1 × 300，30 個版型各 10 個 scene）：全部通過。

- 框 31,804 個，敏感 9,371 個；每個 scene 最多 410 框（`z13-1-208-z13_hotel_allocation`）；個資填寫頁 20 個 scene。
- 旗標：inline 616、fragment 185、optional 146。
- 各類別：id_number 1222、phone 892、email 262、account 870、card 60、password 65、pii_value 5370、input_value 244、balance_labeled 243、balance_unlabeled 45、notification_text 98；other_amount 1597、notification_meta 92、label 2658、placeholder 62、text 18024。
- 碰撞防護只擋下 1 個框（departure_calendar，沒有放上）；輸出裡沒有重疊。group_booking_list 的 clipped 數較多，是 modal 擋住背景與列表超出畫面的正常結果。
- 同一 (seed, count) 逐位元相同；count 97 是 count 300 的前綴；seed 2 與 seed 1 不同。
