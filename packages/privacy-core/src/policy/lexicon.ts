// 擁有者：AI 科學家（src/policy/）。
/**
 * 詞彙表：欄位標籤、餘額、一般金額、通知線索。
 * 比對前文字會先經過 normalize()（NFKC、轉小寫、去掉空白與冒號）。
 * 這裡只放規則詞彙，不含任何個人資料。
 */

export type PiiField = 'id' | 'phone' | 'email' | 'account' | 'card' | 'password' | 'name' | 'address' | 'birthday' | 'pii_other'
  // v8.1 Lx（PM 2026-12-16，指引 v3.6）：健康資料的三種標籤。類別、理由代碼都和 pii_other 相同（模型的 reason vocab 不變），只是值的條件不同（classify.ts plausibleValue）
  | 'health_finding' | 'health_narrative' | 'body_measure';

/** 個資欄位標籤：依序比對，先命中者勝（較長、較特定的詞放前面）。 */
export const PII_LABELS: ReadonlyArray<readonly [PiiField, readonly string[]]> = [
  ['password', ['安全碼', 'cvc', 'cvv', 'securitycode', '交易密碼', '網銀密碼', '確認密碼', '新密碼', '舊密碼', '登入密碼', '密碼', '簡訊驗證碼', 'otp', '動態密碼', '驗證碼', 'password', 'passcode', 'pin碼', 'pin', '簡訊碼', 'smscode', 'verificationcode', 'onetimecode', 'authcode', '2facode', '備用碼', '備用驗證碼', '復原碼', 'backupcode', 'backupcodes', 'recoverycode', 'recoverycodes', '付款碼', 'paymentcode', 'paycode', 'one-timecode', 'one-timepasscode', 'wifipw', 'wifi密碼', 'wifipassword', 'pw']],
  ['id', ['身分證字號', '身份證字號', '身分證號', '身份證號', '身分證', '身份證', '統一證號', '居留證號', '居留證', '證號', 'nationalid', 'idno', 'idnumber', 'id號碼', '護照號碼', '護照', 'passportno', 'passportnumber', 'passport', 'ssn/itin', 'ssn', 'itin', 'socialsecurity', 'taxpayerid', '旅行證件號碼', '旅行證件', 'traveldocumentnumber', 'traveldocumentno.', 'traveldocumentno', 'traveldocument']],
  ['card', ['信用卡號', '金融卡號', '卡號', '卡片號碼', 'cardnumber', 'cardno']],
  ['account', ['保單號碼', '保單號', '用戶編號', '客戶編號', '會員編號', '電號', '水號', 'policyno', 'policynumber', 'customerno', 'customernumber', 'memberid', '存款帳號', '轉入帳號', '轉出帳號', '銀行帳號', '證券帳號', '交割帳號', '帳戶號碼', '帳號', '使用者代號', '使用者名稱', '用戶代號', '用戶名稱', '會員帳號', '登入帳號', '網銀代號', '學號', '員工編號', '員工代號', '工號', '病歷號碼', '病歷號', '戶號', '常客號碼', '常客號', '會員號', '會員卡號', '手機條碼', '載具條碼', 'carriercode', '常客會員', '常客', 'frequentflyer', 'uid', '使用者id', '用戶id', '會員卡', 'membercard', 'buyeraccount', 'buyerid', 'sellerid', 'frequentflyerno', 'studentid', 'employeeid', 'staffid', 'staffno', 'staffno.', 'staffnumber', 'employeeno', 'employeeno.', 'employeenumber', 'empno', 'empno.', 'empid', 'mrn', 'customerid', 'accountnumber', 'accountno', 'acctno', 'acct', 'userid', 'username', 'loginid',
    // ADR-014 補充 B（R0b）：可識別個人的編號標籤。「policy」只以保單號碼欄位出現（policyno／policynumber／policy#），單字 policy 不觸發
    'membershipnumber', 'membershipno.', 'membershipno', 'membernumber', 'memberno.', 'memberno', 'member#', 'loyaltyprogramnumber', 'loyaltyprogramno.', 'loyaltyprogramno', 'loyaltynumber', 'loyaltyno', 'householdregistrationno.', 'householdregistrationno', 'householdnumber', 'householdno', 'studentnumber', 'studentno.', 'studentno', 'enrollmentid', '學籍編號', 'badgeid', 'securitiesaccount', '客編', '職員編號', 'patientid', 'patientno', 'patientnumber', 'householdid', '通訊軟體id', 'messengerid', 'chatid', 'medicalrecordnumber', 'medicalrecordno.', 'medicalrecordno', 'policy#', 'telegramhandle', 'lineid', 'personalwebsite', '個人頁面', '個人網站']],
  ['phone', ['行動電話', '手機號碼', '手機', '聯絡電話', '市話', '電話號碼', '電話', 'mobile', 'phone', 'tel', 'cellphone']],
  ['email', ['電子郵件', '電子信箱', '郵件地址', 'email', 'e-mail', '信箱']],
  ['birthday', ['出生年月日', '出生日期', '生日', 'dateofbirth', 'birthday', 'birthdate', 'dob']],
  ['address', ['戶籍地址', '通訊地址', '居住地址', '收件地址', '寄送地址', '帳單地址', '住址', '地址', 'address']],
  ['name', ['中文姓名', '英文姓名', '持卡人姓名', '持卡人', '名字', '姓氏', '付款人', '收款人', '受款人', '轉帳給', '寄件人', '寄件者', '收件者', '發信人', '收件人', '戶名', '姓名', '聯絡人', '受益人', '要保人', '被保險人', 'fullname', 'nameoncard', 'cardholder', 'payee', 'recipient', 'sender', 'attendee', 'accountholder', 'firstname', 'lastname', 'surname', 'givenname', 'givennames', 'name']],
  ['pii_other', ['配偶', '緊急聯絡', '健保卡號', '車牌號碼', '車牌', '車號', 'licenseplate', 'plateno', '主診斷', '次診斷', '診斷名稱', '病名', '傷病名稱', '症狀', '傷病經過', '事故經過', '病因', 'diagnosis', 'symptoms']],
];

