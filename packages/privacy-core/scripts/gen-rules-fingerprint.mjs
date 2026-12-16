#!/usr/bin/env node
// 規則指紋（rulesFingerprint）產生器。ADR-014 §15、ADR-013 補充 E、semantic-model-evaluation §M.10 第 4 項。
//
// 範圍（PM 2026-12-16 裁定 (b)）：**explain()／classify() 的 import 閉包**，也就是模型的 rule／rid 特徵實際會用到的程式。
//   - 從 src/policy/classify.ts（explain 和 classify 都定義在這裡）出發，跟著每一個 import／export … from 走，
//     `import type` 也算（保守：型別不影響執行，但不值得為排除它們增加複雜度）。解析用 TypeScript 的 AST，不會被註解或字串騙到。
//   - 只接受相對路徑。閉包裡出現任何非相對路徑的 import（套件、node:、絕對路徑）或動態 import → **直接報錯**，
//     逼大家有意識地決定（例如把新依賴也放進 src/ 讓它被涵蓋）。指到 src/ 以外、或找不到檔案，也報錯。
//   - `./x.js` 依 NodeNext 慣例對應到 `./x.ts`。
//   - 好處：policy/ 將來 import 了 policy 以外的程式（例如 ../geometry）會自動涵蓋；policy/ 裡新增 explain 用不到的檔案不會讓指紋變。
//   - 路徑是相對於 src/ 的 POSIX 路徑（例如 policy/classify.ts、types.ts），依 UTF-16 code unit 排序，等同 `LC_ALL=C sort`。
// 演算法 sha256-closure-v1：
//   每個檔案一行 `<sha256 小寫十六進位>  <相對路徑>\n`（和 `sha256sum` 的輸出格式相同），
//   digest = sha256(所有行依序串接)。檔案清單印在產生的檔案裡，CI 和 review 都看得到範圍。殼層等價指令（清單取自產生的檔案）：
//     cd src && shasum -a 256 <清單裡的檔案，依序> | shasum -a 256
// 歷史：sha256-list-v1（12-16 上午）是 src/policy/ 底下所有非測試 .ts；和 v1 相比，今天的差別只有多了 types.ts、少了 index.ts。
//
// 用法：
//   node scripts/gen-rules-fingerprint.mjs           重新產生 src/model/rulesFingerprint.generated.ts
//   node scripts/gen-rules-fingerprint.mjs --check   只比對，不一致時 exit 1（CI 用）
//   node scripts/gen-rules-fingerprint.mjs --json    印出 JSON（給 AI 科學家產生 manifest 用）。另外附 requiredReasons：
//     REASON_CODES 和 KEEP_REASONS 的全部值（排序），和 src/model/manifest.ts 的 requiredReasonCodes() 相同（有測試比對）。
//     這一項要靠 Node 內建的 TypeScript 型別剝除來讀 reasons.ts（Node ≥ 22.18）；讀不到就省略該欄位並在 stderr 說明，不會猜。
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep, posix } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(PKG, 'src');
const OUT = join(PKG, 'src', 'model', 'rulesFingerprint.generated.ts');
export const ALGORITHM = 'sha256-closure-v1';
/** 閉包的起點（相對於 src/）。 */
export const ENTRY = 'policy/classify.ts';
/** reasons.ts 的位置（相對於 src/），必須在閉包裡。 */
export const REASONS = 'policy/reasons.ts';

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

const isFile = (p) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

