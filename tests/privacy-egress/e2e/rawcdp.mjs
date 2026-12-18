// strict-e2e 的背景分頁模式（QA_BACKGROUND=1，前端 2026-12-17）：sender 頁不經 Playwright，改用自己的 CDP 連線驅動。
// 原因：Playwright 對每個主頁框送 Emulation.setFocusEmulationEnabled，Chrome 因此把頁面當成「被擷取中」，永遠是 visible。
// 這裡只實作 harness 對 sender 頁用到的介面：evaluate、$eval、$$eval、waitForFunction、waitForTimeout、goto、mainFrame、on、
// context 的 addInitScript／on('request')／newPage。Chrome 用暫存 profile、只聽 127.0.0.1，關閉背景網路，不連外。
// 外送監看（QA 審查 2026-12-17）：sender 頁、它的 dedicated worker（analysis worker：OCR 和模型檔在裡面）和 iframe 都用
// Target.setAutoAttach（flatten、遞迴）接上，worker 先暫停到 Network.enable 好了才放行；Network.requestWillBeSent 和
// Network.webSocketCreated 都送進 context 的 'request'。service worker／shared worker 不在監看範圍：出現就記在 unmonitoredTargets()。
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Conn {
  constructor(url) { this.url = url; this.id = 0; this.pending = new Map(); this.handlers = new Map(); this.closed = false; }
  async open() {
    this.ws = new WebSocket(this.url);
    await new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = (e) => rej(new Error('ws error ' + (e?.message ?? ''))); });
    this.ws.onmessage = (ev) => {
      const m = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString());
      if (m.id !== undefined) { const p = this.pending.get(m.id); if (!p) return; this.pending.delete(m.id); m.error ? p.rej(new Error(`${p.method}: ${m.error.message}`)) : p.res(m.result); }
      else for (const h of this.handlers.get(m.method) ?? []) h(m.params, m.sessionId); // flatten：子 session 的事件帶 sessionId
    };
    this.ws.onclose = () => { this.closed = true; for (const p of this.pending.values()) p.rej(new Error('connection closed')); this.pending.clear(); for (const h of this.handlers.get('__close') ?? []) h(); };
    return this;
  }
  send(method, params = {}, sessionId = undefined) {
    if (this.closed) return Promise.reject(new Error('connection closed'));
    const id = ++this.id;
    return new Promise((res, rej) => { this.pending.set(id, { res, rej, method }); this.ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params })); });
  }
  /** 只收頁面本身（不含子 session）的事件。 */
  onTop(method, h) { this.on(method, (p, sid) => { if (!sid) h(p); }); }
  on(method, h) { if (!this.handlers.has(method)) this.handlers.set(method, []); this.handlers.get(method).push(h); }
  close() { try { this.ws.close(); } catch { /* */ } }
}

const expr = (fn, arg) => (typeof fn === 'function' ? `(${fn.toString()})(${arg === undefined ? '' : JSON.stringify(arg)})` : String(fn));

