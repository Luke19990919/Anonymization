# train-z14：家電維修與到府安裝派工（盲測撰寫者 z14）

## 進度

- [x] 建立目錄與 README
- [x] kit.ts（版面工具與領域假資料）
- [x] generate.ts + 版型 layouts-a/b/c/d（30 個）
- [x] cli.ts 自我檢查（30 版型時通過；seed 1–6 × 300 皆 0 個版面碰撞）
- [x] README：版型表與判斷記錄
- [x] 清理 import／型別小修後的最終自我檢查：2026-12-16 11:30 通過（exit 0；seed 1 × 300：20,722 框、5,476 敏感、每場景最多 241 框；seed 1–6 × 300 版面碰撞 0）

## 用法

```bash
# 從 repo 根目錄執行；只產生、檢查、印統計，不寫任何檔案；有錯 exit 1
node_modules/.bin/tsx datasets/synthetic/src/train-z14/cli.ts
```

```ts
import { generateTrainZ14 } from './train-z14/generate.js';
const scenes = generateTrainZ14(1, 300); // Scene[]，split: 'holdout'
```

## 領域

家電零售商服務中心與獨立維修／安裝承包商的**內部系統**（客服、派工員、到府技師、站長使用的畫面），不是消費者 App。
品牌、門市、承包商名稱都是虛構的（晴川、禾風、Norvik、Aurelo、森霖、安順冷氣工程行、北辰安裝隊…）。

## 檔案

| 檔案 | 內容 |
|---|---|
| `generate.ts` | `generateTrainZ14(seed, count)`；版型順序只由 seed 決定，場景亂數只由 (seed, 索引) 決定，所以小 count 是大 count 的前綴 |
| `kit.ts` | `Page`（包 SceneBuilder：右緣截斷→fragment、省略號截斷→fragment、左側捲出→fragment、重疊自動略過並記錄）、表格／標籤值／表單欄位工具、領域假資料 |
| `layouts-a.ts` … `layouts-d.ts` | 30 個版型 |
| `cli.ts` | 自我檢查 |

決定性：只用 `fake.ts` 的 `Rng`。場景 i 的種子是 `mix(seed, i)`（整數雜湊）；版型順序是用 `mix(seed, 0x5eed)` 洗牌後循環。
OCR 雜訊（`ocrNoise`）只套在「拍照／低品質截圖」性質的版型：任務卡 6%、檢測表 8%、紙本服務單 14%、發票 7%、鎖定畫面 4%、零件申領 6%。

## 版型（30 個）

