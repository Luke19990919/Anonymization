"""
規則漏遮分流（PM 2026-12-14）：把「規則沒遮、真值要遮」的方框分成三類。
  (a) 標註邊界不一致：撰寫者把標註指引 v2 沒明列的東西標成敏感（例如學號、使用者代號、車牌、病名、備用碼）。
  (b) 格式型個資真漏：指引明列、規則應該能涵蓋的 id_number／phone／email／account／card／password。
      ⇒ 隱私缺陷（發佈閘門假設格式型召回 ≥ 99%）。
  (c) 情境型：pii_value（姓名、地址、生日）、input_value、balance_*、notification_text。
      再細分：(c1) 有明確標籤、補詞彙表就能由規則補上；(c2) 只能靠版面語意（模型）。
分類是依文字與鄰近標籤的啟發式，邊界案例以 README／報告中的例子為準。

用法：python3 triage_misses.py <pages.jsonl>... [--examples 5] [--json out.json]
只讀 dump_pages.ts 產出的整頁 JSONL；不讀 holdout。
"""
import argparse, collections, json, re

ap = argparse.ArgumentParser()
ap.add_argument('files', nargs='+'); ap.add_argument('--examples', type=int, default=5); ap.add_argument('--json')
a = ap.parse_args()

def neighbors(boxes, b):
    cy = b['y'] + b['h'] / 2
    left = [o for o in boxes if o is not b and abs(o['y'] + o['h'] / 2 - cy) < 0.6 * max(o['h'], b['h'])
            and o['x'] + o['w'] <= b['x'] + 4 and b['x'] - (o['x'] + o['w']) < 500]
    left.sort(key=lambda o: -o['x'])
    above = [o for o in boxes if o is not b and o['y'] + o['h'] <= b['y'] + 2 and b['y'] - o['y'] < 3.5 * b['h']
             and min(o['x'] + o['w'], b['x'] + b['w']) - max(o['x'], b['x']) > -20]
    above.sort(key=lambda o: -o['y'])
    # 欄標題：同欄（水平重疊）往上找第一個不含數字的方框
    col = [o for o in boxes if o is not b and o['y'] < b['y'] and b['y'] - o['y'] < 900 and not re.search(r'\d', o['t'])
           and min(o['x'] + o['w'], b['x'] + b['w']) - max(o['x'], b['x']) > 0]
    col.sort(key=lambda o: -o['y'])
    head = col[0]['t'] if col else ''
    return (left[0]['t'] if left else ''), ((above[0]['t'] if above else '') + ' ‖ ' + head)

ACCOUNT_GUIDE = re.compile(r'帳號|帳戶|戶頭|account|acct|a/c|保單號|policy\s*(no|number|#)|會員(編號|卡號|號碼)|member\s*(id|no|number|#)|用戶編號|客戶編號|customer\s*(id|no|number)|尾號|ending|末四碼', re.I)
PASSWORD_GUIDE = re.compile(r'密碼|password|passcode|驗證碼|認證碼|code|otp|一次性|pin\b|cvv|cvc|安全碼|security\s*code', re.I)
PASSWORD_BOUNDARY = re.compile(r'備用|復原|backup|recovery|付款碼|條碼|barcode|qr', re.I)
SSN = re.compile(r'ssn|itin|social\s*security', re.I)
PLATE = re.compile(r'\b[A-Z]{2,3}-\d{3,4}\b|\b\d{3,4}-[A-Z]{2,3}\b')
MEDICAL = re.compile(r'診斷|diagnos|病名|感染|扭傷|骨折|炎|症|過敏')
BAL_LABEL = re.compile(r'餘額|可用|剩餘|可借|可動用|待抵|額度|remaining|點數|點將|購物金|乘車金|儲值|balance|available|buying\s*power|equity|margin|holdings?|wallet|net\s*liq|cash', re.I)
PII_LABEL = re.compile(r'姓名|name|地址|address|生日|出生|birth|收件人|聯絡人|配送員|司機|導師|醫師', re.I)

def triage(kind, text, left, above):
    ctxs = f'{left} {above} {text}'
    if kind in ('phone', 'card', 'email'): return 'b', kind
    if kind == 'id_number':
        return ('a', 'SSN/ITIN（指引只列身分證、居留證、護照）') if SSN.search(ctxs) else ('b', 'id_number')
    if kind == 'account':
        if re.search(r'[•*●.]{3,}\s*\d{3,4}\b', text): return 'b', 'account（遮蔽後只剩末碼）'
        return ('b', 'account（指引明列的帳戶類）') if ACCOUNT_GUIDE.search(ctxs) else ('a', 'account 邊界（學號、員工編號、病歷號、戶號、使用者代號、加密貨幣地址等）')
    if kind == 'password':
        if PASSWORD_BOUNDARY.search(ctxs): return 'a', 'password 邊界（備用碼、付款條碼）'
        return ('b', 'password／驗證碼') if PASSWORD_GUIDE.search(ctxs) or re.fullmatch(r'\s*\d\s*', text) else ('a', 'password 邊界（其他）')
    if kind == 'pii_value':
        if PLATE.search(text): return 'a', '車牌'
        if MEDICAL.search(ctxs): return 'a', '病名／診斷'
        return ('c1', 'pii_value（有標籤）') if PII_LABEL.search(f'{left} {above}') else ('c2', 'pii_value（句中或無標籤）')
    if kind.startswith('balance'):
        return ('c1', 'balance（有標籤，補詞彙）') if BAL_LABEL.search(f'{left} {above} {text}') else ('c2', 'balance（無標籤）')
    return 'c2', kind  # input_value、notification_text

def run(files):
    buckets = collections.Counter(); sub = collections.Counter(); ex = collections.defaultdict(list)
    sens = fmt_sens = fmt_hit = 0
    for f in files:
        for line in open(f, encoding='utf8'):
            pg = json.loads(line)
            for b in pg['boxes']:
                if not b['y_'] or b['opt']: continue
                sens += 1
                is_fmt = b['kind'] in ('id_number', 'phone', 'email', 'account', 'card', 'password')
                if b['rule']:
                    if is_fmt: fmt_sens += 1; fmt_hit += 1
                    continue
                L, A = neighbors(pg['boxes'], b)
                cat, why = triage(b['kind'], b['t'], L, A)
                if is_fmt and cat == 'b': fmt_sens += 1
                buckets[cat] += 1; sub[(cat, why)] += 1
                if len(ex[(cat, why)]) < a.examples and not any(e['text'] == b['t'] for e in ex[(cat, why)]):
                    ex[(cat, why)].append({'layout': pg['layout'], 'text': b['t'], 'left': L, 'above': A})
    return dict(sensitive=sens, misses=sum(buckets.values()), buckets=dict(buckets),
                # 只算指引明列的格式型（扣掉 (a) 邊界）：規則的格式型召回
                format_recall_guide_only=(fmt_hit / fmt_sens if fmt_sens else None), format_n=fmt_sens,
                sub={f'{c}|{w}': n for (c, w), n in sub.most_common()}, examples={f'{c}|{w}': v for (c, w), v in ex.items()})

res = {f: run([f]) for f in a.files}
for f, r in res.items():
    print(f"\n== {f.split('/')[-1]}: sensitive {r['sensitive']}, rule misses {r['misses']} → {r['buckets']}; "
          f"格式型召回（只算指引明列）{r['format_recall_guide_only']:.2%} (n={r['format_n']})")
    for k, n in r['sub'].items(): print(f'   {n:5d}  {k}')
if a.json: json.dump(res, open(a.json, 'w'), ensure_ascii=False, indent=1)
