/**
 * ADR-013 效能：在建置時把 CTC 的逐時間步 ArgMax／ReduceMax 接到 rec 圖的輸出上，
 * 讓瀏覽器只讀回 [N, T] 的索引與機率，不再讀回 [N, T, 18385]（每批約 188 MB）。
 * 輸入必須是已通過 SHA-256 驗證的官方 rec.onnx；輸出是衍生檔（不提交，建置時重新產生）。
 *
 * 做法（最小 protobuf 改寫，不需要 onnx 套件）：
 *  - ModelProto 的其他欄位原樣保留；只重寫 graph（欄位 7）。
 *  - graph：原有節點與其他欄位原樣保留，移除原輸出（欄位 12），
 *    在最後加上 ArgMax(axis=2, keepdims=0) 與 ReduceMax(axes=[2], keepdims=0)（opset 7 的屬性寫法），
 *    新輸出為 idx（int64 [N,T]）與 max（float [N,T]）。
 */

function readVarint(b, p) {
  let v = 0;
  let m = 1;
  let x;
  do {
    x = b[p++];
    v += (x & 0x7f) * m;
    m *= 128;
  } while (x & 0x80);
  return [v, p];
}

/** 逐欄位走訪，回傳 { f, start, end }（end = 下一欄位起點，含 key）以及長度型欄位的內容區間。 */
function* fields(b, s = 0, e = b.length) {
  let p = s;
  while (p < e) {
    const start = p;
    let k;
    [k, p] = readVarint(b, p);
    const f = Math.floor(k / 8);
    const w = k & 7;
    if (w === 0) [, p] = readVarint(b, p);
    else if (w === 1) p += 8;
    else if (w === 5) p += 4;
    else if (w === 2) {
      let n;
      [n, p] = readVarint(b, p);
      yield { f, w, start, s: p, e: p + n, end: p + n };
      p += n;
      continue;
    } else throw new Error(`unsupported wire type ${w}`);
    yield { f, w, start, end: p };
  }
}

function varint(n) {
  const out = [];
  let v = n;
  while (v > 0x7f) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return out;
}
const enc = new TextEncoder();
const key = (f, w) => varint(f * 8 + w);
const vField = (f, n) => [...key(f, 0), ...varint(n)];
const bField = (f, b) => [...key(f, 2), ...varint(b.length), ...b];
const sField = (f, s) => bField(f, [...enc.encode(s)]);
const attrInt = (name, v) => [...sField(1, name), ...vField(3, v), ...vField(20, 2)];
const attrInts = (name, vs) => [...sField(1, name), ...vs.flatMap((v) => vField(8, v)), ...vField(20, 7)];
const node = (op, input, output, attrs) => [
  ...sField(1, input),
  ...sField(2, output),
  ...sField(3, `anon_${op.toLowerCase()}`),
  ...sField(4, op),
  ...attrs.flatMap((a) => bField(5, a)),
];
const valueInfo = (name, elem, dims) => {
  const shape = dims.flatMap((d) => bField(1, sField(2, d)));
  return [...sField(1, name), ...bField(2, bField(1, [...vField(1, elem), ...bField(2, shape)]))];
};

/** 回傳 { bytes, from }：from 是原輸出名稱。 */
export function fuseArgmax(model) {
  const b = model instanceof Uint8Array ? model : new Uint8Array(model);
  const top = [...fields(b)];
  const graph = top.find((x) => x.f === 7);
  if (!graph) throw new Error('graph missing');
  const gf = [...fields(b, graph.s, graph.e)];
  const outs = gf.filter((x) => x.f === 12);
  if (outs.length !== 1) throw new Error(`expected 1 graph output, got ${outs.length}`);
  const nameField = [...fields(b, outs[0].s, outs[0].e)].find((x) => x.f === 1);
  const from = new TextDecoder().decode(b.subarray(nameField.s, nameField.e));
  if (gf.some((x) => x.f === 12 && false)) throw new Error('unreachable');

  const parts = [];
  for (const x of gf) if (x.f !== 12) parts.push(b.subarray(x.start, x.end));
  parts.push(
    new Uint8Array(bField(1, node('ArgMax', from, 'idx', [attrInt('axis', 2), attrInt('keepdims', 0)]))),
    new Uint8Array(bField(1, node('ReduceMax', from, 'max', [attrInts('axes', [2]), attrInt('keepdims', 0)]))),
    new Uint8Array(bField(12, valueInfo('idx', 7, ['N', 'T']))),
    new Uint8Array(bField(12, valueInfo('max', 1, ['N', 'T']))),
  );
  const gLen = parts.reduce((n, p) => n + p.length, 0);
  const gHead = new Uint8Array([...key(7, 2), ...varint(gLen)]);

  const out = [];
  for (const x of top) {
    if (x.f === 7) out.push(gHead, ...parts);
    else out.push(b.subarray(x.start, x.end));
  }
  const total = out.reduce((n, p) => n + p.length, 0);
  const bytes = new Uint8Array(total);
  let o = 0;
  for (const p of out) {
    bytes.set(p, o);
    o += p.length;
  }
  return { bytes, from };
}
