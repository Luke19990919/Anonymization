// host-session-contract v2 §5 的狀態機、join 憑證、TURN 發放與撤銷（假的 DO 環境，test/fakes/do.ts）。
import { describe, expect, it } from 'vitest';
import {
  CLOSE_BAD_HOST_KEY,
  CLOSE_JOIN_TAKEN,
  CLOSE_NOT_CHECKED,
  CLOSE_NOT_FOUND,
  CLOSE_REPLACED,
  CLOSE_TIME_LIMIT,
  CLOSE_USED,
  JOIN_TIMEOUT_MS,
  RESUME_GRACE_MS,
  SENDER_TURN_CAP,
  SESSION_KEY,
  SESSION_TTL_MS,
  SHARING_TTL_MS,
  USED_DELETE_MS,
  VIEWER_TURN_CAP,
  hashEquals,
  parseTurnBody,
  sha256Hex,
  type SessionRecord,
} from '../src/session';
import { REVOKE_GAVE_UP_EVENT } from '../src/room';
import { TURN_TTL_SECONDS } from '../src/turn';
import { makeHarness, type FakeWs, type Harness } from './fakes/do';

const HOST_KEY = '0123456789abcdef0123456789abcdef';
const SECRET = 'fedcba9876543210fedcba9876543210';
const FP = 'a'.repeat(64);
const SID = '00112233445566778899aabbccddeeff';

async function created(h: Harness): Promise<void> {
  expect(await h.room.create('general', await sha256Hex(HOST_KEY))).toEqual({ ok: true, expiresAt: h.clock.t + SESSION_TTL_MS });
}
async function checked(h: Harness): Promise<void> {
  await created(h);
  expect(await h.room.markChecked(HOST_KEY, FP)).toBe(204);
}
const rec = (h: Harness) => h.state.storage.data.get(SESSION_KEY) as SessionRecord | undefined;
const resumeHash = () => sha256Hex(SECRET);

async function joinSender(h: Harness, withSecret = false): Promise<FakeWs> {
  const ws = await h.connect('sender');
  await h.send(ws, { type: 'join', role: 'sender', resumeHash: await resumeHash(), ...(withSecret ? { resumeSecret: SECRET } : {}) });
  return ws;
}
async function joinViewer(h: Harness, hostKey = HOST_KEY): Promise<FakeWs> {
  const ws = await h.connect('viewer');
  await h.send(ws, { type: 'join', role: 'viewer', hostKey });
  return ws;
}
/** checked → sender、viewer 都 join → heartbeat(≥0) → sharing */
async function sharing(h: Harness): Promise<{ sender: FakeWs; viewer: FakeWs }> {
  await checked(h);
  const sender = await joinSender(h);
  const viewer = await joinViewer(h);
  await h.send(sender, { type: 'heartbeat', seq: 1, lastReleaseAgeMs: 0 });
  expect(rec(h)?.state).toBe('sharing');
  return { sender, viewer };
}

