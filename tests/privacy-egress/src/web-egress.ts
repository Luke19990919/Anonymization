/**
 * 網頁版隱私出口規則（apps/web）。
 *
 * 不變式：只有「遮蔽後 canvas 的 captureStream()」可以接上 RTCPeerConnection。
 *
 *   W1 no-raw-capture-egress  getDisplayMedia／getUserMedia 的串流或其 track 流進
 *                             addTrack／addTransceiver／replaceTrack／addStream。
 *   W2 egress-origin-proven   送進上述 API 的 track，必須在同一檔案內追溯到
 *                             canvas.captureStream()。追不到（函式參數、跨模組匯入等）就失敗，
 *                             除非該行上方有 `// privacy-egress-allow: <理由>`（交 code review 把關）。
 *   W3 capture-transport-separation  同一檔案不可同時呼叫 getDisplayMedia 又使用 RTCPeerConnection。
 *   W4 no-side-channel-egress  禁用 MediaRecorder、createDataChannel、toDataURL、toBlob、
 *                             convertToBlob、sendBeacon（網頁版不錄影，也不匯出影格；ADR-001 §決定 5、架構 §10）。
 *   W5 no-math-random          見 common.ts。
 *   W6 room-id-in-fragment     不可讀 location.search，字串裡也不可出現 ?room=／&room=：房間 ID 只放 URL fragment，
 *                             /turn-credentials 用 POST body（ADR-002 §1、contracts v0.4）。
 *   W7 ocr-self-hosted         原始碼不可寫死公開 CDN 網址；tesseract.js 的 createWorker 必須指定
 *                             workerPath／corePath／langPath（否則預設從 jsDelivr 下載，ADR-002 §2）。
 *
 * 這是單檔、保守（fail-closed）的資料流分析，不是完整證明：
 * canvas 是否真的畫上了遮罩，由 privacy-core 的 release gate 測試負責。
 */
import ts from 'typescript';
import { relative } from 'node:path';
import {
  type Violation, calleeName, checkMathRandom, createProgram, hasAllowComment, lineOf, listSourceFiles, unwrap, walk,
} from './common.ts';

type Origin = 'raw' | 'clean' | 'canvas' | 'video' | 'composed' | 'pc' | 'none' | 'kind' | 'unknown';

const RAW_SOURCES = new Set(['getDisplayMedia', 'getUserMedia']);
const SINKS = new Set(['addTrack', 'addTransceiver', 'replaceTrack', 'addStream']);
const STREAMISH: ReadonlySet<Origin> = new Set(['raw', 'clean', 'composed']);
const FORBIDDEN_MEMBERS = new Map([
  ['createDataChannel', 'RTCDataChannel can carry arbitrary frame bytes; web v1 sends media only'],
  ['toDataURL', 'exports canvas pixels as a string (screenshot egress path)'],
  ['toBlob', 'exports canvas pixels as a file (screenshot egress path)'],
  ['convertToBlob', 'exports OffscreenCanvas pixels as a file (screenshot egress path)'],
  ['sendBeacon', 'background upload channel; no telemetry or debug upload is allowed (§10)'],
  ['ondatachannel', 'receiving an RTCDataChannel is forbidden; control messages go over signaling (ADR-002 §7)'],
]);
const CDN_URL = /https?:\/\/(?:[a-z0-9-]+\.)*(?:jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|esm\.sh|skypack\.dev|jspm\.io|tessdata\.projectnaptha\.com)\b/i;
const TESSERACT_PATHS = ['workerPath', 'corePath', 'langPath'];

function merge(a: Origin | undefined, b: Origin): Origin {
  if (a === undefined || a === b) return b;
  if (a === 'raw' || b === 'raw') return 'raw';
  if (a === 'composed' || a === 'none') return b;
  if (b === 'composed' || b === 'none') return a;
  return 'unknown';
}

function combineStreams(origins: Origin[]): Origin {
  if (origins.length === 0) return 'composed';
  if (origins.includes('raw')) return 'raw';
  if (origins.every((o) => o === 'clean')) return 'clean';
  return 'unknown';
}

function isLocation(e: ts.Expression): boolean {
  const u = unwrap(e);
  if (ts.isIdentifier(u)) return u.text === 'location';
  return ts.isPropertyAccessExpression(u) && u.name.text === 'location' &&
    ts.isIdentifier(u.expression) && ['window', 'document', 'globalThis', 'self'].includes(u.expression.text);
}

class FileAnalyzer {
  private env = new Map<ts.Symbol | string, Origin>();
  constructor(private sf: ts.SourceFile, private checker: ts.TypeChecker) {}

