/**
 * 信令 Worker 靜態規則（services/signaling）。
 *
 *   S1 no-verbatim-relay   收到的 WebSocket 原始訊息（或 JSON.parse 後的整個物件、{...raw}）
 *                          不可原樣 send() 出去。必須只挑白名單欄位重建訊息，例如
 *                          send(JSON.stringify({ type: 'offer', sdp: msg.sdp }))，或交給驗證函式。
 *   S2 no-signaling-logs   console.* 不可記錄原始訊息、SDP 或 ICE candidate（contracts §3：不記錄 SDP）。
 *   S3 no-signaling-persist  storage.put()／KV put() 不可寫入原始訊息、SDP 或 candidate。
 *   S4 no-math-random      見 common.ts。
 *
 * 真正的白名單行為（未知 type、多餘欄位、二進位訊息、過大訊息）由 signaling-protocol.test.ts 驗證。
 */
import ts from 'typescript';
import { relative } from 'node:path';
import {
  type Violation, calleeName, checkMathRandom, createProgram, hasAllowComment, lineOf, listSourceFiles, unwrap, walk,
} from './common.ts';

type Taint = 'raw' | 'event' | 'field' | 'clean';

class SignalingFile {
  private env = new Map<ts.Symbol, Taint>();
  constructor(private sf: ts.SourceFile, private checker: ts.TypeChecker) {}

  private sym(id: ts.Identifier) {
    return this.checker.getSymbolAtLocation(id);
  }

