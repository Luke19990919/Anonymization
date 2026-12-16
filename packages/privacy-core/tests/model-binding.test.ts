// 模型與規則版本綁定（ADR-014 §15、ADR-013 補充 E、§M.10 第 4 項）。
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  encodeReasonIds,
  explain,
  isUnresolved,
  SEMANTIC_REASONS,
  KEEP_REASONS,
  MODEL_MAX_BOXES_LIMIT,
  REASON_CODES,
  requiredReasonCodes,
  RULES_FINGERPRINT,
  PREPROCESS_DIGEST_REQUIRED,
  verifyModelBinding,
  type BindingErrorCode,
  type ModelFiles,
  type PageContext,
  type TextBox,
} from '../src/index.js';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(PKG, 'scripts', 'gen-rules-fingerprint.mjs');
const FEATURES = 'fr=glyph-v1';
const FONT_K = 1.5;
const DIGEST_A = 'a'.repeat(64);
const DIGEST_B = 'b'.repeat(64);
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

type Fp = { algorithm: string; digest: string; reasonsSha256: string; files: { path: string; sha256: string }[] };
const fingerprintOf = (dir?: string): Fp =>
  JSON.parse(execFileSync(process.execPath, [SCRIPT, '--json', ...(dir ? ['--dir', dir] : [])], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })) as Fp;
/** 指紋腳本失敗時的 stderr（成功就丟例外）。 */
const fingerprintError = (dir: string): string => {
  try {
    fingerprintOf(dir);
  } catch (e) {
    return String((e as { stderr?: unknown }).stderr ?? e);
  }
  throw new Error('expected the fingerprint script to fail');
};

