/**
 * 語意模型的斷詞器（semantic-model-evaluation.md §M.10 第 3 項）：
 * 對齊訓練時 HF AutoTokenizer（hfl/rbt3 → BertTokenizerFast，tokenizers 的 BertNormalizer＋BertPreTokenizer＋WordPiece）。
 * 訓練呼叫：tok(texts, add_special_tokens=False, truncation=True, max_length=maxLen)，空結果換成 [unk]（train_page.py encode_pages）。
 *
 * 逐步對應 tokenizers（Rust）的行為：
 * 1. clean_text：去掉 U+0000、U+FFFD 和「控制字元」（\t\n\r 以外的 Cc／Cf／Cn／Co／Cs）；空白（\t\n\r 與 Unicode White_Space）換成 ' '。
 * 2. handle_chinese_chars：CJK 統一表意字元前後補空白（每個字自成一詞）。
 * 3. strip_accents（lowercase 且未指定 strip_accents 時啟用）：NFD 後去掉 Mn。
 * 4. lowercase。
 * 5. pre-tokenize：以空白切開，標點（ASCII 標點與 Unicode P*）各自成詞。
 * 6. WordPiece：最長匹配，後續片段加 '##'；任何片段找不到或詞長 > 100 字元 → 整詞 [UNK]。
 * 7. 截斷到 maxLen 個 token；結果為空 → [unk]（由呼叫端處理，見 encodeBoxTokens）。
 *
 * 正確性以 AI 科學家提供的 Python 測試向量逐 token 比對（test/semantic-tokenizer.test.ts）。
 */

export type TokenizerConfig = {
  doLowerCase: boolean;
  tokenizeChineseChars: boolean;
  /** null：跟著 doLowerCase（HF 的預設） */
  stripAccents: boolean | null;
  maxLen: number;
};

export type Tokenizer = {
  readonly unkId: number;
  readonly maxLen: number;
  /** 回傳 token id（已截斷到 maxLen；可能為空陣列）。 */
  encode(text: string): number[];
};

const MAX_INPUT_CHARS_PER_WORD = 100;

const CONTROL = /[\p{Cc}\p{Cf}\p{Cn}\p{Co}\p{Cs}]/u;
const WHITE_SPACE = /\p{White_Space}/u;
const PUNCT = /\p{P}/u;
const MN = /\p{Mn}/gu;

function isWhitespace(c: string): boolean {
  return c === '\t' || c === '\n' || c === '\r' || WHITE_SPACE.test(c);
}

function isControl(c: string): boolean {
  if (c === '\t' || c === '\n' || c === '\r') return false;
  return CONTROL.test(c);
}

function isPunctuation(c: string): boolean {
  const cp = c.codePointAt(0)!;
  if ((cp >= 33 && cp <= 47) || (cp >= 58 && cp <= 64) || (cp >= 91 && cp <= 96) || (cp >= 123 && cp <= 126)) return true;
  return PUNCT.test(c);
}

/** BERT 的 CJK 範圍（tokenizers normalizers/bert.rs is_chinese_char）。 */
export function isChineseChar(cp: number): boolean {
  return (
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x20000 && cp <= 0x2a6df) ||
    (cp >= 0x2a700 && cp <= 0x2b73f) ||
    (cp >= 0x2b740 && cp <= 0x2b81f) ||
    (cp >= 0x2b820 && cp <= 0x2ceaf) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0x2f800 && cp <= 0x2fa1f)
  );
}

export function normalize(text: string, cfg: TokenizerConfig): string {
  let out = '';
  for (const c of text) {
    const cp = c.codePointAt(0)!;
    if (cp === 0 || cp === 0xfffd || isControl(c)) continue;
    if (isWhitespace(c)) out += ' ';
    else if (cfg.tokenizeChineseChars && isChineseChar(cp)) out += ` ${c} `;
    else out += c;
  }
  const strip = cfg.stripAccents ?? cfg.doLowerCase;
  if (strip) out = out.normalize('NFD').replace(MN, '');
  if (cfg.doLowerCase) out = out.toLowerCase();
  return out;
}

export function preTokenize(normalized: string): string[] {
  const words: string[] = [];
  let cur = '';
  for (const c of normalized) {
    if (isWhitespace(c)) {
      if (cur) words.push(cur);
      cur = '';
    } else if (isPunctuation(c)) {
      if (cur) words.push(cur);
      words.push(c);
      cur = '';
    } else cur += c;
  }
  if (cur) words.push(cur);
  return words;
}

/** vocab.txt：一行一個 token，行號即 id（BERT 慣例）。 */
export function parseVocab(text: string): Map<string, number> {
  const lines = text.split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const vocab = new Map<string, number>();
  lines.forEach((l, i) => {
    const tok = l.endsWith('\r') ? l.slice(0, -1) : l;
    if (!vocab.has(tok)) vocab.set(tok, i);
  });
  return vocab;
}

export function createTokenizer(vocab: ReadonlyMap<string, number>, cfg: TokenizerConfig): Tokenizer {
  const unkId = vocab.get('[UNK]');
  if (unkId === undefined) throw new Error('vocab_missing_unk');
  const wordPiece = (w: string, out: number[]): void => {
    const chars = Array.from(w);
    if (chars.length > MAX_INPUT_CHARS_PER_WORD) {
      out.push(unkId);
      return;
    }
    const pieces: number[] = [];
    let start = 0;
    while (start < chars.length) {
      let end = chars.length;
      let found: number | undefined;
      while (start < end) {
        const sub = (start > 0 ? '##' : '') + chars.slice(start, end).join('');
        found = vocab.get(sub);
        if (found !== undefined) break;
        end--;
      }
      if (found === undefined) {
        out.push(unkId);
        return;
      }
      pieces.push(found);
      start = end;
    }
    out.push(...pieces);
  };
  return {
    unkId,
    maxLen: cfg.maxLen,
    encode(text: string): number[] {
      const out: number[] = [];
      for (const w of preTokenize(normalize(text, cfg))) {
        wordPiece(w, out);
        if (out.length >= cfg.maxLen) break;
      }
      return out.slice(0, cfg.maxLen);
    },
  };
}
