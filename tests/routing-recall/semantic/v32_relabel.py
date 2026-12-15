"""指引 v3.2（ADR-014 §8、§10）的標註改寫：把 dump_pages.ts 匯出的整頁 JSONL 依 v3.2 改寫 kind／y_，供第五輪的評估與訓練使用。

生成器本身不改（第一到第四輪撰寫者的程式照 v3／v3.1 標註，eval 檔「規則判定前、改寫前」的內容要和第四輪逐位元組相同），
v3.2 一律由這支腳本疊上去。只看「標註＋文字形狀＋版型名稱」，不看規則（rule／reason）或模型的判定。

改寫項目（只把不敏感的框改成敏感，不會把敏感改成不敏感；唯一例外是第 6 條的標註錯誤修正）：
  1. ip     ：含 IPv4（四段都 ≤ 255）或 IPv6 的框 → account（§8 第 4 條、§10）。前面緊接版本詞（v、ver、version、版本、build、firmware）的點分數字不算。
              OCR 把 IP 裡的數字讀成字母（10.3B.62.240）時，換回數字再判斷（第五輪新增；第四輪的解讀表沒有這一步，z4-eval 的 IP 框數因此略多）。
  2. mac    ：含 MAC 位址（aa:bb:cc:dd:ee:ff、aa-bb-cc-dd-ee-ff）的框 → account（§10 第五輪補充，GUIDE v3.2 第 9 條）。
  3. ext    ：「分機 6918」「ext. 2231」「Extension 21」「…5678 轉 123」這類分機 → phone（§8 第 1 條）。
              單獨的「#123」不改（工單、發票號碼）；「x30」「X12」也不改（數量、型號）。
  4. card4  ：卡別＋完整末四碼（「Visa 0953」「信用卡 0953」）→ card（§8 第 2 條）。
  5. permit ：工作許可函號（「勞動發事字第 … 號」）→ account（§8 第 3 條）。
  6. z4 專屬（看過第四輪稽核與失敗分析後才確定，只套用在 source = z4）：
     - leave_reason：z4_leave_queue 的請假事由（非病假；病假的事由 z4 原本就標 pii_value）→ pii_value（§8 第 5 條）。
     - label_fix   ：「New phone number」被標成 input_value 的欄位標籤 → label（稽核發現的唯一 z4 標註錯誤）。
只改 kind 不是 label／placeholder 的框；改寫後 opt、opt31 設為 0（v3.2 的這些類別都不是 optional）。

用法：
  python v32_relabel.py <in.jsonl> <out.jsonl> [--stats <stats.json>]
每個改寫過的框會加上 "v32": "<項目>"，方便抽樣核對；統計（每個項目的框數與前幾個例子）印在 stderr，也可以寫成 JSON。
同樣的輸入永遠得到同樣的輸出（沒有亂數）。
"""
import argparse, collections, json, re, sys

# 前面可以緊接字母：OCR 把 IP 開頭的 1、2 讀成 l、I、Z（「l85.138.1.70」「I0.11.233.63」）時仍算 IP（和第四輪的改寫相同）
IPV4 = re.compile(r'(?<![\d.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\d]|\.\d)')
VERSION_BEFORE = re.compile(r'(?i)(?:\bv|\bver\.?|\bversion|版本|版號|\bbuild|\bfirmware|\bfw|\brelease|\bapp)\s*[:：]?\s*$')
IPV6 = re.compile(r'(?i)(?<![0-9a-f:])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){1,7}:|(?:[0-9a-f]{1,4}:){1,6}:[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){1,5}(?::[0-9a-f]{1,4}){1,2}|(?:[0-9a-f]{1,4}:){1,4}(?::[0-9a-f]{1,4}){1,3}|(?:[0-9a-f]{1,4}:){1,3}(?::[0-9a-f]{1,4}){1,4}|(?:[0-9a-f]{1,4}:){1,2}(?::[0-9a-f]{1,4}){1,5}|[0-9a-f]{1,4}:(?::[0-9a-f]{1,4}){1,6}|:(?::[0-9a-f]{1,4}){1,7})(?![0-9a-f:])')
MAC = re.compile(r'(?i)(?<![0-9a-f:-])[0-9a-f]{2}([:-])(?:[0-9a-f]{2}\1){4}[0-9a-f]{2}(?![0-9a-f:-])')
# 「x30」「X12」（數量、型號）不算；「轉 123」只在緊接電話號碼之後才算（電話＋分機的框各撰寫者原本就標 phone）
EXT = re.compile(r'(?i)(?:分機|\bext\b\.?|\bextension\b|(?<=\d)\s*轉)\s*(?:no\.?|號碼)?\s*[:：#]?\s*\d{2,6}(?!\d)')
# 「MC」只在後面接遮蔽記號或 ending／末四碼／尾號時才算卡別：「MC-3630」「MC 3630」是車隊或機車編號（第五輪 z5 稽核發現，
# 舊版把 z5 的 62 個車隊編號改成 card；第一到第四輪的檔案沒有任何框受影響）。
CARD4 = re.compile(r'(?i)(?:\bvisa\b|master\s?card|\bmc\b(?=\s*(?:[•●*·xX]|ending|末四碼|尾號))|\bjcb\b|\bamex\b|american\s?express|union\s?pay|銀聯|\bdiscover\b|\bdiners\b|信用卡|金融卡|簽帳卡|公司卡)\s*(?:[•●*·xX]{1,8}\s*|ending(?:\s?in)?\s*|末四碼\s*|尾號\s*)?[-:：]?\s*\d{4}(?![\d,.])')
PERMIT = re.compile(r'勞動發事字第\s*\d{6,}\s*號')
Z4_REASONS = ['家庭因素', '處理私人事務', '出國旅遊', '搬家', '參加婚禮', '小孩學校活動', '返鄉', '辦理證件', '年度休假', '陪同家人',
              'Family matters', 'Personal errands', 'Vacation', 'Moving house', 'Wedding', 'School event']