| 版型 | 裝置 | 語言 | 內容 | 標註重點 | 個資填寫頁 |
|---|---|---|---|---|---|
| `z14_ticket_queue` | 桌面 | zh/en/mix | 客服工單佇列表格；35% 表頭捲出畫面、25% 水平捲動（左欄被切） | 客戶姓名／「陳先生」→pii_value；電話→phone；序號→account；工單號→text；未指派「—」→text | 否 |
| `z14_dispatch_board` | 桌面／橫向平板 | zh/en/mix | 技師 × 時段派工看板＋右側未派工清單 | 技師姓名→pii_value、員編→account（無標籤）；卡片裡的客戶稱呼→pii_value；區＋產品→text | 否 |
| `z14_tech_jobcard` | 手機 | zh/en/mix | 技師手機任務卡 | 姓名、電話、地址無標籤（只靠圖示）；地址換行→fragment；戶別→account；大門密碼句→password inline；健康備註→pii_value；車位→text | 否 |
| `z14_warranty_lookup` | 桌面 | zh/en/mix | 以序號查保固；登錄人資料；維修紀錄 | 搜尋框裡的序號→account；延長保固合約號→account；發票號→text；遮蔽後的姓名／電話仍敏感 | 否 |
| `z14_lockscreen` | 手機 | zh/en/mix | 鎖定畫面通知 | App 名／時間→notification_meta optional；標題／內文→notification_text；內文含確認碼→password inline、含電話→phone inline、含序號→account inline；兩行內文每行 fragment | 否 |
| `z14_new_ticket_form` | 桌面／平板 | zh/en/mix | 客服建立維修工單（客戶資料＋產品＋問題） | 所有已填欄位→input_value（含型號、序號、時段、問題描述）；空欄提示→placeholder；右側來電顯示是唯讀→phone | 是 |
| `z14_inspection_checklist` | 平板 | zh/en/mix | 到府檢測表（勾選＋量測值） | 電壓、電流、psi、°C、MΩ、時數→text；表頭客戶→pii_value；技師→pii_value＋員編→account | 否 |
| `z14_install_calendar` | 桌面 | zh/en/mix | 安裝組週行事曆 | 區塊內的客戶姓名→pii_value、偶爾電話→phone；區名→text | 否 |
| `z14_parts_requisition` | 桌面 | zh/en/mix | 零件申領單清單 | 料號、申領單號、工單→text；儲位「A-03-2」→text；單價→other_amount；申請人→pii_value、員編→account | 否 |
| `z14_van_stock` | 手機 | zh/en/mix | 技師車上庫存 | 車隊編號 VAN-07→text；車牌→pii_value；PDA 資產編號→text；IMEI→account | 否 |
| `z14_repair_quote` | 桌面／平板 | zh/en/mix | 維修報價單文件預覽 | 分店市話→phone；0800→text；服務信箱→email optional；分店地址→text；客戶地址→pii_value；所有金額→other_amount | 否 |
| `z14_invoice_receipt` | 手機 | zh 為主 | 收款完成後的電子發票證明聯 | 發票號→text；隨機碼→password；統編→text；手機條碼載具→account；卡號末四碼→card；授權碼→text | 否 |
| `z14_payment_collection` | 桌面／平板 | zh/en/mix | 技師收款日結 | 待繳回現金→other_amount；備用金餘額→balance_labeled；刷卡末四碼→card；「轉帳 末五碼 12345」→account inline | 否 |
| `z14_customer_profile` | 桌面 | zh/en/mix | 客戶清單＋右側抽屜 | 客戶編號（無標籤）→account；會員點數、購物金餘額→balance_labeled；電梯密碼句→password inline；家電序號→account | 否 |
| `z14_address_edit_modal` | 手機／平板／桌面 | zh/en/mix | 修改到府地址彈窗 | 所有輸入值（含停車資訊、到府須知）→input_value；背景工單資訊→text | 是 |
| `z14_maint_contracts` | 桌面 | zh/en/mix | 定期保養合約清單 | 合約號→account；年費→other_amount；預付餘額：表頭可見→balance_labeled、表頭捲出→balance_unlabeled；管委會／診所等組織客戶名→text | 否 |
| `z14_return_case` | 桌面 | zh/en/mix | 退換貨案件明細＋處理紀錄 | RMA、訂單、物流單號→text；退款金額→other_amount；退回原卡→card；紀錄句含員工名→pii_value inline、含電話→phone inline | 否 |
| `z14_return_form` | 桌面／平板 | zh/en/mix | 新增退貨申請 | 所有輸入值（含訂單編號、型號、取件日）→input_value | 是 |
| `z14_call_log` | 桌面 | zh/en/mix | 客服通話紀錄；35% 水平捲動 | 號碼→phone（0800 廠商專線→text）；分機 #250→phone；坐席→pii_value；左側切掉的號碼殘段→phone fragment | 否 |
| `z14_sms_templates` | 桌面 | zh 為主 | 簡訊範本編輯、預覽、發送紀錄 | 範本變數 {客戶姓名}→text；預覽每行依內容：含姓名→pii_value inline、含確認碼→password inline、含電話→phone inline；發送紀錄號碼→phone | 否 |
| `z14_staff_chat` | 手機 | zh/en/mix | 派工群組聊天 | 發話者姓名→pii_value；訊息句依 v3.3 §7：電話→phone、密碼→password、序號→account、地址／車牌／客戶稱呼→pii_value（皆 inline）；一般訊息→text | 否 |
| `z14_product_registration` | 手機 | zh/en/mix | 技師代客登錄保固 | 所有輸入值（含序號、生日、購買通路、安裝日）→input_value | 是 |
| `z14_tech_route` | 手機 | zh/en/mix | 技師當日路線 | 稱呼／姓名→pii_value；地址省略號截斷→pii_value fragment；距離 km→text | 否 |
| `z14_manager_dashboard` | 桌面 | zh/en/mix | 站長營運儀表板 | KPI 百分比、時數→text；營收、獎金→other_amount；技師→pii_value、員編→account；逾時清單「陳先生・板橋區」→pii_value | 否 |
| `z14_audit_log` | 桌面 | en 為主 | 稽核日誌（原始日誌行或表格） | 日誌行含 user=／ip=／客戶編號／MAC／員編→account inline；含 webhook secret→password inline；只有工單或系統訊息→text；表格欄：使用者、IP→account | 否 |
| `z14_job_completion` | 手機 | zh/en/mix | 完工回報 | 應收、工資、零件→other_amount；客戶確認碼（單格數字、整組、圓點）→password；空時提示→placeholder | 否 |
| `z14_tech_profile` | 桌面 | zh/en/mix | 技師人員檔案（檢視頁） | 分機→phone；公司信箱（個人具名）→email；到職日→text；證號、門禁卡號、薪轉帳戶、車機 ID、IMEI→account；底薪→other_amount；車隊編號、PDA 資產編號、統編→text；車牌→pii_value | 否 |
| `z14_ticket_timeline` | 桌面 | zh/en/mix | 工單詳情＋處理紀錄 | 合約號、戶別、序號→account；紀錄句依內容（派工給某人→pii_value inline、致電→phone inline、健康備註→pii_value inline、確認碼→password inline、報價句→text） | 否 |
| `z14_install_survey` | 平板 | zh/en/mix | 安裝前勘查 | 距離、管長、工時→text；加價→other_amount；預約編號 BK-→text；客戶稱呼、地址→pii_value | 否 |
| `z14_paper_worksheet` | 手機／平板 | zh 為主 | 拍照的紙本維修服務單（OCR 雜訊較多） | 「姓名：王小明」「電話：…」「序號：…」「技師：…」→各自 kind＋inline；地址換兩行→第一行 inline+fragment、第二行 fragment；「收費：NT$…」→other_amount（不加 inline） | 否 |