/**
 * 第五輪（指引 v3.2）：只在「標籤旁」或「同一欄的欄頭」才算數的短值標籤。值本身太短（#537、6918、0953），單看形狀不能判斷。
 * X 分機欄、L 付款方式欄（完整末四碼）。由 classify.ts 第 3f 步使用。
 */
/**
 * v8.1 Lx（PM 2026-12-16 核准；tune 網頁 OCR 的「標籤可讀卻漏遮」）：只在既有的詞表（含第七輪）都沒命中時才看（classify.ts piiFieldOf），
 * 所以不改變任何既有標籤的類別。每組的指引依據：
 * - address：Street、Deliver to（個人的收件／住家地址，v3.1 第 2 條）
 * - name：Renter、Cashier、Traveler（人名；員工的真名也是姓名，v3.3 第 7 條）
 * - health_finding：健檢的異常項目、異常說明（v3 第 3 條：診斷、症狀）。值是佔位符號、或同頁有打卡／出勤／上班／下班／遲到時不適用
 * - health_narrative：事件經過（v3 第 3 條：傷病經過；事故經過已在 pii_other）。只遮像句子的值，旁邊的短標籤不算值
 * - body_measure：體脂率、內臟脂肪、基礎代謝（指引 v3.6：人的身體數值是健康資料）。值要有數字
 */
export const V81_PII_LABELS: ReadonlyArray<readonly [PiiField, readonly string[]]> = [
  ['address', ['street', 'deliverto']],
  ['name', ['renter', 'cashier', 'traveler']],
  ['health_finding', ['異常項目', '異常說明']],
  ['health_narrative', ['事件經過']],
  ['body_measure', ['體脂率', '內臟脂肪', '基礎代謝']],
];
/** v8.1 Lx：員工編號的寫法（Emp. no.）和被截斷的「員工編…」（account，v3 第 1 條）。 */
export const V81_STAFF_ID_LABELS = ['emp.no', '員工編'];
/** v8.1 Lx：今日剩餘轉帳額度的英文（Today's transfer remaining；指引邊界規則：還能用多少 → 餘額）。 */
export const V81_BALANCE_LABELS = ['transferremaining'];
/** v8.1 Lx：出勤頁的線索（異常項目／異常說明在出勤頁指的是打卡異常，不是健康資料）。 */
export const ATTENDANCE_CUE_RE = /打卡|出勤|上班|下班|遲到/;
/** v8.1 Lp（PM 12-16 22:2x：R-d 性質測試的「通行碼 065643」，門禁或寄物的通行碼是發給個人的密碼）→ password。 */
export const V81_PASSCODE_LABELS = ['通行碼', '門禁密碼', '門禁碼'];
/** v8.1 R-c：電話標籤（聯絡方式的值多半是電話；email、LINE ID 由各自的規則判斷）。 */
export const V81_PHONE_LABELS = ['聯絡方式', '連絡方式', '聯繫方式'];

export const EXT_LABELS = ['分機號碼', '分機', 'ext', 'extension', 'extno'];
export const CARD_TAIL_LABELS = ['付款方式', '支付方式', '付款卡', '扣款卡', '公司卡', '卡片', '卡別', '末四碼', '末4碼', '信用卡',
  // v8.1（前端 2026-12-16 回報：「後四碼 5678」不遮）
  '後四碼', '後4碼', '卡號後四碼', '卡號後4碼', '卡號末四碼', '卡號末4碼', '卡末四碼', '後四位', '末四位', '尾號', '尾碼', '卡號尾數', '卡號尾碼', '卡號結尾', '結尾', 'last4digits', 'lastfourdigits', 'endingin', 'ending', 'paymentmethod', 'paidwith', 'paymentcard', 'payment', 'card', 'cardused', 'corporatecard', 'companycard', 'last4', 'lastfour', 'cardending'];