  private key(target: ts.Expression): ts.Symbol | string | undefined {
    const t = unwrap(target);
    if (ts.isIdentifier(t)) return this.checker.getSymbolAtLocation(t) ?? `id:${t.text}`;
    if (ts.isPropertyAccessExpression(t)) return `prop:${t.getText(this.sf)}`;
    return undefined;
  }

  private declaredAsCanvas(id: ts.Identifier): boolean {
    const sym = this.checker.getSymbolAtLocation(id);
    return (sym?.declarations ?? []).some((d) => {
      const typeNode = (d as { type?: ts.TypeNode }).type;
      return typeNode !== undefined && /\bHTMLCanvasElement\b/.test(typeNode.getText(this.sf));
    });
  }

  origin(expr: ts.Expression): Origin {
    const e = unwrap(expr);
    if (e.kind === ts.SyntaxKind.NullKeyword) return 'none';
    if (ts.isStringLiteralLike(e)) return 'kind';
    if (ts.isIdentifier(e)) {
      if (e.text === 'undefined') return 'none';
      const k = this.key(e);
      const v = k !== undefined ? this.env.get(k) : undefined;
      if (v !== undefined) return v;
      return this.declaredAsCanvas(e) ? 'canvas' : 'unknown';
    }
    if (ts.isPropertyAccessExpression(e)) {
      const k = this.key(e);
      const v = k !== undefined ? this.env.get(k) : undefined;
      if (v !== undefined) return v;
      const r = this.origin(e.expression);
      return r === 'raw' || r === 'clean' ? r : 'unknown';
    }
    if (ts.isElementAccessExpression(e)) {
      const r = this.origin(e.expression);
      return r === 'raw' || r === 'clean' ? r : 'unknown';
    }
    if (ts.isConditionalExpression(e)) return merge(this.origin(e.whenTrue), this.origin(e.whenFalse));
    if (ts.isBinaryExpression(e) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken,
      ts.SyntaxKind.AmpersandAmpersandToken].includes(e.operatorToken.kind)) {
      return merge(this.origin(e.left), this.origin(e.right));
    }
    if (ts.isArrayLiteralExpression(e)) {
      return combineStreams(e.elements.map((el) => this.origin(ts.isSpreadElement(el) ? el.expression : el)));
    }
    if (ts.isNewExpression(e)) {
      const n = calleeName(e);
      if (n === 'RTCPeerConnection') return 'pc';
      if (n === 'OffscreenCanvas') return 'canvas';
      if (n === 'MediaStream') {
        const args = (e.arguments ?? []).flatMap((a) => {
          const u = unwrap(a);
          return ts.isArrayLiteralExpression(u) ? [...u.elements] : [a];
        });
        return combineStreams(args.map((a) => this.origin(ts.isSpreadElement(a) ? a.expression : a)));
      }
      return 'unknown';
    }
    if (ts.isCallExpression(e)) {
      const n = calleeName(e);
      const callee = unwrap(e.expression);
      const arg0 = e.arguments[0] ? unwrap(e.arguments[0]) : undefined;
      if (n && RAW_SOURCES.has(n)) return 'raw';
      if (n === 'createElement' && arg0 && ts.isStringLiteralLike(arg0)) {
        if (arg0.text.toLowerCase() === 'canvas') return 'canvas';
        if (arg0.text.toLowerCase() === 'video') return 'video';
      }
      if ((n === 'querySelector' || n === 'getElementById') && e.typeArguments?.some((t) => /HTMLCanvasElement/.test(t.getText(this.sf)))) {
        return 'canvas';
      }
      if (n === 'querySelector' && arg0 && ts.isStringLiteralLike(arg0) && /^canvas\b/i.test(arg0.text)) return 'canvas';
      if (ts.isPropertyAccessExpression(callee)) {
        const r = this.origin(callee.expression);
        if (n === 'captureStream') {
          if (r === 'canvas') return 'clean';
          // <video>.captureStream() 會原樣轉出它正在播放的（可能是原始）串流
          return r === 'raw' || r === 'video' ? 'raw' : 'unknown';
        }
        const fk = this.key(callee);
        const fv = fk !== undefined ? this.env.get(fk) : undefined;
        if (fv !== undefined) return fv;
        return r === 'raw' || r === 'clean' ? r : 'unknown';
      }
      if (ts.isIdentifier(callee)) {
        const fk = this.key(callee);
        return (fk !== undefined ? this.env.get(fk) : undefined) ?? 'unknown';
      }
      return 'unknown';
    }
    return 'unknown';
  }

  /** 收集所有「綁定點」一次的結果；呼叫端反覆執行直到穩定。 */
  private pass(): Map<ts.Symbol | string, Origin> {
    const next = new Map<ts.Symbol | string, Origin>();
    const put = (k: ts.Symbol | string | undefined, o: Origin) => {
      if (k !== undefined) next.set(k, merge(next.get(k), o));
    };
    const bindPattern = (name: ts.BindingName, o: Origin) => {
      if (ts.isIdentifier(name)) {
        put(this.key(name), o);
        return;
      }
      for (const el of name.elements) {
        if (ts.isBindingElement(el)) bindPattern(el.name, o === 'raw' || o === 'clean' ? o : 'unknown');
      }
    };
    const fnKey = (fn: ts.FunctionLikeDeclaration): ts.Symbol | string | undefined => {
      if ((ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn)) && fn.name && ts.isIdentifier(fn.name)) {
        return ts.isMethodDeclaration(fn) ? `prop:this.${fn.name.text}` : this.key(fn.name);
      }
      const p = fn.parent;
      if ((ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) {
        return this.key(p.name);
      }
      if ((ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && ts.isPropertyDeclaration(p) && ts.isIdentifier(p.name)) {
        return `prop:this.${p.name.text}`;
      }
      return undefined;
    };
    const enclosingFn = (n: ts.Node): ts.FunctionLikeDeclaration | undefined => {
      for (let c = n.parent; c; c = c.parent) if (ts.isFunctionLike(c)) return c as ts.FunctionLikeDeclaration;
      return undefined;
    };

    walk(this.sf, (n) => {
      if (ts.isVariableDeclaration(n) && n.initializer) {
        const o = this.origin(n.initializer);
        // const fn = () => ... 不是值綁定，回傳值另外處理
        if (!ts.isArrowFunction(unwrap(n.initializer)) && !ts.isFunctionExpression(unwrap(n.initializer))) bindPattern(n.name, o);
      } else if (ts.isPropertyDeclaration(n) && n.initializer && ts.isIdentifier(n.name) &&
                 !ts.isArrowFunction(n.initializer) && !ts.isFunctionExpression(n.initializer)) {
        put(`prop:this.${n.name.text}`, this.origin(n.initializer));
      } else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        put(this.key(n.left), this.origin(n.right));
      } else if (ts.isReturnStatement(n) && n.expression) {
        const fn = enclosingFn(n);
        if (fn) put(fnKey(fn), this.origin(n.expression));
      } else if (ts.isArrowFunction(n) && !ts.isBlock(n.body)) {
        put(fnKey(n), this.origin(n.body));
      } else if (ts.isCallExpression(n) && calleeName(n) === 'addTrack' && ts.isPropertyAccessExpression(unwrap(n.expression))) {
        // stream.addTrack(t)：組合中的 MediaStream 會繼承 track 的來源
        const recv = (unwrap(n.expression) as ts.PropertyAccessExpression).expression;
        const ro = this.origin(recv);
        if (STREAMISH.has(ro) && n.arguments[0]) {
          const a = this.origin(n.arguments[0]);
          put(this.key(recv), a === 'raw' || a === 'clean' ? a : 'unknown');
        }
      }
    });
    return next;
  }

  run(): void {
    for (let i = 0; i < 12; i++) {
      const next = this.pass();
      const same = next.size === this.env.size && [...next].every(([k, v]) => this.env.get(k) === v);
      this.env = next;
      if (same) break;
    }
  }

  check(file: string): Violation[] {
    this.run();
    const out: Violation[] = [];
    const sf = this.sf;
    let rawSourceAt: ts.Node | undefined;
    let usesPeerConnection = false;
    const importsTesseract = sf.statements.some((st) => ts.isImportDeclaration(st) &&
      ts.isStringLiteral(st.moduleSpecifier) && st.moduleSpecifier.text.startsWith('tesseract.js'));

    walk(sf, (n) => {
      if (ts.isIdentifier(n) && n.text === 'RTCPeerConnection') usesPeerConnection = true;
      if (ts.isIdentifier(n) && n.text === 'MediaRecorder' && !hasAllowComment(sf, n)) {
        out.push({ rule: 'no-side-channel-egress', file, line: lineOf(sf, n), message: 'MediaRecorder is forbidden: web edition v1 does not record (ADR-001 decision 5).' });
      }
      if (ts.isPropertyAccessExpression(n) && FORBIDDEN_MEMBERS.has(n.name.text) && !hasAllowComment(sf, n)) {
        out.push({ rule: 'no-side-channel-egress', file, line: lineOf(sf, n), message: `${n.name.text}: ${FORBIDDEN_MEMBERS.get(n.name.text)}.` });
      }
      if (ts.isPropertyAccessExpression(n) && n.name.text === 'search' && isLocation(n.expression) && !hasAllowComment(sf, n)) {
        out.push({ rule: 'room-id-in-fragment', file, line: lineOf(sf, n), message: 'location.search is forbidden: the room ID lives in the URL fragment (#room=...) so it never reaches servers, logs or Referer (ADR-002 §1).' });
      }
      if ((ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) &&
          /[?&]room=/.test(n.text) && !hasAllowComment(sf, n)) {
        out.push({ rule: 'room-id-in-fragment', file, line: lineOf(sf, n), message: 'Room ID in a query string (?room=). Use the URL fragment for pages and a POST JSON body for /turn-credentials (ADR-002 §1, contracts v0.4).' });
      }
      if (ts.isStringLiteralLike(n) && CDN_URL.test(n.text) && !hasAllowComment(sf, n)) {
        out.push({ rule: 'ocr-self-hosted', file, line: lineOf(sf, n), message: 'Hard-coded public CDN URL. OCR WASM, workers and language data must be served same-origin from /ocr/ (ADR-002 §2).' });
      }
      if (!ts.isCallExpression(n)) return;
      const name = calleeName(n);
      if (name && RAW_SOURCES.has(name)) rawSourceAt ??= n;
      if (name === 'addEventListener' && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0]) &&
          n.arguments[0].text === 'datachannel' && !hasAllowComment(sf, n)) {
        out.push({ rule: 'no-side-channel-egress', file, line: lineOf(sf, n), message: "'datachannel' listener is forbidden; control messages go over signaling (ADR-002 §7)." });
      }
      if (name === 'createWorker' && importsTesseract) {
        const keys = new Set(n.arguments.flatMap((a) => {
          const u = unwrap(a);
          return ts.isObjectLiteralExpression(u)
            ? u.properties.flatMap((p) => (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? [p.name.text] : []))
            : [];
        }));
        const missing = TESSERACT_PATHS.filter((k) => !keys.has(k));
        if (missing.length && !hasAllowComment(sf, n)) {
          out.push({ rule: 'ocr-self-hosted', file, line: lineOf(sf, n), message: `tesseract.js createWorker() without ${missing.join(', ')}: it would download from jsDelivr. Point them at same-origin /ocr/ (ADR-002 §2).` });
        }
      }
      if (!name || !SINKS.has(name)) return;
      const callee = unwrap(n.expression);
      if (!ts.isPropertyAccessExpression(callee)) return;
      if (STREAMISH.has(this.origin(callee.expression))) return; // MediaStream.addTrack：組合，不是出口

      const args = [...n.arguments];
      if (args.length === 0) return;
      const primary = this.origin(args[0]!);
      const okPrimary = primary === 'clean' ||
        (primary === 'none' && name === 'replaceTrack') ||
        (primary === 'kind' && name === 'addTransceiver');
      const rawExtra = args.slice(1).some((a) => this.origin(a) === 'raw');
      const line = lineOf(sf, n);

      if (primary === 'raw' || rawExtra) {
        out.push({ rule: 'no-raw-capture-egress', file, line, message: `${name}() receives the raw getDisplayMedia/getUserMedia stream or one of its tracks. Only the masked canvas captureStream() may be sent.` });
      } else if (!okPrimary && !hasAllowComment(sf, n)) {
        out.push({ rule: 'egress-origin-proven', file, line, message: `${name}() argument cannot be traced to canvas.captureStream() in this file. Build the outgoing track here from the masked canvas, or add "// privacy-egress-allow: <reason>" for reviewer sign-off.` });
      }
    });

    if (rawSourceAt && usesPeerConnection) {
      out.push({ rule: 'capture-transport-separation', file, line: lineOf(sf, rawSourceAt), message: 'This file both captures the raw screen and uses RTCPeerConnection. Keep capture and transport in separate modules so the only bridge is the masked canvas.' });
    }
    checkMathRandom(sf, file, out);
    return out;
  }
}

export function analyzeWebFiles(files: string[], root: string): Violation[] {
  const program = createProgram(files);
  const checker = program.getTypeChecker();
  const out: Violation[] = [];
  for (const f of files) {
    const sf = program.getSourceFile(f);
    if (sf) out.push(...new FileAnalyzer(sf, checker).check(relative(root, f)));
  }
  return out;
}

export function analyzeWebDir(dir: string, root: string): { files: string[]; violations: Violation[] } {
  const files = listSourceFiles(dir);
  return { files, violations: files.length ? analyzeWebFiles(files, root) : [] };
}
