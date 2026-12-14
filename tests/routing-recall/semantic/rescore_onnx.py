"""
用既有模型的 ONNX（CPU）對新的評估檔重算機率，不重新訓練（第四輪 §K 的增益拆解：新規則 ∪ 舊模型）。

模型的輸入包含規則判定與理由代碼，所以規則改了以後，舊模型的機率要用新匯出的評估檔重算，才是「新規則 ∪ 舊模型」。
用法：python rescore_onnx.py <ckpt_dir> <out_dir> <eval.jsonl>...
- 需要 <ckpt_dir>/ckpt.pt（取理由代碼表）與 <ckpt_dir>/page.onnx（latency_page.py 產生）。
- 輸出 <out_dir>/probs-<eval 名稱>.npy（格式與 train_page.py 的 evaluate 相同）。只用 CPU。
"""
import os, sys
import numpy as np

ckdir, outdir, evals = sys.argv[1], sys.argv[2], sys.argv[3:]
sys.argv = ['train_page.py', '--out', ckdir, '--eval-only']
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import torch
import train_page as tp
import onnxruntime as ort

ck = torch.load(os.path.join(ckdir, 'ckpt.pt'), map_location='cpu', weights_only=False)
vocab = ck['reason_vocab']
names = ['ids', 'tmask', 'geo', 'cxy', 'fr', 'rule', 'rid', 'bmask']
so = ort.SessionOptions(); so.intra_op_num_threads = 4
sess = ort.InferenceSession(os.path.join(ckdir, 'page.onnx'), so, providers=['CPUExecutionProvider'])
os.makedirs(outdir, exist_ok=True)
for path in evals:
    pages = tp.read_pages([path])
    data = tp.encode_pages(pages, vocab, grow=False)
    probs = []
    for p in data:
        t = tp.collate([p]); feed = {n: t[n].numpy() for n in names}
        probs.append(sess.run(None, feed)[0][0, : len(p['ids'])])
    name = os.path.basename(path).replace('.jsonl', '')
    np.save(os.path.join(outdir, f'probs-{name}.npy'), np.array(probs, dtype=object), allow_pickle=True)
    print(f'{os.path.basename(ckdir)} {name}: {len(probs)} pages', flush=True)
