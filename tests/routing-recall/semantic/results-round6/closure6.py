"""第六輪結案表：定義和第五輪 closure5.py 的 m() 完全相同（門檻 0.9；排除 opt31；格式型 = phone、email、id_number、card、account、password；
union = 規則判遮 或 模型 p ≥ 0.9；超過 768 框的部分只算規則）。用法：closure6.py <S> [模型名 ...]  輸出 $S/r6/post/closure6.json"""
import json, sys, os, numpy as np
S = sys.argv[1]; R = f'{S}/r6/train'; TH = 0.9
F = {'phone', 'email', 'id_number', 'card', 'account', 'password'}
cache = {}
def pages(f):
    if f not in cache: cache[f] = [json.loads(l) for l in open(f)]
    return cache[f]
def m(lab, pf=None, th=TH):
    if not os.path.exists(lab) or (pf and not os.path.exists(pf)): return None
    P_ = pages(lab); pr = np.load(pf, allow_pickle=True) if pf else [None] * len(P_)
    assert len(pr) == len(P_), (lab, pf)
    fs = fm = t = tm = no = nm = 0
    for pg, q in zip(P_, pr):
        if q is not None: assert len(q) == min(768, len(pg['boxes'])), (lab, pf)
        ps = (list(q) + [0.0] * (len(pg['boxes']) - len(q))) if q is not None else [0.0] * len(pg['boxes'])
        for b, p in zip(pg['boxes'], ps):
            if b['opt31']: continue
            d = bool(b['rule']) or (q is not None and p >= th)
            if b['y_']:
                t += 1; tm += d
                if b['kind'] in F: fs += 1; fm += d
            else: no += 1; nm += d
    return dict(fmt=fm / fs, missed=fs - fm, fmt_total=fs, total=tm / t, over=nm / no, over_n=nm, neg=no)
models = sys.argv[2:] or ['main-6k']
out = {}
for mo in models:
    for ev in ['dev', 'a', 'b', 'x', 'y', 'z1', 'z2', 'z3', 'z4', 'z5', 'z6', 'z7']:
        lab = f'{R}/{ev}-eval.v32.jsonl'
        for sub in ['', f'{ev}/']:
            pf = f'{R}/{mo}/{sub}probs-{ev}-eval.v32.npy'
            if os.path.exists(pf): break
        r = m(lab, pf); rr = m(lab)
        if r is None: continue
        out[f'{mo}/{ev}'] = dict(union=r, rules=rr)
        if ev in ('z6', 'z7'): print(f'{mo}/{ev}: 彙總 fmt {r["fmt"]:.2%} over {r["over"]:.2%}'); continue
        print(f'{mo}/{ev:<4} rules fmt {rr["fmt"]:.2%}（{rr["missed"]}／{rr["fmt_total"]}） → union {r["fmt"]:.2%}（{r["missed"]}） | total {r["total"]:.2%} | over {r["over"]:.3%}')
json.dump(out, open(f'{S}/r6/post/closure6.json', 'w'), indent=1, default=lambda o: o.item())
