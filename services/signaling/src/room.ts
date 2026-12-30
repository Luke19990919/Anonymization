import { DurableObject } from 'cloudflare:workers';
import { RateLimiter, isRole, parseJoinCredentials, validateClientMessage, type JoinCredentials, type Role, type SignalMsg } from './protocol';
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
  nextAlarmAt,
  publicInfo,
  sha256Hex,
  type SessionRecord,
  type TurnCred,
  type TurnRequest,
} from './session';
import {
  METERED_MARGIN_S,
  METERED_PENDING_MS,
  METERED_READY_MS,
  STUN_ONLY,
  TURN_TTL_SECONDS,
  createMeteredCredential,
  getIceServers,
  getMeteredIceServers,
  hasTurnRelay,
  json,
  revokeMeteredCredentialsDetailed,
  revokeTurnCredentialsDetailed,
  turnProvider,
  turnUsernames,
  type MeteredCred,
  type RevokeResult,
  type TurnEnv,
  type TurnIssueResult,
} from './turn';

/**
 * 工作階段兼房間（host-session-contract v2：同一個 DO 同時是工作階段和房間，idFromName(sessionId)）。
 *
 * - 狀態只放在 storage 的一筆 {@link SessionRecord}，整筆讀寫（§2.3 C13）。
 * - **原子性（§2.3 A4）**：每個轉移都是「讀 → 判斷 → 寫」，讀和寫之間只有 storage 操作，沒有其他 await
 *   （雜湊在讀之前就算好）。DO 的 input gate 在 storage 操作期間擋住其他事件，所以兩個 sender 同時 join 只有一個成功。
 * - 每個請求、每則訊息、alarm 都先檢查時間（{@link Room.current}），不只靠 alarm（§2.3 A2）。
 * - 連線的「送過合法 join 了沒」放在 attachment，休眠後還在（§2.5）。
 * - 不記錄任何值（§2.8）；轉送的 join 一律重新序列化成 `{ type, role }`。
 */

export type RoomEnv = TurnEnv;

type Attachment = { role: Role; joined: boolean; replaced?: boolean };

export type RoomDeps = {
  now: () => number;
  fetch: typeof fetch;
  setTimeout: (fn: () => void, ms: number) => unknown;
  /** 101 回應（vitest 的 Node 不能建 status 101 的 Response，測試換掉這個） */
  upgrade: (client: WebSocket) => Response;
};

export type CreateResult = { ok: true; expiresAt: number } | { ok: false };
export type CheckedStatus = 204 | 403 | 404 | 409;

/**
 * 撤銷失敗時，工作階段刪除後留下的待撤銷清單（key {@link REVOKE_KEY}）。
 * 先每 60 s 重試，最多 3 次；還失敗就「放棄快速重試」（gaveUp），改成每 30 min 重試一次，
 * 直到清單裡最後一張憑證的 TTL 過了為止（使用者 12-17 決定，ADR-002 補充 A）。過了 TTL 的憑證自己失效，不再呼叫 Cloudflare。
 */
type RevokeRetry = { creds: TurnCred[]; attempts: number; gaveUp?: true };
const REVOKE_KEY = 'revoke';
const REVOKE_RETRY_MS = 60_000;
const REVOKE_MAX_ATTEMPTS = 3;
export const REVOKE_SLOW_RETRY_MS = 30 * 60_000;
/**
 * 撤銷的事件（console.error 一行 JSON）。只記事件名稱和張數（放棄時加上重試次數，重試成功時加上第幾次）；
 * 不記工作階段 ID（包括雜湊）、username 或憑證（ADR-002 §1）。ok 以外都在 alarm 裡發生，所以即時日誌的事件沒有請求 URL。
 * - ok（PM 12-18，ADR 條件 1 (b)）：每次撤銷呼叫有成功的就記一行。credentials = Cloudflare 回 2xx 的張數；回 404（已經過期或撤銷過，
 *   不用重試）的另外記 gone（有才記），不算進 credentials。失敗的張數不記（之後的 gave_up 會記）。待撤銷清單的重試加上 attempt
 *   （第一次撤銷 = 1，所以重試是 ≥ 2）；工作階段還在時的再試（→ used 失敗、刪除時再試）不記 attempt。沒設定 TURN 時不呼叫 Cloudflare，也不記；
 * - gave_up：快速重試 3 次都失敗，改成每 30 min 重試（每份清單只記一次）；
 * - recovered：放棄快速重試之後，某次慢速重試全部撤銷成功（同一次 alarm 先記 ok，再記 recovered）；
 * - expired：放棄快速重試之後，剩下的憑證都過了 TTL，停止重試。
 */