/** 一個檔案的 import 規格字串（import／import type／export … from）。用 TypeScript 的 AST，註解和字串裡的文字不算。 */
export function importsOf(text, fileName) {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
  const specs = [];
  const visit = (n) => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier) {
      if (!ts.isStringLiteral(n.moduleSpecifier)) throw new Error(`non-literal module specifier in ${fileName}`);
      specs.push(n.moduleSpecifier.text);
    } else if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference)) {
      throw new Error(`import = require() is not allowed in the rules closure: ${fileName}`);
    } else if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
      throw new Error(`dynamic import() is not allowed in the rules closure: ${fileName}`);
    } else if (ts.isImportTypeNode(n)) {
      throw new Error(`import('…') type is not allowed in the rules closure (use import type): ${fileName}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return specs;
}

/** 依 NodeNext 慣例把相對規格解析成 src/ 底下的 .ts 路徑（相對於 src/，POSIX）。 */
function resolveSpec(srcDir, fromRel, spec) {
  if (!spec.startsWith('./') && !spec.startsWith('../')) throw new Error(`non-relative import '${spec}' in rules closure (${fromRel}); only relative imports inside src/ are allowed`);
  const joined = posix.normalize(posix.join(posix.dirname(fromRel), spec));
  if (joined.startsWith('../') || joined === '..') throw new Error(`import '${spec}' in ${fromRel} leaves src/`);
  const cands = joined.endsWith('.js') ? [joined.slice(0, -3) + '.ts'] : joined.endsWith('.ts') ? [joined] : [joined + '.ts', joined + '/index.ts'];
  for (const c of cands) if (isFile(join(srcDir, ...c.split('/')))) return c;
  throw new Error(`cannot resolve import '${spec}' in ${fromRel} (tried ${cands.join(', ')})`);
}

/** classify.ts 的 import 閉包（相對於 src/ 的路徑，排序）。 */
export function closureOf(srcDir = SRC, entry = ENTRY) {
  const seen = new Set();
  const stack = [entry];
  while (stack.length) {
    const rel = stack.pop();
    if (seen.has(rel)) continue;
    const abs = join(srcDir, ...rel.split('/'));
    if (!isFile(abs)) throw new Error(`rules closure file missing: ${rel}`);
    seen.add(rel);
    for (const spec of importsOf(readFileSync(abs, 'utf8'), rel)) stack.push(resolveSpec(srcDir, rel, spec));
  }
  return [...seen].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** 計算指紋。srcDir 是 privacy-core 的 src/（測試可以指定一份複本）。 */
export function computeFingerprint(srcDir = SRC) {
  const files = closureOf(srcDir).map((rel) => ({ path: rel, sha256: sha256(readFileSync(join(srcDir, ...rel.split('/')))) }));
  const listing = files.map((f) => `${f.sha256}  ${f.path}\n`).join('');
  const reasons = files.find((f) => f.path === REASONS);
  if (!reasons) throw new Error(`${REASONS} is not in the rules closure`);
  return { algorithm: ALGORITHM, digest: sha256(Buffer.from(listing, 'utf8')), reasonsSha256: reasons.sha256, files };
}

export function renderGenerated(fp) {
  const rows = fp.files.map((f) => `    { path: '${f.path}', sha256: '${f.sha256}' },`).join('\n');
  return `// 自動產生，不要手改：node scripts/gen-rules-fingerprint.mjs
// 範圍與演算法見 scripts/gen-rules-fingerprint.mjs。CI（tests/rulesFingerprint.test.ts）會重算並比對。
export const RULES_FINGERPRINT = {
  algorithm: '${fp.algorithm}',
  digest: '${fp.digest}',
  reasonsSha256: '${fp.reasonsSha256}',
  files: [
${rows}
  ],
} as const;
`;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  // --dir <path>：只給測試用，對指定的 src/ 複本算指紋（只能和 --json 一起用）。
  const di = process.argv.indexOf('--dir');
  const dir = di >= 0 ? process.argv[di + 1] : undefined;
  const mode = process.argv[2];
  if (dir !== undefined && mode !== '--json') { process.stderr.write('--dir only works with --json\n'); process.exit(64); }
  let fp;
  try {
    fp = computeFingerprint(dir ?? SRC);
  } catch (e) {
    process.stderr.write(`rules fingerprint error: ${e?.message ?? e}\n`);
    process.exit(2);
  }
  if (mode === '--json') {
    const out = { ...fp };
    try {
      const r = await import(pathToFileURL(join(dir ?? SRC, ...REASONS.split('/'))).href);
      out.requiredReasons = [...new Set([...Object.values(r.REASON_CODES), ...Object.values(r.KEEP_REASONS)])].sort();
    } catch (e) {
      process.stderr.write(`requiredReasons omitted: cannot import reasons.ts (${e?.code ?? e?.message ?? e})\n`);
    }
    process.stdout.write(JSON.stringify(out, null, 2) + '\n');
  } else if (mode === '--check') {
    const want = renderGenerated(fp);
    const have = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
    if (have !== want) {
      process.stderr.write(`rulesFingerprint.generated.ts is stale (policy digest ${fp.digest}); run: node scripts/gen-rules-fingerprint.mjs\n`);
      process.exit(1);
    }
    process.stdout.write(`rules fingerprint ok: ${fp.digest} (${fp.files.length} files)\n`);
  } else if (mode === undefined) {
    writeFileSync(OUT, renderGenerated(fp));
    process.stdout.write(`wrote ${relative(PKG, OUT)}: ${fp.digest} (${fp.files.length} files)\n`);
  } else {
    process.stderr.write(`unknown argument: ${mode}\n`);
    process.exit(64);
  }
}
