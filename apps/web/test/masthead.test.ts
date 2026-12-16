// @vitest-environment happy-dom
/**
 * 試用版橫幅不會被頁首蓋住（PM 12-16；ui-spec §2.1）。瀏覽器實測在 e2e/banner-visible.mjs；
 * 這裡是不需要瀏覽器的結構檢查：每一頁都是 .masthead > .topbar + .banner，showScreen 先捲回頂端再 focus 而且不捲動。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('masthead', () => {
  for (const page of ['../index.html', '../view.html']) {
    it(`${page.slice(3)}：頁首和橫幅包在同一個 .masthead，頁面上只有一個`, () => {
      // 樣式表和腳本不在這裡載入（happy-dom 會試著抓 localhost 而報錯）；只看結構
      const doc = new DOMParser().parseFromString(read(page).replace(/<link\b[^>]*>|<script\b[\s\S]*?<\/script>/g, ''), 'text/html');
      const mast = doc.querySelectorAll('.masthead');
      expect(mast.length).toBe(1);
      const kids = [...mast[0]!.children].map((e) => e.className.split(' ')[0]);
      expect(kids).toEqual(['topbar', 'banner']);
      expect(mast[0]!.querySelector('.banner')!.getAttribute('data-tone')).toBe('warning');
      expect(doc.querySelectorAll('.banner').length).toBe(1);
      expect(doc.querySelectorAll('.topbar').length).toBe(1);
      // .masthead 是 body 的直接子元素（sticky 的範圍是整頁）
      expect(mast[0]!.parentElement!.tagName).toBe('BODY');
    });
  }

  it('.topbar 自己不 sticky；sticky 在 .masthead 上', () => {
    const css = read('../src/styles/base.css');
    const topbar = /\n\.topbar\s*\{([^}]*)\}/.exec(css)![1]!;
    expect(topbar).not.toMatch(/position:\s*sticky/);
    expect(css).toMatch(/\.masthead\s*\{[^}]*position:\s*sticky/);
  });

  it('showScreen：先 scrollTo(0, 0)，再 focus({ preventScroll: true })', () => {
    const src = read('../src/shared/ui.ts');
    const body = src.slice(src.indexOf('export function showScreen'), src.indexOf('export function setStep'));
    const scroll = body.indexOf('scrollTo(0, 0)');
    const focus = body.indexOf('focus({ preventScroll: true })');
    expect(scroll).toBeGreaterThan(0);
    expect(focus).toBeGreaterThan(scroll);
    expect(body).not.toMatch(/\.focus\(\)/);
  });
});

describe('觀看頁：影片區域內不放任何 UI（ui-spec §2.3，PM 12-16）', () => {
  it('徽章在 .stage 前面的 .stage-bar 裡，stale 說明在 .stage 後面；.stage 裡只剩 overlay', () => {
    const doc = new DOMParser().parseFromString(read('../view.html').replace(/<link\b[^>]*>|<script\b[\s\S]*?<\/script>/g, ''), 'text/html');
    const stage = doc.getElementById('stage')!;
    expect(stage.querySelector('.stage__badge, .stage__stale, #stage-badge-text, #stage-stale')).toBeNull();
    const bar = stage.previousElementSibling!;
    expect(bar.classList.contains('stage-bar')).toBe(true);
    expect(bar.querySelector('.stage__badge #stage-badge-text')).not.toBeNull();
    expect(bar.querySelector('#stage-badge-icon')).not.toBeNull();
    const stale = stage.nextElementSibling!;
    expect(stale.id).toBe('stage-stale');
    expect(stale.nextElementSibling?.id).toBe('viewer-meta');
    expect([...stage.children].map((c) => c.id)).toEqual(['stage-overlay']);
  });
});
