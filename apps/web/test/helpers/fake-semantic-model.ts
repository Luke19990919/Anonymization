/**
 * CI 用的小型假語意模型（ADR-013 補充 E：模型檔不進 repo，CI 用假模型測載入流程）。
 * 在測試時產生，不提交任何 .onnx 檔，不新增依賴：用最小的 protobuf 寫入器組出合法的 ONNX ModelProto。
 *
 * 圖：輸入名稱與形狀和真模型相同（ids、tmask、geo、cxy、fr、rule、rid、bmask，框數維度 N 是動態的），
 * prob = Sigmoid(ReduceSum(geo, axes=[2], keepdims=0)) → [1, N]。其他輸入不參與計算（ORT 允許）。
 */
import { createHash } from 'node:crypto';
import { WEB_FONT_K } from '../../src/sender/segments';

const enc = new TextEncoder();

function varint(n: number): number[] {
  const out: number[] = [];
  let v = n;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return out;
}
const key = (field: number, wire: number) => varint(field * 8 + wire);
const vField = (field: number, n: number) => [...key(field, 0), ...varint(n)];
const lField = (field: number, bytes: ArrayLike<number>) => [...key(field, 2), ...varint(bytes.length), ...Array.from(bytes)];
const sField = (field: number, s: string) => lField(field, enc.encode(s));

const FLOAT = 1;
const INT64 = 7;
const BOOL = 9;

/** ValueInfoProto：dims 中的字串是 dim_param（動態），數字是 dim_value。 */
function valueInfo(name: string, elem: number, dims: (number | string)[]): number[] {
  const shape = dims.flatMap((d) => lField(1, typeof d === 'number' ? vField(1, d) : sField(2, d)));
  const tensor = [...vField(1, elem), ...lField(2, shape)];
  const type = lField(1, tensor);
  return [...sField(1, name), ...lField(2, type)];
}

function node(op: string, inputs: string[], outputs: string[], attrs: number[][] = []): number[] {
  return [...inputs.flatMap((i) => sField(1, i)), ...outputs.flatMap((o) => sField(2, o)), ...sField(3, `${op}_0`), ...sField(4, op), ...attrs.flatMap((a) => lField(5, a))];
}

/** AttributeProto INTS（type = 7）／INT（type = 2）。 */
const intsAttr = (name: string, vals: number[]) => [...sField(1, name), ...vals.flatMap((v) => vField(8, v)), ...vField(20, 7)];
const intAttr = (name: string, v: number) => [...sField(1, name), ...vField(3, v), ...vField(20, 2)];

export function fakeSemanticOnnx(maxLen = 16): Uint8Array {
  const inputs: [string, number, (number | string)[]][] = [
    ['ids', INT64, [1, 'N', maxLen]],
    ['tmask', BOOL, [1, 'N', maxLen]],
    ['geo', FLOAT, [1, 'N', 6]],
    ['cxy', FLOAT, [1, 'N', 4]],
    ['fr', FLOAT, [1, 'N']],
    ['rule', INT64, [1, 'N']],
    ['rid', INT64, [1, 'N']],
    ['bmask', BOOL, [1, 'N']],
  ];
  const graph = [
    ...lField(1, node('ReduceSum', ['geo'], ['s'], [intsAttr('axes', [2]), intAttr('keepdims', 0)])),
    ...lField(1, node('Sigmoid', ['s'], ['prob'])),
    ...sField(2, 'fake_semantic'),
    ...inputs.flatMap(([n, e, d]) => lField(11, valueInfo(n, e, d))),
    ...lField(12, valueInfo('prob', FLOAT, [1, 'N'])),
  ];
  // opset 11：ReduceSum 的 axes 還是屬性
  const model = [...vField(1, 7), ...sField(2, 'anon-fake'), ...lField(7, graph), ...lField(8, [...sField(1, ''), ...vField(2, 11)])];
  return new Uint8Array(model);
}

export const FAKE_VOCAB = ['[PAD]', '[UNK]', '[CLS]', '[SEP]', 'a', 'b', '電', '話'].join('\n') + '\n';

const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');

/** 組出和規則指紋綁定的 manifest＋鎖檔（rules 由呼叫端傳入：通常是目前原始碼的指紋）。 */
export function fakeSemanticBundle(
  rules: { algorithm: string; digest: string; reasonsSha256: string },
  reasonVocab: Record<string, number>,
  untrainedReasons: string[] = [],
  preprocess: { fontPxScale: number; digest?: string } = { fontPxScale: WEB_FONT_K },
) {
  const model = fakeSemanticOnnx();
  const vocab = enc.encode(FAKE_VOCAB);
  const manifest = {
    format: 1,
    model: { file: 'page.fp16.onnx', sha256: sha(model), bytes: model.length, dtype: 'fp16' },
    tokenizer: { file: 'vocab.txt', sha256: sha(vocab), bytes: vocab.length, doLowerCase: true, tokenizeChineseChars: true, stripAccents: true, maxLen: 16 },
    rules: { algorithm: rules.algorithm, digest: rules.digest, reasonsSha256: rules.reasonsSha256 },
    reasonVocab,
    untrainedReasons,
    threshold: 0.9,
    maxBoxes: 768,
    features: 'fr=glyph-v1',
    preprocess,
  };
  const manifestBytes = enc.encode(JSON.stringify(manifest, null, 1));
  const lock = {
    manifest: { sha256: sha(manifestBytes), bytes: manifestBytes.length },
    model: { sha256: manifest.model.sha256, bytes: manifest.model.bytes },
    tokenizer: { sha256: manifest.tokenizer.sha256, bytes: manifest.tokenizer.bytes },
    rules: { digest: rules.digest, reasonsSha256: rules.reasonsSha256 },
  };
  return { model, vocab, manifest, manifestBytes, lock };
}