  private seedSources(): void {
    walk(this.sf, (n) => {
      // Durable Object hibernation API: webSocketMessage(ws, message)
      if ((ts.isMethodDeclaration(n) || ts.isFunctionDeclaration(n)) && n.name && ts.isIdentifier(n.name) &&
          n.name.text === 'webSocketMessage') {
        const p = n.parameters[1];
        if (p && ts.isIdentifier(p.name)) { const s = this.sym(p.name); if (s) this.env.set(s, 'raw'); }
      }
      // ws.addEventListener('message', (event) => ...)
      if (ts.isCallExpression(n) && calleeName(n) === 'addEventListener') {
        const [ev, handler] = n.arguments;
        if (ev && ts.isStringLiteralLike(ev) && ev.text === 'message' && handler &&
            (ts.isArrowFunction(handler) || ts.isFunctionExpression(handler))) {
          const p = handler.parameters[0];
          if (p && ts.isIdentifier(p.name)) { const s = this.sym(p.name); if (s) this.env.set(s, 'event'); }
        }
      }
      // ws.onmessage = (event) => ...
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
          ts.isPropertyAccessExpression(n.left) && n.left.name.text === 'onmessage') {
        const h = unwrap(n.right);
        if (ts.isArrowFunction(h) || ts.isFunctionExpression(h)) {
          const p = h.parameters[0];
          if (p && ts.isIdentifier(p.name)) { const s = this.sym(p.name); if (s) this.env.set(s, 'event'); }
        }
      }
    });
  }

  taint(expr: ts.Expression): Taint {
    const e = unwrap(expr);
    if (ts.isIdentifier(e)) { const s = this.sym(e); return (s && this.env.get(s)) ?? 'clean'; }
    if (ts.isPropertyAccessExpression(e)) {
      const r = this.taint(e.expression);
      if (r === 'event' && e.name.text === 'data') return 'raw';
      if (r === 'raw' || r === 'field') return 'field';
      return 'clean';
    }
    if (ts.isElementAccessExpression(e)) {
      const r = this.taint(e.expression);
      return r === 'raw' || r === 'field' ? 'field' : 'clean';
    }
    if (ts.isTemplateExpression(e)) {
      return e.templateSpans.some((s) => this.taint(s.expression) === 'raw') ? 'raw' : 'clean';
    }
    if (ts.isObjectLiteralExpression(e)) {
      return e.properties.some((p) => ts.isSpreadAssignment(p) && this.taint(p.expression) === 'raw') ? 'raw' : 'clean';
    }
    if (ts.isConditionalExpression(e)) {
      return [this.taint(e.whenTrue), this.taint(e.whenFalse)].includes('raw') ? 'raw' : 'clean';
    }
    if (ts.isCallExpression(e)) {
      const n = calleeName(e);
      const a0 = e.arguments[0];
      // 這些呼叫只是換格式，內容原封不動
      const c = unwrap(e.expression);
      const isJson = ts.isPropertyAccessExpression(c) && ts.isIdentifier(c.expression) && c.expression.text === 'JSON';
      const passthrough = (isJson && (n === 'parse' || n === 'stringify')) ||
        (ts.isIdentifier(c) && (n === 'String' || n === 'structuredClone'));
      if (passthrough && a0 && this.taint(a0) === 'raw') return 'raw';
      if (ts.isPropertyAccessExpression(c) && (n === 'toString' || n === 'slice' || n === 'trim') && this.taint(c.expression) === 'raw') return 'raw';
      if (n === 'decode' && a0 && this.taint(a0) === 'raw') return 'raw'; // TextDecoder.decode(raw)
      return 'clean'; // 交給驗證／重建函式的結果視為已處理
    }
    return 'clean';
  }

  private propagate(): void {
    for (let i = 0; i < 8; i++) {
      let changed = false;
      walk(this.sf, (n) => {
        let id: ts.Identifier | undefined; let val: ts.Expression | undefined;
        if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) { id = n.name; val = n.initializer; }
        if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(n.left)) { id = n.left; val = n.right; }
        if (!id || !val) return;
        const s = this.sym(id); if (!s) return;
        const t = this.taint(val);
        if (t !== 'clean' && this.env.get(s) !== t && this.env.get(s) !== 'raw') { this.env.set(s, t); changed = true; }
      });
      if (!changed) break;
    }
  }

  private mentionsSensitive(expr: ts.Expression): boolean {
    let hit = false;
    walk(expr, (n) => {
      if (hit) return;
      if (ts.isExpression(n) && ['raw', 'event'].includes(this.taint(n))) hit = true;
      if (ts.isPropertyAccessExpression(n) && /^(?:sdp|candidate)$/i.test(n.name.text)) hit = true;
      if (ts.isIdentifier(n) && /^(?:sdp|candidate)$/i.test(n.text)) hit = true;
    });
    return hit;
  }

  check(file: string): Violation[] {
    this.seedSources();
    this.propagate();
    const out: Violation[] = [];
    const sf = this.sf;
    walk(sf, (n) => {
      if (!ts.isCallExpression(n)) return;
      const callee = unwrap(n.expression);
      const name = calleeName(n);
      const line = lineOf(sf, n);
      if (name === 'send' && n.arguments[0] && this.taint(n.arguments[0]) === 'raw' && !hasAllowComment(sf, n)) {
        out.push({ rule: 'no-verbatim-relay', file, line, message: 'send() forwards the incoming WebSocket message verbatim. Relay only whitelisted types and rebuild the message from whitelisted fields (contracts §3).' });
      }
      if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'console' &&
          n.arguments.some((a) => this.mentionsSensitive(a)) && !hasAllowComment(sf, n)) {
        out.push({ rule: 'no-signaling-logs', file, line, message: 'console.* logs signaling content (raw message, SDP or ICE candidate). Log only room ID hash, message type and status.' });
      }
      if (name === 'put' && n.arguments.some((a) => this.mentionsSensitive(a)) && !hasAllowComment(sf, n)) {
        out.push({ rule: 'no-signaling-persist', file, line, message: 'Persisting signaling content (raw message / SDP / candidate) is forbidden; the server only relays.' });
      }
    });
    checkMathRandom(sf, file, out);
    return out;
  }
}

export function analyzeSignalingFiles(files: string[], root: string): Violation[] {
  const program = createProgram(files);
  const checker = program.getTypeChecker();
  const out: Violation[] = [];
  for (const f of files) {
    const sf = program.getSourceFile(f);
    if (sf) out.push(...new SignalingFile(sf, checker).check(relative(root, f)));
  }
  return out;
}

export function analyzeSignalingDir(dir: string, root: string): { files: string[]; violations: Violation[] } {
  const files = listSourceFiles(dir);
  return { files, violations: files.length ? analyzeSignalingFiles(files, root) : [] };
}
