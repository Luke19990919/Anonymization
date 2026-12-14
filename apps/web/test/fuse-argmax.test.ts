// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as ort from 'onnxruntime-web';
import { fuseArgmax } from '../scripts/fuse-argmax.mjs';

// 最小 protobuf 編碼：做一個 opset 7、IR 3 的 Identity 模型（x[N,T,C] → probs），形狀與 rec 輸出相同
const enc = new TextEncoder();
const varint = (n: number): number[] => {
  const o: number[] = [];
  let v = n;
  while (v > 0x7f) {
    o.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  o.push(v);
  return o;
};
const key = (f: number, w: number) => varint(f * 8 + w);
const vF = (f: number, n: number) => [...key(f, 0), ...varint(n)];
const bF = (f: number, b: number[]) => [...key(f, 2), ...varint(b.length), ...b];
const sF = (f: number, s: string) => bF(f, [...enc.encode(s)]);
const vi = (name: string) => [...sF(1, name), ...bF(2, bF(1, [...vF(1, 1), ...bF(2, ['N', 'T', 'C'].flatMap((d) => bF(1, sF(2, d))))]))];
function identityModel(): Uint8Array {
  const graph = [...bF(1, [...sF(1, 'x'), ...sF(2, 'probs'), ...sF(4, 'Identity')]), ...sF(2, 'g'), ...bF(11, vi('x')), ...bF(12, vi('probs'))];
  return new Uint8Array([...vF(1, 3), ...bF(7, graph), ...bF(8, [...sF(1, ''), ...vF(2, 7)])]);
}

describe('build-time ArgMax fusion into rec (ADR-013 perf: read back [N,T], not [N,T,C])', () => {
  it('replaces the single output with idx (int64) and max (float) computed over the last axis', async () => {
    const { bytes, from } = fuseArgmax(identityModel());
    expect(from).toBe('probs');
    const s = await ort.InferenceSession.create(bytes);
    expect([...s.outputNames].sort()).toEqual(['idx', 'max']);
    // N=2, T=3, C=4
    const rows = [
      [0.1, 0.7, 0.1, 0.1],
      [0.9, 0.05, 0.03, 0.02],
      [0.2, 0.2, 0.5, 0.1],
      [0.25, 0.25, 0.25, 0.25],
      [0, 0, 0, 1],
      [0.3, 0.4, 0.2, 0.1],
    ];
    const r = await s.run({ x: new ort.Tensor('float32', Float32Array.from(rows.flat()), [2, 3, 4]) });
    expect(r.idx!.dims).toEqual([2, 3]);
    expect(r.idx!.type).toBe('int64');
    expect([...(r.idx!.data as BigInt64Array)].map(Number)).toEqual([1, 0, 2, 0, 3, 1]);
    expect([...(r.max!.data as Float32Array)]).toEqual(rows.map((p) => Math.fround(Math.max(...p))));
  });

  it('refuses graphs it cannot fuse safely', () => {
    expect(() => fuseArgmax(new Uint8Array([...vF(1, 3)]))).toThrow(/graph missing/);
  });
});
