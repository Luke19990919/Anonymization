"""指引 v3.4（ADR-014 §12）的舊資料改寫：疊在 v32_relabel.py 的輸出上（先 v3.2，再 v3.4），供第七輪的評估與訓練使用。

生成器本身不改（第一到第六輪撰寫者的程式照當時的指引標註），v3.4 一律由這支腳本疊上去。
只看「標註＋文字形狀＋鄰近的標籤文字＋版型名稱」，不看規則（rule／reason）或模型的判定。
GUIDE v3.4 第 7 條（PM 2026-12-15 核准）：
  - 不敏感 → 敏感（第 1 條宿舍與社區戶別、第 3 條取件碼家族）、敏感 → 敏感（第 4 條、第 6 條的銷帳編號段）：機械改寫 kind／y_。
  - 敏感 → 不敏感（第 5 條帳單金額、第 6 條條碼的期限＋代收段與檢碼＋金額段）：舊資料不改成「不遮」，而是標成 optional
    （opt31 = 1、opt = 1：不計入分母，也不計入訓練的 loss）。§N 要逐集列出這類框數，以及其中原本漏遮的框數。

改寫項目（每個改寫過的框會加上 "v34": "<項目>"）：
  0. unit       ：整框就是明確的社區戶別形狀（B-12F-3、A棟12F-3、A棟 3F-2）而被標成 text → account（第 1 條；第 7 條的清單
                  在第七輪補列，PM 2026-12-15 裁定）。只看形狀，不需要標籤；旅館房號（1205、12F-05）不是這個形狀，不受影響。
  1. dorm       ：宿舍的房號與床位（男一舍 312 床 2、宿舍 B 棟 512-2 床；或 312-2 這類形狀而標籤是寢室／床位）被標成 text → account
                  （第 1 條；第 7 條只准機械改寫宿舍房號與床位，社區戶別不在其中，所以不改）。
  2. pickup     ：取件碼家族（接送碼、取書碼、成績單或證明文件的線上驗證碼）被標成 text → password（第 3 條）。
  3. notif_code ：通知卡片的內文夾帶取件碼或驗證碼（4–8 碼）而被標成 notification_text → password（第 4 條，inline）。
  4. bill_due   ：帳單上的應繳、本期金額、本期合計、繳費金額，以及帳單頁上沒有標籤的金額，被標成餘額 → optional（第 5 條）。
  5. bill_owed  ：帳單上的餘額、尚欠、預繳餘額被標成 other_amount → balance_labeled（第 5 條；不敏感 → 敏感，第 7 條的清單
                  在第七輪補列，PM 2026-12-15 裁定）。「Balance due」是應付金額，不算。
  6. bar_acct   ：超商代收條碼的銷帳編號段（16 碼）被標成 password → account（第 6 條，敏感 → 敏感）。
  7. bar_opt    ：超商代收條碼的「期限＋代收項目」段、「應繳日＋檢碼＋金額」段被標成 password → optional（第 6 條）。
只改 kind 不是 label／placeholder 的框。統計另外逐集列出改寫前後各 kind 的框數。改寫過的框另外記下改寫前的 [kind, y_, opt]（"v34_from"）。
「標籤」指這一框自己的標籤：同列左邊或正上方最近、被標成 label 的框；兩者都不是 label 才用欄頭（第七輪匯出後的抽查發現，
只看欄頭會把「可用額度」當成「最低應繳金額」、把訂單編號當成取件碼）。

用法：
  python v34_relabel.py <in.v32.jsonl> <out.jsonl> [--stats <stats.json>] [--spot <spot.txt>]
統計（每個項目的框數、optional 項目中規則原本漏遮的框數、前幾個例子）印在 stderr，也可以寫成 JSON；--spot 每個項目隨機抽 20 框
（固定 seed）連同鄰近文字寫出，供人工抽查。同樣的輸入永遠得到同樣的輸出。
"""
import argparse, collections, json, random, re, sys

