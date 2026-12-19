// @vitest-environment happy-dom
/**
 * 勿擾提醒的接線（ui-spec S3、H3；PM 12-19）：文案在 JSON 裡，這裡確認頁面上真的有對應的元素、綁了 key、位置和無障礙照規格。
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from '../src/copy/en.json';
import zh from '../src/copy/zh-TW.json';
import { applyCopy } from '../src/shared/i18n';

const ROOT = resolve(import.meta.dirname, '..');
const load = (page: string): Document => {
  const html = readFileSync(join(ROOT, page), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body'), html.lastIndexOf('</body>')).replace(/<body[^>]*>/, '').replace(/<script\b[\s\S]*?<\/script>/g, '');
  applyCopy(document);
  return document;
};
const before = (a: Element, b: Element): boolean => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
const KEYS = ['sender.select.dnd.title', 'sender.select.dnd.body', 'sender.select.dnd.howto.windows', 'sender.select.dnd.howto.mac', 'host.invite.dnd'] as const;

describe('do-not-disturb reminder is wired into the pages (ui-spec S3, H3)', () => {
  it('all five keys exist in both copy files', () => {
    for (const k of KEYS) {
      expect((zh as Record<string, string>)[k], k).toBeTruthy();
      expect((en as Record<string, string>)[k], k).toBeTruthy();
    }
  });

  it('S3: an info alert under the step 2 title and above its text, bound to the dnd keys', () => {
    const d = load('index.html');
    const s3 = d.querySelector('section[data-screen="select"]')!;
    const alert = s3.querySelector('#s3-dnd')!;
    expect(alert).not.toBeNull();
    expect(alert.matches('.alert[data-tone="info"]')).toBe(true);
    // 一律顯示，不是新出現的訊息
    expect(alert.hasAttribute('hidden')).toBe(false);
    expect(alert.hasAttribute('role')).toBe(false);
    const title = s3.querySelector('[data-copy="sender.select.step2.title"]')!;
    const text = s3.querySelector('[data-copy="sender.select.step2.text"]')!;
    expect(before(title, alert) && before(alert, text)).toBe(true);
    const bound = [...alert.querySelectorAll<HTMLElement>('[data-copy]')].map((e) => e.dataset.copy);
    expect(bound).toEqual(['sender.select.dnd.title', 'sender.select.dnd.body', 'sender.select.dnd.howto.windows', 'sender.select.dnd.howto.mac']);
    // 套用文案後真的有字（繁中在前）
    for (const e of alert.querySelectorAll<HTMLElement>('[data-copy]')) expect(e.textContent!.startsWith((zh as Record<string, string>)[e.dataset.copy!]!), e.dataset.copy).toBe(true);
    // 兩個作業系統都列，不偵測
    expect(alert.querySelectorAll('ul.alert__body > li')).toHaveLength(2);
  });

  it('S3: the "choose screen" button is described by the reminder title', () => {
    const d = load('index.html');
    const btn = d.querySelector('#btn-pick')!;
    expect(btn.getAttribute('aria-describedby')).toBe('s3-dnd-title');
    const t = d.getElementById('s3-dnd-title')!;
    expect(t.dataset.copy).toBe('sender.select.dnd.title');
    expect(t.closest('#s3-dnd')).not.toBeNull();
  });

  it('H3: a normal-size paragraph under the copy field, above the fine print, bound to host.invite.dnd', () => {
    const d = load('host.html');
    const p = d.querySelector('#invite-dnd')!;
    expect(p).not.toBeNull();
    expect(p.tagName).toBe('P');
    expect((p as HTMLElement).dataset.copy).toBe('host.invite.dnd');
    expect(p.classList.contains('fine-print')).toBe(false);
    expect(p.hasAttribute('hidden')).toBe(false);
    expect(p.textContent!.startsWith((zh as Record<string, string>)['host.invite.dnd']!)).toBe(true);
    const field = d.querySelector('.copyfield')!;
    const note = d.querySelector('[data-copy="host.invite.note"]')!;
    expect(before(field, p) && before(p, note)).toBe(true);
    expect(note.classList.contains('fine-print')).toBe(true);
  });
});