describe('POST /session、/checked、GET（RPC）', () => {
  it('建立：created，2 小時到期，只存 hostKey 的雜湊', async () => {
    const h = makeHarness();
    await created(h);
    const s = rec(h) as SessionRecord;
    expect(s).toMatchObject({ state: 'created', domain: 'general', expiresAt: h.clock.t + SESSION_TTL_MS, senderTurnCount: 0, viewerTurnCount: 0, turnUsernames: [] });
    expect(s.hostKeyHash).toBe(await sha256Hex(HOST_KEY));
    expect(JSON.stringify([...h.state.storage.data])).not.toContain(HOST_KEY);
    expect(h.state.storage.alarm).toBe(s.expiresAt);
    expect(await h.room.info()).toEqual({ state: 'created', domain: 'general', expiresAt: s.expiresAt });
    expect(await h.room.create('general', await sha256Hex(HOST_KEY))).toEqual({ ok: false });
  });

  it('checked：hostKey 錯 403；正確 204、重複送出覆蓋指紋；joined、sharing 時 409；不存在 404', async () => {
    const h = makeHarness();
    expect(await h.room.markChecked(HOST_KEY, FP)).toBe(404);
    await created(h);
    expect(await h.room.markChecked('f'.repeat(32), FP)).toBe(403);
    expect(await h.room.markChecked(HOST_KEY, FP)).toBe(204);
    expect(await h.room.markChecked(HOST_KEY, 'b'.repeat(64))).toBe(204);
    expect(await h.room.info()).toMatchObject({ state: 'checked', fingerprint: 'b'.repeat(64) });
    const sender = await joinSender(h);
    expect(await h.room.markChecked(HOST_KEY, FP)).toBe(409);
    await h.send(sender, { type: 'offer', sdp: 'v=0' });
    expect(await h.room.markChecked(HOST_KEY, FP)).toBe(409);
  });

  it('查詢隨機 id 不寫入任何 storage（C12）', async () => {
    const h = makeHarness();
    expect(await h.room.info()).toBeNull();
    expect(h.state.storage.data.size).toBe(0);
    expect(h.state.storage.alarm).toBeNull();
  });
});

describe('join 憑證（§2.5）', () => {
  it('舊流程的房間（沒有 storage）：連上就以 4404 關閉', async () => {
    const h = makeHarness();
    const ws = await h.connect('sender');
    expect(ws.closed?.code).toBe(CLOSE_NOT_FOUND);
  });

  it('created 時 sender 加入 → 4412', async () => {
    const h = makeHarness();
    await created(h);
    expect((await joinSender(h)).closed?.code).toBe(CLOSE_NOT_CHECKED);
  });

  it('viewer：hostKey 錯 4403；格式錯或沒帶 1008；正確 → 雙方收到只有 {type, role} 的 join', async () => {
    const h = makeHarness();
    await checked(h);
    expect((await joinViewer(h, 'f'.repeat(32))).closed?.code).toBe(CLOSE_BAD_HOST_KEY);
    const noKey = await h.connect('viewer');
    await h.send(noKey, { type: 'join', role: 'viewer' });
    expect(noKey.closed?.code).toBe(1008);
    const sender = await joinSender(h);
    expect(rec(h)?.state).toBe('joined');
    const viewer = await joinViewer(h);
    expect(viewer.closed).toBeNull();
    expect(sender.last()).toEqual({ type: 'join', role: 'viewer' });
    expect(viewer.last()).toEqual({ type: 'join', role: 'sender' });
    // 憑證永遠不轉送
    const all = JSON.stringify([...sender.sent, ...viewer.sent]);
    for (const secret of [HOST_KEY, SECRET, await resumeHash()]) expect(all).not.toContain(secret);
  });

  it('join 之前送其他訊息 → 1008；5 s 內沒有 join → 1008', async () => {
    const h = makeHarness();
    await checked(h);
    const a = await h.connect('sender');
    await h.send(a, { type: 'heartbeat', seq: 1, lastReleaseAgeMs: -1 });
    expect(a.closed?.code).toBe(1008);
    const b = await h.connect('viewer');
    const t = h.timers[h.timers.length - 1];
    expect(t?.ms).toBe(JOIN_TIMEOUT_MS);
    t?.fn();
    expect(b.closed).toEqual({ code: 1008, reason: 'join_timeout' });
    // join 過的連線不受計時器影響
    const c = await joinViewer(h);
    h.timers[h.timers.length - 1]?.fn();
    expect(c.closed).toBeNull();
  });

  it('休眠喚醒後：沒有 joined 標記的連線送非 join 訊息 → 1008；joined 的照常轉送', async () => {
    const h = makeHarness();
    await checked(h);
    const sender = await joinSender(h);
    const pending = await h.connect('viewer');
    h.rehydrate();
    await h.send(pending, { type: 'answer', sdp: 'v=0' });
    expect(pending.closed?.code).toBe(1008);
    const viewer = await joinViewer(h);
    await h.send(sender, { type: 'offer', sdp: 'v=0' });
    expect(viewer.last()).toEqual({ type: 'offer', sdp: 'v=0' });
  });
});

