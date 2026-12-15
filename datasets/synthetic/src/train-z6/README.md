# train-z6：校務與教育行政系統（盲測撰寫者 z6）

## 進度

- [x] 建立目錄與 README
- [x] generate.ts 基礎工具（Page：截斷、右緣半框、換行、句內嵌值、表格）
- [x] cli.ts 自我檢查
- [x] 版型 33 個（目標 24–30）
- [x] 自我檢查全數通過（seed 1 × 300）
- [x] README 版型表與判斷紀錄
- [x] 逐版型抽查（seed 1 每個版型至少看過一個場景）
- [x] 多 seed 穩定性（seed 1–13、17、23、42 × 400，seed 100–111 × 300 全數通過）
- [x] 最後一次程式修改（行首標點、半框至少 2 字元）後，seed 1–6 × 300 重跑通過（13:01）

## seed 1 × 300 統計（最後一次執行）

27,269 框，個資填寫頁 28 個場景，單一場景最多 224 框（z6-1-35-z6_course_roster）。

| kind | 數量 | fragment | inline | optional |
|---|---:|---:|---:|---:|
| id_number | 55 | 0 | 6 | 0 |
| phone | 768 | 2 | 62 | 0 |
| email | 618 | 17 | 9 | 26 |
| account | 3,039 | 54 | 260 | 0 |
| card | 64 | 0 | 9 | 0 |
| password | 210 | 0 | 26 | 0 |
| pii_value | 4,176 | 93 | 318 | 0 |
| input_value | 347 | 0 | 0 | 0 |
| balance_labeled | 24 | 0 | 0 | 0 |
| balance_unlabeled | 6 | 0 | 0 | 1 |
| notification_text | 70 | 0 | 0 | 0 |
| other_amount | 803 | 3 | 0 | 0 |
| notification_meta | 70 | 0 | 0 | 70 |
| label | 2,537 | — | — | — |
| placeholder | 86 | — | — | — |
| text | 14,396 | — | — | — |

每個版型 9–10 個場景。

## 執行

```sh
node_modules/.bin/tsx datasets/synthetic/src/train-z6/cli.ts          # seed 1 × 300
node_modules/.bin/tsx datasets/synthetic/src/train-z6/cli.ts 7 500    # 其他 seed／數量
```

`generateTrainZ6(seed, count)` 回傳 `Scene[]`；場景 id `z6-${seed}-${i}-${layout}`，`split: 'holdout'`。
每個場景的亂數只由 (seed, i) 導出（`sceneSeed`），版型依 `(i + seed) mod 33` 輪替，所以較小的 count 一定是較大 count 的前綴。
約 45% 的場景套用 `ocrNoise`（p = 0.03／0.05／0.08）。

## 領域

教職員與行政人員使用的內部系統（不是學生 App）：大學、高中職、國中小、補習班、國際學校、線上課程平台。
學校與品牌名稱全部虛構：青嵐大學、北辰科技大學、南瀛師範大學、霧峰學院、澄心高級中學、南嶼國民中學、楓林國民小學、
晴川實驗高中、溪洲高級工商、明睿文理補習班、學海補習班、躍升數理教室、晨星美語、Harbor Bay International School、
Lumina LMS／Lumina Proctor、CourseNest、知行線上學院；銀行名稱（青嵐商業銀行、北辰銀行、中嶼郵局、南洋銀行）也是虛構。

## 版型（33 個）