## 標註判斷記錄（指引沒寫清楚、或我做了選擇的地方）

原則：依 ANNOTATION-GUIDE v3.5，後面的版本優先；拿不準時寧可多遮。`optional` 只用在指引允許的三種情況：通知 meta（v3.2 §8）、組織角色信箱（v3.1 §3）、無法判斷的無標籤餘額（邊界規則；本集實際上沒有用到這一種）。

### 編號類

1. **家電機身序號（S/N）→ `account`**：v3.3 §3「發給特定裝置的識別碼（裝置序號 S/N）」。家電登錄後直接指向購買人。出現在搜尋框、表格、聊天句子都一樣。
2. **型號、料號、韌體版本 → `text`**（v3.3 §3、v3.5 §4）。
3. **工單號、報價單號、發票號碼、訂單編號、RMA 退貨單號、物流單號、預約編號（BK-）、零件申領單號 → `text`**：一次性的交易或文件（v3 §1、v3.5 §4）。
4. **保養合約號、延長保固合約號 → `account`**：v3.5 §4「長期服務合約」。客戶是組織（管委會、診所）時合約號仍是 `account`。
5. **客戶編號、會員號 → `account`**（v3 §1）。在客戶抽屜裡無標籤、只是一行灰字時也一樣。
6. **員工編號（技師、外包技師）→ `account`**（v3 §1、v3.3 §9 承攬司機類比）。
7. **技師證照證號、門禁卡號 → `account`**：發給特定個人的編號（v3.2 §3）。證照名稱（冷凍空調裝修 乙級）→ `text`。
8. **工單號「#55759」與分機「#250」形狀相近**：依欄位語意——「工單」欄→`text`，「分機」欄→`phone`（v3.2 §1）。
9. **倉庫儲位「A-03-2」→ `text`**：形狀像社區戶別，但它是設施位置（v3.4 §2 的精神：形狀相同時依欄位語意）。社區戶別「A棟12F-3」「B-7F-2」→ `account`（v3.4 §1）；車位「B2-117」→ `text`（v3.4 §2）。
10. **手機條碼載具（/ABC1D23）→ `account`**（v3 §1）。
11. **電子發票「隨機碼」（4 位數）→ `password`**：拿發票號碼＋隨機碼就能在平台查到這張發票的明細，屬 v3.4 §3「拿到就能看到資料的碼」。這是我的判斷，指引沒有直接列。
12. **刷卡授權碼、統一編號（買方、賣方、外包廠商）→ `text`**（v3.3 §9）。
13. **銀行轉帳「末五碼 12345」→ `account` + inline**：客戶銀行帳號的殘留碼（v3 §6），標籤和值同框。
14. **IP、MAC、IMEI、車機（Telematics）ID → `account`**；PDA 資產編號、車隊編號（VAN-07、SV-1234）→ `text`；車牌（含公司車）→ `pii_value`。