/**
 * 第五輪 N（指引 v3.2 第 3 條）：發給特定個人的編號 → account。只收「編號／號碼」型的標籤（停車證號、Permit no.），
 * 不收單獨的「停車證」「門禁」，避免申請頁標題（「車位／停車證申請」）把旁邊的按鈕或日期當成值。
 */
export const PERSON_ISSUED_LABELS = [
  '停車證號碼', '停車證號', '車證號碼', '門禁卡號', '門禁卡卡號', '識別證號', '員工證號', '餐卡號', '餐卡卡號', '工作許可文號', '工作許可號碼', '許可文號', '居留許可文號',
  'permitno', 'permitnumber', 'permit#', 'parkingpermitno', 'accesscardno', 'accesscardnumber', 'badgeno', 'badgenumber', 'badge#', 'mealcardno', 'mealcardnumber', 'nhicardno', 'nhicardnumber', 'workpermitno', 'workpermitnumber',
];

/**
 * 第六輪 I（指引 v3.3 第 3、9 條）：裝置識別碼（IMEI／ICCID／S/N／車機 ID）、司機與外包人員代號、員編 → account。
 * 只放「欄位名稱本身就說明是識別碼」的詞；交易序號、發票號、資產標籤、型號不在這裡（指引：text）。
 */
export const V33_PERSON_LABELS = [
  '員編', '司機編號', '司機代號', '司機id', '外包人員編號', '承攬人編號', '承攬人代號', '車機序號', '車機編號', '車機id', '裝置序號', '設備序號', '機身序號', '裝置識別碼',
  'driverid', 'driverno', 'drivercode', 'contractorid', 'courierid', 'riderid', 'telematicsid', 'imei', 'iccid', 'meid', 'deviceid', 'deviceserial', 'devicesn', 'serialno', 'serialnumber', 's/n', 'emp.id',
];

/**
 * 第六輪 G：欄頭是「人」的欄位（使用者、操作者、對象）。只當欄頭用（classify.ts 3g），不當鍵值標籤：
 * strong 欄頭下接受任何帳號名稱（userToken loose）；weak 欄頭（對象、Target、Badge…可能是物件名稱）只接受明確的帳號形狀或人員代號形狀。
 */
export const USER_COLUMN_HEADERS_STRONG = [
  '使用者', '操作者', '操作人員', '執行者', '登入者', '建立者', '經辦人', '承辦人', '處理人員', '異動者', '修改者', '申請人', '使用者帳號', '帳號名稱', '登入帳號',
  'actor', 'user', 'operator', 'performedby', 'initiator', 'requester', 'requestedby', 'assignee', 'loginuser', 'signedinuser', 'changedby', 'modifiedby', 'createdby', 'updatedby', 'approvedby',
];
export const USER_COLUMN_HEADERS_WEAK = ['對象', '目標', '被操作者', '受影響使用者', 'target', 'subject', 'affecteduser', 'badge', '識別證', '識別', 'accesscard', '門禁卡'];
/** 第七輪 Vb：訪客證、識別證欄（值是 V-005 這種 1–3 字母＋3 碼的代號）。 */
export const BADGE_COLUMN_HEADERS = ['訪客證', '訪客證號', '臨時證', '識別證', 'badge', 'badgeno', 'visitorbadge', 'visitorpass', 'pass#'];

/** 第六輪 K：卡片背面的安全碼的通用說法（從「安全碼」類別出發，ADR-014 §11 的限制）→ password。 */
export const CARD_BACK_CODE_LABELS = [
  // v8.1（PM 2026-12-16）：沒有「背面」的末三碼、後三碼也當成安全碼類（遮的方向；身分證、手機的後三碼本來也是個資的一部分）
  '末三碼', '後三碼', '末3碼', '後3碼', 'last3digits', 'lastthreedigits',
  '背面末三碼', '背面後三碼', '背面三碼', '背面三位數', '背面末3碼', '背面後3碼', '卡背末三碼', '卡背三碼', '卡片背面末三碼', '卡片背面三碼', '卡片背面後三碼', '卡片檢查碼', '卡片驗證碼', '信用卡驗證碼', '信用卡檢查碼',
  'cvv2', 'cvc2', 'csc', 'cardsecuritycode', 'cardverificationcode', 'cardverificationvalue', '3-digitcode', '3digitcode', 'threedigitcode',
];