describe('RULES_FINGERPRINT', () => {
  it('matches the current rules closure (run `pnpm fingerprint` after changing policy/)', () => {
    const fp = fingerprintOf();
    expect(RULES_FINGERPRINT.digest).toBe(fp.digest);
    expect(RULES_FINGERPRINT.reasonsSha256).toBe(fp.reasonsSha256);
    expect(RULES_FINGERPRINT.files.map((f) => [f.path, f.sha256])).toEqual(fp.files.map((f) => [f.path, f.sha256]));
    execFileSync(process.execPath, [SCRIPT, '--check']); // exit 0
  });

  it('--json requiredReasons (for the Python manifest writer) equals requiredReasonCodes()', () => {
    const fp = fingerprintOf() as Fp & { requiredReasons?: string[] };
    // 讀不到 reasons.ts（Node 沒有型別剝除）時腳本會省略這個欄位；本機 Node 26 一定要有。
    if (fp.requiredReasons === undefined) {
      expect(Number(process.versions.node.split('.')[0])).toBeLessThan(23);
      return;
    }
    expect(fp.requiredReasons).toEqual([...requiredReasonCodes()]);
  });

  it('digest is sha256 over `sha256sum`-style lines in sorted path order', () => {
    const listing = RULES_FINGERPRINT.files.map((f) => `${f.sha256}  ${f.path}\n`).join('');
    expect(sha(Buffer.from(listing, 'utf8'))).toBe(RULES_FINGERPRINT.digest);
    const paths = RULES_FINGERPRINT.files.map((f) => f.path);
    expect(paths).toEqual([...paths].sort());
    expect(paths).toContain('policy/reasons.ts');
    expect(paths.some((p) => p.includes('__tests__') || p.endsWith('.test.ts'))).toBe(false);
  });

  it('keeps isFieldLabel (policy/field-label.ts, used by the web geometric release) outside the closure (PM 2026-12-16)', () => {
    // isFieldLabel 只給前端的 G4 用，不影響 explain 的輸出；classify.ts 不得 import 它，否則改標籤清單就會讓模型的綁定失效。
    const paths = RULES_FINGERPRINT.files.map((f) => f.path);
    expect(paths.filter((p) => /field-?label/i.test(p))).toEqual([]);
  });

  it('keeps the unreadable-header fail-closed pass (policy/header-failclosed.ts, post-explain merge layer) outside the closure (PM 2026-12-16)', () => {
    // H4：explain 之後的獨立一輪，只會把 keep 改成 mask，不回饋到其他路徑；classify.ts 不得 import 它，才不影響模型輸入和規則指紋。
    const paths = RULES_FINGERPRINT.files.map((f) => f.path);
    expect(paths.filter((p) => /header-?fail/i.test(p))).toEqual([]);
  });

  it('covers exactly the import closure of policy/classify.ts today (algorithm sha256-closure-v1)', () => {
    expect(RULES_FINGERPRINT.algorithm).toBe('sha256-closure-v1');
    expect(RULES_FINGERPRINT.files.map((f) => f.path)).toEqual([
      'policy/classify.ts',
      'policy/context.ts',
      'policy/lexicon.ts',
      'policy/reasons.ts',
      'policy/text.ts',
      'types.ts',
    ]);
  });

  describe('scope (PM 2026-12-16 (b)): the import closure of explain()/classify()', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'rules-fp-'));
    /** src/ 的複本（指紋腳本的 --dir 指向 src/）。 */
    const copy = (name: string) => {
      const d = join(tmp, name);
      cpSync(join(PKG, 'src'), d, { recursive: true });
      return d;
    };
    const append = (d: string, rel: string, text: string) => writeFileSync(join(d, rel), readFileSync(join(d, rel), 'utf8') + text);
    afterAll(() => rmSync(tmp, { recursive: true, force: true }));
    const base = fingerprintOf(copy('base')).digest;

    it('a copy of src/ has the same digest as the generated constant', () => {
      expect(base).toBe(RULES_FINGERPRINT.digest);
    });
    it('changes when a rule file changes by one byte', () => {
      const d = copy('edit');
      append(d, 'policy/lexicon.ts', ' ');
      expect(fingerprintOf(d).digest).not.toBe(base);
    });
    it('changes when a type-only dependency outside policy/ changes (types.ts)', () => {
      const d = copy('types');
      append(d, 'types.ts', '\n');
      expect(fingerprintOf(d).digest).not.toBe(base);
    });
    it('does not change for a policy/ file that explain() does not import, nor for tests or non-.ts files', () => {
      const d = copy('unused');
      mkdirSync(join(d, 'policy', 'util'));
      writeFileSync(join(d, 'policy', 'util', 'h.ts'), 'export const x = 1;\n');
      writeFileSync(join(d, 'policy', 'extra.test.ts'), 'x');
      mkdirSync(join(d, 'policy', '__tests__', 'deep'), { recursive: true });
      writeFileSync(join(d, 'policy', '__tests__', 'deep', 'h.ts'), 'x');
      writeFileSync(join(d, 'policy', 'NOTES.md'), 'x');
      append(d, 'policy/index.ts', '\n'); // 只有轉出，不在閉包裡
      append(d, 'geometry/planMasks.ts', '\n'); // explain 沒有 import geometry
      expect(fingerprintOf(d).digest).toBe(base);
    });
    it('includes a new helper as soon as the closure imports it, in policy/ or elsewhere under src/', () => {
      const d = copy('helper');
      mkdirSync(join(d, 'policy', 'util'));
      writeFileSync(join(d, 'policy', 'util', 'h.ts'), "import { x as y } from '../../shared-h.js';\nexport const x = y;\n");
      writeFileSync(join(d, 'shared-h.ts'), 'export const x = 1;\n');
      append(d, 'policy/text.ts', "\nexport { x as __h } from './util/h.js';\n");
      const fp = fingerprintOf(d);
      expect(fp.digest).not.toBe(base);
      expect(fp.files.map((f) => f.path)).toEqual(expect.arrayContaining(['policy/util/h.ts', 'shared-h.ts']));
    });
    it('ignores import-looking text in comments and strings', () => {
      const d = copy('comments');
      append(d, 'policy/text.ts', "\n// import { z } from 'left-pad';\nconst __s = \"import('x')\";\nvoid __s;\n");
      expect(fingerprintOf(d).files.map((f) => f.path)).toEqual(RULES_FINGERPRINT.files.map((f) => f.path));
    });
    it.each([
      ['a package import', "import { z } from 'left-pad';", /non-relative import 'left-pad'/],
      ['a node: builtin', "import { readFileSync } from 'node:fs';", /non-relative import 'node:fs'/],
      ['an import that leaves src/', "import { z } from '../../package.json';", /leaves src/],
      ['an unresolvable import', "import { z } from './nope.js';", /cannot resolve import '\.\/nope\.js'/],
      ['a dynamic import', "export const load = () => import('./lexicon.js');", /dynamic import\(\) is not allowed/],
    ])('fails loudly on %s in the closure', (_name, line, msg) => {
      const d = copy(`bad-${_name.replace(/\W+/g, '-')}`);
      append(d, 'policy/text.ts', `\n${line}\n`);
      expect(fingerprintError(d)).toMatch(msg);
    });
  });
});

