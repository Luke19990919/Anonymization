/**
 * 整頁張量對照（§M.10 第 3 項）：前端的 encodePage 和 Python（train_page.encode_pages）逐值比較。
 * 設定 SEMANTIC_PAGES_DIR 指向 AI 科學家交付的資料夾（含 model/、pages/p*）才會執行；資料不進 repo。
 * - 視窗：Python 照頁面順序取 boxes[:768]（p8）。模型對框的排列等變（AI 科學家 12-16：沒有框序號的位置 embedding），
 *   所以這裡用同樣的頁面順序逐值比對；前端實際照閱讀順序選視窗（方案 B），只在 > 768 框時選到的集合不同。
 * - 整數張量（ids、tmask、rule、rid、bmask）必須完全相同；浮點張量（geo、cxy、fr）容差 1e-6。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { encodePage, type ModelBox } from '../src/sender/semantic/features';
import { createTokenizer, parseVocab } from '../src/sender/semantic/tokenizer';

type Npy = { shape: number[]; data: BigInt64Array | Float32Array | Uint8Array };
function readNpy(path: string): Npy {
  const b = readFileSync(path);
  if (b.readUInt8(0) !== 0x93 || b.toString('latin1', 1, 6) !== 'NUMPY') throw new Error(`not npy: ${path}`);
  const major = b.readUInt8(6);
  const hlen = major === 1 ? b.readUInt16LE(8) : b.readUInt32LE(8);
  const start = (major === 1 ? 10 : 12) + hlen;
  const header = b.toString('latin1', major === 1 ? 10 : 12, start);
  const descr = /'descr':\s*'([^']+)'/.exec(header)![1]!;
  if (/'fortran_order':\s*True/.test(header)) throw new Error('fortran order');
  const shape = /'shape':\s*\(([^)]*)\)/.exec(header)![1]!.split(',').map((s) => s.trim()).filter(Boolean).map(Number);
  const raw = b.subarray(start);
  const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
  const data = descr === '<i8' ? new BigInt64Array(buf) : descr === '<f4' ? new Float32Array(buf) : descr === '|b1' ? new Uint8Array(buf) : null;
  if (!data) throw new Error(`dtype ${descr}`);
  return { shape, data };
}

const DIR = process.env.SEMANTIC_PAGES_DIR;
const PAGES = DIR && existsSync(join(DIR, 'pages')) ? readdirSync(join(DIR, 'pages')).filter((d) => /^p\d/.test(d)).sort() : [];

type Manifest = {
  tokenizer: { doLowerCase: boolean; tokenizeChineseChars: boolean; stripAccents: boolean; maxLen: number };
  reasonVocab: Record<string, number>;
  maxBoxes: number;
};

// 沒給 SEMANTIC_PAGES_DIR 時整段跳過；describe 本體在收集階段就會執行，所以不在這裡讀檔。
describe.skipIf(PAGES.length === 0)('整頁張量和 Python 逐值相同', () => {
  const dir = DIR ?? '';
  let manifest: Manifest;
  let tok: ReturnType<typeof createTokenizer>;
  let unk: number;
  beforeAll(() => {
    manifest = JSON.parse(readFileSync(join(dir, 'model', 'manifest.json'), 'utf8')) as Manifest;
    tok = createTokenizer(parseVocab(readFileSync(join(dir, 'model', 'vocab.txt'), 'utf8')), manifest.tokenizer);
    unk = manifest.reasonVocab['<unk>'] ?? 1;
  });

  it.each(PAGES)('%s', (slug) => {
    const pd = join(dir, 'pages', slug);
    const page = JSON.parse(readFileSync(join(pd, 'page.jsonl'), 'utf8').split('\n')[0]!) as {
      W: number;
      H: number;
      boxes: { t: string; x: number; y: number; w: number; h: number; f: number; rule: number; reason: string }[];
    };
    const fed = page.boxes.slice(0, manifest.maxBoxes);
    const boxes: ModelBox[] = fed.map((b) => ({ text: b.t, rect: { x: b.x, y: b.y, w: b.w, h: b.h }, fontPx: b.f }));
    const rule = fed.map((b) => b.rule);
    const rid = fed.map((b) => manifest.reasonVocab[b.reason] ?? unk); // untrainedReasons → <unk>（同 Python）
    const t = encodePage(boxes, page.W, page.H, tok, rule, rid);
    const meta = JSON.parse(readFileSync(join(pd, 'tensors.json'), 'utf8')) as { boxes_fed_to_model: number };
    expect(t.n).toBe(meta.boxes_fed_to_model);

    const ten = (name: string) => readNpy(join(pd, 'tensors', `${name}.npy`));
    const exact = (name: string, got: BigInt64Array | Uint8Array) => {
      const want = ten(name);
      expect(want.data.length, name).toBe(got.length);
      const bad: number[] = [];
      for (let i = 0; i < got.length && bad.length < 10; i++) if (BigInt(want.data[i]!) !== BigInt(got[i]!)) bad.push(i);
      expect(bad, name).toEqual([]);
    };
    const close = (name: string, got: Float32Array) => {
      const want = ten(name).data as Float32Array;
      expect(want.length, name).toBe(got.length);
      let worst = 0;
      for (let i = 0; i < got.length; i++) worst = Math.max(worst, Math.abs(want[i]! - got[i]!) / Math.max(1, Math.abs(want[i]!)));
      expect(worst, name).toBeLessThanOrEqual(1e-6);
    };
    exact('ids', t.ids);
    exact('tmask', t.tmask);
    exact('rule', t.rule);
    exact('rid', t.rid);
    exact('bmask', t.bmask);
    close('geo', t.geo);
    close('cxy', t.cxy);
    close('fr', t.fr);
  });
});
