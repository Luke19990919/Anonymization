"""
語意模型選型：微調小型 encoder 做「逐框是否須遮蔽」二元分類（規則＋模型的混合式）。

- 訓練：dev 生成器、seed 9001 的 3000 個場景（不是 dev.json 本身）。
- 評估：dev.json（seed 20261213）。依 PM 指示，只用 dev，不碰任何 holdout。
- 混合決策：規則判為「格式型個資」（身分證、電話、email、卡號、帳號、密碼，含標籤旁的值）時，一律遮；
  其餘（餘額、通知、姓名／地址、填寫頁、一般金額）交給模型。
- 輸入：句對（方框文字, 版面脈絡＋規則理由代碼）。optional 方框不訓練、不評估。

用法：python train_encoder.py <hf_model_id> <train.jsonl> <dev.jsonl> <out_dir> [--epochs 2] [--maxlen 128]
權重只放在 out_dir（暫存區），不進 repo。
"""
import json, sys, time, os, argparse, collections
import torch
from torch.utils.data import DataLoader
from transformers import AutoTokenizer, AutoModelForSequenceClassification, get_linear_schedule_with_warmup

ap = argparse.ArgumentParser()
ap.add_argument('model'); ap.add_argument('train'); ap.add_argument('dev'); ap.add_argument('out')
ap.add_argument('--epochs', type=float, default=2); ap.add_argument('--maxlen', type=int, default=128)
ap.add_argument('--bs', type=int, default=64); ap.add_argument('--lr', type=float, default=5e-5)
ap.add_argument('--holdout-layout', default=None, help='留一版型：訓練排除此版型，評估只用此版型')
ap.add_argument('--max-train', type=int, default=0)
ap.add_argument('--no-rule', action='store_true', help='輸入不含規則理由代碼（純模型）')
a = ap.parse_args()

STRONG = ('ID_TW_', 'PHONE_', 'EMAIL_', 'CARD_', 'ACCOUNT_', 'PASSWORD_', 'LABEL_ADJ_ID', 'LABEL_ADJ_PHONE', 'LABEL_ADJ_EMAIL', 'LABEL_ADJ_ACCOUNT', 'LABEL_ADJ_CARD', 'FREE_TEXT_SECRET')
def strong(r): return r['rule']['action'] == 'mask' and r['rule']['reason'].startswith(STRONG)
import re as _re
def routed(r):
    """只把規則沒把握的方框送進模型（延遲預算）：含數字、規則判遮（非格式型）、通知卡、填寫頁、2–4 字的中文詞（可能是人名）。"""
    if strong(r): return False
    t = r['text']; c = r['ctx']
    return bool(_re.search(r'\d', t)) or r['rule']['action'] == 'mask' or '通知卡' in c or '填寫頁' in c or (2 <= len(cjk := _re.sub(r'[^\u4e00-\u9fff]', '', t)) <= 4 and len(cjk) == len(t.strip()))

def load(p):
    rows = [json.loads(l) for l in open(p, encoding='utf8')]
    return [r for r in rows if not r['truth'].get('optional')]

def pair(r):
    second = r['ctx'] if a.no_rule else f"{r['ctx']}｜規則:{r['rule']['reason']}"
    return r['text'][:64], second

dev_name = os.path.basename(a.dev)
train = load(a.train); dev = load(a.dev)
if a.holdout_layout:
    train = [r for r in train if r['layout'] != a.holdout_layout]
    dev = [r for r in dev if r['layout'] == a.holdout_layout]
    dev_name += f'#layout={a.holdout_layout}'
if a.max_train:
    import random; random.Random(0).shuffle(train); train = train[: a.max_train]
# 模型只學「規則沒有強判」的方框（強判由規則負責）
train_m = [r for r in train if not strong(r)]
print(f'train boxes {len(train)} → model part {len(train_m)}; dev {len(dev)}', flush=True)

dev_mps = torch.device('mps' if torch.backends.mps.is_available() else 'cpu')
tok = AutoTokenizer.from_pretrained(a.model)
model = AutoModelForSequenceClassification.from_pretrained(a.model, num_labels=2).to(dev_mps)