| layout | 裝置 | 語言 | 個資填寫頁 | 內容與標註重點 |
|---|---|---|---|---|
| z6_student_profile | 桌機 | 中 | 否 | 學籍資料檢視：學號（麵包屑內嵌或姓名旁無標籤）、身分證（完整或部分遮蔽）、生日、性別、手機、信箱、導師、學生證卡號、戶籍／通訊地址（可能換行）、家長表格、「最後修改…（承辦人姓名）」 |
| z6_guardian_cards | 平板直 | 中 | 否 | 補習班學員聯絡卡：學員編號無標籤、帳務摘要（預付餘額／應繳／分不出的「帳務」金額）、家長姓名、手機、市話＋分機、Email、LINE ID、地址 |
| z6_guardian_form | 手機 | 中 | 是 | 家長聯絡資料編輯：所有輸入值 input_value，空欄位為 placeholder；頁首唯讀「學生：姓名（學號）」→ account inline |
| z6_course_roster | 桌機 | 中／英 | 否 | 修課名單：表頭有時捲出畫面、序號不從 1 開始；Email／手機欄常被畫面右緣切成半框；部分遮蔽姓名 |
| z6_grade_entry | 桌機 | 中 | 否 | 成績登錄：座號、配分、成績、平均 → text；學號、姓名 |
| z6_leave_review | 平板橫 | 中 | 否 | 請假審核：列表＋抽屜；假別 text、請假事由 pii_value（可能換行）、家長簽核姓名、家長電話 |
| z6_tuition_bill | 桌機 | 中 | 否 | 學雜費繳費單：費用表 other_amount、減免／就貸負數、虛擬帳號 account、超商代收條碼 password、繳費狀態句內嵌卡號末四碼／轉出帳號、出納組電話＋分機、角色信箱 |
| z6_fee_waiver_review | 桌機 | 中 | 否 | 減免審核表：減免類別 text、家庭年所得與減免金額 other_amount、承辦人；審核備註依內容 text 或 pii_value |
| z6_dorm_assignment | 桌機 | 中 | 否 | 宿舍床位分配：床位代號 text、學號、姓名、手機、宿網 MAC（40% 場景）；空床；候補名單 |
| z6_library_desk | 桌機 | 中 | 否 | 圖書館流通櫃台：讀者證號、逾期罰款 other_amount、影印儲值餘額 balance_labeled、館藏條碼與索書號 text、預約取書碼 password |
| z6_scholarship_form | 平板直 | 中 | 是 | 助學金申請（承辦人代填）：身分證、生日、家庭年收入、帳號全部 input_value；性別單選；申請理由多行 |
| z6_scholarship_payout | 桌機 | 中 | 否 | 撥款名冊：金額 other_amount、帳號（含部分遮蔽）account、戶名 pii_value、簽核鏈姓名 |
| z6_counseling_record | 桌機 | 中 | 否 | 輔導紀錄：個案編號無標籤、晤談內容 pii_value（多行）、用藥 text、轉介科別 text、聯繫家長句 |
| z6_access_log | 桌機 | 中／英 | 否 | 門禁刷卡紀錄：卡號、訪客證號 account、持卡人；控制器日誌行（卡號／IP／MAC／學號 inline） |
| z6_staff_directory | 手機 | 中 | 否 | 教職員通訊錄：分機（「分機 2231」或只有「#231」）phone、總機、單位共用信箱 optional、員工編號 |
| z6_exam_seating | 桌機 | 中 | 否 | 考場座位表：座位代號 text、姓名、准考證號／學號；監考人員、缺考名單句 |
| z6_proctor_monitor | 桌機 | 英／中 | 否 | 線上監考：考生磚（姓名、帳號）、事件日誌（帳號、IP、裝置序號、姓名 inline） |
| z6_transcript | 桌機／平板直 | 中／英 | 否 | 成績單預覽：課號、成績、學分、GPA text；證書字號 text；線上驗證碼 password |
| z6_admissions_review | 桌機 | 中 | 否 | 個人申請書審：應試號碼 account、畢業學校 text、評分 text；申請人摘要（身分證遮蔽或護照）；委員評語依內容 |
| z6_lms_users | 桌機 | 英 | 否 | LMS 使用者管理：username、Last IP（含 IPv6）account；Email 欄寬隨機 → 截斷；右側抽屜蓋住表格 → 半框；臨時密碼、2FA 備用碼 password |
| z6_lms_audit | 桌機 | 英／中 | 否 | 稽核日誌：actor、IP、目標學號 account；JSON 事件行（帳號、IP、學號 inline） |
| z6_lms_integrations | 桌機 | 英 | 否 | 整合設定：Client ID／Deployment ID／URL text；私鑰、Webhook secret、API key password；CIDR 白名單 account；負責人「姓名 <email>」→ email inline |
| z6_parent_chat | 手機 | 中 | 否 | 補習班與家長訊息：泡泡換行、逐行依句中最敏感值標註（電話、接送密碼、症狀、地址、學員編號、匯款帳號） |
| z6_pickup_board | 平板橫 | 中 | 否 | 課後接送：接送人、手機、車牌 pii_value、接送碼 password（含 ••••）、臨時代接身分證末四碼 id_number |
| z6_course_orders | 桌機 | 中／英 | 否 | 線上課程平台訂單：訂單編號、優惠碼 text；卡別＋末四碼 card；退款 other_amount；購物金餘額 balance_labeled |
| z6_campus_card | 手機 | 中 | 否 | 卡務中心查校園卡：大字金額有「餘額」字樣 → balance_labeled，只有卡名 → balance_unlabeled；卡號 account；自動加值綁卡末四碼 card |
| z6_health_visit | 平板直 | 中 | 否 | 健康中心傷病紀錄：健保卡號 account、血型／過敏史／主訴／體溫／血壓／初步判斷 pii_value、處置與給藥 text |
| z6_staff_onboarding | 桌機 | 中 | 是 | 新進人員到職資料（HR 表單）：所有輸入值含到職日、本俸 input_value；唯讀系統配發員工編號 account inline |
| z6_admin_dashboard | 桌機 | 中 | 否 | 行政首頁：KPI（未繳金額 other_amount）、行事曆、公告；通知卡片 meta optional、標題與內文 notification_text |
| z6_parking_permit | 桌機／平板橫 | 中 | 否 | 車輛通行證：通行證號 account、車牌 pii_value、收費 other_amount；車辨紀錄行（車牌 inline） |
| z6_certificate_requests | 桌機 | 中 | 否 | 證明文件申請：申請單號、掛號號碼 text；寄送地址欄常截斷 → fragment；寄送明細 |
| z6_intl_student | 桌機 | 英 | 否 | 國際學生檔案：護照、居留證、SSN 殘碼 id_number；證件效期 text；健保卡號、工作許可函號 account；國籍 pii_value；月領獎學金 other_amount |
| z6_rollcall | 手機 | 中 | 否 | 教師手機點名：座號 text、姓名、學號、出缺席 text、「缺席：姓名、姓名」句 |

