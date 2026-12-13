/**
 * 在 GPU 上做 CTC 的逐時間步 argmax／max，避免把 [N, T, 18385] 的機率張量整個讀回 CPU
 * （16×160×18385×4 ≈ 188 MB／批）。這是我們自己用程式產生的 2 節點 ONNX 圖（opset 13）：
 *   probs[N,T,C] → ArgMax(axis=2, keepdims=0) → idx[N,T] (int64)
 *               → ReduceMax(axes=[2], keepdims=0) → max[N,T] (float)
 * 不含任何權重，不需要另外下載。
 */

function varint(n: number): number[] {
  const out: number[] = [];
  let v = n;
  while (v > 0x7f) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return out;
}
const enc = new TextEncoder();
const key = (field: number, wire: number) => varint((field << 3) | wire);
const vField = (field: number, n: number) => [...key(field, 0), ...varint(n)];
const bytesField = (field: number, b: number[] | Uint8Array) => [...key(field, 2), ...varint(b.length), ...b];
const strField = (field: number, s: string) => bytesField(field, enc.encode(s));

const FLOAT = 1;
const INT64 = 7;

function dimParam(name: string): number[] {
  return bytesField(1, strField(2, name)); // TensorShapeProto.dim { dim_param }
}
function valueInfo(name: string, elem: number, dims: string[]): number[] {
  const shape = dims.flatMap(dimParam);
  const tensor = [...vField(1, elem), ...bytesField(2, shape)];
  const type = bytesField(1, tensor);
  return [...strField(1, name), ...bytesField(2, type)];
}
function attrInt(name: string, v: number): number[] {
  return [...strField(1, name), ...vField(3, v), ...vField(20, 2)];
}
function attrInts(name: string, vs: number[]): number[] {
  return [...strField(1, name), ...vs.flatMap((v) => vField(8, v)), ...vField(20, 7)];
}
function node(op: string, input: string, output: string, attrs: number[][]): number[] {
  return [...strField(1, input), ...strField(2, output), ...strField(3, op.toLowerCase()), ...strField(4, op), ...attrs.flatMap((a) => bytesField(5, a))];
}

export function argmaxModel(): Uint8Array {
  const graph = [
    ...bytesField(1, node('ArgMax', 'probs', 'idx', [attrInt('axis', 2), attrInt('keepdims', 0)])),
    ...bytesField(1, node('ReduceMax', 'probs', 'max', [attrInts('axes', [2]), attrInt('keepdims', 0)])),
    ...strField(2, 'ctc_argmax'),
    ...bytesField(11, valueInfo('probs', FLOAT, ['N', 'T', 'C'])),
    ...bytesField(12, valueInfo('idx', INT64, ['N', 'T'])),
    ...bytesField(12, valueInfo('max', FLOAT, ['N', 'T'])),
  ];
  const model = [...vField(1, 8), ...strField(2, 'anon-web'), ...bytesField(7, graph), ...bytesField(8, [...strField(1, ''), ...vField(2, 13)])];
  return new Uint8Array(model);
}