def collate(batch):
    enc = tok([pair(r)[0] for r in batch], [pair(r)[1] for r in batch], truncation='only_second', max_length=a.maxlen, padding=True, return_tensors='pt')
    enc['labels'] = torch.tensor([1 if r['truth']['sensitive'] else 0 for r in batch])
    return enc

g = torch.Generator().manual_seed(0)
dl = DataLoader(train_m, batch_size=a.bs, shuffle=True, collate_fn=collate, generator=g)
steps = int(len(dl) * a.epochs)
opt = torch.optim.AdamW(model.parameters(), lr=a.lr, weight_decay=0.01)
sch = get_linear_schedule_with_warmup(opt, int(0.06 * steps), steps)
# 敏感類樣本少、漏遮代價高：loss 對 sensitive 加權
w = torch.tensor([1.0, 3.0], device=dev_mps)
model.train(); t0 = time.time(); step = 0
while step < steps:
    for batch in dl:
        batch = {k: v.to(dev_mps) for k, v in batch.items()}
        labels = batch.pop('labels')
        loss = torch.nn.functional.cross_entropy(model(**batch).logits, labels, weight=w)
        loss.backward(); torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step(); sch.step(); opt.zero_grad(); step += 1
        if step % 200 == 0: print(f'step {step}/{steps} loss {loss.item():.4f} {time.time()-t0:.0f}s', flush=True)
        if step >= steps: break
train_s = time.time() - t0

# ---- 評估 ----
model.eval()
probs = []
with torch.no_grad():
    for i in range(0, len(dev), 256):
        b = dev[i:i + 256]
        enc = tok([pair(r)[0] for r in b], [pair(r)[1] for r in b], truncation='only_second', max_length=a.maxlen, padding=True, return_tensors='pt').to(dev_mps)
        probs += torch.softmax(model(**enc).logits, -1)[:, 1].float().cpu().tolist()

def report(th, route=False):
    per = collections.defaultdict(lambda: [0, 0]); keep_ok = keep_n = over = non = 0
    for r, p in zip(dev, probs):
        if route and not routed(r): m = r['rule']['action'] == 'mask'
        else: m = strong(r) or p >= th
        k = r['truth']['kind']
        if r['truth']['sensitive']:
            per[k][0] += m; per[k][1] += 1
        else:
            non += 1; over += m
            if k == 'other_amount': keep_n += 1; keep_ok += (not m)
    tot = sum(v[0] for v in per.values()) / sum(v[1] for v in per.values())
    return {'threshold': th, 'routed': route, 'total_recall': tot, 'per_kind': {k: v[0] / v[1] for k, v in sorted(per.items())},
            'per_kind_n': {k: v for k, v in sorted(per.items())},
            'other_amount_retention': keep_ok / keep_n if keep_n else None, 'overmask': over / non if non else None}

# 規則單獨的基線（同一批方框、同一計分方式）
def rule_only():
    per = collections.defaultdict(lambda: [0, 0]); keep_ok = keep_n = over = non = 0
    for r in dev:
        m = r['rule']['action'] == 'mask'; k = r['truth']['kind']
        if r['truth']['sensitive']: per[k][0] += m; per[k][1] += 1
        else:
            non += 1; over += m
            if k == 'other_amount': keep_n += 1; keep_ok += (not m)
    return {'total_recall': sum(v[0] for v in per.values()) / sum(v[1] for v in per.values()),
            'per_kind': {k: v[0] / v[1] for k, v in sorted(per.items())}, 'other_amount_retention': keep_ok / keep_n if keep_n else None, 'overmask': over / non if non else None}

res = {'model': a.model, 'no_rule': a.no_rule, 'params': sum(p.numel() for p in model.parameters()), 'train_seconds': round(train_s),
       'train_boxes_model_part': len(train_m), 'dev': dev_name, 'rule_only': rule_only(),
       'routed_fraction': sum(routed(r) for r in dev) / len(dev),
       'hybrid': [report(t) for t in (0.5, 0.3, 0.15, 0.05)] + [report(t, True) for t in (0.5, 0.15)]}
os.makedirs(a.out, exist_ok=True)
model.save_pretrained(a.out); tok.save_pretrained(a.out)
json.dump(res, open(os.path.join(a.out, 'result.json'), 'w'), ensure_ascii=False, indent=1)
print(json.dumps(res, ensure_ascii=False, indent=1))
