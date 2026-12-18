/** 量測建置限定的程式：每一處都要在 VITE_PERF_PROBE 常數判斷裡（正式建置會整段刪掉；check:dist 再擋一次）。 */
export const PROBE_CONST = "import.meta.env.VITE_PERF_PROBE === '1'";

/** i 所在的每一層大括號區塊的開頭那一行（由內往外）。 */
export function enclosingOpeners(s: string, i: number): string[] {
  const out: string[] = [];
  let depth = 0;
  for (let k = i - 1; k >= 0; k--) {
    const ch = s[k];
    if (ch === '}') depth++;
    else if (ch === '{') {
      if (depth === 0) out.push(s.slice(s.lastIndexOf('\n', k) + 1, s.indexOf('\n', k)));
      else depth--;
    }
  }
  return out;
}

/** needle 的每一處：同一行有常數判斷，或在以它開頭的區塊裡；不是的回傳那一行（註解、import 不算）。 */
export function unguarded(s: string, needle: string): string[] {
  const bad: string[] = [];
  for (let i = s.indexOf(needle); i >= 0; i = s.indexOf(needle, i + 1)) {
    const line = s.slice(s.lastIndexOf('\n', i) + 1, s.indexOf('\n', i));
    const t = line.trimStart();
    if (t.startsWith('//') || t.startsWith('/*') || t.startsWith('*') || t.startsWith('import ')) continue;
    if (line.includes(PROBE_CONST) || enclosingOpeners(s, i).some((l) => l.includes(PROBE_CONST))) continue;
    bad.push(line.trim());
  }
  return bad;
}
