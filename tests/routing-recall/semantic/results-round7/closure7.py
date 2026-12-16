"""第七輪結案表。m() 的定義和第六輪 closure6.py 完全相同：
  - 門檻 0.9；排除 opt31（v3.4 第 7 條改成 optional 的框也在其中）；
  - 格式型 = phone、email、id_number、card、account、password；
  - union = 規則判遮 或 模型 p ≥ 0.9；超過 768 框的部分只算規則。
判定：
  - 新條件（ADR-014 §13，分領域）：某領域的留出撰寫者 LOGO ≥ 99%，dev 誤遮 ≤ 0.5%，dev 格式型召回 100%（dev 用 main-6k）。
  - 舊條件（§7、§9、§10）：LOGO-z2、LOGO-z3 ≥ 99%，新盲測撰寫者（z11、z12）≥ 99%，dev 誤遮 ≤ 0.5%，未見過撰寫者的誤遮增加 ≤ 1 pp（§K.10：對上一輪同名模型）。
用法：closure7.py <S> [模型名 ...]   輸出 $S/r7/post/closure7.json"""
import json, sys, os, numpy as np
S = sys.argv[1]; R = f'{S}/r7/train'; TH = 0.9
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
    return dict(fmt=fm / fs if fs else None, missed=fs - fm, fmt_total=fs, total=tm / t, over=nm / no, over_n=nm, neg=no)
def probs(mo, ev):
    for sub in ['', f'{ev}/']:
        pf = f'{R}/{mo}/{sub}probs-{ev}-eval.v34.npy'
        if os.path.exists(pf): return pf
    return None
EVS = ['dev', 'a', 'b', 'x', 'y', 'z1', 'z2', 'z3', 'z4', 'z5', 'z6', 'z7', 'z11', 'z12']
models = sys.argv[2:] or ['main-6k', 'logo-z6-6k', 'logo-z7-6k', 'logo-z2-6k', 'logo-z3-6k', 'main-6k-drop']
out = {}
for mo in models:
    for ev in EVS:
        lab = f'{R}/{ev}-eval.v34.jsonl'; pf = probs(mo, ev)
        if pf is None: continue
        r = m(lab, pf); rr = m(lab)
        if r is None: continue
        out[f'{mo}/{ev}'] = dict(union=r, rules=rr)
        f = lambda v: '—' if v is None else f'{v:.2%}'
        print(f'{mo:<13}/{ev:<4} rules fmt {f(rr["fmt"])}（{rr["missed"]}／{rr["fmt_total"]}） → union {f(r["fmt"])}（{r["missed"]}） '
              f'| total {r["total"]:.2%} | over {r["over"]:.3%}（規則 {rr["over"]:.3%}，+{(r["over"] - rr["over"]) * 100:.2f} pp）')
g = lambda k: out.get(k, {}).get('union')
dev = g('main-6k/dev')
verdict = {}
if dev:
    dev_ok = dev['over'] <= 0.005 and dev['missed'] == 0
    print(f'\ndev（main-6k）：誤遮 {dev["over"]:.3%}（≤ 0.5%：{dev["over"] <= 0.005}），格式型召回 {dev["fmt"]:.2%}（100%：{dev["missed"] == 0}）')
    print('新條件（分領域，ADR-014 §13）：')
    for z in ['z2', 'z3', 'z6', 'z7']:
        lo = g(f'logo-{z}-6k/{z}')
        if not lo: print(f'  {z}：LOGO 還沒有結果'); continue
        ok = lo['fmt'] >= 0.99 and dev_ok
        verdict[f'new/{z}'] = ok
        note = '（規則看過 z6、z7 的 tune：量的是領域可支援度，不是泛化）' if z in ('z6', 'z7') else ''
        print(f'  {z}：LOGO {lo["fmt"]:.2%}（漏 {lo["missed"]}）→ {"支援" if ok else "不支援"}{note}')
    print('舊條件（§7、§9、§10）：')
    parts = []
    for z in ['z2', 'z3']:
        lo = g(f'logo-{z}-6k/{z}'); parts.append((f'LOGO-{z} ≥ 99%', bool(lo) and lo['fmt'] >= 0.99, lo and f'{lo["fmt"]:.2%}'))
    for z in ['z11', 'z12']:
        b = g(f'main-6k/{z}'); parts.append((f'盲測 {z} ≥ 99%（main-6k）', bool(b) and b['fmt'] >= 0.99, b and f'{b["fmt"]:.2%}'))
    parts.append(('dev 誤遮 ≤ 0.5%', dev['over'] <= 0.005, f'{dev["over"]:.3%}'))
    # §K.10 的定義（第五輪起沿用；PM 2026-12-16 03:4x 更正）：比較對象是上一輪（第六輪）的同名模型在同一評估集的 union 誤遮，
    # 不是「規則單跑」。第六輪沒有同名模型或沒有評估過該集合的，判「不適用／無基準」，不算過也不算不過。
    r6 = json.load(open(f'{S}/r6/post/closure6.mainline.json'))
    inc, na = [], []
    for k in [f'logo-{z}-6k/{z}' for z in ['z2', 'z3', 'z6', 'z7']] + ['main-6k/z11', 'main-6k/z12']:
        if k not in out: continue
        base = r6.get(k, {}); base = base.get('union', base)
        if 'over' not in base: na.append(k); continue
        inc.append((k, (out[k]['union']['over'] - base['over']) * 100))
    ref = ', '.join(f'{k} {(out[k]["union"]["over"] - out[k]["rules"]["over"]) * 100:+.2f}' for k in out
                    if k.split('/')[0] != 'main-6k' or k.split('/')[1] in ('z11', 'z12'))
    parts.append(('未見過撰寫者的誤遮增加 ≤ 1 pp（§K.10：對第六輪同名模型）', bool(inc) and max(v for _, v in inc) <= 1.0,
                  ', '.join(f'{k} {v:+.2f}' for k, v in inc) + (f'；不適用（第六輪沒有同名模型或沒評估過）：{", ".join(na)}' if na else '')))
    for name, ok, val in parts: print(f'  {name}：{val} → {"過" if ok else "不過"}')
    print(f'  參考（不做判定）：對規則單跑的誤遮增加 pp：{ref}')
    verdict['old_overmask_vs_r6'] = dict(inc); verdict['old_overmask_na'] = na
    verdict['old'] = all(ok for _, ok, _ in parts)
    print(f'  舊條件整體：{"結案" if verdict["old"] else "不結案"}')
os.makedirs(f'{S}/r7/post', exist_ok=True)
json.dump(dict(rows=out, verdict=verdict), open(f'{S}/r7/post/closure7.json', 'w'), indent=1, default=lambda o: o.item())