describe('狀態機（§2.3、§5）', () => {
  it('joined 時斷線 → 回到 checked，下一個 sender 用新的 resumeHash 進入', async () => {
    const h = makeHarness();
    await checked(h);
    const s1 = await joinSender(h);
    await h.drop(s1);
    expect(rec(h)?.state).toBe('checked');
    expect(rec(h)?.resumeHash).toBeUndefined();
    const s2 = await h.connect('sender');
    await h.send(s2, { type: 'join', role: 'sender', resumeHash: 'c'.repeat(64) });
    expect(s2.closed).toBeNull();
    expect(rec(h)).toMatchObject({ state: 'joined', resumeHash: 'c'.repeat(64) });
  });

  it('joined：沒帶 secret 的第二個 sender → 4409；帶正確 secret → 取代舊連線（4000），舊連線之後的 close 不觸發轉移', async () => {
    const h = makeHarness();
    await checked(h);
    const s1 = await joinSender(h);
    const viewer = await joinViewer(h);
    expect((await joinSender(h)).closed?.code).toBe(CLOSE_JOIN_TAKEN);
    const s3 = await joinSender(h, true);
    expect(s3.closed).toBeNull();
    expect(s1.closed?.code).toBe(CLOSE_REPLACED);
    await h.drop(s1);
    expect(rec(h)?.state).toBe('joined');
    expect(viewer.sent).not.toContainEqual({ type: 'peer-left' });
    expect(viewer.last()).toEqual({ type: 'join', role: 'sender' });
  });

  it('兩個 sender 同時 join，只有一個成功', async () => {
    const h = makeHarness();
    await checked(h);
    const [a, b] = [await h.connect('sender'), await h.connect('sender')];
    const rh = await resumeHash();
    await Promise.all([h.send(a, { type: 'join', role: 'sender', resumeHash: rh }), h.send(b, { type: 'join', role: 'sender', resumeHash: rh })]);
    const codes = [a.closed?.code ?? null, b.closed?.code ?? null].sort();
    expect(codes).toEqual([CLOSE_JOIN_TAKEN, null]);
  });

  it('放行：heartbeat -1 不轉；≥ 0 → sharing，expiresAt 重設為 3 小時；先轉移再轉送', async () => {
    const h = makeHarness();
    await checked(h);
    const sender = await joinSender(h);
    const viewer = await joinViewer(h);
    await h.send(sender, { type: 'heartbeat', seq: 1, lastReleaseAgeMs: -1 });
    expect(rec(h)?.state).toBe('joined');
    h.clock.t += 60_000;
    await h.send(sender, { type: 'heartbeat', seq: 2, lastReleaseAgeMs: 12 });
    expect(rec(h)).toMatchObject({ state: 'sharing', expiresAt: h.clock.t + SHARING_TTL_MS });
    expect(viewer.last()).toEqual({ type: 'heartbeat', seq: 2, lastReleaseAgeMs: 12 });
    expect(h.state.storage.alarm).toBe(h.clock.t + SHARING_TTL_MS);
    // 硬上限：之後的 heartbeat 不延長
    h.clock.t += 60_000;
    await h.send(sender, { type: 'heartbeat', seq: 3, lastReleaseAgeMs: 5 });
    expect(rec(h)?.expiresAt).toBe(h.clock.t - 60_000 + SHARING_TTL_MS);
  });

  it('只收到 offer（heartbeat 一直是 -1）也會轉成 sharing', async () => {
    const h = makeHarness();
    await checked(h);
    const sender = await joinSender(h);
    await joinViewer(h);
    await h.send(sender, { type: 'offer', sdp: 'v=0' });
    expect(rec(h)?.state).toBe('sharing');
  });

  it('sharing：斷線 → 重連期限；正確 secret 重連成功並取消期限；沒帶或帶錯 → 4410', async () => {
    const h = makeHarness();
    const { sender, viewer } = await sharing(h);
    await h.drop(sender);
    expect(rec(h)?.graceAt).toBe(h.clock.t + RESUME_GRACE_MS);
    expect(h.state.storage.alarm).toBe(h.clock.t + RESUME_GRACE_MS);
    expect(viewer.last()).toEqual({ type: 'peer-left' });
    // grace 期間有第二個 sender 搶入
    expect((await joinSender(h)).closed?.code).toBe(CLOSE_USED);
    const bad = await h.connect('sender');
    await h.send(bad, { type: 'join', role: 'sender', resumeHash: await resumeHash(), resumeSecret: '0'.repeat(32) });
    expect(bad.closed?.code).toBe(CLOSE_USED);
    const back = await joinSender(h, true);
    expect(back.closed).toBeNull();
    expect(rec(h)?.graceAt).toBeUndefined();
    expect(h.state.storage.alarm).toBe(rec(h)?.expiresAt);
  });

  it('連線半斷：sharing 時帶正確 secret 的 sender 取代還開著的舊連線', async () => {
    const h = makeHarness();
    const { sender } = await sharing(h);
    const back = await joinSender(h, true);
    expect(back.closed).toBeNull();
    expect(sender.closed?.code).toBe(CLOSE_REPLACED);
    await h.drop(sender);
    expect(rec(h)?.graceAt).toBeUndefined();
  });

  it('重連期限到（alarm）→ used；viewer 先收到 peer-left 再以 4410 關閉；10 分鐘後刪除；之後 404', async () => {
    const h = makeHarness();
    const { sender, viewer } = await sharing(h);
    await h.drop(sender);
    h.clock.t += RESUME_GRACE_MS;
    await h.room.alarm();
    expect(rec(h)).toMatchObject({ state: 'used', deleteAt: h.clock.t + USED_DELETE_MS });
    expect(viewer.sent.slice(-1)).toEqual([{ type: 'peer-left' }]);
    expect(viewer.closed?.code).toBe(CLOSE_USED);
    expect(h.state.storage.alarm).toBe(h.clock.t + USED_DELETE_MS);
    expect((await joinSender(h, true)).closed?.code).toBe(CLOSE_USED);
    expect((await joinViewer(h)).closed?.code).toBe(CLOSE_USED);
    h.clock.t += USED_DELETE_MS;
    await h.room.alarm();
    expect(h.state.storage.data.size).toBe(0);
    expect(await h.room.info()).toBeNull();
  });

  it('terminate → 立即 used（不等 alarm）；送出 terminate 的 sender 不被 DO 關閉', async () => {
    const h = makeHarness();
    const { sender, viewer } = await sharing(h);
    await h.send(sender, { type: 'terminate', reason: 'user_stop' });
    expect(rec(h)?.state).toBe('used');
    expect(viewer.sent.slice(-2)).toEqual([{ type: 'terminate', reason: 'user_stop' }, { type: 'peer-left' }]);
    expect(viewer.closed?.code).toBe(CLOSE_USED);
    expect(sender.closed).toBeNull();
  });

  it('sharing 到期：alarm 觸發，或 alarm 還沒觸發但訊息先到 → sender 和 viewer 都 4411；joined 到期 → 4404', async () => {
    for (const viaAlarm of [true, false]) {
      const h = makeHarness();
      const { sender, viewer } = await sharing(h);
      h.clock.t = (rec(h) as SessionRecord).expiresAt;
      if (viaAlarm) await h.room.alarm();
      else await h.send(sender, { type: 'heartbeat', seq: 9, lastReleaseAgeMs: 1 });
      expect(sender.closed?.code, String(viaAlarm)).toBe(CLOSE_TIME_LIMIT);
      expect(viewer.closed?.code, String(viaAlarm)).toBe(CLOSE_TIME_LIMIT);
      expect(h.state.storage.data.size).toBe(0);
    }
    const h = makeHarness();
    await checked(h);
    const sender = await joinSender(h);
    h.clock.t += SESSION_TTL_MS;
    await h.room.alarm();
    expect(sender.closed?.code).toBe(CLOSE_NOT_FOUND);
    expect(await h.room.info()).toBeNull();
  });

  it('viewer 取代：joined 時舊 viewer 4000、sender 收到新的 join；sharing 時 sender 先收到 peer-left（PM 核准的 §2.5 例外）', async () => {
    const h = makeHarness();
    await checked(h);
    const sender = await joinSender(h);
    const v1 = await joinViewer(h);
    const v2 = await joinViewer(h);
    expect(v1.closed?.code).toBe(CLOSE_REPLACED);
    expect(sender.last()).toEqual({ type: 'join', role: 'viewer' });
    await h.drop(v1);
    expect(sender.sent).not.toContainEqual({ type: 'peer-left' });
    await h.send(sender, { type: 'offer', sdp: 'v=0' });
    const v3 = await joinViewer(h);
    expect(v2.closed?.code).toBe(CLOSE_REPLACED);
    expect(v3.closed).toBeNull();
    expect(sender.last()).toEqual({ type: 'peer-left' });
  });

  it('used 時 hostKey 錯 → 4403（先驗證 hostKey，不洩漏狀態）', async () => {
    const h = makeHarness();
    const { sender } = await sharing(h);
    await h.send(sender, { type: 'terminate', reason: 'user_stop' });
    expect((await joinViewer(h, 'e'.repeat(32))).closed?.code).toBe(CLOSE_BAD_HOST_KEY);
  });
});