export const REVOKE_OK_EVENT = 'turn_revoke_ok';
export const REVOKE_GAVE_UP_EVENT = 'turn_revoke_gave_up';
export const REVOKE_RECOVERED_EVENT = 'turn_revoke_recovered';
export const REVOKE_EXPIRED_EVENT = 'turn_revoke_expired';
const logRevoke = (o: Record<string, string | number>): void => console.error(JSON.stringify(o));

const FORBIDDEN: TurnIssueResult = { status: 403, body: { error: 'forbidden' } };
const NOT_FOUND: TurnIssueResult = { status: 404, body: { error: 'not_found' } };
/** 每個工作階段的張數上限（前端 12-30：和 IP 限速的 rate_limited 分開，前端不重試 capped） */
const CAPPED: TurnIssueResult = { status: 429, body: { error: 'capped' } };
/** Metered 憑證正在由另一個請求建立（極短的競態）：503，前端的 5xx 重試會再要一次 */
const UNAVAILABLE: TurnIssueResult = { status: 503, body: { error: 'unavailable' } };
const STUN_FALLBACK: TurnIssueResult = { status: 200, body: { iceServers: STUN_ONLY, turn: false } };

export class Room extends DurableObject<RoomEnv> {
  deps: RoomDeps = {
    now: () => Date.now(),
    fetch: (...a) => fetch(...a),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    upgrade: (client) => new Response(null, { status: 101, webSocket: client }),
  };
  private limiters = new WeakMap<WebSocket, RateLimiter>();

  // ---------------------------------------------------------------------------------------------
  // storage
  // ---------------------------------------------------------------------------------------------

  private load(): Promise<SessionRecord | undefined> {
    return this.ctx.storage.get<SessionRecord>(SESSION_KEY);
  }

  private async save(s: SessionRecord): Promise<void> {
    await this.ctx.storage.put(SESSION_KEY, s);
    await this.ctx.storage.setAlarm(nextAlarmAt(s));
  }

  /**
   * 目前的工作階段，先套用到期的轉移：
   * - 到了 expiresAt → 刪除、關閉所有連線（sharing 用 4411，其他 4404）、撤銷 TURN → undefined；
   * - used 而且到了 deleteAt → 刪除 → undefined；
   * - sharing、sender 不在線、到了 graceAt → used（回傳 used 的紀錄）。
   * 不存在 → undefined，而且不寫入任何東西（§2.2 C12：查詢隨機 id 不建立狀態）。
   */
  private async current(now: number): Promise<SessionRecord | undefined> {
    const s = await this.load();
    if (!s) return undefined;
    if (now >= s.expiresAt) {
      await this.destroy(s, s.state === 'sharing' ? CLOSE_TIME_LIMIT : CLOSE_NOT_FOUND, now);
      return undefined;
    }
    if (s.state === 'used' && s.deleteAt !== undefined && now >= s.deleteAt) {
      await this.destroy(s, CLOSE_USED, now);
      return undefined;
    }
    if (s.state === 'sharing' && s.graceAt !== undefined && now >= s.graceAt && this.live('sender').length === 0) {
      await this.toUsed(s, now);
      return s;
    }
    return s;
  }

  /** 刪除工作階段：先刪 storage、關閉連線（之後的請求都看到不存在），再撤銷 TURN。 */
  private async destroy(s: SessionRecord, code: number, now: number): Promise<void> {
    const creds = s.turnCreds;
    await this.ctx.storage.deleteAll();
    await this.ctx.storage.deleteAlarm();
    for (const ws of this.ctx.getWebSockets()) this.close(ws, code, code === CLOSE_TIME_LIMIT ? 'time_limit' : code === CLOSE_USED ? 'used' : 'not_found');
    const failed = await this.revokeCreds(creds);
    if (failed.length) {
      await this.ctx.storage.put(REVOKE_KEY, { creds: failed, attempts: 1 } satisfies RevokeRetry);
      await this.ctx.storage.setAlarm(now + REVOKE_RETRY_MS);
    }
  }