SENS = lambda k: k not in ('label', 'text', 'placeholder', 'other_amount', 'notification_meta')
UD = '[0-9lIO]'
UNIT_FULL = re.compile(rf'^(?:[A-Z][-‐–]?{UD}{{1,2}}F[-‐–]{UD}{{1,2}}|[A-Z]\s?[棟楝]\s?{UD}{{1,2}}(?:F[-‐–]?{UD}{{1,2}}|樓(?:之{UD}{{1,2}})?))$')
DORM_WEAK = re.compile(r'^[A-Z]?\s?\d{3,4}\s?(?:室|房)?\s?(?:[-‐–]\s?\d{1,2}|\d?\s?床(?:位)?\s?\d{0,2}|bed\s?\d{1,2})$', re.I)
DORM_CTX = re.compile(r'寢室|床位|床號|宿舍|舍別|住宿|dorm', re.I)
# 宿舍的寢室＋床位（「男一舍 312-2」「312 室 2 床」「Dorm B 305 bed 2」）
DORM = re.compile(r'(?:[男女][一二三四五六七八九十\d]舍|宿舍|dorm\w*|舍)\s*[A-Z]?\s?\d{3,4}(?:\s?(?:室|房))?(?:\s?[-‐–]\s?\d|\s?\d?\s?床(?:位)?\s?\d?|\s?bed\s?\d)?', re.I)
PICKUP_LAB = re.compile(r'接送碼|取書碼|取書密碼|取件碼|取件密碼|簽收碼|取貨碼|提貨碼|pick[-\s]?up\s?(?:code|pin)|collection\s?(?:code|pin)|成績單.{0,4}驗證碼|證明.{0,4}驗證碼|線上驗證碼|查驗碼|驗證序號', re.I)
PICKUP_IN = re.compile(rf'(?:{PICKUP_LAB.pattern})\s*(?:是|為|:|：)?\s*(?<![0-9])[0-9OolIS]{{4,8}}(?![0-9])', re.I)
CODE_VAL = re.compile(r'^[\dOolIS]{3,8}$|^\d{3}\s\d{3}$|^[A-Z0-9]{4,10}$')
# 只認明確的「碼」：驗證碼、取件碼、確認碼、授權碼、密碼、OTP、passcode、code、PIN（不含末四碼、號碼、卡號這類帳號尾碼）；只認 ASCII 數字
CODE_WORD = r'(?:驗證碼|取件碼|確認碼|授權碼|交易授權碼|一次性密碼|密碼|登入碼|動態碼|簡訊碼|提貨碼|取貨碼|接送碼|取書碼|簽收碼|\botp\b|passcode|\bcode\b|\bpin\b)'
NOTIF_CODE = re.compile(rf'{CODE_WORD}[^0-9]{{0,14}}(?<![0-9])[0-9]{{4,8}}(?![0-9])|(?<![0-9])[0-9]{{4,8}}(?![0-9])[^0-9]{{0,8}}(?:是|為|is)[^0-9]{{0,12}}{CODE_WORD}', re.I)
NOT_CODE = re.compile(r'末四碼|末4碼|尾號|尾碼|號碼|卡號|ending\s?in', re.I)
BILL_DUE = re.compile(r'應繳|本期金額|本期合計|本期應繳|繳費金額|繳款金額|應付金額|amount\s?due|total\s?due|payment\s?due|due\s?amount|current\s?charges|amount\s?payable', re.I)
# 「Balance due」是應付金額（旅館 folio、帳單），不算尚欠
BILL_OWED = re.compile(r'餘額|尚欠|前期尚欠|預繳餘額|累計欠|欠費|outstanding|arrears|prepaid\s?balance|balance\s?(?:forward|carried)', re.I)
# 帳單頁只看版型名稱（多視窗的頁面上別處出現「bill」「帳單」不算）；帳戶卡片上的金額（帳戶、預繳帳戶、Account）不算帳單金額
BILL_LAYOUT = re.compile(r'(?:^|_)(?:bill|billing|bills|invoice|invoices|statement|folio|fee|fees|tuition|payment_notice)(?:_|$)', re.I)
ACCOUNT_CARD = re.compile(r'帳戶|戶頭|預繳|儲值|account|wallet|prepaid', re.I)
# 只認繳費單的代收條碼；「支付條碼」「付款條碼」是行動支付付款碼（第 6 條第一點：password），不算
BAR_LAB = re.compile(r'代收|繳費條碼|繳款條碼|超商條碼|銷帳|(?:bill|payment\s?slip|convenience\s?store)\s?bar\s?code', re.I)
BAR_SEG1 = re.compile(r'^\d{6,7}[0-9A-Z]{3}$')          # 繳費期限（民國年月日）＋代收項目
BAR_SEG2 = re.compile(r'^[0-9A-Z]{16}$')                # 銷帳編號
BAR_SEG3 = re.compile(r'^\d{4}[0-9A-Z]{2}\d{9}$')        # 應繳日期＋檢碼＋金額