## 共通版面元素與其標註

- 桌機外框：系統名稱（text）、右上角登入者姓名（pii_value，員工真名也是姓名）與職稱（text）、左側選單（text；20% 機率收合成只有圖示）。
- 手機／平板狀態列時間與電量 → text（不是通知，不用 notification_meta）。
- App 圖示、頭像、選單圖示放在 `icons`，與任何文字框都不重疊（cli 有檢查）。
- 表格：`header: false` 模擬表頭已捲出畫面；`edgeClip` 模擬水平捲動，最右欄在畫面右緣被切成半框（沒有省略號）；欄寬不夠時以「…」截斷。兩者都標 `fragment: true`，kind 照完整值。
- 表格裡的空值記號「—」與「（空床）」「未登記」這類非值文字一律 text。
- 換行時標點不放行首（避頭點），避免出現只有「。」的框；畫面右緣的半框至少要有 2 個字元，否則視為 OCR 偵測不到而不產生。
- 右側面板（LMS 使用者抽屜、宿舍候補名單）蓋住表格最右欄時，被蓋住的欄位以半框呈現（`fragment`）。

## 判斷紀錄（指引沒寫到或有歧義時的決定）

以下以 v3.3 為準；「寧可多遮」只在真的拿不準時才用，能從指引推得出答案的就照指引。

### 編號類

1. **學號、學員編號、應試號碼、准考證號、讀者證號、個案編號（輔導）** → `account`。理由：發給特定個人的編號（v3 第 1 條、v3.2 第 3 條）。輔導個案編號比照病歷號。
2. **座號（班級座號 1–45）、考場座位代號（A3）、寢室／床位代號（D2-312-1）、教室** → `text`。座號只是名單裡的序位，離開班級脈絡無法指向個人；床位是設施位置、多人共用寢室。
   但「Local address: Room 312, International House…」這種**放在個人地址欄位裡**的宿舍地址 → `pii_value`（v3.1 第 2 條看欄位語意：通訊地址）。
