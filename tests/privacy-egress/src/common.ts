import ts from 'typescript';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export type Violation = { rule: string; file: string; line: number; message: string };

/** 豁免標記：`// privacy-egress-allow: <理由>`，必須寫理由，且放在該敘述正上方。 */
export const ALLOW_RE = /privacy-egress-allow:\s*\S+/;

const SRC_EXT = /\.(?:[cm]?[jt]sx?)$/;
const SKIP_DIRS = new Set(['node_modules', 'dist', '.wrangler', 'coverage', '__tests__', '__mocks__']);
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

export function listSourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (!SKIP_DIRS.has(name)) out.push(...listSourceFiles(full));
    } else if (SRC_EXT.test(name) && !TEST_FILE.test(name) && !name.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out.sort();
}

export function createProgram(files: string[]): ts.Program {
  return ts.createProgram(files, {
    allowJs: true,
    noEmit: true,
    noResolve: true,
    noLib: true,
    types: [],
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    jsx: ts.JsxEmit.Preserve,
  });
}

export function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

/** 節點所在敘述（或其上層宣告）前面是否有豁免註解。 */
export function hasAllowComment(sf: ts.SourceFile, node: ts.Node): boolean {
  let cur: ts.Node | undefined = node;
  while (cur) {
    const ranges = ts.getLeadingCommentRanges(sf.text, cur.getFullStart()) ?? [];
    if (ranges.some((r) => ALLOW_RE.test(sf.text.slice(r.pos, r.end)))) return true;
    if (ts.isStatement(cur) || ts.isClassElement(cur)) {
      // 只往上看一層敘述，避免整個函式被一條註解豁免
      return false;
    }
    cur = cur.parent;
  }
  return false;
}

export function unwrap(e: ts.Expression): ts.Expression {
  for (;;) {
    if (ts.isParenthesizedExpression(e) || ts.isAwaitExpression(e) || ts.isNonNullExpression(e) ||
        ts.isAsExpression(e) || ts.isTypeAssertionExpression(e) || ts.isSatisfiesExpression(e)) {
      e = e.expression;
    } else {
      return e;
    }
  }
}

export function calleeName(call: ts.CallExpression | ts.NewExpression): string | undefined {
  const c = unwrap(call.expression);
  if (ts.isIdentifier(c)) return c.text;
  if (ts.isPropertyAccessExpression(c)) return c.name.text;
  return undefined;
}

export function walk(node: ts.Node, fn: (n: ts.Node) => void): void {
  fn(node);
  node.forEachChild((c) => walk(c, fn));
}

/** Math.random 不可用於房間 ID、token 等任何安全相關值；一律禁止，必要時以豁免註解說明。 */
export function checkMathRandom(sf: ts.SourceFile, file: string, out: Violation[]): void {
  walk(sf, (n) => {
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) &&
        n.expression.text === 'Math' && n.name.text === 'random' && !hasAllowComment(sf, n)) {
      out.push({
        rule: 'no-math-random',
        file,
        line: lineOf(sf, n),
        message: 'Math.random() is not a CSPRNG; room IDs and tokens must use crypto.getRandomValues / crypto.randomUUID (contracts §3: 128-bit room ID).',
      });
    }
  });
}