// ---- manifest 驗證 ----

const model = new Uint8Array(randomBytes(4096));
const tokenizer = new Uint8Array(Buffer.from('[PAD]\n[UNK]\n[CLS]\n[SEP]\n帳\n號\n', 'utf8'));

function fullVocab(): Record<string, number> {
  const v: Record<string, number> = { '<pad>': 0, '<unk>': 1 };
  for (const c of requiredReasonCodes()) v[c] = Object.keys(v).length;
  return v;
}

function goodManifest(): Record<string, unknown> {
  return {
    format: 1,
    model: { file: 'page.fp16.onnx', sha256: sha(model), bytes: model.byteLength, dtype: 'fp16' },
    tokenizer: {
      file: 'vocab.txt',
      sha256: sha(tokenizer),
      bytes: tokenizer.byteLength,
      doLowerCase: true,
      tokenizeChineseChars: true,
      stripAccents: false,
      maxLen: 16,
    },
    rules: { algorithm: 'sha256-closure-v1', digest: RULES_FINGERPRINT.digest, reasonsSha256: RULES_FINGERPRINT.reasonsSha256, version: 'v7' },
    reasonVocab: fullVocab(),
    untrainedReasons: [],
    threshold: 0.9,
    maxBoxes: 768,
    features: FEATURES,
    preprocess: { fontPxScale: FONT_K },
    training: { checkpoint: 'main-6k' },
  };
}

const files = { model, tokenizer };
const verify = (m: unknown, f: ModelFiles = files) => verifyModelBinding(m, f, { features: FEATURES, preprocess: { fontPxScale: FONT_K } });
type Mut = (m: Record<string, any>) => void;