  /**
   * 撤銷這些憑證，回傳失敗、要重試的（沒設定 TURN → 全部當成不用撤銷）。有成功的（2xx 或 404）就記 ok 一行（attempt：待撤銷清單的第幾次，≥ 2 才記）。
   */
  private async revokeCreds(creds: readonly TurnCred[], attempt = 1): Promise<TurnCred[]> {
    if (creds.length === 0) return [];
    // Metered 的（p: 'm'）走 Metered，其他走 Cloudflare；哪一家沒設定，那一家的就當成不用撤銷
    const res: RevokeResult[] = [
      ...(await revokeTurnCredentialsDetailed(this.env, creds.filter((c) => c.p !== 'm').map((c) => c.u), this.deps.fetch)),
      ...(await revokeMeteredCredentialsDetailed(this.env, creds.filter((c) => c.p === 'm').map((c) => c.u), this.deps.fetch)),
    ];
    const ok = res.filter((r) => r.result === 'ok').length;
    const gone = res.filter((r) => r.result === 'gone').length;
    if (ok + gone > 0) logRevoke({ event: REVOKE_OK_EVENT, credentials: ok, ...(gone ? { gone } : {}), ...(attempt > 1 ? { attempt } : {}) });
    const failed = new Set(res.filter((r) => r.result === 'failed').map((r) => r.u));
    return creds.filter((c) => failed.has(c.u));
  }

  /**
   * → used（sender terminate、重連期限到）：deleteAt = now + 10 min；viewer 先收到 peer-left，再以 4410 關閉。
   * 送出 terminate 的 sender 不由 DO 關閉（它自己會結束；4410 會讓它的畫面從 S6／S7 跳到「連結已用過」）。
   * 發出去的 TURN 憑證全部撤銷，失敗的放回清單，刪除時再試。
   */
  private async toUsed(s: SessionRecord, now: number): Promise<void> {
    const creds = s.turnCreds;
    s.state = 'used';
    s.deleteAt = now + USED_DELETE_MS;
    delete s.graceAt;
    s.turnCreds = [];
    delete s.metered;
    delete s.meteredPendingAt;
    await this.save(s);
    for (const v of this.live('viewer')) {
      this.send(v, { type: 'peer-left' });
      this.close(v, CLOSE_USED, 'used');
    }
    const failed = await this.revokeCreds(creds);
    if (failed.length) await this.retryRevokeLater(failed);
  }

  /**
   * 撤銷失敗的 username 留著重試，不丟掉：
   * - 工作階段還在（used，等刪除）→ 放回 turnCreds，刪除時再試；
   * - 已經刪除 → 併進待撤銷清單（保留它的模式和次數）；沒有清單時新開一份，60 s 後由 alarm 重試（已有清單時 alarm 已經排好）。
   */
  private async retryRevokeLater(failed: readonly TurnCred[]): Promise<void> {
    const cur = await this.load();
    if (cur) {
      cur.turnCreds = [...cur.turnCreds, ...failed];
      await this.ctx.storage.put(SESSION_KEY, cur);
      return;
    }
    const t = await this.ctx.storage.get<RevokeRetry>(REVOKE_KEY);
    await this.ctx.storage.put(REVOKE_KEY, { ...(t ?? { attempts: 1 }), creds: [...(t?.creds ?? []), ...failed] } satisfies RevokeRetry);
    if (!t) await this.ctx.storage.setAlarm(this.deps.now() + REVOKE_RETRY_MS);
  }

  // ---------------------------------------------------------------------------------------------
  // RPC（index.ts 的 HTTP 端點呼叫）
  // ---------------------------------------------------------------------------------------------

  /** POST /session：建立（§2.2）。同一個 id 已經有工作階段 → { ok: false }（128-bit 隨機值，實際上不會發生）。 */
  async create(domain: string, hostKeyHash: string): Promise<CreateResult> {
    const now = this.deps.now();
    if (await this.load()) return { ok: false };
    const s: SessionRecord = { state: 'created', domain, hostKeyHash, expiresAt: now + SESSION_TTL_MS, senderTurnCount: 0, viewerTurnCount: 0, turnCreds: [] };
    await this.save(s);
    return { ok: true, expiresAt: s.expiresAt };
  }

