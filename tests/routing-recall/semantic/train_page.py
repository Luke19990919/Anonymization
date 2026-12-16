"""
語意模型第二輪（ADR-013 §10）：整頁 token classification（「token」＝一個 OCR 方框）。

架構（為了瀏覽器延遲，400 框 < 100 ms）：
  1. 方框文字編碼：每框最多 L 個字元 token（rbt3 的 BERT 中文詞表），嵌入以 rbt3 詞嵌入的 PCA 初始化（D 維），
     1 層 transformer，遮罩平均 → 方框向量。
  2. 加上版面特徵：量化的 x0,y0,x1,y1,w,h 嵌入（LayoutLM 式）、字級／頁面中位字級、規則判定（遮／留）與理由代碼嵌入。
  3. 整頁 transformer（K 層）：注意力加上「相對位置偏置」，依兩框的垂直距離（以中位框高為單位）與水平距離分桶，
     讓模型學到「左邊的標籤」「上方的欄標題」「同一張卡片」之類的關係。
  4. 每框輸出 logit：需要遮蔽的機率。
決策：最終遮罩 ＝ 規則遮罩 ∪（模型機率 ≥ 門檻）。模型只能加遮，不能推翻規則。

checkpoint／resume：每 --ckpt-every 步與每個 epoch 結束，原子寫入 out/ckpt.pt（模型、optimizer、scheduler、步數、
亂數狀態、設定、詞表）。中斷後以相同參數加 --resume 繼續；資料順序由 (seed, epoch) 決定，所以恢復後與不中斷完全一致。

用法：
  python train_page.py --train a.jsonl b.jsonl x.jsonl --eval dev-eval.jsonl --out <dir> [--epochs 4] [--resume]
  python train_page.py --eval dev-eval.jsonl --out <dir> --eval-only     # 只用最後的 checkpoint 評估
權重只放在 --out（暫存區），不進 repo。只在 dev 上評估；holdout-C 凍結。
"""
import argparse, collections, json, math, os, random, time
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

ap = argparse.ArgumentParser()
ap.add_argument('--train', nargs='*', default=[])
ap.add_argument('--eval', nargs='*', default=[])
ap.add_argument('--out', required=True)
ap.add_argument('--base', default='hfl/rbt3')
ap.add_argument('--epochs', type=int, default=4)
ap.add_argument('--bs', type=int, default=16, help='每批頁數')
ap.add_argument('--lr', type=float, default=3e-4)
ap.add_argument('--dim', type=int, default=256)
ap.add_argument('--layers', type=int, default=4)
ap.add_argument('--heads', type=int, default=8)
ap.add_argument('--maxlen', type=int, default=16, help='每框最多字元 token')
ap.add_argument('--maxboxes', type=int, default=512)
ap.add_argument('--box-budget', type=int, default=4096, help='一次前向最多幾個（含 padding 的）方框；超過就拆成小批並累積梯度，數學上等同整批（避免 MPS 記憶體不足）')
ap.add_argument('--pos-weight', type=float, default=2.0)
ap.add_argument('--no-rule', action='store_true', help='模型輸入不含規則判定與理由代碼')
ap.add_argument('--seed', type=int, default=0)
ap.add_argument('--log-every', type=int, default=50)
ap.add_argument('--ckpt-every', type=int, default=200)
ap.add_argument('--resume', action='store_true')
ap.add_argument('--eval-only', action='store_true')
ap.add_argument('--max-steps', type=int, default=0, help='只跑這麼多步就停（計時用；會照常存 checkpoint）')
ap.add_argument('--per-source-train', type=int, default=0, help='每個訓練檔最多取幾頁（0＝全部）')
ap.add_argument('--label-smoothing', type=float, default=0.0, help='第五輪副實驗：目標改成 y(1-ε)+ε/2（0＝不用；權重仍依原始 y）')
ap.add_argument('--rule-dropout', type=float, default=0.0, help='第六輪附帶實驗（§M，PM 核准，不進主線）：訓練時每個規則判遮的框以機率 p 藏起旗標（rule=0、理由改成 NO_RULE，'
                '同第五輪藏旗標探針的做法），逼模型從文字學。用獨立的亂數產生器（seed、step、小批序號），p=0 時和原本逐位元組相同')