3. **申請編號、請假單號、繳費單號、證明書申請單號、訂單編號、掛號號碼** → `text`（指向一筆申請或交易，v3 第 1 條）。
4. **證書字號、成績單文號** → `text`（發給文件的編號，v3.2 第 3 條）。
5. **成績單線上驗證碼** → `password`：拿到就能線上調閱該份成績單，等同憑證（比照 v3.3 第 4 條取件碼的邏輯）。
6. **虛擬帳號（學雜費繳費用）** → `account`：格式就是銀行帳號，指引的銀行帳號不分用途。
7. **補習班自己的匯款帳號（在聊天訊息中）** → `account`：指引的「銀行帳號」沒有區分個人或機構；寧可多遮。
8. **學生證卡號、校園卡卡號（RFID UID）、門禁卡號、訪客證號、停車通行證號、健保卡號** → `account`（v3.2 第 3 條）。
9. **工作許可函號（勞動發事字第…號）** → `account`（v3.2 第 3 條明列）。
10. **LINE ID** → `account`（使用者名稱）。
11. **LTI Client ID、Deployment ID、Platform issuer、Keyset URL、Webhook endpoint** → `text`：發給應用程式而非個人、也不是秘密。私鑰、Webhook signing secret、API key（含 `lk_live_••••a91f` 這種只剩末四碼的形式）→ `password`（v3.3 第 9 條）。
12. **IP、IPv6、CIDR 白名單** → `account`（v3.2 第 4 條、v3.3 第 9 條）。IPv6 用文件保留前綴 2001:db8::/32。
12a. **宿網登記的 MAC 位址、Wi-Fi 認證日誌的 mac=…** → `account`（v3.2 第 9 條）。**考場電腦序號 S/N** → `account`（v3.3 第 3 條裝置序號）；同一行裡的電腦資產編號（E305-PC12）本身是 `text`，但整行依最敏感的值標成 `account` inline。

### 個資值

13. **教師、承辦人、監考人員、簽核人、登入者姓名** → `pii_value`（v3.3 第 7 條：員工真名也是姓名）。部分遮蔽的姓名（王○明、許*涵）也是 `pii_value`（v3 第 6 條的精神）。
14. **性別、血型、國籍** → `pii_value`：描述特定個人的屬性，屬「姓名、地址、生日等」的「等」。
15. **與學生關係（父親、母親、阿姨）** → 檢視頁 `text`（固定選項，本身不指向任何人）；在個資填寫頁上是輸入值 → `input_value`。
16. **減免類別／身分別（低收入戶學生、身心障礙學生、原住民學生）與床位備註（身障優先）** → `text`：固定選項的類別名稱，比照 v3.2 第 7 條「假別名稱 → text」。具體的障礙或疾病描述（聽力障礙、配戴助聽器、第一型糖尿病）→ `pii_value`。
17. **家庭年所得（檢視頁）** → `other_amount`，比照「薪資」；在申請表上 → `input_value`。獎學金月領金額 → `other_amount`。
18. **成績、配分、學分、GPA、級分、書審分數、排名、出席率** → `text`（不是金額、不指向個人；任務說明也把分數列為非個資數字）。
19. **成績登錄頁不是個資填寫頁**：輸入的是成績而不是人的個資（v3.3 第 1 條「只填作業資料的表單」）。
20. **健康中心**：主訴、症狀、初步判斷、過敏史、體溫、血壓 → `pii_value`（健康資料；體溫與血壓是症狀的量測值）。處置（冰敷、休息、通知家長接回、轉介家醫科）與給藥（藥名劑量）→ `text`，比照 v3 第 3 條「藥名、劑量、科別 → text」。過敏史值為「無」→ `text`。
21. **輔導紀錄的晤談內容** → 整段 `pii_value`（症狀、傷病經過、家庭狀況）。因為整框就是值，不加 inline；換行後每行 `fragment`。用藥 → `text`；轉介科別 → `text`。
22. **請假事由**：一律 `pii_value`（v3.2 第 7 條），包括「代表學校參加全國科展」這種公假事由。假別 → `text`。附件檔名（診斷證明.jpg）→ `text`。
23. **減免審核備註、委員評語**：內容提到疾病、障礙或家庭變故 → `pii_value`；只是行政或評分意見（「已通知補件」「動機明確」）→ `text`。
24. **「同戶籍地址」** → `text`（不是地址值）。
25. **車牌** → `pii_value`（v3 第 2 條），車辨紀錄行「08:02 北門 入 ABC-1234」→ `pii_value` inline。

### 金額