  /** POST /session/:id/checked（§2.3）：hostKey 錯 → 403；不在 created、checked → 409；重複送出用新的指紋覆蓋。 */
  async markChecked(hostKey: string, fingerprint: string): Promise<CheckedStatus> {
    const now = this.deps.now();
    const h = await sha256Hex(hostKey);
    const s = await this.current(now);
    if (!s) return 404;
    if (!hashEquals(h, s.hostKeyHash)) return 403;
    if (s.state !== 'created' && s.state !== 'checked') return 409;
    s.state = 'checked';
    s.fingerprint = fingerprint;
    await this.save(s);
    // Metered（ADR-002 補充 B）：新憑證最多 2 分鐘才生效，所以在主持人完成設定時就建立，受測者開連結時通常已經生效。
    // 失敗不影響 204：第一次要 TURN 時會再試
    if (turnProvider(this.env) === 'metered' && !s.metered) await this.ensureMetered(s, now);
    return 204;
  }

  /**
   * 確保工作階段有一張 Metered 憑證（每個工作階段一張，兩端共用）：
   * - 已經有 → 'ok'；另一個請求正在建立（標記未滿 {@link METERED_PENDING_MS}）→ 'pending'；
   * - 否則先寫入建立中的標記，再呼叫 Metered。有效期涵蓋工作階段最晚可能的結束時間：還沒分享時 = expiresAt + 分享上限 3 小時，
   *   分享中 = expiresAt（已經是硬上限），再加 {@link METERED_MARGIN_S}。Metered 到期是硬切，通話中也會斷，所以不能短。
   * - 呼叫期間工作階段被刪除、變成 used，或已經有別的憑證 → 立刻撤銷這張（失敗就照舊排重試），回 'failed'。
   */
  private async ensureMetered(s: SessionRecord, now: number): Promise<'ok' | 'pending' | 'failed'> {
    if (s.metered) return 'ok';
    if (s.meteredPendingAt !== undefined && now - s.meteredPendingAt < METERED_PENDING_MS) return 'pending';
    const mark = now;
    s.meteredPendingAt = mark;
    await this.ctx.storage.put(SESSION_KEY, s);
    const end = s.state === 'sharing' ? s.expiresAt : s.expiresAt + SHARING_TTL_MS;
    const expiryInSeconds = Math.ceil((end - now) / 1000) + METERED_MARGIN_S;
    const c = await createMeteredCredential(this.env, expiryInSeconds, this.deps.fetch);
    // 呼叫 Metered 的期間可能有其他事件（input gate 打開），重新讀
    const cur = await this.load();
    if (!c) {
      if (cur && cur.meteredPendingAt === mark) {
        delete cur.meteredPendingAt;
        await this.ctx.storage.put(SESSION_KEY, cur);
      }
      return 'failed';
    }
    // 生效和到期都從拿到回應的時間算（比 Metered 實際建立的時間晚一點，到期點不會早於真正的到期點）
    const at = this.deps.now();
    const m: MeteredCred = { u: c.u, apiKey: c.apiKey, createdAt: at, exp: at + expiryInSeconds * 1000 };
    if (!cur || cur.state === 'used' || cur.metered) {
      // 先清標記再撤銷：retryRevokeLater 會自己讀寫工作階段，不能在它之後寫回舊的 cur
      if (cur && cur.meteredPendingAt === mark) {
        delete cur.meteredPendingAt;
        await this.ctx.storage.put(SESSION_KEY, cur);
      }
      const failed = await this.revokeCreds([{ u: m.u, exp: m.exp, p: 'm' }]);
      if (failed.length) await this.retryRevokeLater(failed);
      return cur?.metered && cur.state !== 'used' ? 'ok' : 'failed';
    }
    cur.metered = m;
    delete cur.meteredPendingAt;
    cur.turnCreds = [...cur.turnCreds, { u: m.u, exp: m.exp, p: 'm' }];
    await this.ctx.storage.put(SESSION_KEY, cur);
    return 'ok';
  }

  /** GET /session/:id：不存在或已到期 → null。 */
  async info(): Promise<ReturnType<typeof publicInfo> | null> {
    const s = await this.current(this.deps.now());
    return s ? publicInfo(s) : null;
  }