describe('TURN 憑證（§2.5 B6、PM 12-17：上限、相同的 403、撤銷）', () => {
  const forbiddenBody = { status: 403, body: { error: 'forbidden' } };

  it('viewer：沒帶或錯的 hostKey → 403（body 相同）；正確 → 200，username 記在工作階段', async () => {
    const h = makeHarness();
    await checked(h);
    expect(await h.room.issueTurn({ sessionId: SID, role: 'viewer' })).toEqual(forbiddenBody);
    expect(await h.room.issueTurn({ sessionId: SID, role: 'viewer', hostKey: 'f'.repeat(32) })).toEqual(forbiddenBody);
    const ok = await h.room.issueTurn({ sessionId: SID, role: 'viewer', hostKey: HOST_KEY });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ turn: true, ttl: 11_400 });
    expect(rec(h)).toMatchObject({ viewerTurnCount: 1, turnUsernames: ['u1'] });
  });

  it('DO 實際向 Cloudflare 要的 ttl = TURN_TTL_SECONDS ≤ 11400（QA 12-17：TTL 上限要綁在 DO 發放的路徑）', async () => {
    const h = makeHarness();
    await checked(h);
    await h.room.issueTurn({ sessionId: SID, role: 'viewer', hostKey: HOST_KEY });
    await h.room.issueTurn({ sessionId: SID, role: 'sender' });
    const gen = h.fetchCalls.filter((c) => c.url.endsWith('/credentials/generate-ice-servers'));
    expect(gen).toHaveLength(2);
    for (const c of gen) {
      const ttl = (JSON.parse(String(c.init?.body)) as { ttl?: number }).ttl;
      expect(ttl).toBe(TURN_TTL_SECONDS);
      expect(ttl!).toBeLessThanOrEqual(11_400);
    }
  });

  it('sender：created、used → 403；checked、joined → 200；sharing 沒帶或帶錯 secret → 403，正確 → 200；不存在 → 404', async () => {
    const h = makeHarness();
    expect((await h.room.issueTurn({ sessionId: SID, role: 'sender' })).status).toBe(404);
    await created(h);
    expect(await h.room.issueTurn({ sessionId: SID, role: 'sender' })).toEqual(forbiddenBody);
    expect(await h.room.markChecked(HOST_KEY, FP)).toBe(204);
    expect((await h.room.issueTurn({ sessionId: SID, role: 'sender' })).status).toBe(200);
    const sender = await joinSender(h);
    expect((await h.room.issueTurn({ sessionId: SID, role: 'sender' })).status).toBe(200);
    await h.send(sender, { type: 'offer', sdp: 'v=0' });
    expect(await h.room.issueTurn({ sessionId: SID, role: 'sender' })).toEqual(forbiddenBody);
    expect(await h.room.issueTurn({ sessionId: SID, role: 'sender', resumeSecret: '0'.repeat(32) })).toEqual(forbiddenBody);
    expect((await h.room.issueTurn({ sessionId: SID, role: 'sender', resumeSecret: SECRET })).status).toBe(200);
    await h.send(sender, { type: 'terminate', reason: 'user_stop' });
    expect(await h.room.issueTurn({ sessionId: SID, role: 'sender', resumeSecret: SECRET })).toEqual(forbiddenBody);
    expect(await h.room.issueTurn({ sessionId: SID, role: 'viewer', hostKey: HOST_KEY })).toEqual(forbiddenBody);
  });

  it(`上限：sender ${SENDER_TURN_CAP} 張、viewer ${VIEWER_TURN_CAP} 張，之後 429，不呼叫 Cloudflare`, async () => {
    const h = makeHarness();
    await checked(h);
    for (let i = 0; i < SENDER_TURN_CAP; i++) expect((await h.room.issueTurn({ sessionId: SID, role: 'sender' })).status).toBe(200);
    const calls = h.fetchCalls.length;
    expect(await h.room.issueTurn({ sessionId: SID, role: 'sender' })).toEqual({ status: 429, body: { error: 'rate_limited' } });
    expect(h.fetchCalls.length).toBe(calls);
    for (let i = 0; i < VIEWER_TURN_CAP; i++) expect((await h.room.issueTurn({ sessionId: SID, role: 'viewer', hostKey: HOST_KEY })).status).toBe(200);
    expect((await h.room.issueTurn({ sessionId: SID, role: 'viewer', hostKey: HOST_KEY })).status).toBe(429);
  });

  it('沒有設定 TURN：只回 STUN，不記 username、不撤銷', async () => {
    const h = makeHarness({ env: {} });
    await checked(h);
    const r = await h.room.issueTurn({ sessionId: SID, role: 'sender' });
    expect(r).toMatchObject({ status: 200, body: { turn: false } });
    expect(rec(h)?.turnUsernames).toEqual([]);
    expect(h.fetchCalls).toEqual([]);
  });

  it('used 時撤銷所有發出去的憑證（sender 和 viewer）；之後清單是空的', async () => {
    const h = makeHarness();
    await checked(h);
    await h.room.issueTurn({ sessionId: SID, role: 'sender' });
    const sender = await joinSender(h);
    await h.room.issueTurn({ sessionId: SID, role: 'viewer', hostKey: HOST_KEY });
    await joinViewer(h);
    await h.send(sender, { type: 'offer', sdp: 'v=0' });
    await h.send(sender, { type: 'terminate', reason: 'privacy_failure' });
    const revoked = h.fetchCalls.filter((c) => c.url.endsWith('/revoke'));
    expect(revoked.map((c) => c.url)).toEqual([
      'https://rtc.live.cloudflare.com/v1/turn/keys/kid/credentials/u1/revoke',
      'https://rtc.live.cloudflare.com/v1/turn/keys/kid/credentials/u2/revoke',
    ]);
    expect(revoked.every((c) => c.init?.method === 'POST' && (c.init.headers as Record<string, string>).Authorization === 'Bearer tok')).toBe(true);
    expect(rec(h)?.turnUsernames).toEqual([]);
  });

  it('撤銷失敗：used 時失敗的放回清單，刪除時再試；刪除時還失敗 → 留下待撤銷清單，每 60 s 重試最多 3 次', async () => {
    let status = 500;
    const h = makeHarness({ revokeStatus: () => status });
    await checked(h);
    await h.room.issueTurn({ sessionId: SID, role: 'sender' });
    const sender = await joinSender(h);
    await h.send(sender, { type: 'terminate', reason: 'user_stop' });
    expect(rec(h)?.turnUsernames).toEqual(['u1']);
    h.clock.t += USED_DELETE_MS;
    await h.room.alarm();
    expect(rec(h)).toBeUndefined();
    expect(h.state.storage.data.get('revoke')).toEqual({ usernames: ['u1'], attempts: 1 });
    h.clock.t += 60_000;
    await h.room.alarm();
    expect(h.state.storage.data.get('revoke')).toEqual({ usernames: ['u1'], attempts: 2 });
    status = 404; // 已經過期或撤銷過：當成完成
    h.clock.t += 60_000;
    await h.room.alarm();
    expect(h.state.storage.data.size).toBe(0);
  });

  it('最後一次重試也失敗 → console.error 剛好一行（事件名稱、重試次數、張數），不含 ID、username 或憑證；之前的失敗不記', async () => {
    const lines: unknown[][] = [];
    const orig = console.error;
    console.error = (...a: unknown[]) => { lines.push(a); };
    try {
      const h = makeHarness({ revokeStatus: () => 500 });
      await checked(h);
      await h.room.issueTurn({ sessionId: SID, role: 'sender' });
      await h.room.issueTurn({ sessionId: SID, role: 'viewer', hostKey: HOST_KEY });
      const sender = await joinSender(h);
      await h.send(sender, { type: 'terminate', reason: 'user_stop' });
      h.clock.t += USED_DELETE_MS;
      await h.room.alarm(); // 刪除：attempts 1
      for (const n of [2, 3]) {
        h.clock.t += 60_000;
        await h.room.alarm();
        expect(h.state.storage.data.get('revoke')).toEqual({ usernames: ['u1', 'u2'], attempts: n });
      }
      expect(lines).toEqual([]);
      h.clock.t += 60_000;
      await h.room.alarm(); // 第 3 次重試也失敗 → 放棄
      expect(h.state.storage.data.size).toBe(0);
      expect(lines.length).toBe(1);
      expect(lines[0]!.length).toBe(1);
      expect(JSON.parse(lines[0]![0] as string)).toEqual({ event: REVOKE_GAVE_UP_EVENT, retries: 3, credentials: 2 });
      const out = String(lines[0]![0]);
      for (const secret of [SID, HOST_KEY, 'u1', 'u2', 'kid', 'tok', 'credentials/']) expect(out.includes(secret), secret).toBe(false);
      // 放棄之後不再有 alarm、不再呼叫 Cloudflare
      const calls = h.fetchCalls.length;
      h.clock.t += 60_000;
      await h.room.alarm();
      expect(h.fetchCalls.length).toBe(calls);
      expect(lines.length).toBe(1);
    } finally {
      console.error = orig;
    }
  });

  it('產生憑證的期間工作階段變成 used，撤銷又失敗 → 不丟掉，放回清單，刪除時再試', async () => {
    let room: Harness['room'] | null = null;
    let sender: FakeWs | null = null;
    const h: Harness = makeHarness({
      revokeStatus: () => 500,
      generate: () => {
        void room?.webSocketMessage(sender as unknown as WebSocket, JSON.stringify({ type: 'terminate', reason: 'user_stop' }));
        return new Response(JSON.stringify({ iceServers: [{ urls: ['turn:x'], username: 'late', credential: 'c' }] }), { status: 201 });
      },
    });
    await checked(h);
    sender = await joinSender(h);
    room = h.room;
    expect(await h.room.issueTurn({ sessionId: SID, role: 'sender' })).toEqual(forbiddenBody);
    await new Promise((res) => setTimeout(res, 0));
    expect(rec(h)?.state).toBe('used');
    expect(rec(h)?.turnUsernames).toEqual(['late']);
    h.clock.t += USED_DELETE_MS;
    await h.room.alarm();
    expect(h.fetchCalls.filter((c) => c.url.endsWith('/credentials/late/revoke')).length).toBe(2);
    expect(h.state.storage.data.get('revoke')).toEqual({ usernames: ['late'], attempts: 1 });
  });

  it('產生憑證的期間工作階段到期被刪除，撤銷又失敗 → 開一份待撤銷清單，60 s 後重試', async () => {
    let room: Harness['room'] | null = null;
    const h: Harness = makeHarness({
      revokeStatus: () => 500,
      generate: () => {
        h.clock.t += SESSION_TTL_MS;
        void room?.alarm();
        return new Response(JSON.stringify({ iceServers: [{ urls: ['turn:x'], username: 'late', credential: 'c' }] }), { status: 201 });
      },
    });
    await checked(h);
    room = h.room;
    expect((await h.room.issueTurn({ sessionId: SID, role: 'sender' })).status).toBe(404);
    await new Promise((res) => setTimeout(res, 0));
    expect(rec(h)).toBeUndefined();
    expect(h.state.storage.data.get('revoke')).toEqual({ usernames: ['late'], attempts: 1 });
    expect(h.state.storage.alarm).toBe(h.clock.t + 60_000);
    h.clock.t += 60_000;
    await h.room.alarm();
    expect(h.state.storage.data.get('revoke')).toEqual({ usernames: ['late'], attempts: 2 });
  });

  it('到期刪除時也撤銷', async () => {
    const h = makeHarness();
    await checked(h);
    await h.room.issueTurn({ sessionId: SID, role: 'viewer', hostKey: HOST_KEY });
    h.clock.t += SESSION_TTL_MS;
    await h.room.alarm();
    expect(h.fetchCalls.filter((c) => c.url.endsWith('/revoke')).length).toBe(1);
  });

  it('產生憑證的期間工作階段結束 → 立刻撤銷，不發出去', async () => {
    let room: Harness['room'] | null = null;
    let sender: FakeWs | null = null;
    const h: Harness = makeHarness({
      generate: () => {
        // 模擬呼叫 Cloudflare 期間 sender 送出 terminate（input gate 打開）
        void room?.webSocketMessage(sender as unknown as WebSocket, JSON.stringify({ type: 'terminate', reason: 'user_stop' }));
        return new Response(JSON.stringify({ iceServers: [{ urls: ['turn:x'], username: 'late', credential: 'c' }] }), { status: 201 });
      },
    });
    await checked(h);
    sender = await joinSender(h);
    room = h.room;
    const r = await h.room.issueTurn({ sessionId: SID, role: 'sender' });
    await new Promise((res) => setTimeout(res, 0));
    expect(r).toEqual(forbiddenBody);
    expect(h.fetchCalls.some((c) => c.url.endsWith('/credentials/late/revoke'))).toBe(true);
  });
});

