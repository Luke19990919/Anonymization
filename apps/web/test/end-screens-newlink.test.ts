import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import en from '../src/copy/en.json';
import zh from '../src/copy/zh-TW.json';

// PM 12-18 A（使用者 staging 重試）：host 流程的受測者連結只能用一次。S6／S7／S8 的「再分享一次」會重跑 E0，
// 分享過的測試一定是「連結已失效」，所以拿掉，改成說明下一步（請管理者建立新的測試，再傳新的連結）。
// 另外鎖住設計師提的風險：已經在結束畫面時，之後收到的 4404／4410 不能把畫面換成 E0（S7 的說明和診斷行會被蓋掉）。

const HTML = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const MAIN = readFileSync(new URL('../src/sender/main.ts', import.meta.url), 'utf8');
const section = (screen: string) => {
  const i = HTML.indexOf(`<section class="screen" data-screen="${screen}"`);
  expect(i, screen).toBeGreaterThanOrEqual(0);
  return HTML.slice(i, HTML.indexOf('</section>', i));
};
const fn = (src: string, head: string) => {
  const i = src.indexOf(head);
  expect(i, head).toBeGreaterThanOrEqual(0);
  return src.slice(i, src.indexOf('\n}\n', i));
};
const NEW_LINK = '<p data-copy="sender.newLink.text" data-copy-en="block"></p>';
const CLOSE = '<button class="btn btn--secondary" type="button" data-action="close" data-copy="sender.stopped.close" data-copy-en="inline"></button>';
const FALLBACK = '<p class="muted" data-close-fallback hidden data-copy="sender.stopped.closeFallback"></p>';
const zhCopy = zh as Record<string, string>;
const enCopy = en as Record<string, string>;

