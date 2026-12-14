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
 *   W7 ocr-self-hosted         原始碼不可寫死公開 CDN／模型託管網址。匯入 onnxruntime-web 的檔案必須在同一檔案內
 *                             把 env.wasm.wasmPaths 設成可證明同源的值（'/…'、'./…'、Vite `?url` 資產、
 *                             new URL(相對路徑, import.meta.url | location.*)）。沒設定、指向 CDN 或證明不了都失敗：
 *                             不能把執行檔來源交給打包器預設或第三方（ADR-002 §2、ADR-013）。
 *   W8 ort-session-serial      InferenceSession.create 不可並行（Promise.all／allSettled／race／any 內含兩個以上，
 *                             或以 .map 產生）。onnxruntime-web 1.31 的 WebGPU EP 在前一個 session 建立中時會丟
 *                             "another WebGPU EP inference session is being created"，是否發生取決於下載時序
 *                             （vite preview 會過、Workers／Pages 會失敗）。結果是 S2 失敗（fail-closed），不是外露，
 *                             但會讓正式環境無法分享（QA 2026-12-14）。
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
/** 公開 CDN 與模型託管網域。dist 掃描（scripts/check-dist-cdn.mjs）用同一份清單。 */
export const CDN_URL = /(?:https?:)?\/\/(?:[a-z0-9-]+\.)*(?:jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|esm\.sh|skypack\.dev|jspm\.io|jspm\.dev|tessdata\.projectnaptha\.com|huggingface\.co|hf\.co|modelscope\.cn|paddle-model-ecology\.bj\.bcebos\.com)\b/i;
const ORT_SPECIFIER = /^onnxruntime-web(?:\/|$)/;
const WASM_PATH_KEYS = new Set(['wasm', 'mjs']);

