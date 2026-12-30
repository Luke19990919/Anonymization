/**
 * S2／S4 checklist 一列的狀態（從 main.ts 的 setCheck 抽出來，方便用 DOM 測試；行為不變，另外加上 warn）。
 * warn（PM 12-30）：S2 第 5 項拿不到備用連線路線。不是通過：報讀器唸 a11y.checkWarn（「注意」），不唸 a11y.checkPass；
 * 圖示由 base.css 的 .checklist__item[data-state="warn"] 決定（琥珀色驚嘆號，不是綠勾）。
 */
import { t } from '../shared/i18n';

export type CheckState = 'pending' | 'running' | 'pass' | 'warn' | 'fail';

export function renderCheck(li: HTMLElement, state: CheckState, detail = ''): void {
  li.dataset.state = state;
  delete li.dataset.tone; // 只有「電腦較忙」會在 setCheck 之後加上 warning；任何狀態改變都清掉
  li.querySelector<HTMLElement>('.checklist__detail')!.textContent = detail;
  // 顯示卡那一行（只有第 4 項有）：和 data-tone 一樣，任何狀態改變都先藏起來，速度不夠時 renderPerfGpu 再打開
  const gpuLine = li.querySelector<HTMLElement>('.checklist__gpu');
  if (gpuLine) gpuLine.hidden = true;
  // 報讀器讀到的是「{label}：通過／注意／未通過」（電腦較忙仍是未通過）；可見的標題 aria-hidden，避免重複朗讀（ui-spec S2，設計師 12-16）
  const label = li.querySelector<HTMLElement>('.checklist__label')!;
  let status = li.querySelector<HTMLElement>('.checklist__status');
  if (state === 'pass' || state === 'warn' || state === 'fail') {
    if (!status) {
      status = li.ownerDocument.createElement('span');
      status.className = 'visually-hidden checklist__status';
      label.after(status);
    }
    const a11y = state === 'pass' ? 'a11y.checkPass' : state === 'warn' ? 'a11y.checkWarn' : 'a11y.checkFail';
    status.textContent = t(a11y, { label: label.textContent ?? '' });
    label.setAttribute('aria-hidden', 'true');
  } else {
    if (status) status.textContent = '';
    label.removeAttribute('aria-hidden');
  }
}

/**
 * S2 第 5 項的結果（PM 12-30）：信令不健康或憑證請求失敗 → fail；拿到回應但沒有中繼 → warn（可以繼續）；有中繼 → pass。
 */
export function networkCheckState(healthy: boolean, ice: { ok: boolean; relay: boolean }): { state: 'pass' | 'warn' | 'fail'; key: string } {
  if (!healthy || !ice.ok) return { state: 'fail', key: 'sender.selfcheck.network.fail' };
  return ice.relay ? { state: 'pass', key: 'sender.selfcheck.network.pass' } : { state: 'warn', key: 'sender.selfcheck.network.noRelay' };
}

/** 「下一步」的條件：每一列都通過；只有第 5 項（network）可以是 warn。 */
export function checksAllowNext(items: readonly HTMLElement[]): boolean {
  return items.length > 0 && items.every((li) => li.dataset.state === 'pass' || (li.dataset.check === 'network' && li.dataset.state === 'warn'));
}
