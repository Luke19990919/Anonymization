"""
PP-OCRv5（官方 ONNX，Apache-2.0）最小偵測＋辨識流程，供 bench.mjs --engine=ppocr 比較用（ADR-005 (d) 候選評估）。

協定：從 stdin 逐行讀 PNG 路徑，對每張圖輸出一行 JSON：{"ms": 推論毫秒, "lines": [{"bbox":{x0,y0,x1,y1}, "text", "conf"}]}
模型目錄由環境變數 PPOCR_DIR 指定（權重放暫存區，不進 repo）；PPOCR_REC=mobile|server。
螢幕畫面不做 960 長邊縮小（會把小字縮得更小），只補成 32 的倍數。
"""
import sys, os, json, time
import numpy as np, cv2, yaml, pyclipper
import onnxruntime as ort

D = os.environ['PPOCR_DIR']
REC = os.environ.get('PPOCR_REC', 'mobile')
so = ort.SessionOptions(); so.intra_op_num_threads = int(os.environ.get('PPOCR_THREADS', '4'))
det = ort.InferenceSession(f'{D}/PP-OCRv5_mobile_det_onnx/inference.onnx', so, providers=['CPUExecutionProvider'])
rec = ort.InferenceSession(f'{D}/PP-OCRv5_{REC}_rec_onnx/inference.onnx', so, providers=['CPUExecutionProvider'])
chars = ['<blank>'] + yaml.safe_load(open(f'{D}/PP-OCRv5_{REC}_rec_onnx/inference.yml', encoding='utf8'))['PostProcess']['character_dict'] + [' ']
MEAN = np.array([0.485, 0.456, 0.406], np.float32); STD = np.array([0.229, 0.224, 0.225], np.float32)


def detect(img):
    h, w = img.shape[:2]
    H, W = max(32, (h + 31) // 32 * 32), max(32, (w + 31) // 32 * 32)
    pad = np.full((H, W, 3), 255, np.uint8); pad[:h, :w] = img
    x = ((pad.astype(np.float32) / 255 - MEAN) / STD).transpose(2, 0, 1)[None]
    prob = det.run(None, {det.get_inputs()[0].name: x})[0][0, 0][:h, :w]
    mask = (prob > 0.3).astype(np.uint8)
    cnts, _ = cv2.findContours(mask, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    boxes = []
    for c in cnts:
        if cv2.contourArea(c) < 4: continue
        x0, y0, bw, bh = cv2.boundingRect(c)
        if prob[y0:y0 + bh, x0:x0 + bw][mask[y0:y0 + bh, x0:x0 + bw] > 0].mean() < 0.6: continue
        # DB unclip（比例 1.5）：以多邊形外擴距離 = 面積×比例/周長
        poly = cv2.boxPoints(cv2.minAreaRect(c))
        area = cv2.contourArea(poly); peri = cv2.arcLength(poly, True)
        off = pyclipper.PyclipperOffset(); off.AddPath(poly.astype(np.int64).tolist(), pyclipper.JT_ROUND, pyclipper.ET_CLOSEDPOLYGON)
        exp = off.Execute(area * 1.5 / max(peri, 1))
        if not exp: continue
        ex = np.array(exp[0])
        bx0, by0 = max(0, ex[:, 0].min()), max(0, ex[:, 1].min())
        bx1, by1 = min(w, ex[:, 0].max()), min(h, ex[:, 1].max())
        if bx1 - bx0 >= 3 and by1 - by0 >= 3: boxes.append((int(bx0), int(by0), int(bx1), int(by1)))
    return boxes


def recognize(img, b):
    x0, y0, x1, y1 = b
    crop = img[y0:y1, x0:x1]
    h, w = crop.shape[:2]
    nw = max(8, int(np.ceil(48 * w / h)))
    x = cv2.resize(crop, (nw, 48)).astype(np.float32) / 255
    x = ((x - 0.5) / 0.5).transpose(2, 0, 1)[None]
    out = rec.run(None, {rec.get_inputs()[0].name: x})[0][0]
    idx = out.argmax(-1); conf = out.max(-1)
    text, cs, prev = [], [], 0
    for i, c in zip(idx, conf):
        if i != 0 and i != prev: text.append(chars[i] if i < len(chars) else ''); cs.append(float(c))
        prev = i
    return ''.join(text), (sum(cs) / len(cs) if cs else 0.0)


for line in sys.stdin:
    p = line.strip()
    if not p: continue
    img = cv2.imread(p, cv2.IMREAD_COLOR)
    t0 = time.perf_counter()
    lines = []
    for b in sorted(detect(img), key=lambda b: (b[1], b[0])):
        t, c = recognize(img, b)
        if t.strip(): lines.append({'bbox': {'x0': b[0], 'y0': b[1], 'x1': b[2], 'y1': b[3]}, 'text': t, 'conf': c})
    print(json.dumps({'ms': round(1000 * (time.perf_counter() - t0)), 'lines': lines}, ensure_ascii=False), flush=True)