/**
 * 第七輪 R（指引 v3.4 第 1 條）：社區住戶的棟樓戶別標籤。值只接受戶別的形狀（text.ts unitShape），所以「住戶公告」這類詞也可以放。
 * 中文用子字串比對；英文詞只在整框就是這個詞時才算（Unit price、Units sold 不算），見 UNIT_LABELS_EN_EXACT。
 * 「戶號」也可能是水電的用戶號碼（v3.4：仍是 account），值另外接受一般的帳號號碼（classify.ts 3i）。
 */
export const UNIT_LABELS = ['戶號', '戶別', '住戶', '棟別樓層', '棟別', '樓層戶別', '棟樓', '收件戶', '拜訪戶', '受訪戶', '未讀住戶', '已讀住戶', '申請戶', '報修戶', '門牌號碼', '門牌'];
export const UNIT_LABELS_EN_EXACT = ['unit', 'unitno', 'unitno.', 'unitnumber', 'unit#', 'apt', 'apt.', 'aptno', 'aptno.', 'apartment', 'flat', 'flatno', 'household', 'residence', 'resident', 'residentunit', 'visitingunit', 'recipientunit'];

/**
 * 第七輪 Y（指引 v3.4 第 3 條，延伸 v3.3 第 4 條）：取件碼家族 → password。值要像碼（text.ts pickupCodeValue），不接受旁邊的欄頭或狀態詞。
 * 需要本人證明才能領的包裹編號、取貨編號（「取貨編號」「包裹編號」）是 text，不在這裡。
 */
export const PICKUP_CODE_LABELS = ['學童接送碼', '接送碼', '取書碼', '取書密碼', '取件碼', '取件密碼', '簽收碼', '取貨碼', '提貨碼', '取餐碼', 'pickupcode', 'pickuppin', 'collectioncode', 'collectionpin', 'releasecode', 'lockercode'];

/** 第七輪 S：學籍與考試的編號（指引 v3 第 5 條「可識別個人的編號」）→ account。「准考證號」原本就因「證號」算證號，不受影響。 */
export const SCHOOL_ID_LABELS = ['考生編號', '考生號碼', '應試號碼', '應考證號', '准考證號碼', '准考證號', '准考證', '學生證號碼', '學生證號', '學生證卡號', 'examineeno', 'examineeid', 'examno', 'candidateno', 'candidatenumber', 'candidateid', 'admissionticketno', 'studentno', 'studentnumber'];

/**
 * 第七輪 Ac（第六輪已知缺口第 1 項）：英文欄頭「Account」「Login」。只在整框就是這個詞時才算（Account balance、Account type、
 * My account、Login history 都不算），值要像帳號（有數字，或帳號的分隔符號），見 classify.ts acValue。
 */
export const ACCOUNT_HEADER_EXACT = ['account', 'accountname', 'accountid', 'login', 'loginname', 'logon', 'logonname'];
/** 第七輪 S：員工、工作人員的編號欄（指引 v3.3 第 9 條：員編 → account）。值要含數字。 */
export const STAFF_ID_LABELS = ['staff#', 'staffno', 'staffnumber', 'staffcode', 'employee#', 'employeeno', 'employeenumber', '員工代號', '人員編號', '職員代號'];
/** 第七輪 Cu：只寫「卡片」的欄頭（門禁卡、感應卡的識別碼）。整框就是這個詞才算。 */
export const CARD_UID_HEADER_EXACT = ['card', 'cardid', 'carduid', 'uid', 'nfcuid', 'rfid', 'tag', 'tagid', '卡片', '感應卡', '門禁卡', '磁卡', '卡片uid'];
/** 第七輪 Wc：帳號名稱欄（整欄都被 OCR 讀錯時仍可 fail-closed 的欄頭）。 */
export const ACCOUNT_NAME_HEADERS = ['使用者名稱', '用戶名稱', '帳號名稱', '使用者帳號', '登入帳號', '登入名稱', '會員帳號', '帳號', 'username', 'userid', 'loginid', 'loginname', 'accountname', 'account', 'login', 'logon'];
/**
 * 第八輪 Vn（指引 v3.5 第 1 條）：車輛識別碼（VIN）、車身／車架號碼、引擎號碼 → account。值要像 VIN 或它的後段（classify.ts vinValue）。
 * 英文的 vin 用詞邊界比對（Vinyl、Davin 不算）；標籤詞要佔框的大部分（同第七輪的 short）。
 */
