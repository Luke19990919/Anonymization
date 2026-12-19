// @vitest-environment happy-dom
/**
 * 字太小暫停（ADR-013 §7 修訂；使用者 2026-12-18：暫停，不終止；PM 核准 N = 3、第 1 次就不放行、signaling 先上）。
 * - 狀態機（small-text.ts）；
 * - pipeline：不放行不算拒絕、進入時全遮一次、withheld 帶到恢復後第一張放行影格；smallText 不再是終止原因；
 * - 心跳：withheld 只是列舉；
 * - 管理者端：.stage[data-state="paused"]、優先順序、朗讀。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../src/shared/i18n';
import { PPOCR_MIN_MEDIAN_BOX_PX, SMALL_TEXT_CONSECUTIVE, SMALL_TEXT_RESUME, SmallTextGuard } from '../src/sender/small-text';
import { attachStream, getView, leavePaused, setStale, showEnd, showPaused, showWaiting } from '../src/viewer/stage';

const src = (p: string) => readFileSync(resolve(import.meta.dirname, p), 'utf8');
const SMALL = 16;
const OK = 18;

describe('SmallTextGuard：狀態機（LIVE → SUSPECT → PAUSED → RECOVERING → LIVE）', () => {
  it('常數：門檻 17 px、進入 2 次、恢復 3 次', () => {
    expect([PPOCR_MIN_MEDIAN_BOX_PX, SMALL_TEXT_CONSECUTIVE, SMALL_TEXT_RESUME]).toEqual([17, 2, 3]);
  });
  it('I1：第 1 次 small 就不放行（以前會放行）；第 2 次進入 PAUSED，只有那一次 enteredPause', () => {
    const g = new SmallTextGuard();
    expect(g.observe(SMALL)).toEqual({ pass: false, enteredPause: false });
    expect(g.state).toBe('suspect');
    expect(g.observe(16.9)).toEqual({ pass: false, enteredPause: true });
    expect(g.state).toBe('paused');
    expect(g.observe(SMALL)).toEqual({ pass: false, enteredPause: false });
  });
  it('SUSPECT 之後 ok → 回到 LIVE，這一幀照常往後走（換頁之類的過渡不會暫停）', () => {
    const g = new SmallTextGuard();
    g.observe(SMALL);
    expect(g.observe(OK)).toEqual({ pass: true, enteredPause: false });
    expect(g.state).toBe('live');
    expect(g.observe(SMALL)).toEqual({ pass: false, enteredPause: false }); // 重新從 SUSPECT 算
  });
  it('恢復要連續 3 次 ok：前 2 次不放行，第 3 次照常往後走', () => {
    const g = new SmallTextGuard();
    g.observe(SMALL);
    g.observe(SMALL);
    expect(g.observe(OK)).toEqual({ pass: false, enteredPause: false });
    expect(g.state).toBe('recovering');
    expect(g.observe(17)).toEqual({ pass: false, enteredPause: false }); // 17 不是 small
    expect(g.observe(OK)).toEqual({ pass: true, enteredPause: false });
    expect(g.state).toBe('live');
  });
  it('RECOVERING 中又 small → 回到 PAUSED，ok 的計數歸零（不會再觸發 enteredPause）', () => {
    const g = new SmallTextGuard();
    g.observe(SMALL);
    g.observe(SMALL);
    g.observe(OK);
    g.observe(OK);
    expect(g.observe(SMALL)).toEqual({ pass: false, enteredPause: false });
    expect(g.state).toBe('paused');
    expect(g.observe(OK).pass).toBe(false);
    expect(g.observe(OK).pass).toBe(false);
    expect(g.observe(OK).pass).toBe(true);
  });
  it('null（行數不足 8）算 ok；undefined（不是整頁分析）不改變狀態，只有 LIVE 照常往後走', () => {
    const g = new SmallTextGuard();
    expect(g.observe(undefined)).toEqual({ pass: true, enteredPause: false });
    g.observe(SMALL);
    expect(g.observe(undefined)).toEqual({ pass: false, enteredPause: false });
    expect(g.state).toBe('suspect');
    expect(g.observe(null)).toEqual({ pass: true, enteredPause: false });
    g.observe(SMALL);
    g.observe(SMALL);
    expect(g.observe(undefined).pass).toBe(false);
    expect(g.state).toBe('paused');
    g.observe(null);
    g.observe(null);
    expect(g.observe(null).pass).toBe(true);
  });
});

describe('pipeline 與心跳（靜態檢查）', () => {
  const pipeline = src('../src/sender/pipeline.ts');
  const main = src('../src/sender/main.ts');
  it('smallText 不再是終止原因：FatalReason 沒有它，pipeline 不呼叫 fatal(smallText)，S7 沒有 smallText 的 lead／tip', () => {
    expect(pipeline).toMatch(/export type FatalReason = 'timeout' \| 'firstFrameTimeout' \| 'engine' \| 'gpu' \| 'capture' \| 'unknown' \| 'displayChanged';/);
    expect(pipeline).not.toContain("fatal('smallText')");
    expect(main).not.toMatch(/r === 'smallText'/);
  });
  it('不放行的幀：關閉點陣圖、記 HELD_SMALL_TEXT、continue；在 release gate 之前，而且不經過 onRejected', () => {
    const i = pipeline.indexOf('const st = this.smallText.observe(result.medianBoxH);');
    const block = pipeline.slice(i, pipeline.indexOf('continue;', i) + 'continue;'.length);
    expect(i).toBeGreaterThan(0);
    expect(block).toContain("if (st.enteredPause) this.enterWithheld('smallText');");
    expect(block).toContain('if (!st.pass) {');
    expect(block).toContain('result.bitmap.close();');
    expect(block).toContain("reason: 'HELD_SMALL_TEXT'");
    expect(block).not.toMatch(/onRejected|fatal\(|drawImage/);
    expect(i).toBeLessThan(pipeline.indexOf('releaseGate(frame, now'));
    expect(i).toBeLessThan(pipeline.indexOf("frame = transition(transition(transition(transition(frame, 'TRIAGED')"));
  });
  it('進入暫停：輸出畫布用 maskColor 不透明填滿整張；withheld 在第一張放行影格時收起', () => {
    // 12-19 P0：enterWithheld 帶原因（字太小／處理不及），各原因各自的旗標（核心 P1-4）；行為見 busy-pause.test.ts
    const e = pipeline.slice(pipeline.indexOf('private enterWithheld(reason: WithholdReason): void {'));
    const body = e.slice(0, e.indexOf('\n  }\n'));
    expect(body).toContain('const [r, g, b] = CONFIG.maskColor;');
    expect(body).toContain('this.ctx.fillRect(0, 0, this.maskedCanvas.width, this.maskedCanvas.height);');
    expect(body).toContain('this.withheldBy[reason] = true;');
    const r = pipeline.slice(pipeline.indexOf('private onReleased('));
    expect(r.slice(0, r.indexOf('\n  }\n'))).toMatch(
      /if \(this\.withheldBy\.smallText \|\| this\.withheldBy\.busy\) \{\n\s+this\.withheldBy\.smallText = false;\n\s+this\.withheldBy\.busy = false;/,
    );
    expect(pipeline).toContain("if (smallText && this.smallText.state !== 'live') return 'smallText';");
  });
  it('心跳：三處都用 heartbeatMsg（每秒一次、offer 之前、暫停原因一變就補送）；withheld 只帶列舉，lastReleaseAgeMs 的語意不變', () => {
    expect(main.match(/sig\?\.send\(heartbeatMsg\((pipeline|p)\)\)/g)).toHaveLength(3);
    expect(main).not.toMatch(/send\(\{ type: 'heartbeat'/);
    expect(main).toContain("return { type: 'heartbeat', seq: ++hbSeq, lastReleaseAgeMs: p.lastReleaseAgeMs(), ...(withheld ? { withheld } : {}) };");
  });
  it('S5：暫停時顯示提示、HUD 換成 paused、延遲顯示「—」、分頁標題換成 title.sender.paused', () => {
    expect(main).toContain("const shown: ShownRelease = s.withheld ? 'paused' : s.status;");
    expect(main).toContain("$('#share-smalltext').hidden = reason !== 'smallText';");
    expect(main).toContain("reason === 'smallText' ? 'title.sender.paused'");
    const index = src('../index.html');
    expect(index).toMatch(/<div class="alert" data-tone="warning" role="status" id="share-smalltext" hidden>/);
    expect(index).toContain('<symbol id="i-pause"');
  });
  it('S4（設計師 12-18）：還沒進 S5 也顯示同一組文案的提示，位置在 checklist 下方、「取消」上方；只在狀態改變時換標題；進 S5 和停止時收起', () => {
    const index = src('../index.html');
    const s4 = index.slice(index.indexOf('data-screen="preparing"'), index.indexOf('data-screen="sharing"'));
    const a = s4.indexOf('<div class="alert" data-tone="warning" role="status" id="prep-smalltext" hidden>');
    expect(a).toBeGreaterThan(s4.indexOf('</ul>'));
    expect(a).toBeLessThan(s4.indexOf('id="btn-cancel"'));
    const alert = s4.slice(a, s4.indexOf('</div>', a));
    expect(alert).toContain('data-copy="sender.sharing.smallText.title"');
    expect(alert).toContain('data-copy="sender.sharing.smallText.text"');
    expect(alert).toContain('href="#i-pause"');
    // S4 的 checklist 不因暫停而改變：renderPrepPause 只動提示和標題
    const f = main.slice(main.indexOf('function renderPrepPause('));
    const body = f.slice(0, f.indexOf('\n}\n'));
    expect(body).toContain('if (el.hidden === !on) return;');
    expect(body).toContain("setTitle(on ? 'title.sender.paused' : 'title.sender.idle');");
    expect(body).not.toMatch(/setCheck|checklist/);
    const r = main.slice(main.indexOf('function renderStats('));
    expect(r.slice(0, r.indexOf('\n}\n'))).toMatch(/if \(!sharingSince\) \{\n(\s+\/\/.*\n)?\s+if \(active\) renderPrepPause\(s\.withheldReason === 'smallText'\);\n\s+return;/);
    const e = main.slice(main.indexOf('function enterSharing('));
    expect(e.slice(0, e.indexOf('\n}\n'))).toContain("$('#prep-smalltext').hidden = true;");
    const st = main.slice(main.indexOf('function stopAll('));
    expect(st.slice(0, st.indexOf('\n}\n'))).toContain("$('#prep-smalltext').hidden = true;");
  });
});

describe('管理者端：.stage[data-state="paused"]', () => {
  const html = src('../host.html');
  beforeEach(() => {
    document.body.innerHTML = html.slice(html.indexOf('<body'), html.indexOf('</body>')).replace(/^<body[^>]*>/, '').replace(/<script[\s\S]*?<\/script>/g, '');
  });
  const stream = () => {
    const s = new MediaStream();
    Object.defineProperty(s, 'getTracks', { value: () => [{ stop: vi.fn() }] });
    return s;
  };

  it('從 live 進入：video 保留、overlay 顯示圖示和說明、徽章和狀態列改成暫停；離開回到 live', () => {
    const view = getView();
    const v = attachStream(view, stream());
    expect(showPaused(view)).toBe(true);
    expect(view.stage.dataset.state).toBe('paused');
    expect(view.stage.querySelector('video')).toBe(v);
    expect(document.getElementById('stage-pause-icon')!.hidden).toBe(false);
    expect(view.spinner.hidden).toBe(true);
    expect(view.overlayTitle.textContent).toContain(t('viewer.smallText.title'));
    expect(view.result.textContent).toBe(t('viewer.smallText.body'));
    expect(view.overlay.getAttribute('role')).toBe('status');
    expect(document.getElementById('stage-badge-text')!.textContent).toBe(t('viewer.smallText.badge'));
    expect(document.getElementById('stage-badge-icon')!.getAttribute('href')).toBe('#i-pause');
    expect(document.getElementById('viewer-status')!.dataset.tone).toBe('warning');
    expect(document.getElementById('viewer-status')!.dataset.live).toBe('false');
    expect(document.getElementById('viewer-status-text')!.textContent).toBe(t('viewer.smallText.status'));
    expect(document.getElementById('stage-stale')!.hidden).toBe(true);
    // 暫停中 setStale 不動畫面（stale 的優先順序比較低）
    setStale(view, { stale: true, ageMs: 9000, showDetail: true, announce: 'enter' });
    expect(view.stage.dataset.state).toBe('paused');
    expect(leavePaused(view)).toBe(true);
    expect(view.stage.dataset.state).toBe('live');
    expect(document.getElementById('stage-pause-icon')!.hidden).toBe(true);
    expect(view.overlayTitle.textContent).toBe('');
  });
  it('處理不及（busy，PM 12-19 P0）：同一個暫停畫面，標題、說明、徽章換成 viewer.busy.*，狀態列共用「已暫停」；暫停中換原因只換文字', () => {
    const view = getView();
    attachStream(view, stream());
    expect(showPaused(view, 'busy')).toBe(true);
    expect(view.stage.dataset.state).toBe('paused');
    expect(view.overlayTitle.textContent).toContain(t('viewer.busy.title'));
    expect(view.result.textContent).toBe(t('viewer.busy.body'));
    expect(document.getElementById('stage-badge-text')!.textContent).toBe(t('viewer.busy.badge'));
    expect(document.getElementById('stage-badge-icon')!.getAttribute('href')).toBe('#i-pause');
    expect(document.getElementById('viewer-status-text')!.textContent).toBe(t('viewer.smallText.status'));
    expect(document.getElementById('stage-pause-icon')!.hidden).toBe(false);
    // 原因換成字太小：還是 paused，文字換掉
    expect(showPaused(view, 'smallText')).toBe(true);
    expect(view.overlayTitle.textContent).toContain(t('viewer.smallText.title'));
    expect(view.result.textContent).toBe(t('viewer.smallText.body'));
    expect(document.getElementById('stage-badge-text')!.textContent).toBe(t('viewer.smallText.badge'));
    expect(leavePaused(view)).toBe(true);
    expect(view.stage.dataset.state).toBe('live');
    // 新 key 兩種語言都有
    for (const k of ['viewer.busy.announce', 'sender.sharing.busy.title', 'sender.sharing.busy.text', 'title.sender.busy', 'sender.sharing.keepVisible'])
      expect(() => t(k), k).not.toThrow();
  });
  it('還沒有畫面（waiting）也能暫停；離開回到 waiting', () => {
    const view = getView();
    showWaiting(view, false);
    expect(showPaused(view)).toBe(true);
    expect(view.stage.dataset.state).toBe('paused');
    leavePaused(view);
    expect(view.stage.dataset.state).toBe('waiting');
    expect(view.spinner.hidden).toBe(false);
    expect(document.getElementById('stage-pause-icon')!.hidden).toBe(true);
  });
  it('優先順序：結束類畫面蓋過暫停（移除 video、收起圖示）；結束以後不會再進入暫停', () => {
    const view = getView();
    attachStream(view, stream());
    showPaused(view);
    showEnd(view, 'privacy_failure');
    expect(view.stage.dataset.state).toBe('terminated');
    expect(view.stage.querySelector('video')).toBeNull();
    expect(document.getElementById('stage-pause-icon')!.hidden).toBe(true);
    expect(showPaused(view)).toBe(false);
    expect(view.stage.dataset.state).toBe('terminated');
    expect(leavePaused(view)).toBe(false);
  });
  it('競態（核心 12r2 審查）：waiting → 暫停 → 暫停中才收到 track → 蓋回暫停：state 是 paused、圖示顯示、video 保留', () => {
    const view = getView();
    showWaiting(view, false);
    expect(showPaused(view)).toBe(true);
    // ontrack：attachStream 把畫面設成 live、收起圖示
    const v = attachStream(view, stream());
    expect(view.stage.dataset.state).toBe('live');
    // session-view 的 ontrack 接著做的事（paused 還是 true）
    expect(showPaused(view)).toBe(true);
    expect(view.stage.dataset.state).toBe('paused');
    expect(document.getElementById('stage-pause-icon')!.hidden).toBe(false);
    expect(view.stage.querySelector('video')).toBe(v);
    expect(view.overlayTitle.textContent).toContain(t('viewer.smallText.title'));
    // 蓋回暫停以後沒有「直播中」的區域名稱（核心：ontrack 的 return 在設 label 之前）
    expect(view.overlay.getAttribute('aria-label')).not.toBe(t('viewer.live.announce'));
    expect(view.overlay.hasAttribute('aria-label')).toBe(false);
    // 之後不帶 withheld 的心跳：離開暫停回到 live（有 video）
    expect(leavePaused(view)).toBe(true);
    expect(view.stage.dataset.state).toBe('live');
    const sv = src('../src/viewer/session-view.ts');
    const ontrack = sv.slice(sv.indexOf('conn.ontrack = (e) => {'), sv.indexOf('conn.onicecandidate'));
    expect(ontrack).toMatch(/if \(paused && showPaused\(view, paused\)\) \{\n\s+setTitle\('title\.viewer\.paused'\);\n\s+return;\n\s+\}/);
    const repause = ontrack.indexOf('if (paused && showPaused(view, paused)) {');
    expect(repause).toBeGreaterThan(ontrack.indexOf('attachStream(view,'));
    expect(repause).toBeLessThan(ontrack.indexOf("setTitle('title.viewer.live');"));
    expect(repause).toBeLessThan(ontrack.indexOf("view.overlay.setAttribute('aria-label', t('viewer.live.announce'));"));
  });
  it('區域名稱（live）：暫停時拿掉「直播中」的 aria-label；離開暫停回到 live 時補回', () => {
    const view = getView();
    attachStream(view, stream());
    view.overlay.setAttribute('aria-label', t('viewer.live.announce'));
    showPaused(view);
    expect(view.overlay.hasAttribute('aria-label')).toBe(false);
    expect(leavePaused(view)).toBe(true);
    expect(view.stage.dataset.state).toBe('live');
    expect(view.overlay.getAttribute('aria-label')).toBe(t('viewer.live.announce'));
  });
  it('區域名稱（waiting，核心）：還沒有畫面時暫停再離開，回到 waiting，不補「直播中」', () => {
    const view = getView();
    showWaiting(view, false);
    showPaused(view);
    expect(view.overlay.hasAttribute('aria-label')).toBe(false);
    expect(leavePaused(view)).toBe(true);
    expect(view.stage.dataset.state).toBe('waiting');
    expect(view.overlay.hasAttribute('aria-label')).toBe(false);
  });
  it('session-view：withheld 進入、不帶就離開；暫停時不呼叫 setStale；朗讀每 30 秒最多一次、恢復時朗讀一次', () => {
    const sv = src('../src/viewer/session-view.ts');
    expect(sv).toContain('setPaused(m.withheld ?? null, now);');
    expect(sv.indexOf('setPaused(m.withheld ?? null, now);')).toBeLessThan(sv.indexOf('if (m.lastReleaseAgeMs < 0) showPreparing(view);'));
    expect(sv).toMatch(/if \(!paused\) \{\n\s+setStale\(view, resumedFromPause && sv\.announce === 'recovered' \? \{ \.\.\.sv, announce: null \} : sv\);/);
    expect(sv).toContain('if (!entering || now - lastPauseAnnounce >= STALE_RULES.announceEveryMs) {');
    expect(sv).toContain('announce.textContent = t(`viewer.${reason}.announce`);');
    expect(sv).toContain("announce.textContent = t('viewer.smallText.resumed');");
    expect(sv).toContain("setTitle('title.viewer.paused');");
  });
});