def near(pg, b, maxdx=420, maxdy=110):
    """同列左邊最近的框與正上方最近的框（文字），加上框本身。"""
    out = []
    cy = b['y'] + b['h'] / 2
    left = [o for o in pg['boxes'] if o is not b and abs(o['y'] + o['h'] / 2 - cy) < 0.6 * max(o['h'], b['h']) and o['x'] + o['w'] <= b['x'] + 4 and b['x'] - o['x'] - o['w'] < maxdx]
    if left: out.append(max(left, key=lambda o: o['x'])['t'])
    up = [o for o in pg['boxes'] if o is not b and o['y'] + o['h'] <= b['y'] + 4 and b['y'] - o['y'] < maxdy and min(o['x'] + o['w'], b['x'] + b['w']) - max(o['x'], b['x']) > 0]
    if up: out.append(max(up, key=lambda o: o['y'])['t'])
    return out

def header(pg, b, maxdy=900):
    """同一欄往上最近的標籤框（欄頭）的文字（900 px 內，水平重疊）。"""
    col = sorted([o for o in pg['boxes'] if o is not b and o['kind'] == 'label' and o['y'] + o['h'] <= b['y'] + 4 and b['y'] - o['y'] < maxdy and min(o['x'] + o['w'], b['x'] + b['w']) - max(o['x'], b['x']) > 0], key=lambda o: -o['y'])
    return col[0]['t'] if col else ''

def own_label(pg, b):
    """這一框自己的標籤：同列左邊或正上方最近的框，只要它被標成 label 就用它；兩者都不是 label，才用欄頭。
    表格裡左邊或上方的鄰格常常是別的值（品名、上一列的金額），欄頭更遠處的標籤（「最低應繳金額」）也不一定是這一框的。"""
    cy = b['y'] + b['h'] / 2
    left = [o for o in pg['boxes'] if o is not b and abs(o['y'] + o['h'] / 2 - cy) < 0.6 * max(o['h'], b['h']) and o['x'] + o['w'] <= b['x'] + 4 and b['x'] - o['x'] - o['w'] < 420]
    up = [o for o in pg['boxes'] if o is not b and o['y'] + o['h'] <= b['y'] + 4 and b['y'] - o['y'] < 110 and min(o['x'] + o['w'], b['x'] + b['w']) - max(o['x'], b['x']) > 0]
    for o in ([max(left, key=lambda o: o['x'])] if left else []) + ([max(up, key=lambda o: o['y'])] if up else []):
        if o['kind'] == 'label': return o['t']
    return header(pg, b)

def short_labels(pg, b):
    """左邊、上方的框和欄頭裡，夠短（≤ 10 字）的那些：句子不當標籤。"""
    return ' '.join(x for x in near(pg, b) + [header(pg, b)] if len(re.sub(r'\s', '', x)) <= 10)