describe('verifyModelBinding', () => {
  it('accepts a manifest that matches this code, the model and the tokenizer', async () => {
    const r = await verify(goodManifest());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.binding.reasonIds.get('<pad>')).toBe(0);
      expect(r.binding.reasonIds.size).toBe(requiredReasonCodes().length + 2);
    }
  });

  it('accepts ArrayBuffer inputs', async () => {
    const r = await verify(goodManifest(), { model: model.slice().buffer, tokenizer: tokenizer.slice().buffer });
    expect(r.ok).toBe(true);
  });

  const cases: [string, Mut, BindingErrorCode][] = [
    ['not an object', () => {}, 'MANIFEST_INVALID'],
    ['wrong format', (m) => (m.format = 2), 'MANIFEST_INVALID'],
    ['model dtype fp32', (m) => (m.model.dtype = 'fp32'), 'MANIFEST_INVALID'],
    ['model file with a path', (m) => (m.model.file = '../page.fp16.onnx'), 'MANIFEST_INVALID'],
    ['uppercase sha256', (m) => (m.model.sha256 = m.model.sha256.toUpperCase()), 'MANIFEST_INVALID'],
    ['zero bytes', (m) => (m.model.bytes = 0), 'MANIFEST_INVALID'],
    ['tokenizer flag not boolean', (m) => (m.tokenizer.doLowerCase = 1), 'MANIFEST_INVALID'],
    ['tokenizer maxLen missing', (m) => delete m.tokenizer.maxLen, 'MANIFEST_INVALID'],
    ['unknown fingerprint algorithm', (m) => (m.rules.algorithm = 'sha256-list-v2'), 'MANIFEST_INVALID'],
    ['the retired sha256-list-v1 algorithm', (m) => (m.rules.algorithm = 'sha256-list-v1'), 'MANIFEST_INVALID'],
    ['preprocess missing', (m) => delete m.preprocess, 'MANIFEST_INVALID'],
    ['preprocess.fontPxScale missing', (m) => (m.preprocess = {}), 'MANIFEST_INVALID'],
    ['preprocess.fontPxScale 0', (m) => (m.preprocess.fontPxScale = 0), 'MANIFEST_INVALID'],
    ['preprocess.fontPxScale NaN', (m) => (m.preprocess.fontPxScale = Number.NaN), 'MANIFEST_INVALID'],
    ['preprocess.fontPxScale a string', (m) => (m.preprocess.fontPxScale = '1.5'), 'MANIFEST_INVALID'],
    ['preprocess.digest uppercase', (m) => (m.preprocess.digest = DIGEST_A.toUpperCase()), 'MANIFEST_INVALID'],
    ['a model validated with another k', (m) => (m.preprocess.fontPxScale = 1.2), 'PREPROCESS_MISMATCH'],
    ['threshold 1', (m) => (m.threshold = 1), 'MANIFEST_INVALID'],
    ['threshold 0', (m) => (m.threshold = 0), 'MANIFEST_INVALID'],
    ['threshold NaN', (m) => (m.threshold = Number.NaN), 'MANIFEST_INVALID'],
    ['maxBoxes over the limit', (m) => (m.maxBoxes = MODEL_MAX_BOXES_LIMIT + 1), 'MANIFEST_INVALID'],
    ['maxBoxes fractional', (m) => (m.maxBoxes = 1.5), 'MANIFEST_INVALID'],
    ['features missing', (m) => delete m.features, 'MANIFEST_INVALID'],
    ['training not strings', (m) => (m.training = { step: 6000 }), 'MANIFEST_INVALID'],
    ['rules from another version', (m) => (m.rules.digest = 'e'.repeat(64)), 'RULES_FINGERPRINT_MISMATCH'],
    ['reasons.ts from another version', (m) => (m.rules.reasonsSha256 = 'a'.repeat(64)), 'REASONS_SHA256_MISMATCH'],
    ['<pad> not 0', (m) => ([m.reasonVocab['<pad>'], m.reasonVocab['<unk>']] = [1, 0]), 'REASON_VOCAB_INVALID'],
    ['duplicate id', (m) => (m.reasonVocab[REASON_CODES.EMAIL_PATTERN] = m.reasonVocab[REASON_CODES.CARD_LUHN]), 'REASON_VOCAB_INVALID'],
    ['negative id', (m) => (m.reasonVocab[REASON_CODES.EMAIL_PATTERN] = -1), 'REASON_VOCAB_INVALID'],
    ['string id', (m) => (m.reasonVocab[REASON_CODES.EMAIL_PATTERN] = '7'), 'REASON_VOCAB_INVALID'],
    ['features from another implementation', (m) => (m.features = 'fr=font-v0'), 'FEATURES_MISMATCH'],
    ['model size', (m) => (m.model.bytes += 1), 'MODEL_SIZE_MISMATCH'],
    ['model hash', (m) => (m.model.sha256 = sha(new Uint8Array(model.byteLength))), 'MODEL_SHA256_MISMATCH'],
    ['tokenizer size', (m) => (m.tokenizer.bytes -= 1), 'TOKENIZER_SIZE_MISMATCH'],
    ['tokenizer hash', (m) => (m.tokenizer.sha256 = sha(model)), 'TOKENIZER_SHA256_MISMATCH'],
  ];
  it.each(cases)('rejects %s', async (_name, mut, code) => {
    const m = goodManifest();
    mut(m as Record<string, any>);
    const r = await verify(_name === 'not an object' ? 'manifest' : m);
    expect(r).toMatchObject({ ok: false, code });
  });

  describe('preprocess.digest (front-end PREPROCESS_FINGERPRINT)', () => {
    const run = (md: string | undefined, rd: string | undefined, require?: boolean) => {
      const m = goodManifest() as Record<string, any>;
      if (md !== undefined) m.preprocess.digest = md;
      return verifyModelBinding(m, files, {
        features: FEATURES,
        preprocess: rd === undefined ? { fontPxScale: FONT_K } : { fontPxScale: FONT_K, digest: rd },
        ...(require === undefined ? {} : { requirePreprocessDigest: require }),
      });
    };
    it('is optional tonight (PM 2026-12-16) and must become required before the flag goes on', () => {
      // 開旗標之前（QA 對模型建置的正式 E2E）要改成 true，見 ADR-013 補充 E。這個測試在改的時候要跟著改。
      expect(PREPROCESS_DIGEST_REQUIRED).toBe(false);
    });
    it('while optional: compares only when both sides have it', async () => {
      expect((await run(undefined, undefined)).ok).toBe(true);
      expect((await run(DIGEST_A, undefined)).ok).toBe(true);
      expect((await run(undefined, DIGEST_A)).ok).toBe(true);
      expect((await run(DIGEST_A, DIGEST_A)).ok).toBe(true);
      expect(await run(DIGEST_A, DIGEST_B)).toMatchObject({ ok: false, code: 'PREPROCESS_MISMATCH' });
    });
    it('when required: both sides must have it and be equal', async () => {
      expect(await run(undefined, undefined, true)).toMatchObject({ ok: false, code: 'PREPROCESS_MISMATCH' });
      expect(await run(DIGEST_A, undefined, true)).toMatchObject({ ok: false, code: 'PREPROCESS_MISMATCH' });
      expect(await run(undefined, DIGEST_A, true)).toMatchObject({ ok: false, code: 'PREPROCESS_MISMATCH' });
      expect(await run(DIGEST_A, DIGEST_B, true)).toMatchObject({ ok: false, code: 'PREPROCESS_MISMATCH' });
      expect((await run(DIGEST_A, DIGEST_A, true)).ok).toBe(true);
    });
  });

  it('rejects a vocab missing any single required reason that is not listed as untrained (no silent <unk>)', async () => {
    for (const c of requiredReasonCodes()) {
      const m = goodManifest();
      delete (m.reasonVocab as Record<string, number>)[c];
      const r = await verify(m);
      expect(r, c).toMatchObject({ ok: false, code: 'REASON_VOCAB_INCOMPLETE' });
      if (!r.ok) expect(r.detail).toContain(c);
    }
  });

  it('accepts untrained reasons listed explicitly and maps them to <unk>', async () => {
    const m = goodManifest();
    const v = m.reasonVocab as Record<string, number>;
    delete v[REASON_CODES.CARD_FORMAT];
    delete v[KEEP_REASONS.NON_SENSITIVE_NUMBER_LABEL];
    m.untrainedReasons = [REASON_CODES.CARD_FORMAT, KEEP_REASONS.NON_SENSITIVE_NUMBER_LABEL];
    const r = await verify(m);
    if (!r.ok) throw new Error(`${r.code}: ${r.detail}`);
    expect(r.binding.reasonIds.get(REASON_CODES.CARD_FORMAT)).toBe(1);
    expect(encodeReasonIds(r.binding, [REASON_CODES.CARD_FORMAT, REASON_CODES.EMAIL_PATTERN])).toEqual({
      ok: true,
      ids: Int32Array.from([1, v.EMAIL_PATTERN!]),
    });
  });

  const untrainedCases: [string, Mut][] = [
    ['duplicate untrained reason', (m) => { delete m.reasonVocab.CARD_FORMAT; m.untrainedReasons = ['CARD_FORMAT', 'CARD_FORMAT']; }],
    ['untrained reason also in reasonVocab', (m) => (m.untrainedReasons = [REASON_CODES.EMAIL_PATTERN])],
    ['<unk> listed as untrained', (m) => (m.untrainedReasons = ['<unk>'])],
    ['untrained reason unknown to this rules version', (m) => (m.untrainedReasons = ['RULE_FROM_V9'])],
  ];
  it.each(untrainedCases)('rejects %s', async (_n, mut) => {
    const m = goodManifest();
    mut(m as Record<string, any>);
    expect(await verify(m)).toMatchObject({ ok: false, code: 'REASON_VOCAB_INVALID' });
  });

  it.each([['missing', (m: Record<string, any>) => delete m.untrainedReasons], ['not strings', (m: Record<string, any>) => (m.untrainedReasons = [3])]] as const)(
    'rejects untrainedReasons %s',
    async (_n, mut) => {
      const m = goodManifest();
      mut(m as Record<string, any>);
      expect(await verify(m)).toMatchObject({ ok: false, code: 'MANIFEST_INVALID' });
    },
  );

  it('rejects a corrupted model byte even when the size matches', async () => {
    const bad = model.slice();
    bad[1234] = bad[1234]! ^ 1;
    expect(await verify(goodManifest(), { model: bad, tokenizer })).toMatchObject({ ok: false, code: 'MODEL_SHA256_MISMATCH' });
  });

  it('reports CRYPTO_UNAVAILABLE instead of skipping the hash check', async () => {
    const desc = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
    try {
      expect(await verify(goodManifest())).toMatchObject({ ok: false, code: 'CRYPTO_UNAVAILABLE' });
    } finally {
      if (desc) Object.defineProperty(globalThis, 'crypto', desc);
    }
  });

  it('ignores unknown extra fields (forward compatible)', async () => {
    const m = goodManifest();
    m.notes = 'x';
    (m.model as Record<string, unknown>).opset = 17;
    expect((await verify(m)).ok).toBe(true);
  });
});