  /**
   * POST /turn-credentials（§2.5 B6、PM 12-17 錯誤表）：
   * - viewer：hostKey 正確、不是 used → 發；沒帶或錯誤 → 403。
   * - sender：checked → 發（不用 secret，S2 第 5 項）；joined、sharing → 要帶正確的 resumeSecret（12-18，轉寄連結不能拿 TURN）；created、used → 403。
   * - 403 的 body 對所有原因都一樣。每個工作階段 sender 最多 10 張、viewer 最多 {@link VIEWER_TURN_CAP} 張，超過 429 capped。
   *
   * Cloudflare 模式：先保留張數再呼叫 Cloudflare，每次發一張新的；拿到的 username 記在工作階段，結束時撤銷。
   *   joined／sharing 發的憑證在呼叫期間 resumeHash 換了，或離開 joined／sharing → 撤銷，回 403；工作階段已經結束 → 立刻撤銷，回 403／404。
   * Metered 模式（ADR-002 補充 B）：兩端共用工作階段的那一張（還沒有就先建立；另一個請求正在建立 → 503），每次發放只向 Metered 取 iceServers。
   *   回應帶 ttl（剩下的秒數）和 turnReadyInMs（還要多久才生效，已生效就省略）。Metered 失敗 → 200 只有 STUN、turn:false。
   */
  async issueTurn(r: TurnRequest): Promise<TurnIssueResult> {
    const now = this.deps.now();
    const hk = r.hostKey !== undefined ? await sha256Hex(r.hostKey) : undefined;
    const rs = r.resumeSecret !== undefined ? await sha256Hex(r.resumeSecret) : undefined;
    let s = await this.current(now);
    let denied = this.turnDenied(s, r, hk, rs);
    if (denied || !s) return denied ?? NOT_FOUND;
    const metered = turnProvider(this.env) === 'metered';
    if (metered && !s.metered) {
      const e = await this.ensureMetered(s, now);
      if (e === 'pending') return UNAVAILABLE;
      if (e === 'failed') return STUN_FALLBACK;
      // 建立期間狀態可能變了：重新讀、重新判斷
      s = await this.current(this.deps.now());
      denied = this.turnDenied(s, r, hk, rs);
      if (denied || !s) return denied ?? NOT_FOUND;
    }
    if (r.role === 'viewer') s.viewerTurnCount += 1;
    else s.senderTurnCount += 1;
    await this.save(s);
    if (metered) return this.meteredIce(s, r);
    const ice = await getIceServers(this.env, this.deps.fetch);
    const exp = this.deps.now() + TURN_TTL_SECONDS * 1000;
    const creds = turnUsernames(ice.iceServers).map((u): TurnCred => ({ u, exp }));
    if (creds.length) {
      // 呼叫 Cloudflare 的期間可能有其他事件（input gate 打開），重新讀
      const cur = await this.load();
      if (!cur || cur.state === 'used' || this.senderStale(s, cur, r)) {
        const failed = await this.revokeCreds(creds);
        if (failed.length) await this.retryRevokeLater(failed);
        return cur ? FORBIDDEN : NOT_FOUND;
      }
      cur.turnCreds = [...cur.turnCreds, ...creds];
      await this.ctx.storage.put(SESSION_KEY, cur);
    }
    return { status: 200, body: ice };
  }

  /** issueTurn 的權限和張數檢查：不存在 → 404；不能發 → 403；超過上限 → 429 capped；可以發 → null。 */
  private turnDenied(s: SessionRecord | undefined, r: TurnRequest, hk: string | undefined, rs: string | undefined): TurnIssueResult | null {
    if (!s) return NOT_FOUND;
    if (r.role === 'viewer') {
      if (!hashEquals(hk, s.hostKeyHash) || s.state === 'used') return FORBIDDEN;
      return s.viewerTurnCount >= VIEWER_TURN_CAP ? CAPPED : null;
    }
    // 12-18（core/turnsec/TURN-SECRET-DESIGN.md §7）：受測者加入以後（joined、sharing），sender 的 TURN 一律要帶正確的 resumeSecret。
    // 拿到轉寄連結的人 join 不進來（4409），也不能拿 TURN、用掉受測者的 10 張（比對通過才計數）。
    // checked 照舊不用 secret：S2 第 5 項在加入前就要拿憑證；這時持有連結的人本來就能以 sender 加入，沒有多開放什麼
    if (s.state === 'created' || s.state === 'used') return FORBIDDEN;
    if ((s.state === 'joined' || s.state === 'sharing') && !hashEquals(rs, s.resumeHash)) return FORBIDDEN;
    return s.senderTurnCount >= SENDER_TURN_CAP ? CAPPED : null;
  }

