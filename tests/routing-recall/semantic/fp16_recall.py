"""
fp16 ONNX 匯出，並和 fp32 ONNX 並排比較召回、誤遮（第三輪步驟 9；PM：召回差距 ≤ 0.2 pp、檔案 ≤ 25 MiB 才可整合）。

用法：python fp16_recall.py <ckpt_dir> <eval.jsonl> [...] [--th 0.9]
- 需要 <ckpt_dir>/page.onnx（fp32，由 latency_page.py 產生）。
- 產生 <ckpt_dir>/page.fp16.onnx（onnxruntime.transformers.float16 轉換）：權重與運算是 fp16，輸入、輸出維持
  fp32／int64／bool，前端不用改餵資料的程式。只用 CPU（ONNX Runtime），不佔 GPU。
- 輸出 <ckpt_dir>/fp16_recall.json。權重與 ONNX 只放在暫存區，不進 repo。
"""
import json, os, sys, time
import numpy as np

args = sys.argv[1:]
th = 0.9
if '--th' in args:
    i = args.index('--th'); th = float(args[i + 1]); del args[i:i + 2]
ckdir, evals = args[0], args[1:]
import torch
_ck = torch.load(os.path.join(ckdir, 'ckpt.pt'), map_location='cpu', weights_only=False)
# 每頁框數上限和訓練時相同（第五輪修正：之前沒有傳，用的是 train_page.py 的預設 512，超過的框機率當成 0）
sys.argv = ['train_page.py', '--out', ckdir, '--eval-only', '--maxboxes', str(_ck['args'].get('maxboxes', 768))]
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import torch
import train_page as tp
import onnxruntime as ort


def read_pages_checked(path):
    """讀評估檔；有頁面框數超過模型的 maxboxes 就直接失敗（不默默截掉：截掉的框機率會變成 0，召回被低估）。"""
    pages = tp.read_pages([path])
    over = [(i, len(p['boxes'])) for i, p in enumerate(pages) if len(p['boxes']) > tp.a.maxboxes]
    if over:
        raise SystemExit(f'{path}: {len(over)} 頁超過 maxboxes {tp.a.maxboxes}（例如第 {over[0][0]} 頁 {over[0][1]} 框）；'
                         '模型只看得到前 maxboxes 框，請先分段評分或改用更大的 maxboxes，不要截掉')
    return pages

ck = torch.load(os.path.join(ckdir, 'ckpt.pt'), map_location='cpu', weights_only=False)
vocab = ck['reason_vocab']
names = ['ids', 'tmask', 'geo', 'cxy', 'fr', 'rule', 'rid', 'bmask']


fp16_path = os.path.join(ckdir, 'page.fp16.onnx')
if not os.path.exists(fp16_path):
    # onnxruntime 內建的 fp16 轉換：權重與運算轉成 fp16，keep_io_types 讓輸入、輸出維持原型別
    import onnx
    from onnxruntime.transformers.float16 import convert_float_to_float16
    m32 = onnx.load(os.path.join(ckdir, 'page.onnx'))
    m16 = convert_float_to_float16(m32, keep_io_types=True)
    onnx.save(m16, fp16_path)

sess = {}
for tag, f in (('fp32', 'page.onnx'), ('fp16', 'page.fp16.onnx')):
    so = ort.SessionOptions(); so.intra_op_num_threads = 4
    sess[tag] = ort.InferenceSession(os.path.join(ckdir, f), so, providers=['CPUExecutionProvider'])

MiB = 1024 * 1024
out = {'ckpt': os.path.basename(ckdir), 'th': th,
       'size_mib': {t: round(os.path.getsize(os.path.join(ckdir, f)) / MiB, 2) for t, f in (('fp32', 'page.onnx'), ('fp16', 'page.fp16.onnx'))},
       'evals': []}
print(f"檔案大小 fp32 {out['size_mib']['fp32']} MiB、fp16 {out['size_mib']['fp16']} MiB（上限 25 MiB）", flush=True)
for path in evals:
    data = tp.encode_pages(read_pages_checked(path), vocab, grow=False)
    probs = {'fp32': [], 'fp16': []}
    t0 = time.time()
    for p in data:
        t = tp.collate([p]); feed = {n: t[n].numpy() for n in names}
        for tag, s in sess.items(): probs[tag].append(s.run(None, feed)[0][0, : len(p['ids'])])
    for tag in probs:  # 存下機率，之後可以用同一套定義（例如 v3.1 格式型）重算
        np.save(os.path.join(ckdir, f"probs-onnx{tag}-{os.path.basename(path).replace('.jsonl', '')}.npy"), np.array(probs[tag], dtype=object), allow_pickle=True)
    f, h = tp.score(data, probs['fp32'], th), tp.score(data, probs['fp16'], th)
    flat = lambda k: np.concatenate(probs[k])
    r = {'eval': os.path.basename(path), 'pages': len(data), 'secs': round(time.time() - t0, 1),
         'fp32': f, 'fp16': h,
         'recall_diff_pp': round((h['recall'] - f['recall']) * 100, 3),
         'overmask_diff_pp': round((h['overmask'] - f['overmask']) * 100, 3),
         'max_abs_prob_diff': float(np.nanmax(np.abs(flat('fp32') - flat('fp16')))),
         'nan': int(np.isnan(flat('fp16')).sum()),
         'decision_flips': int(((flat('fp32') >= th) != (flat('fp16') >= th)).sum())}
    out['evals'].append(r)
    print(f"{out['ckpt']:10s} {r['eval']:16s} fp32 {f['recall']:.2%}/{f['overmask']:.2%} | fp16 {h['recall']:.2%}/{h['overmask']:.2%} | "
          f"Δ召回 {r['recall_diff_pp']:+.3f}pp Δ誤遮 {r['overmask_diff_pp']:+.3f}pp | 翻轉 {r['decision_flips']} NaN {r['nan']}", flush=True)
json.dump(out, open(os.path.join(ckdir, 'fp16_recall.json'), 'w'), ensure_ascii=False, indent=1)
