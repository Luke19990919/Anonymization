export function $<T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document): T {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`missing element ${sel}`);
  return el;
}

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'local';

/** 切換 section.screen[data-screen]（hidden 屬性），並把焦點移到標題。 */
export function showScreen(name: string, root: Document = document): void {
  for (const s of root.querySelectorAll<HTMLElement>('section.screen')) s.hidden = s.dataset.screen !== name;
  root.querySelector<HTMLElement>(`section.screen[data-screen="${name}"] .screen__title`)?.focus();
}

/** 步驟列：current 從 1 起算；0 表示隱藏。 */
export function setStep(current: number, root: Document = document): void {
  const steps = root.getElementById('steps');
  if (!steps) return;
  steps.hidden = current === 0;
  steps.querySelectorAll<HTMLElement>('.steps__item').forEach((li, i) => {
    const n = i + 1;
    if (n === current) li.setAttribute('aria-current', 'step');
    else li.removeAttribute('aria-current');
    if (n < current) li.dataset.state = 'done';
    else delete li.dataset.state;
  });
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  text?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
}

export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
