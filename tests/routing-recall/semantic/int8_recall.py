"""
int8 與 fp32 ONNX 的召回／誤遮並排比較（PM 2026-12-14：召回差距 ≤ 0.2 pp 才可採用 int8）。

用法：python int8_recall.py <ckpt_dir> <eval.jsonl> [...]
需要先跑 latency_page.py 產生 <ckpt_dir>/page.onnx 和 page.int8.onnx。只用 CPU（ONNX Runtime），不佔 GPU。
"""
import json, os, sys, time
import numpy as np

ckdir, evals = sys.argv[1], sys.argv[2:]
sys.argv = ['train_page.py', '--out', ckdir, '--eval-only']
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import torch
import train_page as tp
import onnxruntime as ort

ck = torch.load(os.path.join(ckdir, 'ckpt.pt'), map_location='cpu', weights_only=False)
vocab = ck['reason_vocab']
names = ['ids', 'tmask', 'geo', 'cxy', 'fr', 'rule', 'rid', 'bmask']
sess = {}
for tag, f in (('fp32', 'page.onnx'), ('int8', 'page.int8.onnx')):
    so = ort.SessionOptions(); so.intra_op_num_threads = 4
    sess[tag] = ort.InferenceSession(os.path.join(ckdir, f), so, providers=['CPUExecutionProvider'])

out = {'ckpt': os.path.basename(ckdir), 'evals': []}
for path in evals:
    data = tp.encode_pages(tp.read_pages([path]), vocab, grow=False)
    probs = {'fp32': [], 'int8': []}
    t0 = time.time()
    for p in data:
        t = tp.collate([p]); feed = {n: t[n].numpy() for n in names}
        for tag, s in sess.items(): probs[tag].append(s.run(None, feed)[0][0, : len(p['ids'])])
    r = {'eval': os.path.basename(path), 'pages': len(data), 'secs': round(time.time() - t0, 1), 'rule_only': tp.score(data, probs['fp32'], None)}
    for th in (0.9,):
        f, q = tp.score(data, probs['fp32'], th), tp.score(data, probs['int8'], th)
        r[f'fp32@{th}'] = f; r[f'int8@{th}'] = q
        r[f'recall_diff_pp@{th}'] = round((q['recall'] - f['recall']) * 100, 3)
        r[f'overmask_diff_pp@{th}'] = round((q['overmask'] - f['overmask']) * 100, 3)
    flat = lambda k: np.concatenate(probs[k])
    r['max_abs_prob_diff'] = float(np.abs(flat('fp32') - flat('int8')).max())
    r['decision_flips@0.9'] = int(((flat('fp32') >= 0.9) != (flat('int8') >= 0.9)).sum())
    out['evals'].append(r)
    print(f"{out['ckpt']:8s} {r['eval']:15s} 規則 {r['rule_only']['recall']:.2%} | fp32 {f['recall']:.2%}/{f['overmask']:.2%} | int8 {q['recall']:.2%}/{q['overmask']:.2%} | Δ召回 {r['recall_diff_pp@0.9']:+.3f}pp Δ誤遮 {r['overmask_diff_pp@0.9']:+.3f}pp | 翻轉 {r['decision_flips@0.9']}", flush=True)
json.dump(out, open(os.path.join(ckdir, 'int8_recall.json'), 'w'), ensure_ascii=False, indent=1)