describe('requiredReasonCodes', () => {
  it('is exactly the REASON_CODES and KEEP_REASONS values, sorted', () => {
    const all = [...new Set<string>([...Object.values(REASON_CODES), ...Object.values(KEEP_REASONS)])].sort();
    expect(requiredReasonCodes()).toEqual(all);
    expect(requiredReasonCodes()).not.toContain('NONE');
  });

  it('semantic-layer reasons are separate from the rule reasons (no fingerprint or vocab effect)', () => {
    const rule = new Set<string>([...Object.values(REASON_CODES), ...Object.values(KEEP_REASONS)]);
    for (const c of Object.values(SEMANTIC_REASONS)) {
      expect(rule.has(c), c).toBe(false);
      expect(requiredReasonCodes()).not.toContain(c);
    }
    expect(isUnresolved(SEMANTIC_REASONS.UNKNOWN_SEMANTIC_FAILCLOSED)).toBe(true);
    expect(isUnresolved(SEMANTIC_REASONS.SEMANTIC_MODEL_MASK)).toBe(false);
  });

  it('includes every reason explain() emits on the QA OCR frame', () => {
    const v = JSON.parse(readFileSync(join(PKG, 'test-vectors', 'policy', 'mislabel-r6-ocr-frame.json'), 'utf8')) as {
      frame: { width: number; height: number };
      boxes: { x: number; y: number; w: number; h: number; text: string }[];
    };
    const boxes: TextBox[] = v.boxes.map((b, i) => ({ id: `q${i}`, text: b.text, rect: { x: b.x, y: b.y, w: b.w, h: b.h }, confidence: 0.95, fontPx: b.h }));
    const ex = explain(boxes, { frameWidth: v.frame.width, frameHeight: v.frame.height } as PageContext);
    expect(ex.decisions.length).toBe(boxes.length); // 每一框都有 decision，所以不需要 'NONE'
    const req = new Set(requiredReasonCodes());
    const seen = new Set(ex.decisions.map((d) => d.reason));
    expect(seen.size).toBeGreaterThan(1);
    for (const r of seen) expect(req.has(r), r).toBe(true);
  });
});