export const VIN_LABELS = ['車輛識別碼', '車輛識別號碼', '車身號碼', '車架號碼', '車身號', '車架號', '車身碼', '引擎號碼', '引擎號', '底盤號碼', 'vin', 'vinno', 'vin#', 'vinnumber', 'vehicleidentificationnumber', 'engineno', 'enginenumber', 'engine#', 'chassisno', 'chassisnumber', 'frameno', 'framenumber'];
/** 第八輪 Mb：只寫「會員」「Member」的標籤或欄頭（z11 類的會員編號）。整框就是這個詞才算（會員中心、加入會員、會員價都不算）；值要像會員編號。 */
export const MEMBER_BARE_EXACT = ['會員', '主會員', 'member', 'hostmember', 'mainmember'];

/** 第七輪 Pc（指引 v3.4 第 6 條）：行動支付、QR 付款碼 → password；帳單條碼的銷帳／繳款編號 → account。值要含數字。 */
export const PAYMENT_CODE_LABELS = ['行動支付條碼', '支付條碼', '付款條碼', '付款碼', '支付碼', '付款qr碼', 'qr付款碼', 'paymentcode', 'paycode', 'paymentbarcode', 'payqr'];
export const BILL_CODE_LABELS = ['銷帳編號', '銷帳號碼', '繳款編號', '繳費編號', '繳款帳號'];

/** 第六輪 T：HS 稅則號的欄位名稱（指引 v3.3 第 9 條：HS code → text）。只在標籤或欄頭明說時不遮。 */
export const HS_CODE_LABELS = ['hscode', 'hs', 'hs編碼', 'hs碼', '稅則', '稅則號別', '稅則號列', '稅則號碼', '貨品分類號列', '商品分類號列', '貨品分類', 'tariffcode', 'tariff', 'tariffno', 'harmonizedcode', 'ccccode', 'ccc碼', 'ccc號列'];

/** 個資填寫頁上常見的「非個資」輸入欄位標籤；頁面被判為填寫頁時其值也要預遮。 */
export const GENERIC_FORM_LABELS = [
  '職業', '職稱', '公司名稱', '服務單位', '年收入', '收入', '學歷', '婚姻', '婚姻狀況', '國籍', '性別', '血型', '推薦人',
  '推薦碼', '投資經驗', '資金來源', '用途', '開戶目的', '教育程度', '產業', '行業', '郵遞區號', '區域', '縣市',
  'reason', '原因', '事由', '申請原因', 'captcha', '驗證', '國家', '地區', 'country', 'region', '抵達', 'arrival', 'request', 'requests', '需求', '備註', 'note', 'notes', 'remark', 'remarks', 'expiry', 'expiration', '有效期限', '有效月年', 'relationship', '關係', '稱謂', 'purpose', 'title', '職務', 'department', '部門', 'occupation', 'jobtitle', 'company', 'employer', 'income', 'annualincome', 'education', 'nationality', 'gender', 'maritalstatus', 'zip', 'postalcode', 'city',
];

/**
 * v1 A 項（PM 12-18：做法 (i)，formLabel 和 isFieldLabel 用同一份清單）：表單上常見、但原本不在任何標籤表裡的一般欄位標籤。
 * 只收通用的欄位說法，不收特定產品名、內部代碼。整框（去掉冒號、星號、選填）要等於清單裡的詞才算（v1FormLabel），不做子字串比對
 * （「Tidewren Bank」「安心守護 A 方案」「Guest details」不算）。12-18 依訓練集逐標籤精準度拿掉非敏感值多於敏感值的詞
 * （日期、金額、方案、Plan、Amount、會員等級、到職日、語言、Bank、Message、Details…；表見 v1-batch 報告）。值只在個資填寫頁（detectPiiForm 或 A2）才遮，而且延到 explain 最後才套（只加遮）。
 */
