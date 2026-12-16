"""指引 v3.5（ADR-014 §15）的舊資料改寫：疊在 v34_relabel.py 的輸出上（先 v3.2、v3.4，再 v3.5），供第八輪的評估與訓練使用。

生成器本身不改（第一到第七輪撰寫者的程式照當時的指引標註），v3.5 一律由這支腳本疊上去。
只看「標註＋文字形狀＋鄰近的標籤文字」，不看規則（rule／reason）或模型的判定。GUIDE v3.5 第 6 條：
  - 不敏感 → 敏感（機械改寫 kind／y_）：
      0. vin     ：17 碼 VIN 形狀（不含 I、O、Q）被標成 text，而且這一框自己的標籤或欄頭是 VIN／車身號碼／車架號碼／底盤號碼／車輛識別碼 → account。
      1. engine  ：引擎號碼（標籤或欄頭明說「引擎號碼／Engine No.」，值是含 4 碼以上數字的英數字）被標成 text → account。
      2. lease   ：租約號碼（標籤或欄頭明說「租約／租賃合約／Lease」，值含 4 碼以上數字）被標成 text → account。
  - 敏感 → 不敏感：不改成「不遮」，改標 optional（opt31 = 1、opt = 1：不計入分母，也不計入訓練的 loss）。
      3. placeholder：「—」「-」「–」「N/A」「無」「未填」被標成敏感類別（第 2 條）。
      4. measure    ：整框只是量測值（可帶一個不含數字的短標籤：「里程 190,149 km」「13.1 V」「142.4 h」）被標成敏感類別（第 3 條）。
                      量測值和個資同框的（「卡號 4111 1111 1111 1111 12 h」）不動，照 v3.3 第 7 條維持最敏感的類別。
改寫過的框加上 "v35": "<項目>"，改寫前的 [kind, y_, opt] 記在 "v35_from"。統計逐集列出改寫前後各 kind 的框數、optional 項目中規則原本漏遮的框數。

用法：
  python v35_relabel.py <in.v34.jsonl> <out.jsonl> [--stats <stats.json>] [--spot <spot.txt>]
--spot：每個項目隨機抽 20 框（固定 seed）連同鄰近文字寫出，供人工抽查。同樣的輸入永遠得到同樣的輸出。
"""
import argparse, collections, json, random, re, sys

from v34_relabel import header, near, own_label

SENS = lambda k: k not in ('label', 'text', 'placeholder', 'other_amount', 'notification_meta')
VIN17 = re.compile(r'^[A-HJ-NPR-Z0-9]{17}$')
VIN_LAB = re.compile(r'\bVIN\b|V\.I\.N|車身號碼|車架號碼|車身號|車架號|底盤號碼|車輛識別', re.I)
ENGINE_LAB = re.compile(r'引擎號碼|引擎號|\bengine\s?(?:no\.?|number|#)', re.I)
LEASE_LAB = re.compile(r'租約|租賃合約|租賃契約|\blease\b', re.I)
CODE_VAL = re.compile(r'^[A-Z0-9][A-Z0-9-]{4,24}$')
PLACEHOLDERS = {'—', '-', '–', '－', '--', '—-', 'N/A', 'n/a', 'NA', 'N/A.', '無', '未填', '未提供', '無資料'}
UNIT = r'(?:km|公里|kg|公斤|g|mm|cm|m|h|hr|hrs|小時|min|分鐘|sec|s|°C|℃|°F|V|A|mA|W|kW|kWh|psi|bar|kPa|MPa|MΩ|kΩ|Ω|Hz|rpm|RPM|%|ml|mL|L|公升|度)'
# 第 3 條只管「裝置或車輛的讀數」。人身上的量測（身高 190 cm、體溫 38.0°C、脊椎側彎 15 度）是健康資料，照舊；
# 句子（「垃圾間 門未關超過 3 分鐘」「本月效率最高：邱宗 122%」）也不改。所以：
#   - 整框只有「數字＋單位」，單位是裝置才用的（km、V、kWh、psi、rpm…）→ 改；
#   - 或者「短標籤：數字＋單位」／整框只有數字＋單位，而標籤、欄頭看得出是裝置或車輛的讀數（里程、電壓、胎壓…）→ 改；
#   - 標籤、欄頭看得出是人身上的量測 → 一律不改。
NUM_UNIT = rf'[-+]?\d[\d,]*(?:\.\d+)?\s?{UNIT}'
BARE_MEASURE = re.compile(rf'^{NUM_UNIT}$')
LABELED_MEASURE = re.compile(rf'^([^\d\s][^\d]{{0,9}}?)(?:[:：]\s*|\s+){NUM_UNIT}$')
DEVICE_UNIT = re.compile(r'(?:km|公里|V|mA|kWh|kW|W|psi|bar|kPa|MPa|MΩ|kΩ|Ω|Hz|rpm|RPM)$')
DEVICE_CUE = re.compile(r'里程|odometer|mileage|電壓|電瓶|battery|volt|工時|engine\s?hours?|hour\s?meter|油量|fuel|胎壓|tire|tyre|油溫|水溫|coolant|轉速|電阻|胎紋|tread|電流|功率|讀數|reading|meter|儀表', re.I)
BODY_CUE = re.compile(r'體溫|身高|體重|體脂|血壓|血糖|發燒|脈搏|心率|心跳|BMI|腰圍|側彎|肌肉|骨|休息|body|height|weight|fever|pulse|heart', re.I)

