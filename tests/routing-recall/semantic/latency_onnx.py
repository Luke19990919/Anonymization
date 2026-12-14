"""
語意模型選型：把微調好的 encoder 匯出 ONNX（fp32 與 int8 動態量化），用 ONNX Runtime CPU 量每頁延遲。
瀏覽器 WASM 一般比原生 ORT CPU 慢約 1.5–3 倍，WebGPU 視機器而定；這裡的數字只當下界參考。

一頁 = N 個方框（句對，maxlen 128，動態 padding）。預設量 N = 40、120、400。
用法：python latency_onnx.py <model_dir> <dev.jsonl> <out.json>
"""
import json, sys, time, os
import numpy as np, torch
import onnxruntime as ort
from onnxruntime.quantization import quantize_dynamic, QuantType
from transformers import AutoTokenizer, AutoModelForSequenceClassification

mdir, devp, outp = sys.argv[1:4]
tok = AutoTokenizer.from_pretrained(mdir)
model = AutoModelForSequenceClassification.from_pretrained(mdir).eval()
rows = [json.loads(l) for l in open(devp, encoding='utf8')][:400]
pairs = ([r['text'][:64] for r in rows], [f"{r['ctx']}｜規則:{r['rule']['reason']}" for r in rows])

fp32 = os.path.join(mdir, 'model.onnx'); int8 = os.path.join(mdir, 'model.int8.onnx')
dummy = tok(pairs[0][:2], pairs[1][:2], truncation='only_second', max_length=128, padding=True, return_tensors='pt')
names = [k for k in ('input_ids', 'attention_mask', 'token_type_ids') if k in dummy]
torch.onnx.export(model, tuple(dummy[k] for k in names), fp32, input_names=names, output_names=['logits'],
                  dynamic_axes={k: {0: 'b', 1: 's'} for k in names} | {'logits': {0: 'b'}}, opset_version=17, dynamo=False)
quantize_dynamic(fp32, int8, weight_type=QuantType.QInt8)

res = {'model_dir': os.path.basename(mdir), 'size_mb': {'fp32': os.path.getsize(fp32) / 2**20, 'int8': os.path.getsize(int8) / 2**20}, 'runs': []}
for path, label in ((fp32, 'fp32'), (int8, 'int8')):
    for threads in (1, 4):
        so = ort.SessionOptions(); so.intra_op_num_threads = threads
        sess = ort.InferenceSession(path, so, providers=['CPUExecutionProvider'])
        for n in (40, 120, 400):
            enc = tok(pairs[0][:n], pairs[1][:n], truncation='only_second', max_length=128, padding=True, return_tensors='np')
            feed = {k: enc[k].astype(np.int64) for k in names}
            sess.run(None, feed)
            ts = []
            for _ in range(5):
                t0 = time.perf_counter(); sess.run(None, feed); ts.append(time.perf_counter() - t0)
            ts.sort()
            r = {'weights': label, 'threads': threads, 'boxes': n, 'seq_len': int(enc['input_ids'].shape[1]), 'ms_median': round(1000 * ts[2], 1)}
            res['runs'].append(r); print(r, flush=True)
json.dump(res, open(outp, 'w'), indent=1)
os.remove(fp32); os.remove(fp32 + '.data') if os.path.exists(fp32 + '.data') else None