describe('純函式', () => {
  it('hashEquals：只接受兩個 64 hex，內容相同才 true', async () => {
    const a = await sha256Hex('x');
    expect(hashEquals(a, a)).toBe(true);
    expect(hashEquals(a, await sha256Hex('y'))).toBe(false);
    expect(hashEquals(a, undefined)).toBe(false);
    expect(hashEquals(a.toUpperCase(), a.toUpperCase())).toBe(false);
  });

  it('parseTurnBody：格式錯 → null；viewer 沒帶 hostKey 不是格式錯（交給 DO 回 403）', () => {
    expect(parseTurnBody({ sessionId: SID, role: 'viewer' })).toEqual({ sessionId: SID, role: 'viewer' });
    expect(parseTurnBody({ sessionId: SID, role: 'sender', resumeSecret: SECRET })).toEqual({ sessionId: SID, role: 'sender', resumeSecret: SECRET });
    for (const b of [null, {}, { sessionId: SID }, { sessionId: SID.toUpperCase(), role: 'sender' }, { sessionId: SID, role: 'host' }, { sessionId: SID, role: 'viewer', hostKey: 'xyz' }, { sessionId: SID, role: 'sender', room: SID }]) {
      expect(parseTurnBody(b as Record<string, unknown> | null), JSON.stringify(b)).toBeNull();
    }
  });
});