describe('end screens in the host flow: no dead-end "share again" (PM 12-18 A)', () => {
  it('S6, S7 and S8 have no restart button; each says once how to continue and has only "Close this tab", with its own fallback note', () => {
    expect(HTML).not.toContain('data-action="restart"');
    for (const s of ['stopped', 'terminated', 'lost']) {
      const sec = section(s);
      expect(sec.split(NEW_LINK).length - 1, s).toBe(1);
      expect(sec.match(/<button /g), s).toHaveLength(1);
      expect(sec.split(CLOSE).length - 1, s).toBe(1);
      expect(sec.split(FALLBACK).length - 1, s).toBe(1);
      // 說明在卡片之後；fallback 在說明之後、動作區之前；關閉按鈕在動作區
      expect(sec.indexOf(NEW_LINK), s).toBeGreaterThan(sec.indexOf('sender.stopped.summary.noRecording'));
      expect(sec.indexOf(FALLBACK), s).toBeGreaterThan(sec.indexOf(NEW_LINK));
      expect(sec.indexOf('<div class="screen__actions">'), s).toBeGreaterThan(sec.indexOf(FALLBACK));
      expect(sec.indexOf(CLOSE), s).toBeGreaterThan(sec.indexOf('<div class="screen__actions">'));
    }
    // 舊的 S6 專用 id 不再使用（三個畫面共用 data-action="close"）
    for (const id of ['btn-close', 'close-fallback']) {
      expect(HTML).not.toContain(`id="${id}"`);
      expect(MAIN).not.toContain(`#${id}`);
    }
  });

  it('the close buttons share one listener that shows the fallback of their own screen; every fallback is hidden again before an end screen is shown', () => {
    const handler = MAIN.slice(MAIN.indexOf("document.querySelectorAll<HTMLButtonElement>('[data-action=\"close\"]')"));
    expect(handler.indexOf('window.close();')).toBeGreaterThan(0);
    expect(handler).toMatch(/const fallback = b\.closest\('section'\)\?\.querySelector<HTMLElement>\('\[data-close-fallback\]'\);\n\s*window\.setTimeout\(\(\) => \{\n\s*if \(fallback\) fallback\.hidden = false;\n\s*\}, 300\);/);
    const end = fn(MAIN, 'function endSession(e: EndKind): void {');
    const hide = end.indexOf("for (const p of document.querySelectorAll<HTMLElement>('[data-close-fallback]')) p.hidden = true;");
    expect(hide).toBeGreaterThan(0);
    expect(hide).toBeLessThan(end.indexOf('switch (e.kind) {'));
  });

  it('S7: the note is outside the alert (not read out on entry), after the card and before the diag lines', () => {
    const s7 = section('terminated');
    const alertAt = s7.indexOf('<div class="alert" data-tone="warning" role="alert">');
    const alertBox = s7.slice(alertAt, s7.indexOf('</div>', alertAt));
    expect(alertBox).not.toContain('newLink');
    expect(s7.indexOf(NEW_LINK)).toBeGreaterThan(s7.indexOf('sender.stopped.summary.noRecording'));
    expect(s7.indexOf(NEW_LINK)).toBeLessThan(s7.indexOf('<div id="terminated-diag" hidden>'));
    const s8 = section('lost');
    expect(s8.indexOf(NEW_LINK)).toBeLessThan(s8.indexOf('<div id="lost-diag" hidden>'));
    expect(s8).toContain('<div class="screen__body stack">');
  });

  it('main.ts no longer reruns E0 from an end screen: checkEntry() only runs when the page opens or on the E0 retry button', () => {
    expect(MAIN).not.toContain('data-action="restart"');
    expect(MAIN.match(/\bcheckEntry\(\)/g)).toHaveLength(2); // 定義和 runEntry 裡的那一次
    expect(fn(MAIN, 'async function runEntry(): Promise<void> {')).toContain('await checkEntry()');
    expect(MAIN).toContain("$('#btn-entry-retry').addEventListener('click', () => void runEntry());");
  });

  it('a 4404 / 4410 (or any close) after the end screen is shown does not replace it (designer 12-18)', () => {
    // 1. stopAll 第一件和狀態有關的事就是 active = false，在送出 terminate、關閉信令之前
    const stop = fn(MAIN, 'function stopAll(');
    const off = stop.indexOf('active = false;');
    expect(off).toBeGreaterThan(0);
    for (const s of ["sig?.send({ type: 'terminate', reason });", 's?.close()', 'pipeline?.stop();']) expect(stop.indexOf(s), s).toBeGreaterThan(off);
    // 2. 信令關閉只在分享中（active）處理；結束之後收到的 close code 一律忽略
    // 12-30：lost 多帶只在本機顯示的觸發代碼，所以拆成兩行；「結束之後的 close 一律忽略」不變
    expect(MAIN).toMatch(/if \(!active\) return;\n\s*const o = senderCloseOutcome\(code\);/);
    expect(MAIN.match(/senderCloseOutcome\(/g)).toHaveLength(1);
    // 3. endSession 一開始就檢查 active：結束畫面只會顯示一次，之後的任何結束事件都不換畫面
    expect(fn(MAIN, 'function endSession(e: EndKind): void {').split('\n')[1]).toBe('  if (!active) return;');
    // 4. E0 的錯誤畫面只有兩個入口：打開頁面時的 checkEntry，和分享中被拒（endSession 的 entry）
    expect(MAIN.match(/\bshowEntryError\(/g)).toHaveLength(3); // 定義 + 兩個呼叫
    expect(fn(MAIN, 'async function checkEntry(): Promise<boolean> {')).toContain('showEntryError(v.error);');
    expect(fn(MAIN, 'function endSession(e: EndKind): void {')).toContain('showEntryError(e.error);');
    expect(MAIN.match(/showScreen\('entry'\)/g)).toHaveLength(1);
    expect(fn(MAIN, 'function showEntryError(error: EntryError): void {')).toContain("showScreen('entry');");
  });

  it('copy: +1 key (sender.newLink.text, same wording as the E0 expired message), −4 keys, the host-page .next texts no longer send the participant to a new share', () => {
    expect(zhCopy['sender.newLink.text']).toBe('每個連結只能用在一次測試。如果要繼續，請管理者建立新的測試，再把新的連結傳給你。');
    expect(enCopy['sender.newLink.text']).toBe('Each link works for one session only. To continue, ask the facilitator to set up a new session and send you the new link.');
    expect(zhCopy['sender.newLink.text']!.startsWith(zhCopy['sender.entry.error.expired.body']!.split('。')[0]!)).toBe(true);
    expect(enCopy['sender.newLink.text']!.startsWith(enCopy['sender.entry.error.expired.body']!.split('.')[0]!)).toBe(true);
    const removed = ['sender.stopped.again', 'sender.terminated.again', 'sender.lost.again', 'sender.terminated.next'];
    const host = readFileSync(new URL('../host.html', import.meta.url), 'utf8');
    for (const k of removed) {
      expect(zhCopy, k).not.toHaveProperty([k]);
      expect(enCopy, k).not.toHaveProperty([k]);
      for (const src of [HTML, MAIN, host]) expect(src, k).not.toContain(k);
    }
    for (const k of ['viewer.terminated.next', 'viewer.terminated.performance.next']) {
      expect(zhCopy[k], k).toContain('請建立新的測試，再把新的連結傳給受測者');
      expect(zhCopy[k], k).not.toContain('開始新的分享');
      expect(zhCopy[k], k).not.toContain('環境檢查');
      expect(enCopy[k], k).toContain('set up a new session and send the participant the new link');
      expect(enCopy[k], k).not.toContain('start a new session');
    }
  });
});