  /** sender：發放期間受測者斷線又重新加入（resumeHash 換了）或回到 checked → 這次發的憑證沒有人會用。 */
  private senderStale(s: SessionRecord, cur: SessionRecord, r: TurnRequest): boolean {
    const bound = s.state === 'joined' || s.state === 'sharing';
    return r.role === 'sender' && bound && (cur.resumeHash !== s.resumeHash || (cur.state !== 'joined' && cur.state !== 'sharing'));
  }

  /**
   * Metered 模式的發放：用工作階段那張憑證的 apiKey 取 iceServers。取的期間工作階段結束或 sender 失效 → 403／404
   * （憑證是共用的，不在這裡撤銷，由工作階段結束時撤銷）。取不到 → 200 只有 STUN。
   */
  private async meteredIce(s: SessionRecord, r: TurnRequest): Promise<TurnIssueResult> {
    const m = s.metered;
    if (!m) return STUN_FALLBACK;
    const list = await getMeteredIceServers(this.env, m.apiKey, this.deps.fetch);
    const cur = await this.load();
    if (!cur || cur.state === 'used' || this.senderStale(s, cur, r)) return cur ? FORBIDDEN : NOT_FOUND;
    if (!list) return STUN_FALLBACK;
    const t = this.deps.now();
    const turn = hasTurnRelay(list);
    const readyIn = Math.min(METERED_READY_MS, Math.max(0, m.createdAt + METERED_READY_MS - t));
    const body = {
      iceServers: list,
      turn,
      ...(turn ? { ttl: Math.max(0, Math.floor((m.exp - t) / 1000)) } : {}),
      ...(turn && readyIn > 0 ? { turnReadyInMs: Math.ceil(readyIn) } : {}),
    };
    return { status: 200, body };
  }

  // ---------------------------------------------------------------------------------------------
  // WebSocket
  // ---------------------------------------------------------------------------------------------

  async fetch(req: Request): Promise<Response> {
    const role = new URL(req.url).searchParams.get('role');
    if (!isRole(role)) return json({ error: 'invalid_role' }, 400);
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    if (!(await this.current(this.deps.now()))) {
      // 不存在、已到期，或舊流程的房間（沒有 storage，§3）
      server.accept();
      server.close(CLOSE_NOT_FOUND, 'not_found');
      return this.deps.upgrade(client);
    }
    // Hibernation API：以 role 當 tag；joined 標記放在 attachment
    this.ctx.acceptWebSocket(server, [role]);
    server.serializeAttachment({ role, joined: false } satisfies Attachment);
    // 5 s 內沒有合法的 join 就關閉（計時期間 DO 不會休眠）
    this.deps.setTimeout(() => {
      const a = this.att(server);
      if (a && !a.joined && !a.replaced) this.close(server, 1008, 'join_timeout');
    }, JOIN_TIMEOUT_MS);
    return this.deps.upgrade(client);
  }

  private att(ws: WebSocket): Attachment | null {
    try {
      const a = ws.deserializeAttachment() as Partial<Attachment> | null;
      return a && isRole(a.role) ? { role: a.role, joined: a.joined === true, ...(a.replaced ? { replaced: true } : {}) } : null;
    } catch {
      return null;
    }
  }

  /** 送過合法 join、沒有被取代的連線。 */
  private live(role: Role): WebSocket[] {
    return this.ctx.getWebSockets(role).filter((w) => {
      const a = this.att(w);
      return a !== null && a.joined && !a.replaced;
    });
  }

  private peerOf(role: Role): WebSocket | undefined {
    return this.live(role === 'sender' ? 'viewer' : 'sender')[0];
  }