/** 'x'、'/x'、'./x'、'../x'：沒有 scheme、也不是 protocol-relative（//host）。 */
function isRelativePath(text: string): boolean {
  return !/^[a-z][a-z0-9+.-]*:/i.test(text) && !text.startsWith('//') && !text.startsWith('\\');
}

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

  /** Vite `import x from '…?url'`：打包後一定是同源、帶雜湊的資產路徑。 */
  private assetUrlSymbols(): Set<ts.Symbol> {
    const out = new Set<ts.Symbol>();
    for (const st of this.sf.statements) {
      if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
      const spec = st.moduleSpecifier.text;
      if (!/\?url$/.test(spec) || !isRelativePath(spec)) continue;
      const id = st.importClause?.name;
      const sym = id && this.checker.getSymbolAtLocation(id);
      if (sym) out.add(sym);
    }
    return out;
  }

  /** location.href／location.origin（含 self.／window.／globalThis.／document.location）或 document.baseURI。 */
  private isPageBase(e: ts.Expression): boolean {
    const u = unwrap(e);
    if (ts.isMetaProperty(u)) return false;
    if (!ts.isPropertyAccessExpression(u)) return false;
    if (u.name.text === 'url' && ts.isMetaProperty(u.expression) && u.expression.keywordToken === ts.SyntaxKind.ImportKeyword) return true;
    if (u.name.text === 'baseURI' && ts.isIdentifier(u.expression) && u.expression.text === 'document') return true;
    return (u.name.text === 'href' || u.name.text === 'origin') && isLocation(u.expression);
  }

  /** wasmPaths 的值是否可在本檔證明為同源（fail-closed：證明不了就是 false）。 */
  sameOrigin(expr: ts.Expression, assets: Set<ts.Symbol>, depth = 0): boolean {
    if (depth > 8) return false;
    const e = unwrap(expr);
    if (ts.isStringLiteralLike(e)) return isRelativePath(e.text);
    if (ts.isTemplateExpression(e)) {
      if (e.head.text !== '') return isRelativePath(e.head.text);
      const first = e.templateSpans[0];
      return first !== undefined && this.isPageBase(first.expression) && first.literal.text.startsWith('/');
    }
    if (ts.isNewExpression(e) && calleeName(e) === 'URL') {
      const [a, b] = e.arguments ?? [];
      if (!a) return false;
      const ua = unwrap(a);
      if (!ts.isStringLiteralLike(ua) || !isRelativePath(ua.text)) return false;
      return b !== undefined && this.isPageBase(b);
    }
    if (ts.isPropertyAccessExpression(e) && e.name.text === 'href') return this.sameOrigin(e.expression, assets, depth + 1);
    if (ts.isObjectLiteralExpression(e)) {
      if (e.properties.length === 0) return false;
      return e.properties.every((p) => {
        if (!p.name || !ts.isIdentifier(p.name) && !ts.isStringLiteral(p.name)) return false;
        if (!WASM_PATH_KEYS.has(p.name.text)) return false;
        if (ts.isPropertyAssignment(p)) return this.sameOrigin(p.initializer, assets, depth + 1);
        if (ts.isShorthandPropertyAssignment(p)) return this.sameOrigin(p.name, assets, depth + 1);
        return false;
      });
    }
    if (ts.isIdentifier(e)) {
      const sym = this.checker.getSymbolAtLocation(e);
      if (!sym) return false;
      if (assets.has(sym)) return true;
      const d = sym.valueDeclaration;
      if (d && ts.isVariableDeclaration(d) && d.initializer && ts.isVariableDeclarationList(d.parent) &&
          (d.parent.flags & ts.NodeFlags.Const) !== 0) {
        return this.sameOrigin(d.initializer, assets, depth + 1);
      }
      return false;
    }
    return false;
  }

  /** onnxruntime-web 的值匯入（import type 不算；`?url` 資產匯入不算）。 */
  private ortImport(): ts.Node | undefined {
    for (const st of this.sf.statements) {
      if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier) &&
          ORT_SPECIFIER.test(st.moduleSpecifier.text) && !/\?url$/.test(st.moduleSpecifier.text) &&
          !st.importClause?.isTypeOnly) return st;
    }
    let dyn: ts.Node | undefined;
    walk(this.sf, (n) => {
      if (!dyn && ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword &&
          n.arguments[0] && ts.isStringLiteralLike(n.arguments[0]) && ORT_SPECIFIER.test(n.arguments[0].text)) dyn = n;
    });
    return dyn;
  }

  /** W8：InferenceSession.create 必須依序 await，不可並行。 */
  private checkOrtSerialCreate(file: string, out: Violation[]): void {
    const sf = this.sf;
    const isCreate = (n: ts.Node): boolean => {
      if (!ts.isCallExpression(n)) return false;
      const c = unwrap(n.expression);
      return ts.isPropertyAccessExpression(c) && c.name.text === 'create' &&
        /(?:^|\.)InferenceSession$/.test(unwrap(c.expression).getText(sf));
    };
    walk(sf, (n) => {
      if (!ts.isCallExpression(n)) return;
      const c = unwrap(n.expression);
      if (!ts.isPropertyAccessExpression(c) || !['all', 'allSettled', 'race', 'any'].includes(c.name.text)) return;
      if (!ts.isIdentifier(c.expression) || c.expression.text !== 'Promise' || !n.arguments[0]) return;
      const arg = unwrap(n.arguments[0]);
      let creates = 0;
      walk(arg, (m) => { if (isCreate(m)) creates++; });
      // 陣列字面值裡 2 個以上；或不是陣列字面值（.map 等）而裡面有 create
      const concurrent = ts.isArrayLiteralExpression(arg) ? creates >= 2 : creates >= 1;
      if (concurrent && !hasAllowComment(sf, n)) {
        out.push({ rule: 'ort-session-serial', file, line: lineOf(sf, n), message: `Promise.${c.name.text}() creates onnxruntime-web InferenceSessions concurrently. The WebGPU EP rejects a second session while one is being created ("another WebGPU EP inference session is being created"), depending on download timing. Await each InferenceSession.create() in turn.` });
      }
    });
  }

  /** W7：onnxruntime-web 的 wasm 必須由本檔明確指向同源路徑。 */
  private checkOrtWasmPaths(file: string, out: Violation[]): void {
    const sf = this.sf;
    const assets = this.assetUrlSymbols();
    let assigned = false;
    walk(sf, (n) => {
      if (!ts.isBinaryExpression(n) || n.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return;
      const l = unwrap(n.left);
      if (!ts.isPropertyAccessExpression(l) || l.name.text !== 'wasmPaths') return;
      assigned = true;
      if (this.sameOrigin(n.right, assets)) return;
      if (hasAllowComment(sf, n)) return;
      out.push({ rule: 'ocr-self-hosted', file, line: lineOf(sf, n), message: 'env.wasm.wasmPaths is not provably same-origin. Use a same-origin path (\'/…\'), a Vite "?url" asset import, or new URL(relative, import.meta.url) (ADR-002 §2).' });
    });
    const imp = this.ortImport();
    if (imp && !assigned && !hasAllowComment(sf, imp)) {
      out.push({ rule: 'ocr-self-hosted', file, line: lineOf(sf, imp), message: 'onnxruntime-web is used without setting env.wasm.wasmPaths in this file. Do not leave the WASM source to bundler or library defaults; point it at a same-origin self-hosted path (ADR-002 §2, ADR-013).' });
    }
  }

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
      if ((ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) &&
          CDN_URL.test(n.text) && !hasAllowComment(sf, n)) {
        out.push({ rule: 'ocr-self-hosted', file, line: lineOf(sf, n), message: 'Hard-coded public CDN / model-hosting URL. OCR WASM, workers and model files must be served same-origin from /ocr/ (ADR-002 §2).' });
      }
      if (!ts.isCallExpression(n)) return;
      const name = calleeName(n);
      if (name && RAW_SOURCES.has(name)) rawSourceAt ??= n;
      if (name === 'addEventListener' && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0]) &&
          n.arguments[0].text === 'datachannel' && !hasAllowComment(sf, n)) {
        out.push({ rule: 'no-side-channel-egress', file, line: lineOf(sf, n), message: "'datachannel' listener is forbidden; control messages go over signaling (ADR-002 §7)." });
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
    this.checkOrtWasmPaths(file, out);
    this.checkOrtSerialCreate(file, out);
    checkMathRandom(sf, file, out);
    // 同一行同一規則只報一次（例：wasmPaths 指向 CDN 字串時，CDN 與同源兩項檢查會落在同一行）
    const seen = new Set<string>();
    return out.filter((v) => {
      const k = `${v.line}:${v.rule}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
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
