"""
整頁模型的 ONNX 匯出與延遲（目標：400 框 < 100 ms，ADR-013 §10）。

用法：python latency_page.py <ckpt_dir> [--boxes 400] [--threads 4]
輸出：<ckpt_dir>/page.onnx（fp32）、page.int8.onnx（動態量化），以及 latency.json。
權重與 ONNX 只放在暫存區，不進 repo。
"""
import argparse, json, os, sys, time
import numpy as np
import torch

ap = argparse.ArgumentParser()
ap.add_argument('ckpt_dir'); ap.add_argument('--boxes', type=int, default=400); ap.add_argument('--threads', type=int, default=4)
ap.add_argument('--runs', type=int, default=20)
a = ap.parse_args()

# 重用訓練腳本的模型定義（避免兩份定義漂移）
sys.argv = ['train_page.py', '--out', a.ckpt_dir, '--eval-only']
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import train_page as tp

ck = torch.load(os.path.join(a.ckpt_dir, 'ckpt.pt'), map_location='cpu', weights_only=False)
cfg = ck['cfg']
model = tp.PageModel(tp.tok.vocab_size, cfg['dim'], cfg['layers'], cfg['heads'], max(64, len(ck['reason_vocab']) + 8), cfg['maxlen'])
model.load_state_dict(ck['model']); model.eval()
use_rule = not ck['args'].get('no_rule', False)

class Wrap(torch.nn.Module):
    def __init__(s, m): super().__init__(); s.m = m
    def forward(s, ids, tmask, geo, cxy, fr, rule, rid, bmask):
        return torch.sigmoid(s.m(ids, tmask, geo, cxy, fr, rule, rid, bmask, use_rule))

N, L = a.boxes, cfg['maxlen']
rng = np.random.RandomState(0)
ids = torch.from_numpy(rng.randint(100, 8000, (1, N, L))).long()
tmask = torch.from_numpy(rng.rand(1, N, L) < 0.5); tmask[..., 0] = True
xy = rng.rand(1, N, 2).astype(np.float32)
geo = torch.from_numpy(np.concatenate([xy, xy + 0.05, np.full((1, N, 2), 0.05, np.float32)], -1))
cxy = torch.from_numpy((rng.rand(1, N, 4) * 60).astype(np.float32))
fr = torch.ones(1, N); rule = torch.zeros(1, N, dtype=torch.long); rid = torch.ones(1, N, dtype=torch.long)
bmask = torch.ones(1, N, dtype=torch.bool)
inputs = (ids, tmask, geo, cxy, fr, rule, rid, bmask)
names = ['ids', 'tmask', 'geo', 'cxy', 'fr', 'rule', 'rid', 'bmask']

with torch.no_grad(): ref = Wrap(model)(*inputs).numpy()
onnx_path = os.path.join(a.ckpt_dir, 'page.onnx')
torch.onnx.export(Wrap(model), inputs, onnx_path, input_names=names, output_names=['prob'], opset_version=17, dynamo=False,
                  dynamic_axes={n: {1: 'N'} for n in names} | {'prob': {1: 'N'}})

import onnxruntime as ort
from onnxruntime.quantization import quantize_dynamic, QuantType
q_path = os.path.join(a.ckpt_dir, 'page.int8.onnx')
quantize_dynamic(onnx_path, q_path, weight_type=QuantType.QInt8)

feed = {n: t.numpy() for n, t in zip(names, inputs)}
res = {'boxes': N, 'maxlen': L, 'threads': a.threads, 'params': sum(p.numel() for p in model.parameters())}
for tag, p in (('fp32', onnx_path), ('int8', q_path)):
    so = ort.SessionOptions(); so.intra_op_num_threads = a.threads
    s = ort.InferenceSession(p, so, providers=['CPUExecutionProvider'])
    out = s.run(None, feed)[0]
    for _ in range(3): s.run(None, feed)
    ts = []
    for _ in range(a.runs):
        t0 = time.perf_counter(); s.run(None, feed); ts.append((time.perf_counter() - t0) * 1000)
    ts.sort()
    res[tag] = {'size_mb': round(os.path.getsize(p) / 1e6, 2), 'p50_ms': round(ts[len(ts) // 2], 1), 'max_ms': round(ts[-1], 1),
                'max_abs_diff_vs_torch': float(np.abs(out - ref).max())}
json.dump(res, open(os.path.join(a.ckpt_dir, 'latency.json'), 'w'), indent=1)
print(json.dumps(res, indent=1))