  private send(ws: WebSocket | undefined, msg: SignalMsg): void {
    if (!ws) return;
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* peer 已關閉 */
    }
  }

  private close(ws: WebSocket, code: number, reason: string): void {
    try {
      ws.close(code, reason);
    } catch {
      /* already closed */
    }
  }

  /** 同角色帶正確憑證的新連線取代舊的（§2.5 連線半斷）：先標成 replaced，它之後的 close 不觸發斷線轉移。 */
  private replace(old: WebSocket): void {
    const a = this.att(old);
    try {
      old.serializeAttachment({ role: a?.role ?? 'sender', joined: a?.joined ?? false, replaced: true } satisfies Attachment);
    } catch {
      /* already closed */
    }
    this.close(old, CLOSE_REPLACED, 'replaced');
  }

  private markJoined(ws: WebSocket, role: Role): void {
    ws.serializeAttachment({ role, joined: true } satisfies Attachment);
  }

  private async handleJoin(ws: WebSocket, msg: JoinCredentials, now: number): Promise<void> {
    if (msg.role === 'viewer') {
      const h = await sha256Hex(msg.hostKey);
      const s = await this.current(now);
      if (!s) return this.close(ws, CLOSE_NOT_FOUND, 'not_found');
      if (!hashEquals(h, s.hostKeyHash)) return this.close(ws, CLOSE_BAD_HOST_KEY, 'bad_host_key');
      if (s.state === 'used') return this.close(ws, CLOSE_USED, 'used');
      const olds = this.live('viewer').filter((o) => o !== ws);
      for (const o of olds) this.replace(o);
      this.markJoined(ws, 'viewer');
      const sender = this.peerOf('viewer');
      if (s.state === 'sharing' && olds.length > 0) {
        // PM 12-16 核准的 §2.5 例外：分享中主持人取代 viewer → 先送 peer-left 給 sender，分享就結束（sender terminate → used）
        this.send(sender, { type: 'peer-left' });
        return;
      }
      this.send(sender, { type: 'join', role: 'viewer' });
      if (sender) this.send(ws, { type: 'join', role: 'sender' });
      return;
    }
    const secretHash = msg.resumeSecret !== undefined ? await sha256Hex(msg.resumeSecret) : undefined;
    const s = await this.current(now);
    if (!s) return this.close(ws, CLOSE_NOT_FOUND, 'not_found');
    switch (s.state) {
      case 'created':
        return this.close(ws, CLOSE_NOT_CHECKED, 'not_checked');
      case 'used':
        return this.close(ws, CLOSE_USED, 'used');
      case 'checked':
        s.state = 'joined';
        s.resumeHash = msg.resumeHash;
        await this.save(s);
        break;
      case 'joined':
        if (!hashEquals(secretHash, s.resumeHash)) return this.close(ws, CLOSE_JOIN_TAKEN, 'role_taken');
        break;
      case 'sharing':
        // 用過的連結（C7）：只有持有 resumeSecret 的本人能重連
        if (!hashEquals(secretHash, s.resumeHash)) return this.close(ws, CLOSE_USED, 'used');
        if (s.graceAt !== undefined) {
          delete s.graceAt;
          await this.save(s);
        }
        break;
    }
    for (const o of this.live('sender').filter((o) => o !== ws)) this.replace(o);
    this.markJoined(ws, 'sender');
    const viewer = this.peerOf('sender');
    this.send(viewer, { type: 'join', role: 'sender' });
    if (viewer) this.send(ws, { type: 'join', role: 'viewer' });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const a = this.att(ws);
    if (!a) return this.close(ws, 1008, 'no_role');
    if (a.replaced) return;
    let limiter = this.limiters.get(ws);
    if (!limiter) {
      limiter = new RateLimiter(200, 10_000);
      this.limiters.set(ws, limiter);
    }
    if (!limiter.allow(this.deps.now())) return this.close(ws, 1008, 'rate_limited');
    const v = validateClientMessage(raw, a.role);
    // 不轉送、不記錄內容；格式錯誤直接斷線
    if (!v.ok) return this.close(ws, 1008, v.error);
    const now = this.deps.now();
    if (!a.joined) {
      // 休眠喚醒後也一樣：沒有 joined 標記的連線只能送 join
      if (v.msg.type !== 'join') return this.close(ws, 1008, 'join_required');
      // 憑證另外取出（validateClientMessage 的 join 只有白名單的 {type, role}）；格式錯 → 1008
      const creds = typeof raw === 'string' ? parseJoinCredentials(raw, a.role) : null;
      if (!creds) return this.close(ws, 1008, 'invalid_join');
      return this.handleJoin(ws, creds, now);
    }
    if (v.msg.type === 'join') return this.close(ws, 1008, 'duplicate_join');
    const s = await this.current(now);
    if (!s) return this.close(ws, CLOSE_NOT_FOUND, 'not_found');
    if (s.state === 'used') return this.close(ws, CLOSE_USED, 'used');
    const peer = this.peerOf(a.role);
    if (a.role === 'sender') {
      // §2.4：joined 時第一個 lastReleaseAgeMs ≥ 0 的 heartbeat 或第一個 offer → sharing，expiresAt 重設為 3 小時（硬上限）。
      // 先轉移再轉送，所以任何影格到達 viewer 之前 DO 已經是 sharing
      if (s.state === 'joined' && ((v.msg.type === 'heartbeat' && v.msg.lastReleaseAgeMs >= 0) || v.msg.type === 'offer')) {
        s.state = 'sharing';
        s.expiresAt = now + SHARING_TTL_MS;
        await this.save(s);
      }
      if (v.msg.type === 'terminate' && (s.state === 'joined' || s.state === 'sharing')) {
        this.send(peer, v.msg);
        return this.toUsed(s, now);
      }
    }
    this.send(peer, v.msg);
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    const a = this.att(ws);
    this.close(ws, code === 1005 || code === 1006 ? 1000 : code, 'closed');
    // 被取代的舊連線、沒有 join 過的連線：不觸發任何轉移（§2.5）
    if (!a || a.replaced || !a.joined) return;
    const now = this.deps.now();
    if (this.live(a.role).some((o) => o !== ws)) return;
    this.send(this.peerOf(a.role), { type: 'peer-left' });
    if (a.role !== 'sender') return;
    const s = await this.current(now);
    if (!s) return;
    if (s.state === 'joined') {
      // 還沒放行過影格就離開：回到 checked，連結可以再用（§2.3、§6 裁定 5）
      s.state = 'checked';
      delete s.resumeHash;
      await this.save(s);
    } else if (s.state === 'sharing') {
      s.graceAt = now + RESUME_GRACE_MS;
      await this.save(s);
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws, 1011);
  }

  async alarm(): Promise<void> {
    const now = this.deps.now();
    const had = (await this.load()) !== undefined;
    const s = await this.current(now);
    if (s) {
      await this.ctx.storage.setAlarm(nextAlarmAt(s));
      return;
    }
    // 這次 alarm 才刪除的：撤銷失敗的重試已經排在 60 s 後
    if (had) return;
    const t = await this.ctx.storage.get<RevokeRetry>(REVOKE_KEY);
    if (!t) return;
    const live = t.creds.filter((c) => c.exp > now);
    if (live.length === 0) {
      // 剩下的憑證都過了 TTL，已經自己失效：停止，不再呼叫 Cloudflare
      if (t.gaveUp) logRevoke({ event: REVOKE_EXPIRED_EVENT, credentials: t.creds.length });
      await this.ctx.storage.deleteAll();
      return;
    }
    const failed = await this.revokeCreds(live, t.attempts + 1);
    // 呼叫 Cloudflare 的期間，競態路徑（retryRevokeLater）可能併進新的憑證：一起留下，不覆蓋掉
    const after = await this.ctx.storage.get<RevokeRetry>(REVOKE_KEY);
    const added = (after?.creds ?? []).filter((c) => !t.creds.some((o) => o.u === c.u));
    const rest = [...failed, ...added];
    if (rest.length === 0) {
      if (t.gaveUp) logRevoke({ event: REVOKE_RECOVERED_EVENT, credentials: live.length });
      await this.ctx.storage.deleteAll();
      return;
    }
    if (!t.gaveUp && t.attempts < REVOKE_MAX_ATTEMPTS) {
      await this.ctx.storage.put(REVOKE_KEY, { creds: rest, attempts: t.attempts + 1 } satisfies RevokeRetry);
      await this.ctx.storage.setAlarm(now + REVOKE_RETRY_MS);
      return;
    }
    // 快速重試用完（或已經在慢速重試）：每 30 min 一次，最晚在最後一張憑證的 TTL 那一刻再醒來一次，確認失效後停止
    if (!t.gaveUp) logRevoke({ event: REVOKE_GAVE_UP_EVENT, retries: t.attempts, credentials: rest.length });
    await this.ctx.storage.put(REVOKE_KEY, { creds: rest, attempts: t.attempts + 1, gaveUp: true } satisfies RevokeRetry);
    await this.ctx.storage.setAlarm(Math.min(now + REVOKE_SLOW_RETRY_MS, Math.max(...rest.map((c) => c.exp))));
  }
}
