/**
 * 文案：唯一來源是 docs/design/ui-spec.md §5，由設計師匯出成 src/copy/*.json（不要手改 JSON）。
 * 中文是主行，英文用 .en 放在後面（ui-spec §5 標記方式）。
 */
import en from '../copy/en.json';
import zh from '../copy/zh-TW.json';

type Dict = Record<string, string>;
const ZH = zh as Dict;
const EN = en as Dict;

export type Vars = Record<string, string | number>;

function fill(s: string, vars?: Vars): string {
  return vars ? s.replace(/\{([^}]+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}

export function hasCopy(key: string): boolean {
  return key in ZH;
}

export function t(key: string, vars?: Vars): string {
  const s = ZH[key];
  if (s === undefined) throw new Error(`missing copy key: ${key}`);
  return fill(s, vars);
}

export function tEn(key: string, vars?: Vars): string | null {
  const s = EN[key];
  return s === undefined ? null : fill(s, vars);
}

/**
 * 把文案填進元素：中文 + <span class="en" lang="en">English</span>。
 * en: 'block'（預設，換行）｜'inline'（按鈕內，.en--inline）｜'none'（只要中文，例如 title、aria）
 */
export function setCopy(el: Element, key: string, vars?: Vars, enMode: 'block' | 'inline' | 'none' = 'block'): void {
  el.textContent = t(key, vars);
  const e = enMode === 'none' ? null : tEn(key, vars);
  if (e) {
    const span = el.ownerDocument.createElement('span');
    span.className = enMode === 'inline' ? 'en en--inline' : 'en';
    span.lang = 'en';
    span.textContent = e;
    el.append(span);
  }
}

/** 套用所有 [data-copy]、[data-copy-aria] 屬性。 */
export function applyCopy(root: ParentNode = document): void {
  for (const el of root.querySelectorAll<HTMLElement>('[data-copy]')) {
    setCopy(el, el.dataset.copy!, undefined, (el.dataset.copyEn as 'block' | 'inline' | 'none' | undefined) ?? 'block');
  }
  for (const el of root.querySelectorAll<HTMLElement>('[data-copy-aria]')) {
    el.setAttribute('aria-label', t(el.dataset.copyAria!));
  }
  // CSP 不允許 HTML 內聯 style，示意圖寬度改由 data-w 設定
  for (const el of root.querySelectorAll<HTMLElement>('[data-w]')) {
    el.style.setProperty('--w', el.dataset.w!);
  }
}

export function setTitle(key: string): void {
  document.title = t(key);
}
