"""
語意模型選型：小型 LLM 零樣本（不訓練）判斷整頁哪些方框要遮。只用 dev.json 的前 N 個場景。

每頁一個 prompt：列出所有方框（編號、位置、文字），要求輸出要遮的編號 JSON 陣列。
混合決策同 train_encoder.py：規則強判的格式型個資一律遮，其餘依 LLM。
延遲在 M5 的 PyTorch MPS 上量（fp16），只當作 WebGPU 的參考值。

用法：python llm_zeroshot.py <hf_model_id> <dev.jsonl> <out.json> [--scenes 80]
"""
import json, sys, time, re, argparse, collections
import torch
from transformers import AutoTokenizer, AutoModelForCausalLM

ap = argparse.ArgumentParser()
ap.add_argument('model'); ap.add_argument('dev'); ap.add_argument('out')
ap.add_argument('--scenes', type=int, default=80)
a = ap.parse_args()

STRONG = ('ID_TW_', 'PHONE_', 'EMAIL_', 'CARD_', 'ACCOUNT_', 'PASSWORD_', 'LABEL_ADJ_ID', 'LABEL_ADJ_PHONE', 'LABEL_ADJ_EMAIL', 'LABEL_ADJ_ACCOUNT', 'LABEL_ADJ_CARD', 'FREE_TEXT_SECRET')
def strong(r): return r['rule']['action'] == 'mask' and r['rule']['reason'].startswith(STRONG)

rows = [json.loads(l) for l in open(a.dev, encoding='utf8')]
scenes = collections.OrderedDict()
for r in rows: scenes.setdefault(r['scene'], []).append(r)
scene_ids = list(scenes)[: a.scenes]

SYS = ("你是螢幕分享的隱私過濾器。下面是一個畫面上 OCR 到的文字方框（編號|x,y 位置(0-9)|文字）。"
       "找出分享時必須遮蔽的方框：身分證、電話、email、帳號、卡號、密碼、姓名、地址、生日；"
       "餘額（含可用額度、點數、存款、持有市值；沒有標籤但看起來是帳戶目前餘額的大數字也算）；"
       "個資填寫頁上所有輸入欄位的值；系統通知卡片的寄件者、標題與內文。"
       "不要遮：價格、手續費、應繳金額、交易金額、信用額度、損益、薪資、標籤、按鈕、提示文字、App 名稱與時間。"
       "只輸出 JSON 陣列，內容是要遮的編號，例如 [3,7]。")

dev = torch.device('mps')
tok = AutoTokenizer.from_pretrained(a.model)
model = AutoModelForCausalLM.from_pretrained(a.model, torch_dtype=torch.float16).to(dev).eval()

lat, in_toks, out_toks = [], [], []
pred = {}
for sid in scene_ids:
    rs = scenes[sid]
    lines = []
    for i, r in enumerate(rs):
        pos = r['ctx'].split('位:')[1].split('｜')[0].split(',')[:2] if '位:' in r['ctx'] else ['?', '?']
        lines.append(f"{i}|{pos[0]},{pos[1]}|{r['text'][:40]}")
    msgs = [{'role': 'system', 'content': SYS}, {'role': 'user', 'content': '\n'.join(lines)}]
    kw = {'enable_thinking': False} if 'Qwen3' in a.model else {}
    prompt = tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True, **kw)
    enc = tok(prompt, return_tensors='pt').to(dev)
    torch.mps.synchronize(); t0 = time.time()
    with torch.no_grad():
        out = model.generate(**enc, max_new_tokens=160, do_sample=False)
    torch.mps.synchronize(); dt = time.time() - t0
    gen = tok.decode(out[0, enc['input_ids'].shape[1]:], skip_special_tokens=True)
    m = re.search(r'\[[\d,\s]*\]', gen)
    ids = set(json.loads(m.group(0))) if m else set()
    for i, r in enumerate(rs): pred[(sid, r['boxId'])] = i in ids
    lat.append(dt); in_toks.append(enc['input_ids'].shape[1]); out_toks.append(out.shape[1] - enc['input_ids'].shape[1])
    print(f'{sid} {len(rs)} boxes in={in_toks[-1]} out={out_toks[-1]} {dt:.2f}s parsed={m is not None}', flush=True)

per = collections.defaultdict(lambda: [0, 0]); keep_ok = keep_n = over = non = 0
for sid in scene_ids:
    for r in scenes[sid]:
        if r['truth'].get('optional'): continue
        m = strong(r) or pred[(sid, r['boxId'])]
        k = r['truth']['kind']
        if r['truth']['sensitive']: per[k][0] += m; per[k][1] += 1
        else:
            non += 1; over += m
            if k == 'other_amount': keep_n += 1; keep_ok += (not m)
lat.sort()
res = {'model': a.model, 'scenes': len(scene_ids),
       'total_recall': sum(v[0] for v in per.values()) / sum(v[1] for v in per.values()),
       'per_kind': {k: f'{v[0]}/{v[1]}' for k, v in sorted(per.items())},
       'other_amount_retention': keep_ok / max(1, keep_n), 'overmask': over / max(1, non),
       'latency_mps_fp16_s': {'p50': lat[len(lat) // 2], 'p95': lat[int(len(lat) * 0.95) - 1], 'max': lat[-1]},
       'mean_in_tokens': sum(in_toks) / len(in_toks), 'mean_out_tokens': sum(out_toks) / len(out_toks)}
json.dump(res, open(a.out, 'w'), ensure_ascii=False, indent=1)
print(json.dumps(res, ensure_ascii=False, indent=1))