### 人名、地址與備註

15. **員工姓名（登入者、技師、派工員、坐席、聊天發話者）→ `pii_value`**：v3.3 §7 例子「員工的真名也是姓名」。
16. **「陳先生」「林太太」「Mr. Chen」這類稱呼＋姓 → `pii_value`**：在派工卡、路線、行事曆上它就是指向特定客戶的姓名。遮蔽過的「陳○明」也是 `pii_value`。
17. **只有行政區（板橋區、竹北市）→ `text`**：一個區有幾十萬人，指不到個人；只要含路段或門牌就是 `pii_value`。「陳先生・板橋區」這種同框組合依最敏感的 → `pii_value`（沒有標籤，不加 inline）。
18. **商家／分店地址 → `text`**；客戶住家（到府、取件、安裝地址）→ `pii_value`（v3.1 §2）。
19. **到府須知**：一般內容（有養狗、走後門、需搬家具）→ `text`；含**健康資訊**（中風復健、洗腎、術後、懷孕、失智）→ `pii_value`（特種個資）；含**大門／電梯密碼**→ `password` + inline（我把門禁密碼視為憑證，延伸 v3.3 §4／v3.4 §3「拿到就能進門」）。
20. **家電故障描述（不冷、漏水、E4 錯誤碼）→ `text`**：指引的「症狀」指人的健康資料，不是家電的故障現象。
21. **組織客戶名稱（○○管委會、○○診所、○○早餐店）→ `text`**：不是個人姓名。
22. **緊急聯絡人「張雅婷（配偶）」→ `pii_value`**（姓名＋關係同框，沒有標籤，不加 inline）。

### 電話與信箱

23. **分店市話（報價單抬頭、紙本服務單蓋章）→ `phone`**：指引只把 0800 免付費專線排除，沒有排除組織市話，所以依「寧可多遮」標 `phone`，不加 optional（optional 只能用在指引允許的地方）。0800 → `text`。
24. **坐席分機「#250」、「分機 318」、「ext. 2231」→ `phone`**（v3.2 §1）。
25. **技師公司信箱（具名 amy.chen@…）→ `email`**；`service@`、`noreply@` 等角色信箱 → `email` + optional（v3.1 §3）。

### 金額

26. 價格、工資、到府費、報價合計、稅額、營收、獎金、底薪、退款金額 → `other_amount`（薪資、退款見指引 §不遮、v3.3 §6）。
27. **待繳回現金 → `other_amount`**（v3.3 §6）；**技師備用金餘額 → `balance_labeled`**（企業／預付帳戶的「還能用多少」也是餘額，v3.3 §6）。
28. **會員點數、購物金餘額 → `balance_labeled`**。
29. **保養合約的「預付餘額」欄**：表頭看得到 → `balance_labeled`；表頭被捲出畫面 → `balance_unlabeled`（看不到標籤，但從版面可判斷是餘額）。同一表格的年費欄 → `other_amount`。
30. 「收費：NT$ 2,150」「本月領料 NT$ …」這類標籤＋一般金額同框 → `other_amount`，**不加 inline**（cli 限制 inline 只能用在敏感類別）。