ap.add_argument('--unk-reason', type=float, default=0.0, help='第八輪（PM 2026-12-16）：訓練時每個框以機率 p 把理由代碼換成 <unk>（id 1；規則旗標不變），'
                '讓 <unk> 的 embedding 有學到東西（執行期遇到沒訓練過的理由就送 <unk>）。用獨立的亂數產生器，p=0 時和原本逐位元組相同')
a = ap.parse_args()
os.makedirs(a.out, exist_ok=True)
CKPT = os.path.join(a.out, 'ckpt.pt')
DEV = torch.device('mps' if torch.backends.mps.is_available() else 'cpu')

from transformers import AutoTokenizer, AutoModel
tok = AutoTokenizer.from_pretrained(a.base)
NQ = 64  # 座標量化桶數
DYB, DXB = 13, 13  # 相對位置桶數

# ---------------- 資料 ----------------
def read_pages(paths, limit=0):
    pages = []
    for p in paths:
        n = 0
        for line in open(p, encoding='utf8'):
            if not line.strip(): continue
            pages.append(json.loads(line)); n += 1
            if limit and n >= limit: break
    return pages

def encode_pages(pages, reason_vocab, grow):
    texts = [b['t'] for pg in pages for b in pg['boxes']]
    ids = tok(texts, add_special_tokens=False, truncation=True, max_length=a.maxlen)['input_ids'] if texts else []
    k = 0; out = []
    for pg in pages:
        bx = pg['boxes'][: a.maxboxes]
        n_all = len(pg['boxes'])
        tid = ids[k: k + n_all][: a.maxboxes]; k += n_all
        W, H = float(pg['W']), float(pg['H'])
        fs = sorted(b['f'] for b in bx) or [16]; medf = fs[len(fs) // 2]
        hs = sorted(b['h'] for b in bx) or [16]; medh = max(1.0, hs[len(hs) // 2])
        rid = []
        for b in bx:
            r = b['reason']
            if r not in reason_vocab:
                if grow: reason_vocab[r] = len(reason_vocab)
            rid.append(reason_vocab.get(r, 1))  # 1 = 未知理由
        out.append(dict(
            ids=[t if t else [tok.unk_token_id] for t in tid],
            geo=np.array([[b['x'] / W, b['y'] / H, (b['x'] + b['w']) / W, (b['y'] + b['h']) / H, b['w'] / W, b['h'] / H] for b in bx], np.float32),
            cxy=np.array([[(b['x'] + b['w'] / 2) / medh, (b['y'] + b['h'] / 2) / medh, b['x'] / medh, (b['x'] + b['w']) / medh] for b in bx], np.float32),
            fr=np.array([b['f'] / medf for b in bx], np.float32),
            rule=np.array([b['rule'] for b in bx], np.int64), rid=np.array(rid, np.int64),
            y=np.array([b['y_'] for b in bx], np.float32), opt=np.array([b['opt'] for b in bx], np.int64),
            kind=[b['kind'] for b in bx], source=pg['source'], layout=pg['layout'],
        ))
    return out

def chunks(batch):
    """依方框數拆小批：每小批的 頁數 × 最大框數 ≤ --box-budget（至少一頁）。"""
    out, cur = [], []
    for p in sorted(batch, key=lambda p: len(p['ids'])):
        if cur and (len(cur) + 1) * len(p['ids']) > a.box_budget: out.append(cur); cur = []
        cur.append(p)
    if cur: out.append(cur)
    return out

def collate(batch):
    B = len(batch); N = max(len(p['ids']) for p in batch); L = a.maxlen
    ids = torch.zeros(B, N, L, dtype=torch.long); tmask = torch.zeros(B, N, L, dtype=torch.bool)
    geo = torch.zeros(B, N, 6); cxy = torch.zeros(B, N, 4); fr = torch.ones(B, N)
    rule = torch.zeros(B, N, dtype=torch.long); rid = torch.zeros(B, N, dtype=torch.long)
    y = torch.zeros(B, N); lmask = torch.zeros(B, N, dtype=torch.bool); bmask = torch.zeros(B, N, dtype=torch.bool)
    for i, p in enumerate(batch):
        n = len(p['ids'])
        for j, t in enumerate(p['ids']):
            ids[i, j, : len(t)] = torch.tensor(t); tmask[i, j, : len(t)] = True
        geo[i, :n] = torch.from_numpy(p['geo']); cxy[i, :n] = torch.from_numpy(p['cxy']); fr[i, :n] = torch.from_numpy(p['fr'])
        rule[i, :n] = torch.from_numpy(p['rule']); rid[i, :n] = torch.from_numpy(p['rid'])
        y[i, :n] = torch.from_numpy(p['y']); bmask[i, :n] = True
        lmask[i, :n] = torch.from_numpy(p['opt'] == 0)
    return dict(ids=ids, tmask=tmask, geo=geo, cxy=cxy, fr=fr, rule=rule, rid=rid, y=y, lmask=lmask, bmask=bmask)

# ---------------- 模型 ----------------
def rel_buckets(cxy):
    """cxy: [B,N,4]（以中位框高為單位的 cx, cy, x0, x1）→ dy 桶、dx 桶 [B,N,N]。"""
    cy = cxy[..., 1]
    dy = (cy[:, None, :] - cy[:, :, None]).round().clamp(-6, 6) + 6  # j 相對 i
    # 水平：j 的右緣到 i 的左緣（j 在左）或 j 的左緣到 i 的右緣（j 在右）；重疊為 0
    gap_l = cxy[:, :, None, 2] - cxy[:, None, :, 3]  # >0：j 在 i 左邊
    gap_r = cxy[:, None, :, 2] - cxy[:, :, None, 3]  # >0：j 在 i 右邊
    d = torch.where(gap_l > 0, -gap_l, torch.where(gap_r > 0, gap_r, torch.zeros_like(gap_l)))
    dx = torch.sign(d) * torch.clamp(torch.floor(torch.log2(1 + d.abs())), max=6) + 6
    return dy.long(), dx.long()

class RelLayer(nn.Module):
    def __init__(s, D, H):
        super().__init__(); s.H = H; s.qkv = nn.Linear(D, 3 * D); s.o = nn.Linear(D, D)
        s.bias = nn.Parameter(torch.zeros(H, DYB * DXB)); s.n1 = nn.LayerNorm(D); s.n2 = nn.LayerNorm(D)
        s.ff = nn.Sequential(nn.Linear(D, 2 * D), nn.GELU(), nn.Linear(2 * D, D)); s.drop = nn.Dropout(0.1)
    def forward(s, x, rb, kpm):
        B, N, D = x.shape; h = s.n1(x)
        q, k, v = s.qkv(h).view(B, N, 3, s.H, D // s.H).permute(2, 0, 3, 1, 4)
        att = (q @ k.transpose(-1, -2)) / math.sqrt(D // s.H)
        att = att + s.bias[:, rb].permute(1, 0, 2, 3)  # [B,H,N,N]
        att = att.masked_fill(~kpm[:, None, None, :], -1e4)
        o = (att.softmax(-1) @ v).transpose(1, 2).reshape(B, N, D)
        x = x + s.drop(s.o(o))
        return x + s.drop(s.ff(s.n2(x)))

class PageModel(nn.Module):
    def __init__(s, vocab, D, layers, heads, nreason, L, emb_init=None):
        super().__init__()
        s.emb = nn.Embedding(vocab, D)
        if emb_init is not None: s.emb.weight.data.copy_(emb_init)
        s.cpos = nn.Embedding(L, D)
        s.cenc = nn.TransformerEncoderLayer(D, 4, 2 * D, 0.1, batch_first=True, norm_first=True)
        s.geo = nn.ModuleList([nn.Embedding(NQ, D) for _ in range(6)])
        s.feat = nn.Linear(1, D); s.rule = nn.Embedding(2, D); s.reason = nn.Embedding(nreason, D)
        s.layers = nn.ModuleList([RelLayer(D, heads) for _ in range(layers)])
        s.norm = nn.LayerNorm(D); s.head = nn.Linear(D, 1)
    def forward(s, ids, tmask, geo, cxy, fr, rule, rid, bmask, use_rule=True):
        B, N, L = ids.shape
        e = s.emb(ids.view(B * N, L)) + s.cpos.weight[None, :L]
        tm0 = tmask.view(B * N, L)
        # 空框（padding）至少留第一個位置，避免整列被遮罩（不用 in-place，ONNX 才能匯出）
        first = torch.zeros_like(tm0); first[:, 0] = True
        tm = tm0 | (first & ~tm0.any(-1, keepdim=True))
        h = s.cenc(e, src_key_padding_mask=~tm)
        tmf = tm.float().unsqueeze(-1)
        bv = (h * tmf).sum(1) / tmf.sum(1)
        x = bv.view(B, N, -1)
        q = (geo.clamp(0, 1) * (NQ - 1)).round().long()
        for i in range(6): x = x + s.geo[i](q[..., i])
        x = x + s.feat(torch.log(fr.clamp(0.25, 4)).unsqueeze(-1))
        if use_rule: x = x + s.rule(rule) + s.reason(rid)
        dy, dx = rel_buckets(cxy)
        rb = dy * DXB + dx
        for l in s.layers: x = l(x, rb, bmask)
        return s.head(s.norm(x)).squeeze(-1)

def build_emb_init(D):
    base = AutoModel.from_pretrained(a.base)
    W = base.get_input_embeddings().weight.detach().float()
    Wc = W - W.mean(0, keepdim=True)
    U, S, V = torch.pca_lowrank(Wc, q=D, center=False)
    E = Wc @ V[:, :D]
    return E / E.std() * 0.5

# ---------------- 評估 ----------------
SENS_KINDS_ORDER = ['id_number', 'phone', 'email', 'account', 'card', 'password', 'pii_value', 'input_value', 'balance_labeled', 'balance_unlabeled', 'notification_text']

@torch.no_grad()
def predict(model, data):
    model.eval(); probs = []
    for i in range(0, len(data), 32):
        got = {}
        for c in chunks(data[i: i + 32]):
            t = {k: v.to(DEV) for k, v in collate(c).items()}
            lg = model(t['ids'], t['tmask'], t['geo'], t['cxy'], t['fr'], t['rule'], t['rid'], t['bmask'], not a.no_rule)
            pr = torch.sigmoid(lg).float().cpu().numpy()
            for j, p in enumerate(c): got[id(p)] = pr[j, : len(p['ids'])]
        for p in data[i: i + 32]: probs.append(got[id(p)])
    model.train(); return probs

def score(data, probs, th):
    """th=None：只用規則。否則：規則 ∪ (p ≥ th)。optional 方框不計。"""
    per = collections.defaultdict(lambda: [0, 0]); keep_ok = keep_n = over = non = 0; gain = 0
    for p, pr in zip(data, probs):
        for j in range(len(p['ids'])):
            if p['opt'][j]: continue
            r = bool(p['rule'][j]); m = bool(r or (th is not None and pr[j] >= th))
            k = p['kind'][j]
            if p['y'][j] > 0:
                per[k][0] += int(m); per[k][1] += 1; gain += int(m and not r)
            else:
                non += 1; over += int(m)
                if k == 'other_amount': keep_n += 1; keep_ok += int(not m)
    tp = sum(v[0] for v in per.values()); n = sum(v[1] for v in per.values())
    return {'threshold': th, 'recall': tp / n if n else None, 'sens_n': n, 'gain_boxes': gain,
            'per_kind': {k: round(per[k][0] / per[k][1], 4) for k in SENS_KINDS_ORDER if per[k][1]},
            'per_kind_n': {k: per[k] for k in SENS_KINDS_ORDER if per[k][1]},
            'other_amount_retention': keep_ok / keep_n if keep_n else None, 'overmask': over / non if non else None, 'nonsens_n': non}

def evaluate(model, path, reason_vocab):
    data = encode_pages(read_pages([path]), reason_vocab, grow=False)
    probs = predict(model, data)
    pages = read_pages([path])
    truncated = sum(max(0, len(pg['boxes']) - a.maxboxes) for pg in pages)  # 超過 maxboxes 的方框不會被評分，必須回報
    np.save(os.path.join(a.out, 'probs-' + os.path.basename(path).replace('.jsonl', '') + '.npy'), np.array(probs, dtype=object), allow_pickle=True)
    res = {'eval': os.path.basename(path), 'pages': len(data), 'truncated_boxes': truncated, 'rule_only': score(data, probs, None),
           'union': [score(data, probs, th) for th in (0.5, 0.7, 0.8, 0.9, 0.95)]}
    # 依來源版型分層（給錯誤分析用）
    by_layout = collections.defaultdict(list)
    for d, p in zip(data, probs): by_layout[d['layout']].append((d, p))
    res['union0.9_by_layout'] = {L: {k: score([x[0] for x in v], [x[1] for x in v], 0.9)[k] for k in ('recall', 'overmask')} | {'rule_recall': score([x[0] for x in v], [x[1] for x in v], None)['recall']} for L, v in sorted(by_layout.items())}
    return res

# ---------------- 主程式 ----------------
def save_ckpt(state):
    tmp = CKPT + '.tmp'; torch.save(state, tmp); os.replace(tmp, CKPT)

def main():
    torch.manual_seed(a.seed); random.seed(a.seed); np.random.seed(a.seed)
    if a.eval_only or (a.resume and os.path.exists(CKPT)):
        ck = torch.load(CKPT, map_location='cpu', weights_only=False)
        reason_vocab = ck['reason_vocab']; cfg = ck['cfg']
    else:
        ck = None; reason_vocab = {'<pad>': 0, '<unk>': 1}; cfg = dict(dim=a.dim, layers=a.layers, heads=a.heads, maxlen=a.maxlen)

    train = []
    if not a.eval_only:
        t0 = time.time()
        for p in a.train: train += encode_pages(read_pages([p], a.per_source_train), reason_vocab, grow=(ck is None))
        print(f'train pages {len(train)} boxes {sum(len(p["ids"]) for p in train)} sources {collections.Counter(p["source"] for p in train)} encode {time.time()-t0:.0f}s', flush=True)
        # 第八輪：訓練資料裡每個理由代碼出現的框數（§O 要列；manifest 的 untrainedReasons ＝ 必要代碼中這裡是 0 的）
        inv = {v: k for k, v in reason_vocab.items()}
        rc = collections.Counter()
        for p in train: rc.update(inv.get(int(r), '<unk>') for r in p['rid'])
        json.dump({'reason_counts': dict(sorted(rc.items(), key=lambda kv: -kv[1])), 'reason_vocab': reason_vocab, 'unk_reason': a.unk_reason},
                  open(os.path.join(a.out, 'reason_counts.json'), 'w'), ensure_ascii=False, indent=1)

    model = PageModel(tok.vocab_size, cfg['dim'], cfg['layers'], cfg['heads'], max(64, len(reason_vocab) + 8), cfg['maxlen'],
                      emb_init=None if ck else build_emb_init(cfg['dim'])).to(DEV)
    if ck: model.load_state_dict(ck['model'])
    print(f'params {sum(p.numel() for p in model.parameters())/1e6:.2f}M device {DEV}', flush=True)

    if not a.eval_only:
        spe = math.ceil(len(train) / a.bs); total = spe * a.epochs
        opt = torch.optim.AdamW(model.parameters(), lr=a.lr, weight_decay=0.01)
        sch = torch.optim.lr_scheduler.LambdaLR(opt, lambda s: min(1.0, (s + 1) / max(1, int(0.05 * total))) * max(0.0, (total - s) / total))
        step = 0
        if ck and 'opt' in ck:
            opt.load_state_dict(ck['opt']); sch.load_state_dict(ck['sch']); step = ck['step']
            torch.set_rng_state(ck['rng_torch'])
            if DEV.type == 'mps' and ck.get('rng_mps') is not None: torch.mps.set_rng_state(ck['rng_mps'])
            random.setstate(ck['rng_py']); np.random.set_state(ck['rng_np'])
            print(f'resumed at step {step}/{total}', flush=True)
        model.train(); t0 = time.time(); run_loss = 0.0; done_steps = 0
        while step < total:
            ep = step // spe; within = step % spe
            order = np.random.RandomState(a.seed * 1000 + ep).permutation(len(train))
            for bi in range(within, spe):
                b = [train[i] for i in order[bi * a.bs: (bi + 1) * a.bs]]
                # 整批的權重總和先算好，各小批的損失除以同一個分母，梯度累積起來就等於整批一次算
                tb = [collate(c) for c in chunks(b)]
                wsum = sum((torch.where(c['y'] > 0, a.pos_weight, 1.0) * c['lmask'].float()).sum() for c in tb).clamp(min=1).item()
                loss = 0.0
                for ci, c in enumerate(tb):
                    if a.rule_dropout > 0:
                        g = torch.Generator().manual_seed(a.seed * 1_000_003 + step * 131 + ci)
                        hit = (c['rule'] == 1) & (torch.rand(c['rule'].shape, generator=g) < a.rule_dropout)
                        c = dict(c, rule=torch.where(hit, torch.zeros_like(c['rule']), c['rule']), rid=torch.where(hit, torch.full_like(c['rid'], reason_vocab.get('NO_RULE', 1)), c['rid']))
                    if a.unk_reason > 0:
                        gu = torch.Generator().manual_seed(a.seed * 2_000_003 + step * 137 + ci)
                        hu = c['bmask'] & (torch.rand(c['rid'].shape, generator=gu) < a.unk_reason)
                        c = dict(c, rid=torch.where(hu, torch.ones_like(c['rid']), c['rid']))
                    t = {k: v.to(DEV) for k, v in c.items()}
                    lg = model(t['ids'], t['tmask'], t['geo'], t['cxy'], t['fr'], t['rule'], t['rid'], t['bmask'], not a.no_rule)
                    w = torch.where(t['y'] > 0, a.pos_weight, 1.0) * t['lmask'].float()
                    tgt = t['y'] * (1 - a.label_smoothing) + 0.5 * a.label_smoothing if a.label_smoothing > 0 else t['y']
                    part = (F.binary_cross_entropy_with_logits(lg, tgt, reduction='none') * w).sum() / wsum
                    part.backward(); loss = loss + part.detach()
                torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
                opt.step(); sch.step(); opt.zero_grad(); step += 1; done_steps += 1; run_loss += loss.item()
                if step % a.log_every == 0:
                    el = time.time() - t0
                    print(f'ep {ep} step {step}/{total} loss {run_loss/a.log_every:.4f} {el:.0f}s ({el/done_steps:.2f}s/step, eta {(total-step)*el/done_steps/60:.1f} min)', flush=True); run_loss = 0.0
                last = step >= total or (a.max_steps and done_steps >= a.max_steps)
                if step % a.ckpt_every == 0 or bi == spe - 1 or last:
                    if DEV.type == 'mps': torch.mps.empty_cache()
                    save_ckpt(dict(model=model.state_dict(), opt=opt.state_dict(), sch=sch.state_dict(), step=step, total=total,
                                   rng_torch=torch.get_rng_state(), rng_mps=(torch.mps.get_rng_state() if DEV.type == 'mps' else None), rng_py=random.getstate(), rng_np=np.random.get_state(),
                                   reason_vocab=reason_vocab, cfg=cfg, args=vars(a)))
                if last: break
            if a.max_steps and done_steps >= a.max_steps:
                print(f'stopped after --max-steps {a.max_steps}; resume with --resume', flush=True); return
        print(f'train done {time.time()-t0:.0f}s', flush=True)

    results = {'args': vars(a), 'params': sum(p.numel() for p in model.parameters()), 'evals': [evaluate(model, p, reason_vocab) for p in a.eval]}
    json.dump(results, open(os.path.join(a.out, 'result.json'), 'w'), ensure_ascii=False, indent=1)
    for r in results['evals']:
        ro = r['rule_only']; print(f"== {r['eval']}: rule recall {ro['recall']:.4%} keep {ro['other_amount_retention']} over {ro['overmask']:.4%}")
        for u in r['union']: print(f"   union th={u['threshold']}: recall {u['recall']:.4%} (+{u['gain_boxes']} boxes) keep {u['other_amount_retention']:.4%} over {u['overmask']:.4%}")

if __name__ == '__main__':
    main()