Z4_LABEL_FIX = {'New phone number'}


def is_ipv6(t):
    for m in IPV6.finditer(t):
        s = m.group(0)
        # 時間（01:40:11）、比分、時刻表不算：至少要有「::」或一個十六進位字母，而且至少 3 個冒號
        if s.count(':') >= 3 and ('::' in s or re.search(r'[a-fA-F]', s)) and not MAC.fullmatch(s):
            return True
    return False


OCR_MAP = str.maketrans({'O': '0', 'o': '0', 'l': '1', 'I': '1', '|': '1', 'S': '5', 'B': '8', 'Z': '2'})
DOTTED_RUN = re.compile(r'[\dOolI|SBZ]{1,3}(?:\.[\dOolI|SBZ]{1,3}){3}')


def ocr_fix_dotted(t):
    """OCR 把 IP 裡的數字讀成字母（10.3B.62.240、10.0.I73.112）：點分四段、真正的數字 ≥ 6 個時，把混淆字母換回數字。"""
    return DOTTED_RUN.sub(lambda m: m.group(0).translate(OCR_MAP) if len(re.findall(r'\d', m.group(0))) >= 6 else m.group(0), t)


def is_ipv4(t):
    t = ocr_fix_dotted(t)
    for m in IPV4.finditer(t):
        if all(int(g) <= 255 for g in m.groups()) and not VERSION_BEFORE.search(t[:m.start()]):
            return True
    return False


def tag_of(b, source, layout):
    k, t = b['kind'], b['t']
    if source == 'z4':
        if k == 'input_value' and t.strip() in Z4_LABEL_FIX:
            return 'label_fix', 'label'
        if layout == 'z4_leave_queue' and k == 'text' and any(x in t for x in Z4_REASONS):
            return 'leave_reason', 'pii_value'
    if b['y_'] or k in ('label', 'placeholder'):
        return None
    if MAC.search(t):
        return 'mac', 'account'
    if is_ipv4(t) or is_ipv6(t):
        return 'ip', 'account'
    if PERMIT.search(t):
        return 'permit', 'account'
    if EXT.search(t):
        return 'ext', 'phone'
    if CARD4.search(t):
        return 'card4', 'card'
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('inp'); ap.add_argument('out'); ap.add_argument('--stats')
    a = ap.parse_args()
    cnt = collections.Counter(); ex = collections.defaultdict(list)
    with open(a.inp) as f, open(a.out, 'w') as out:
        for line in f:
            pg = json.loads(line)
            source = pg.get('source', pg['layout'].split(':')[0]); layout = pg['layout'].split(':', 1)[1]
            for b in pg['boxes']:
                r = tag_of(b, source, layout)
                if not r:
                    continue
                tag, kind = r
                cnt[tag] += 1
                if len(ex[tag]) < 8:
                    ex[tag].append(f'{layout}｜{b["kind"]}→{kind}｜{b["t"][:60]}')
                b['kind'] = kind; b['y_'] = int(kind not in ('label', 'text', 'placeholder')); b['opt'] = 0; b['opt31'] = 0; b['v32'] = tag
            out.write(json.dumps(pg, ensure_ascii=False) + '\n')
    stats = {'file': a.inp, 'relabelled': dict(sorted(cnt.items())), 'examples': ex}
    print(f'[v3.2] {a.inp.split("/")[-1]}: {dict(sorted(cnt.items()))}', file=sys.stderr)
    if a.stats:
        json.dump(stats, open(a.stats, 'w'), ensure_ascii=False, indent=1)


if __name__ == '__main__':
    main()