### 句子、日誌、通知（v3.3 §7、v3.4 §4）

31. 聊天訊息、處理紀錄、日誌行、簡訊預覽行：整框標成句中最敏感的值並加 inline；格式型優先序 password > id_number > card > account > phone > email，沒有格式型時 `pii_value`（姓名、地址、車牌、健康資訊）。只含工單號、狀態、金額的句子 → `text`。
32. 日誌行「user=ops_liu28 … SEARCH phone=0912…」→ `account`（account 優先於 phone）；表格裡單獨一格「phone=0912…」→ `phone` + inline。
33. Webhook secret（whsec_…）→ `password`（v3.3 §9）。
34. **通知**：App 名與時間 → `notification_meta` + optional；標題、內文 → `notification_text`；內文夾帶確認碼 → `password` + inline（v3.4 §4）。我把 v3.4 §4 的「v3.3 §7 優先」**延伸到電話與序號**：通知內文含電話 → `phone` + inline、含序號 → `account` + inline。內文只有姓名（沒有格式型值）→ 照舊 `notification_text`。
35. **通知內文換行**：每一行一個框，都標 fragment；kind 依那一行自己的內容（含確認碼的那行 → password）。超過兩行時第二行以「…」結尾。
36. 簡訊範本裡的變數（{客戶姓名}、{技師}）→ `text`；預覽（已代入範例資料）每行依內容標。

### 表單與頁面類型

37. **個資填寫頁（isPiiForm）**：建立工單、修改到府地址、退貨申請、代客登錄保固。依 v3.3 §1／§2，所有已填輸入值都是 `input_value`，包括產品類別、型號、序號、訂單編號、希望時段、停車資訊、到府須知、生日與日期。下拉選單已選的值也算輸入值；「請選擇」「請輸入…」「例：…」→ `placeholder`。
38. 建立工單頁右側的**來電顯示面板是唯讀**，不是輸入欄 → `phone`。
39. **不是個資填寫頁**：到府檢測表、安裝前勘查、完工回報——它們記錄的是家電與作業資料（類比 v3.3 §1 的保養單）。頁面上唯讀的客戶姓名 → `pii_value`，確認碼 → `password`。
40. **拍照的紙本服務單**：視為文件（不是輸入頁）→ isPiiForm = false，值依各自類別，「標籤：值」同框加 inline。
41. **完工回報的確認碼輸入**：一格一個數字的 OTP 格，每格都是完整短值（v3.1 §1）→ `password`，不是 fragment；整組或圓點也是 `password`。
42. 空白格佔位「—」「-」「N/A」「未填」「未指派」「無」「未提供」→ `text`（v3.5 §2）。
43. 量測值（V、A、psi、°C、MΩ、kg/cm²、dB、運轉時數、km、m）→ `text`（v3.5 §3）。

### 片段

44. 欄寬不足以「…」截斷、被畫面右緣切掉、被水平捲動切掉左半、或換行拆成多行的值 → `fragment: true`，kind 照完整值（v3.1 §1、v3.5 §5）。≤ 4 字元的片段是否 optional 由評測端判斷，生成器只標 fragment。
45. 標籤或一般文字被截斷時也標 fragment（無害；kind 仍是 label／text）。

## 自我檢查內容（cli.ts）

每個框都有真值、沒有孤兒真值；框 id 唯一（場景內與跨場景）；框與圖示都在畫面內；框之間、框與圖示之間不重疊；
`sensitive` 與 kind 一致；inline 只用在敏感類別；optional 只用在 notification_meta／email／balance_unlabeled，且 notification_meta 一定 optional；
input_value 只出現在個資填寫頁、每個個資填寫頁至少一個 input_value；同 (seed, count) 輸出逐位元組相同；count=97 是 count=300 的前綴；
seed 2 與 seed 1 不同；每場景框數 ≤ 600；email 網域只有 example.com／.org／.net；像 email 的文字必須標 email（或 input_value／placeholder／inline）；
版面引擎沒有因碰撞而略過任何框；30 個版型都至少出現一次。