def tag(pg, b):
    k, t = b['kind'], b['t'].strip()
    if k in ('label', 'placeholder'): return None
    ctx = ' '.join(near(pg, b) + [header(pg, b)])
    page_text = pg['_page_text']
    if k == 'text':
        if UNIT_FULL.match(t): return ('unit', 'account', 1)
        if DORM.search(t) or (DORM_WEAK.match(t) and DORM_CTX.search(own_label(pg, b) + ' ' + t)): return ('dorm', 'account', 1)
        # 標籤用這一框自己的標籤（訂單編號、Receipt no. 旁邊的值不算）；同框時碼要在標籤之後（「Corner Mart #2281. Pickup code:」不算）
        if (PICKUP_LAB.search(own_label(pg, b)) and CODE_VAL.match(t) and re.search(r'[0-9]', t)) or PICKUP_IN.search(t): return ('pickup', 'password', 1)
        return None
    if k == 'notification_text':
        m = NOTIF_CODE.search(t)
        return ('notif_code', 'password', 1) if m and not NOT_CODE.search(t[max(0, m.start() - 6):m.end()]) else None
    bill = bool(BILL_LAYOUT.search(pg['layout'].split(':')[-1]))
    lab = own_label(pg, b)
    if len(re.sub(r'\s', '', lab)) > 12: lab = ''  # 句子不當標籤
    if k in ('balance_labeled', 'balance_unlabeled') and bill and not ACCOUNT_CARD.search(t + ' ' + ' '.join(near(pg, b)) + ' ' + header(pg, b)):
        # 明確的應繳類標籤（同框、左邊、上方或欄頭）；帳單版型上沒有任何標籤的金額也算（v3.4 第 5 條：帳單上沒有標籤的金額 → other_amount）
        if BILL_DUE.search(t + ' ' + lab) and not BILL_OWED.search(t + ' ' + lab): return ('bill_due', 'other_amount', None)
        if k == 'balance_unlabeled' and not lab.strip() and not BILL_OWED.search(t): return ('bill_due', 'other_amount', None)
        return None
    if k == 'other_amount' and bill and BILL_OWED.search(t + ' ' + lab) and not BILL_DUE.search(t + ' ' + lab):
        return ('bill_owed', 'balance_labeled', 1)
    if k == 'password' and BAR_LAB.search(own_label(pg, b) + ' ' + t):
        v = re.sub(r'\s', '', t)
        if BAR_SEG2.match(v) and re.search(r'\d{8}', v): return ('bar_acct', 'account', 1)
        if BAR_SEG1.match(v) or BAR_SEG3.match(v): return ('bar_opt', 'text', None)
    return None

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('inp'); ap.add_argument('out'); ap.add_argument('--stats'); ap.add_argument('--spot')
    a = ap.parse_args()
    cnt = collections.Counter(); missed = collections.Counter(); ex = collections.defaultdict(list); spot = collections.defaultdict(list)
    before = collections.Counter(); after = collections.Counter(); counted = collections.Counter()
    with open(a.out, 'w') as fo:
        for line in open(a.inp):
            pg = json.loads(line)
            pg['_page_text'] = ' '.join(b['t'] for b in pg['boxes'][:400])
            for b in pg['boxes']:
                before[b['kind'] + ('/opt' if b.get('opt31') else '')] += 1
            for b in pg['boxes']:
                if b.get('opt31'): continue
                r = tag(pg, b)
                if not r: continue
                item, kind, y = r
                if y == 'count':
                    counted[item] += 1; b['v34c'] = item
                    spot[item].append((pg['layout'], b['kind'], '(不改)', b['t'][:60], ' ‖ '.join(x[:24] for x in near(pg, b) + [header(pg, b)])))
                    continue
                cnt[item] += 1
                if len(ex[item]) < 6: ex[item].append(f"{pg['layout'].split(':')[-1]}|{b['kind']}→{kind}|{b['t'][:40]}")
                spot[item].append((pg['layout'], b['kind'], kind, b['t'][:60], ' ‖ '.join(x[:24] for x in near(pg, b) + [header(pg, b)])))
                b['v34_from'] = [b['kind'], b['y_'], b.get('opt', 0)]  # 改寫前的值，需要時可以還原
                if y is None:  # 敏感 → 不敏感：舊資料標成 optional
                    if b['y_'] and not b['rule']: missed[item] += 1
                    b['opt31'] = 1; b['opt'] = 1
                else:
                    b['kind'] = kind; b['y_'] = y; b['opt'] = 0
                b['v34'] = item
            del pg['_page_text']
            for b in pg['boxes']:
                after[b['kind'] + ('/opt' if b.get('opt31') else '')] += 1
            fo.write(json.dumps(pg, ensure_ascii=False) + '\n')
    diff = {k: [before[k], after[k]] for k in sorted(set(before) | set(after)) if before[k] != after[k]}
    st = {'counts': dict(cnt), 'optional_rule_missed': dict(missed), 'count_only': dict(counted), 'kind_before_after': diff, 'examples': ex}
    print(json.dumps({'counts': dict(cnt), 'optional_rule_missed': dict(missed), 'count_only': dict(counted), 'kind_before_after': diff}, ensure_ascii=False), file=sys.stderr)
    if a.stats: json.dump(st, open(a.stats, 'w'), ensure_ascii=False, indent=1)
    if a.spot:
        rnd = random.Random(34)
        with open(a.spot, 'w') as fs:
            for item, rows in sorted(spot.items()):
                fs.write(f'## {item}（{len(rows)} 框，抽 {min(20, len(rows))}）\n')
                for r in rnd.sample(rows, min(20, len(rows))): fs.write('  ' + ' | '.join(r) + '\n')

if __name__ == '__main__':
    main()