26. 學雜費各項、減免、就學貸款、應繳總額、未繳金額、課程售價、罰款、退款、通行證收費 → `other_amount`。
27. 影印儲值餘額、購物金餘額、校園卡「可用餘額／餘額／儲值金餘額」→ `balance_labeled`；校園卡只有卡名（「校園悠遊卡」）加大字金額 → `balance_unlabeled`（v3.3 第 6 條：帳戶名稱不算餘額標籤）。校園卡的大字金額不加 optional，因為版面上可以判斷那就是卡片餘額。
28. 校園卡交易明細的 +500／-85 → `other_amount`（交易金額）。
28a. 補習班學員卡右上角：「預付學費餘額」→ `balance_labeled`、「本期應繳」→ `other_amount`；只有「帳務」兩字加一個金額時，分不出是預付餘額還是應繳 → `balance_unlabeled` + `optional`（指引「拿不準是不是餘額的金額」規則）。這是本資料集唯一用到 optional 餘額的地方。

### 憑證類

29. **超商代收條碼的三段數字** → `password`（v3 第 4 條付款條碼）。
30. **接送密碼、接送碼（含只顯示 ••••）、圖書館預約取書櫃取書碼** → `password`（v3.3 第 4 條：拿到就能把人或物接走）。
31. **臨時密碼、2FA 備用碼** → `password`。

### 聯絡方式

32. **學校總機、出納組電話（含分機）** → `phone`：指引只排除 0800；組織市話仍是市話。只顯示「#231」或「分機 2231」的分機 → `phone`（v3.2 第 1 條）。
33. **單位共用信箱（registrar@、admissions@、library@、dorm@、counseling@、aid-office@、ithelp@ 等）** → `email` + `optional`：比照 v3.1 第 3 條的角色信箱，「等」包含這些單位角色名稱。學生的學校信箱（b11203045@example.org）是個人信箱 → `email`。
34. email 網域只用 example.com／example.org／example.net（不使用 fake.ts 的 mail.example.com 子網域，cli 檢查完全相符）。

### 表單與輸入框

35. **個資填寫頁**（家長聯絡資料、助學金申請、到職資料）上所有輸入框的值 → `input_value`，包括身分證、生日、到職日、本俸、下拉選單目前值（「母親 ▾」「男 ▾」）。頁面上的唯讀資訊（「學生：姓名（學號）」、系統配發員工編號）不是輸入欄位，依自己的類別標（v3.3 第 1 條最後一點）。
36. **單選按鈕**：選中的選項（「● 女」）→ `input_value`，未選的（「○ 男」）→ `text`。同意勾選框文字（☑ 我已閱讀…）→ `text`。字數計數（120/300）→ `text`。
37. **非個資頁上的查詢框**：裡面輸入的值依自己的類別標（出納查詢框裡的學號 → `account`，身分證 → `id_number`）；查詢詞不是個資時（CS2031、資訊中心）→ `text`。

### 句子、日誌與片段

38. 句子、日誌行、JSON 行、聊天泡泡、狀態句依 v3.3 第 7 條：整框標成句中最敏感的值，格式型優先（password > id_number > card > account > phone > email），沒有格式型才用 `pii_value`，並加 `inline`。換行後，**每一行各自判斷**：沒有值的那一行 → `text`；值被換行切開時，含有值的部分的行加 `fragment`。
39. 句子裡只有一般金額（「本月學費 NT$ 6,800 已收到」）→ `text`；`other_amount` 只給獨立的金額框。
40. 「最後修改 2026/12/03 由 陳怡君 修改」「紀錄者：…」「承辦 … / 組長 …」這類狀態句含員工姓名 → `pii_value` inline。
41. 截斷的值（「…」）與右緣半框都標 `fragment`；如果可見部分完全沒有值的字元（只剩 •、*、+、括號）就再加 `optional`（v3.3 第 8 條）。≤ 4 字元片段的 optional 由評測端判斷，生成器只標 fragment。
42. 通知卡片：來源名稱（校務系統、Lumina LMS）與時間（剛剛、5 分鐘前）→ `notification_meta` + `optional`（v3.2 第 8 條）；標題與內文 → `notification_text`，不論有沒有個資（v3.3 第 9 條）。整框都是通知內容，所以不加 inline。

### 其他

43. 證件效期（護照、居留證到期日）、學生證效期、通行證效期、到職日（檢視頁）→ `text`（v3.2 第 6 條）。
44. 外國電話（+84、+81 …）→ `phone`；外國地址 → `pii_value`。
45. 美國學生的 SSN 殘碼（•••-••-3580）→ `id_number`（v3 第 5、6 條）。