export const V1_FORM_FIELD_LABELS = [
  '生理性別', '等級', '客戶等級', '會員級別', '銀行代碼', '銀行代號', '金融機構代號', '銀行名稱', '分行',
  '申請金額', '借款金額', '貸款金額', '保險金額', '投保金額', '保額', '期數', '還款期數', '申請期數', '貸款期間', '申請期間', '使用期間', '租期',
  '學校', '原就讀學校', '前一學校', '畢業學校', '年級', '就讀年級', '申請年級', '科系', '學位', '車型', '廠牌', '車輛型號', '車款', '型號', '顏色', '車色', '車身顏色',
  '數量', '份數', '張數', '人數', '尺寸', '詳細說明', '補充說明', '問題描述', '問題類型', '詢問項目', '主旨', '訊息內容', '留言', '給店家的話', '申請目的',
  '入住時間', '退房時間', '入住日期', '退房日期', '預約日期', '預約時間', '時段', '有效日期', '生效日',
  '訂單號碼', '相關訂單', '註記', '標籤', '證件種類', '證件類別', '證件類型', '發證地點', '發證日期', '發證機關',
  '專長', '擅長領域', '技能', '自我介紹', '個人簡介', '自傳', '關於我', '簡介', '職位', '任職公司', '期望薪資', '預計到職日', '最快到職日', '可到職日', '期望月薪', '希望待遇',
  '座位偏好', '選位偏好', '座位喜好', '餐點', '保險方案', '投保方案',
  '領取方式', '寄送方式', '取件方式', '配送方式', '折扣碼', '優惠碼', '國別', '衣服尺寸', 't恤尺寸',
  'sex', 'tier', 'level', 'membershiptier', 'grade', 'gradelevel', 'bankcode', 'routingnumber', 'branch',
  'loanamount', 'amountrequested', 'coverageamount', 'benefitamount', 'suminsured', 'term', 'loanterm', 'repaymentterm', 'duration',
  'school', 'highschool', 'previousschool', 'lastschoolattended', 'degree', 'major', 'vehiclemodel', 'vehicletype', 'makemodel', 'model', 'color', 'colour',
  'quantity', 'qty', 'copies', 'numberofcopies', 'size', 'description', 'subject', 'topic', 'additionalinformation',
  'checkindate', 'tshirtsize', 'date', 'startdate', 'availablefrom', 'earlieststartdate', 'validuntil', 'expirydate', 'issuedate', 'dateofissue',
  'placeofissue', 'issuedby', 'issuingauthority', 'ordernumber', 'relatedorder', 'tags', 'labels', 'segment', 'segments',
  'idtype', 'documenttype', 'identitydocument', 'areasofexpertise', 'aboutme', 'bio', 'shortbio', 'coverletter',
  'position', 'role', 'jobcategory', 'employer', 'expectedsalary', 'salaryexpectation', 'preferredlanguage',
  'seatpreference', 'preferredseat', 'meal', 'dietary', 'coverageplan', 'policytype', 'deliverymethod', 'deliveryinstructions',
  'promocode', 'discountcode', 'coupon', 'citizenship', 'bloodtype', 'bloodgroup', 'relationtoapplicant', 'profession',
];
/** v1 A2：編輯型表單的按鈕（編輯個人資料、地址簿、後台客戶編輯）。只看短框（緊湊 ≤ 12 字）。 */
export const FORM_EDIT_CUES = ['取消', '儲存', '儲存變更', '更新資料', '編輯', '確認修改', 'cancel', 'save', 'savechanges', 'edit'];
/** v1 A2：通知、訂閱設定的列（「Email 通知」「簡訊提醒」）不算個資欄位。 */
export const FA_SETTING_TERMS = ['通知', '提醒', '訂閱', '推播', '電子報', 'notification', 'notifications', 'notify', 'alert', 'alerts', 'newsletter', 'subscribe', 'subscription', 'reminder', 'reminders'];

/** 頁面是個資填寫頁的線索（按鈕、提示）。 */
export const FORM_CUES = [
  '請輸入', '請填寫', '必填', '送出', '下一步', '確認送出', '提交', '註冊', '資料填寫', '請選擇', '確認訂房', '完成預訂', '立即付款', '確認付款',
  'submit', 'next', 'register', 'signup', 'required', 'enteryour', 'continue', 'book', 'confirmbooking', 'guestdetails', 'passengerdetails', 'billingdetails', 'contactdetails', 'yourdetails', '旅客資料', '聯絡資料', '訂購人資料', '收件人資料', '申請人資料', 'booknow', 'completebooking', 'paynow', 'confirmandpay',
];

export const PLACEHOLDER_CUES = ['請輸入', '請填寫', '請選擇', '例：', '例:', '例如', 'e.g.', 'enter', 'select', 'choose', 'yyyy', 'mm/dd'];

/**
 * 「強」一般金額標籤：即使字面上含有餘額類詞彙也算一般金額（例如「基金淨值」是單位價格）。
 */
/**
 * ADR-006：「可用額度」視同餘額（目前還能使用多少錢）。比對優先於 STRONG_OTHER_AMOUNT_LABELS，
 * 因為「可用信用額度」包含「信用額度」（總額度仍是一般金額）。
 */
export const AVAILABLE_CREDIT_LABELS = [
  '可用額度', '剩餘額度', '可動用額度', '可用信用額度', '可用信用', '尚可使用額度', '可使用額度', '可刷額度', '剩餘可用額度', '剩餘轉帳額度', '可借額度', '可動用',
  'availablecredit', 'creditavailable', 'remainingcredit', 'availablelimit', 'remaininglimit', 'opentobuy', 'availabletospend',
];
export const STRONG_OTHER_AMOUNT_LABELS = ['單位淨值', '基金淨值', '參考淨值', '淨值日期', 'nav', '市價', '信用額度', '總額度', 'creditlimit', 'creditline'];

