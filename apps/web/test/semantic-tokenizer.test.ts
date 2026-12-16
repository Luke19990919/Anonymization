/**
 * 語意模型斷詞器（§M.10 第 3 項）。
 * - 內建案例：用極小的假 vocab 驗證每一個步驟（不含真的 hfl/rbt3 vocab）。
 * - 逐 token 比對：設定 SEMANTIC_TOKENIZER_DIR（AI 科學家交付的資料夾，格式見下方）時，
 *   讀 AI 科學家用 Python（HF AutoTokenizer）產生的向量逐條比對；檔案不進 repo，沒設定就略過。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTokenizer, normalize, parseVocab, preTokenize, type TokenizerConfig } from '../src/sender/semantic/tokenizer';

const CFG: TokenizerConfig = { doLowerCase: true, tokenizeChineseChars: true, stripAccents: null, maxLen: 16 };
const VOCAB = ['[PAD]', '[UNK]', '[CLS]', '[SEP]', '電', '話', '：', '0', '##9', '##12', '09', 'cafe', 'un', '##aff', '##able', ',', '.', 'a', '##b', '-', '帳', '號', '##c'];
const vocab = parseVocab(VOCAB.join('\n') + '\n');
const tok = createTokenizer(vocab, CFG);
const id = (s: string) => vocab.get(s)!;

describe('normalize／preTokenize', () => {
  it('CJK 每字自成一詞、全形冒號是標點', () => {
    expect(preTokenize(normalize('電話：0912', CFG))).toEqual(['電', '話', '：', '0912']);
  });
  it('小寫並去重音（lowercase 時 strip_accents 預設跟著開）', () => {
    expect(normalize('CAFÉ', CFG)).toBe('cafe');
    expect(normalize('CAFÉ', { ...CFG, stripAccents: false })).toBe('café');
    expect(normalize('CAFÉ', { ...CFG, doLowerCase: false })).toBe('CAFÉ');
  });
  it('控制字元與零寬字元去掉，各種空白都切詞', () => {
    expect(preTokenize(normalize('a​b\u0000c�', CFG))).toEqual(['abc']);
    expect(preTokenize(normalize('a　b\tc d\ne', CFG))).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
  it('ASCII 與 Unicode 標點各自成詞', () => {
    expect(preTokenize(normalize('a-b,c.「d」', CFG))).toEqual(['a', '-', 'b', ',', 'c', '.', '「', 'd', '」']);
  });
});

describe('WordPiece', () => {
  it('最長匹配，後續片段加 ##', () => {
    expect(tok.encode('unaffable')).toEqual([id('un'), id('##aff'), id('##able')]);
    expect(tok.encode('0912')).toEqual([id('09'), id('##12')]);
    expect(tok.encode('電話：0912')).toEqual([id('電'), id('話'), id('：'), id('09'), id('##12')]);
  });
  it('任何片段找不到 → 整詞 [UNK]（不是部分片段）', () => {
    expect(tok.encode('unaffablez')).toEqual([id('[UNK]')]);
    expect(tok.encode('帳號 x')).toEqual([id('帳'), id('號'), id('[UNK]')]);
  });
  it('詞長超過 100 字元 → [UNK]', () => {
    expect(tok.encode('a' + 'b'.repeat(100))).toEqual([id('[UNK]')]);
    expect(tok.encode('a' + 'b'.repeat(99))).toEqual([id('a'), ...Array(99).fill(id('##b'))].slice(0, 16));
  });
  it('截斷到 maxLen；空字串回傳空陣列（由特徵編碼換成 [unk]）', () => {
    expect(tok.encode('a '.repeat(40))).toHaveLength(16);
    expect(tok.encode('')).toEqual([]);
    expect(tok.encode('​ \t')).toEqual([]);
  });
  it('vocab 沒有 [UNK] 就拒絕建立', () => {
    expect(() => createTokenizer(parseVocab('a\nb\n'), CFG)).toThrow('vocab_missing_unk');
  });
});

/**
 * AI 科學家交付的資料夾（例如 r8/fe/）：
 * - 向量：tokenizer-vectors.jsonl 或 vectors.jsonl（{t, ids}，ids 已把空結果換成 [100]）；
 * - vocab：model/vocab.txt、tokenizer/vocab.txt 或 vocab.txt；
 * - 設定：model/manifest.json 的 tokenizer（和瀏覽器載入時用的同一份），沒有就用預設 CFG。
 *   HF 的 tokenizer.json 格式不同，不讀。
 */
const DIR = process.env.SEMANTIC_TOKENIZER_DIR;
const pick = (dir: string, names: string[]) => names.map((n) => join(dir, n)).find((p) => existsSync(p));
const VEC = DIR ? pick(DIR, ['tokenizer-vectors.jsonl', 'vectors.jsonl']) : undefined;
describe.skipIf(!VEC)('Python 測試向量逐 token 比對', () => {
  it('每一條都和 HF AutoTokenizer 相同', () => {
    const dir = DIR!;
    const vocabPath = pick(dir, ['model/vocab.txt', 'tokenizer/vocab.txt', 'vocab.txt']);
    expect(vocabPath, 'vocab.txt').toBeDefined();
    const v = parseVocab(readFileSync(vocabPath!, 'utf8'));
    const manPath = pick(dir, ['model/manifest.json', 'manifest.json']);
    const m = manPath ? (JSON.parse(readFileSync(manPath, 'utf8')) as { tokenizer: Partial<TokenizerConfig> }).tokenizer : {};
    const cfg: TokenizerConfig = {
      doLowerCase: m.doLowerCase ?? CFG.doLowerCase,
      tokenizeChineseChars: m.tokenizeChineseChars ?? CFG.tokenizeChineseChars,
      stripAccents: m.stripAccents ?? CFG.stripAccents,
      maxLen: m.maxLen ?? CFG.maxLen,
    };
    const t = createTokenizer(v, cfg);
    expect(t.unkId).toBe(100);
    const lines = readFileSync(VEC!, 'utf8').split('\n').filter((l) => l.trim());
    const bad: { line: number; t: string; want: number[]; got: number[] }[] = [];
    lines.forEach((l, i) => {
      const row = JSON.parse(l) as { t: string; ids: number[] };
      const enc = t.encode(row.t);
      const got = enc.length ? enc : [t.unkId]; // 向量已把空結果換成 [UNK]（同 encode_pages）
      if (got.length !== row.ids.length || got.some((x, k) => x !== row.ids[k])) bad.push({ line: i + 1, t: row.t, want: row.ids, got });
    });
    expect(lines.length).toBeGreaterThan(0);
    expect({ mismatches: bad.length, first: bad.slice(0, 20) }).toEqual({ mismatches: 0, first: [] });
  });
});