class RawPage {
  constructor(conn) {
    this.c = conn; this.mf = { _url: 'about:blank', url() { return this._url; } }; this.ev = new Map();
    conn.onTop('Page.frameNavigated', ({ frame }) => { if (!frame.parentId) { this.mf._url = frame.url; this.emit('framenavigated', this.mf); } });
    conn.onTop('Inspector.targetCrashed', () => this.emit('crash'));
    conn.onTop('Runtime.exceptionThrown', ({ exceptionDetails: d }) => this.emit('pageerror', new Error(d?.exception?.description ?? d?.text ?? 'exception')));
    conn.on('__close', () => this.emit('close'));
  }
  emit(name, ...a) { for (const h of this.ev.get(name) ?? []) { try { h(...a); } catch { /* */ } } }
  on(name, h) { if (!this.ev.has(name)) this.ev.set(name, []); this.ev.get(name).push(h); }
  mainFrame() { return this.mf; }
  async evaluate(fn, arg) {
    try { return await this.evalRaw(expr(fn, arg)); } catch (e) {
      if (!/too large/i.test(String(e?.message))) throw e;
      // 大物件（例如 9 分鐘的 __qaRedLog）：CDP 不能一次 returnByValue → 頁面裡先 JSON 化，再每次 1M 字元分段取回（只用在唯讀的取值）
      const k = `__rawBig${++this.big || (this.big = 1)}`;
      const n = await this.evalRaw(`(async () => { globalThis.${k} = JSON.stringify(await (${expr(fn, arg)})) ?? 'null'; return globalThis.${k}.length; })()`);
      let s = '';
      for (let i = 0; i < n; i += 1 << 20) s += await this.evalRaw(`globalThis.${k}.slice(${i}, ${i + (1 << 20)})`);
      await this.evalRaw(`delete globalThis.${k}`);
      return JSON.parse(s);
    }
  }
  async evalRaw(expression) {
    const r = await this.c.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: false });
    if (r.exceptionDetails) throw new Error('evaluate: ' + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text));
    // 頂層的 NaN／Infinity／-0 由 CDP 以 unserializableValue 回傳（巢狀的會變成 null，和 Playwright 不同；harness 的量測值不依賴它們）
    if (r.result && 'unserializableValue' in r.result) return Number(r.result.unserializableValue);
    return r.result?.value;
  }
  async $eval(sel, fn, arg) {
    return this.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw new Error('no element ' + ${JSON.stringify(sel)}); return (${fn.toString()})(e${arg === undefined ? '' : ', ' + JSON.stringify(arg)}); })()`);
  }
  async $$eval(sel, fn, arg) {
    return this.evaluate(`(${fn.toString()})([...document.querySelectorAll(${JSON.stringify(sel)})]${arg === undefined ? '' : ', ' + JSON.stringify(arg)})`);
  }
  async waitForFunction(fn, arg, opts = {}) {
    const until = Date.now() + (opts.timeout ?? 30000);
    while (Date.now() < until) { try { if (await this.evaluate(fn, arg ?? undefined)) return true; } catch { /* 換頁中 */ } await sleep(250); }
    throw new Error('waitForFunction timeout');
  }
  waitForTimeout(ms) { return sleep(ms); }
  /** 點擊（userGesture：和使用者點擊一樣有 transient activation）。 */
  async click(sel) {
    // 和 Playwright 一樣等元素可點：存在、沒有 disabled、不在 hidden 區塊裡（最多 60 秒）
    await this.waitForFunction((q) => { const e = document.querySelector(q); return !!e && !e.disabled && !e.closest('[hidden]'); }, sel, { timeout: 60000 });
    const r = await this.c.send('Runtime.evaluate', { expression: `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw new Error('no element'); e.click(); })()`, userGesture: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('click ' + sel + ': ' + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text));
  }
  async check(sel) {
    const r = await this.c.send('Runtime.evaluate', { expression: `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw new Error('no element'); if (!e.checked) e.click(); })()`, userGesture: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('check ' + sel + ': ' + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text));
  }
  /** 只影響這條連線：開 → Chrome 當成「被擷取中」、頁面 visible（視窗仍最小化）；關 → 回到真實的可見度。 */
  focusEmulation(on) { return this.c.send('Emulation.setFocusEmulationEnabled', { enabled: on }); }
  async goto(url) {
    const loaded = new Promise((r) => this.c.onTop('Page.loadEventFired', r));
    await this.c.send('Page.navigate', { url });
    await Promise.race([loaded, sleep(30000)]);
  }
}

class RawContext {
  constructor(br, opts) { this.br = br; this.opts = opts; this.inits = []; this.reqHandlers = []; this.attached = []; }
  async addInitScript({ content }) { this.inits.push(content); }
  on(name, h) { if (name === 'request') this.reqHandlers.push(h); }
  async newPage() {
    const t = this.br.target;
    const conn = await new Conn(t.webSocketDebuggerUrl).open();
    const req = (url) => { for (const h of this.reqHandlers) h({ url: () => url }); };
    // 頁面和所有接上的子 session（flatten 模式下事件都從這條連線來）
    conn.on('Network.requestWillBeSent', ({ request }) => req(request.url));
    conn.on('Network.webSocketCreated', ({ url }) => req(url));
    const AUTO = { autoAttach: true, flatten: true, waitForDebuggerOnStart: true };
    conn.on('Target.attachedToTarget', async ({ sessionId, targetInfo, waitingForDebugger }) => {
      const rec = { type: targetInfo.type, ok: false };
      this.attached.push(rec);
      try {
        await conn.send('Network.enable', {}, sessionId);
        await conn.send('Target.setAutoAttach', AUTO, sessionId); // worker 裡再開的 worker
        rec.ok = true;
      } catch (e) { rec.error = String(e?.message ?? e).slice(0, 120); }
      finally { if (waitingForDebugger) conn.send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {}); }
    });
    for (const d of ['Page', 'Runtime', 'Network', 'Inspector']) await conn.send(`${d}.enable`);
    await conn.send('Target.setAutoAttach', AUTO);
    const { width, height, deviceScaleFactor } = this.opts;
    await conn.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false, screenWidth: width, screenHeight: height });
    for (const src of this.inits) await conn.send('Page.addScriptToEvaluateOnNewDocument', { source: src });
    const p = new RawPage(conn);
    this.br.pages.push(p);
    return p;
  }
}

/** 啟動自己的 Chrome（暫存 profile；headless 與否由 args 決定），回傳 { pid, newContext, minimize, unmonitoredTargets, close }。 */
export async function launchRaw(chrome, args) {
  // --remote-debugging-port=0：Chrome 自己挑空的連接埠，寫進「這個暫存 profile」的 DevToolsActivePort。
  // 只從那個檔案讀連接埠和瀏覽器端點 → 不會有「先檢查、再啟動」的競態，也絕不會連到別的 Chrome（使用者自己開的 Chrome 不能碰）。
  const dir = mkdtempSync(join(tmpdir(), 'anon-bg-profile-'));
  const flags = ['--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check',
    '--use-mock-keychain', '--password-store=basic', '--disable-sync', '--disable-extensions', '--disable-background-networking', '--disable-component-update',
    '--disable-default-apps', '--disable-client-side-phishing-detection', '--disable-domain-reliability', '--disable-search-engine-choice-screen', '--metrics-recording-only',
    '--disable-breakpad', '--no-service-autorun', ...args, 'about:blank'];
  const proc = spawn(chrome, flags, { stdio: 'ignore' });
  const fail = (msg) => { proc.kill('SIGKILL'); rmSync(dir, { recursive: true, force: true }); throw new Error(msg); };
  let port = 0, wsPath = '';
  for (let i = 0; i < 120 && !port; i++) {
    await sleep(250);
    if (proc.exitCode !== null) fail('raw Chrome exited during start');
    try { const [a, b] = readFileSync(join(dir, 'DevToolsActivePort'), 'utf8').split('\n'); if (Number(a) > 0 && b?.startsWith('/devtools/browser/')) { port = Number(a); wsPath = b.trim(); } } catch { /* 還沒寫出來 */ }
  }
  if (!port) fail('raw Chrome did not write DevToolsActivePort');
  let list = null;
  for (let i = 0; i < 60 && !list; i++) { try { const j = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); if (j.some((t) => t.type === 'page')) list = j; } catch { /* 還沒起來 */ } if (!list) await sleep(250); }
  if (!list) fail('raw Chrome has no page target');
  const ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  if (!String(ver.webSocketDebuggerUrl ?? '').endsWith(wsPath)) fail('DevTools endpoint does not match my profile — refusing');
  const bconn = await new Conn(`ws://127.0.0.1:${port}${wsPath}`).open();
  const br = { target: list.find((t) => t.type === 'page'), pages: [], proc, dir, pid: proc.pid, unmonitored: [], internal: [] };
  // service worker／shared worker 不會被頁面的 auto-attach 接到：只記型別（和來源 origin），由 harness 判成外送監看不完整
  // Chrome 內建的 chrome-extension:// 等 service worker（--disable-extensions 也會有）不是網頁能控制的，另記在 internalTargets()
  bconn.on('Target.targetCreated', ({ targetInfo: t }) => {
    if (!['service_worker', 'shared_worker'].includes(t.type)) return;
    let u = null; try { u = new URL(t.url); } catch { /* */ }
    if (u && (u.protocol === 'http:' || u.protocol === 'https:')) br.unmonitored.push(`${t.type}:${u.origin}`); else br.internal.push(`${t.type}:${u ? u.protocol : '?'}`);
  });
  await bconn.send('Target.setDiscoverTargets', { discover: true });
  return {
    pid: proc.pid,
    unmonitoredTargets() { return [...br.unmonitored]; },
    internalTargets() { return [...br.internal]; },
    async newContext(opts) { const v = opts.viewport ?? { width: 1920, height: 1080 }; return new RawContext(br, { width: v.width, height: v.height, deviceScaleFactor: opts.deviceScaleFactor ?? 1 }); },
    async minimize() { const { windowId } = await bconn.send('Browser.getWindowForTarget', { targetId: br.target.id }); await bconn.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'minimized' } }); return windowId; },
    async close() {
      try { await bconn.send('Browser.close'); } catch { /* */ }
      for (let i = 0; i < 40 && proc.exitCode === null && proc.signalCode === null; i++) await sleep(250);
      if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL');
      for (const p of br.pages) p.c.close();
      bconn.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