/** 餘額類標籤：使用者自己的餘額、持有、資產、額度。 */
export const BALANCE_LABELS = [
  '餘額', '結餘', '可用額度', '剩餘額度', '可用信用', '額度', '可用', '可折抵', '只剩', '剩下', '還剩', '紅利點數', '點數', '積分', '購物金', '儲值餘額', '庫存市值', '市值', '現值', '參考現值', '總資產', '資產總值', '資產',
  '淨值', '帳戶總值', '存款', '活存', '定存', '本金', '交割款', '可交割', '交割帳戶', '可用資金', '可動用', '購買力', '持有', '庫存', '投資現值', '可提領', '可出金', '儲值金', '錢包', '帳戶總覽',
  'balance', 'available', 'avbl', 'avail', 'availablecredit', 'points', 'pts', 'rewards', 'totalassets', 'assets', 'networth', 'netasset', 'marketvalue', 'portfoliovalue',
  'holdingsvalue', 'buyingpower', 'storecredit', 'surrendervalue', 'cashvalue', 'policyvalue', 'accountvalue', 'accumulated', 'worth', '累積', '專戶', '價值', '約當', '折合', 'settledcash', 'availablecash', 'cashbalance', '帳戶價值', '保單價值', '解約金', '現金價值', 'settlement', 'withdrawable', 'equity', 'accountvalue', 'totalvalue',
  // ADR-014 規則修正（調參集 7301／7401）
  '可借款金額', '可借金額', '待抵金額', '溢繳', '乘車金', '點將於', 'netliquidation', 'netliq', 'estimatedbalance', 'limitremaining', 'dailylimitremaining',
];

/** 一般金額標籤：價格、費用、交易金額……，保持可讀。 */
export const OTHER_AMOUNT_LABELS = [
  '委託價', '成交價', '現價', '參考價', '開盤', '最高', '最低', '收盤', '昨收', '漲跌', '漲幅', '跌幅', '均價', '成本', '價格', '售價', '定價', '原價',
  '特價', '優惠價', '單價', '價', '手續費', '交易稅', '證交稅', '稅金', '稅', '運費', '折扣', '折抵', '優惠', '小計', '合計', '總計', '總額', '應付',
  '實付', '付款金額', '金額', '支出', '存入', '提款', '轉帳金額', '交易金額', '消費', '刷卡', '保費', '費用', '月費', '年費', '費', '租金', '應繳', '帳單',
  '未實現損益', '已實現損益', '損益', '未實現', '報酬', 'p/l', 'p&l', 'pnl', 'profit', 'loss', 'gain', 'unrealized', 'realized', 'return', '最低應繳', '本期', '薪資', '薪水', '實領', '應發', '獎金', '扣款', '退款', '回饋', '每股', '每單位', '起',
  'price', 'last', 'open', 'high', 'low', 'close', 'change', 'bid', 'ask', 'fee', 'fees', 'commission', 'tax', 'shipping', 'discount', 'subtotal',
  'total', 'amount', 'payment', 'buy', 'sell', 'spot', 'rate', 'exchangerate', 'insurance', 'suminsured', 'coverage', 'welfare', 'overtime', 'tax', 'debit', 'credit', 'withdrawal', 'chg', 'chg%', 'turnover', 'taiex', 'index', 'gross', 'net pay', 'netpay', 'deduction', 'allowance', 'bonus', 'wage', 'hourly', 'interest', 'principal', 'loan', '買入', '賣出', '匯率', '即期', '現金買入', '現金賣出', '保額', '保險金額', '身故', '理賠', '福利金', '加班', '指數', '加權', '成交值', '成交金額', '利息', '貸款', '本息', '扣除', '津貼', '加給', '代扣', '勞保', '健保', '所得稅', '自付', 'paid', 'due', 'premium', 'cost', 'avgcost', 'limitprice', 'charge', 'refund', 'rent', 'salary', 'per',
];

/** 帳戶卡片線索：附近出現這些詞時，無標籤金額傾向是餘額。 */
export const ACCOUNT_CONTEXT_CUES = [
  '帳戶', '帳號', '活存', '活儲', '存款', '定存', '台幣', '臺幣', '外幣', '證券戶', '數位帳戶', '薪轉', '我的資產', '資產總覽', '總覽', '錢包', '儲值',
  '交割', '庫存', '投資組合', '我的帳戶', '持有', '戶名',
  'account', 'savings', 'checking', 'wallet', 'portfolio', 'myassets', 'overview', 'holdings', 'deposit', 'deposits', 'wealth', 'mywealth', 'investments', 'savingsaccount', 'timedeposit',
];