def measure(pg, b, t):
    if b.get('frag'): return False  # 切開的值（「8V」是「8V RC611」的前半）看不出是不是讀數
    lab = lab_of(pg, b); m = LABELED_MEASURE.match(t)
    ctx = lab + ' ' + (m.group(1) if m else '')
    if BODY_CUE.search(ctx): return False
    if BARE_MEASURE.match(t) and DEVICE_UNIT.search(t): return True
    return bool((BARE_MEASURE.match(t) or m) and DEVICE_CUE.search(ctx))

def lab_of(pg, b):
    """這一框自己的標籤（v34 的 own_label）＋欄頭：兩者都算「明確的標籤或欄頭」。句子（> 12 字）不當標籤。"""
    labs = [x for x in (own_label(pg, b), header(pg, b)) if x and len(re.sub(r'\s', '', x)) <= 12]
    return ' '.join(labs)

def digits(t): return len(re.findall(r'\d', t))

def tag(pg, b):
    k, t = b['kind'], b['t'].strip()
    if k in ('label', 'placeholder'): return None
    if k == 'text':
        lab = lab_of(pg, b)
        if VIN17.match(t) and digits(t) >= 2 and VIN_LAB.search(lab): return ('vin', 'account', 1)
        if CODE_VAL.match(t) and digits(t) >= 4 and ENGINE_LAB.search(lab): return ('engine', 'account', 1)
        if CODE_VAL.match(t) and digits(t) >= 4 and LEASE_LAB.search(lab): return ('lease', 'account', 1)
        return None
    if not SENS(k): return None
    if t in PLACEHOLDERS: return ('placeholder', 'text', None)
    if measure(pg, b, t): return ('measure', 'text', None)
    return None

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('inp'); ap.add_argument('out'); ap.add_argument('--stats'); ap.add_argument('--spot')
    a = ap.parse_args()
    cnt = collections.Counter(); missed = collections.Counter(); ex = collections.defaultdict(list); spot = collections.defaultdict(list)
    before = collections.Counter(); after = collections.Counter()
    with open(a.out, 'w') as fo:
        for line in open(a.inp):
            pg = json.loads(line)
            for b in pg['boxes']:
                before[b['kind'] + ('/opt' if b.get('opt31') else '')] += 1
            for b in pg['boxes']:
                if b.get('opt31'): continue
                r = tag(pg, b)
                if not r: continue
                item, kind, y = r
                cnt[item] += 1
                if len(ex[item]) < 6: ex[item].append(f"{pg['layout'].split(':')[-1]}|{b['kind']}→{kind if y else 'optional'}|{b['t'][:40]}")
                spot[item].append((pg['layout'], b['kind'], kind if y else 'optional', b['t'][:60], ' ‖ '.join(x[:24] for x in near(pg, b) + [header(pg, b)])))
                b['v35_from'] = [b['kind'], b['y_'], b.get('opt', 0)]
                if y is None:
                    if b['y_'] and not b['rule']: missed[item] += 1
                    b['opt31'] = 1; b['opt'] = 1
                else:
                    b['kind'] = kind; b['y_'] = y; b['opt'] = 0
                b['v35'] = item
            for b in pg['boxes']:
                after[b['kind'] + ('/opt' if b.get('opt31') else '')] += 1
            fo.write(json.dumps(pg, ensure_ascii=False) + '\n')
    diff = {k: [before[k], after[k]] for k in sorted(set(before) | set(after)) if before[k] != after[k]}
    st = {'counts': dict(cnt), 'optional_rule_missed': dict(missed), 'kind_before_after': diff, 'examples': ex}
    print(json.dumps({'counts': dict(cnt), 'optional_rule_missed': dict(missed), 'kind_before_after': diff}, ensure_ascii=False), file=sys.stderr)
    if a.stats: json.dump(st, open(a.stats, 'w'), ensure_ascii=False, indent=1)
    if a.spot:
        rnd = random.Random(35)
        with open(a.spot, 'w') as fs:
            for item, rows in sorted(spot.items()):
                fs.write(f'## {item}（{len(rows)} 框，抽 {min(20, len(rows))}）\n')
                for r in rnd.sample(rows, min(20, len(rows))): fs.write('  ' + ' | '.join(r) + '\n')

if __name__ == '__main__':
    main()