describe('encodeReasonIds', () => {
  it('maps known reasons and refuses unknown ones instead of falling back to <unk>', async () => {
    const r = await verify(goodManifest());
    if (!r.ok) throw new Error(r.code);
    const vocab = goodManifest().reasonVocab as Record<string, number>;
    const ok = encodeReasonIds(r.binding, [REASON_CODES.EMAIL_PATTERN, KEEP_REASONS.NO_RULE]);
    expect(ok).toEqual({ ok: true, ids: Int32Array.from([vocab.EMAIL_PATTERN!, vocab.NO_RULE!]) });
    expect(encodeReasonIds(r.binding, ['NONE'])).toMatchObject({ ok: false, reason: 'NONE' });
    expect(encodeReasonIds(r.binding, [REASON_CODES.EMAIL_PATTERN, 'NEW_RULE_V9'])).toEqual({
      ok: false,
      code: 'REASON_NOT_IN_VOCAB',
      reason: 'NEW_RULE_V9',
    });
    expect(encodeReasonIds(r.binding, ['<unk>'])).toMatchObject({ ok: false });
    expect(encodeReasonIds(r.binding, ['<pad>'])).toMatchObject({ ok: false });
    expect(encodeReasonIds(r.binding, ['constructor'])).toMatchObject({ ok: false });
    expect(encodeReasonIds(r.binding, [])).toEqual({ ok: true, ids: new Int32Array(0) });
  });
});