/** 價格情境線索：附近出現這些詞時，無標籤金額傾向是一般金額。 */
export const PRICE_CONTEXT_CUES = [
  '加入購物車', '購物車', '立即購買', '購買', '結帳', '下單', '買進', '賣出', '委託', '特價', '原價', '優惠', '折', '免運', '運費', '/月', '/年', '/股', '每月',
  '每股', '起', '方案', '商品', '訂單', '數量', '庫存剩', '報價', '行情', '漲跌', '成交', '月繳', '年繳', '保障', '房型', '每晚', '/晚', '票價',
  '/hour', 'perhour', '/month', 'permonth', 'perperson', 'bill', 'bills', 'debits', 'upcoming', 'due', '帳單', '待扣', '預約扣款', 'installment', '每人', '每期', '分期', '利率', '時薪', '月薪', '年薪', '二手', '可以嗎', '划算', 'addtocart', 'buy', 'sell', 'checkout', 'order', 'sale', 'plan', 'permonth', '/mo', '/night', 'pernight', 'quote', 'qty', 'quantity', 'item',
];

/** 數字旁出現這些標籤時，長數字不是帳號（訂單編號等），不遮。 */
export const NON_SENSITIVE_NUMBER_LABELS = [
  '訂位代號', '訂房代號', '預約代號', '訂單編號', '訂單號碼', '訂單', '發票號碼', '發票', '交易序號', '序號', '單號', '編號', '追蹤碼', '物流', '貨運', '案件編號', '受理編號', '流水號',
  '股票代號', '代號', '代碼', '商品代碼', '合約編號', '統一編號', '統編',
  'order', 'invoice', 'tracking', 'ref', 'reference', 'booking', 'confirmation', 'transactionid', 'txid', 'ticket', 'case', 'caseno', 'sku', 'symbol', 'ticker', 'employeeid', '員工編號', '工號', '客服', 'hotline', '專線', '免付費',
];

/** 通知卡片：時間線索（正規表示式，對 normalize 後的小寫文字）。 */
export const NOTIF_TIME_RE = /^(現在|剛剛|now|justnow|\d{1,2}(分鐘|分|min|mins|m|小時|h|hr)(前|ago)?|(上午|下午|am|pm)?\d{1,2}:\d{2}(am|pm)?|昨天|yesterday)$/;

/** 通知卡片：常見 App 名稱（泛用名稱；不含任何個人資料）。 */
export const NOTIF_APP_NAMES = [
  '訊息', '郵件', '信件', '行事曆', '提醒事項', '聊天', 'messages', 'message', 'mail', 'email', 'calendar', 'chat', 'reminders', 'slack', 'teams',
  'line', 'messenger', 'telegram', 'whatsapp', 'discord', 'instagram', 'facebook', 'outlook', 'gmail', 'wechat', 'signal', 'chrome', 'edge', 'safari',
  'firefox', 'shopping', 'news', 'delivery', 'photos', 'weather', 'music', 'system', 'security', 'store', '購物', '新聞', '外送', '物流', '相片', '天氣', '系統', '安全性', '通知', 'notification', '銀行', 'bank', 'pay', '錢包', 'wallet', '購物', 'shop',
];

/** 數量欄位（股數、張數）：不是金額，保持可讀。 */
export const QUANTITY_LABELS = ['股數', '數量', '張數', '單位數', '持有股數', '庫存股數', '口數', '成交量', '總量', '單量', 'qty', 'quantity', 'shares', 'units', 'lots', 'vol', 'volume', 'kwh', '度數', '用量'];

/** 整頁購物／報價情境線索（需至少兩個方框命中）。 */
export const COMMERCE_PAGE_CUES = [
  '購物車', '加入購物車', '商城', '結帳', '已售', '熱銷', '特價', '免運', '評價', '商品', '禮物卡', '行情', '報價', '自選股', '漲跌', '成交量', '下單',
  'cart', 'addtocart', 'shop', 'store', 'checkout', 'sold', 'bestseller', 'reviews', 'freeshipping', 'quotes', 'livequotes', 'watchlist', 'market', 'orderbook',
];

/** 促銷文案（「儲值滿 500 送 25 點」「Top up NT$500, get 25 pts」）：其中的金額與點數是一般金額。 */
export const PROMO_CUES = ['儲值滿', '滿', '送', '加碼', '回饋', '優惠券', '折價券', '首購', '限時', 'topup', 'get', 'earn', 'cashback', 'coupon', 'bonus', 'offer', 'promo'];

/** 資產總覽頁：此類頁面上標籤旁的金額多半是資產配置，不套用「非餘額標籤 → 一般金額」。 */
export const ASSET_PAGE_CUES = ['我的資產', '資產總覽', '總資產', '資產配置', '財富', 'mywealth', 'wealth', 'myassets', 'totalassets', 'portfolio', 'allocation', 'networth'];

/** 資產總覽頁上不構成「一般金額」證據的弱標籤（欄名「金額」、類別「保險」等）。 */
export const WEAK_OTHER_LABELS = ['金額', '總計', '合計', '保險', 'amount', 'total', 'insurance', 'value', 'subtotal'];
