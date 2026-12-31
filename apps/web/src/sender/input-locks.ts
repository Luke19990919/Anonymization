/**
 * v1.8.2 修正 B：add 要有正面證據，而且證據會延續（設計 design-B-add-evidence，PM 12-31 裁定）。
 *
 * 輸入框（v181 第一輪的 rects 和墨跡那一輪的 inkOnly）預設只走 recall；有人在框裡輸入過的框才「上鎖」，以 add: true 交給核心
 * （上鎖的框裡所有字都遮，按鈕字、提示字也一樣 → 上鎖條件寧可嚴）。
 *
 * 單獨成立的證據只有兩種（核心補充 d）：
 * - E1 原地變長：左緣不動、右緣往右增長，在 growWindowMs 內至少 2 次；或從空白一次增長（貼上）。
 *   縮短、左緣移動、換字（寬度不變但 det 框數變）都把增長次數歸零 → 倒數、切換按鈕、會自己更新的數字不成立；
 *   往上數的計時器兩次增長隔很久（9→10、99→100），不在時間窗內。
 * - E2 游標：一幀內在框裡看到游標（caret）。任何一次原位變化加上前後 caretWindow 幀內看到游標也算。
 *
 * 只存幾何和數字（PM 第 4 點）：不存文字、像素、雜湊，不寫 storage，不送出 worker；最多 MAX_RECORDS 筆。
 * 時間用「分析過的幀」累積：兩幀之間最多算 MAX_DT_MS（busy、hold、背景分頁期間不計時）。
 */
import type { InputRect as ScopeInputRect, Rect, TextBox } from '@anon/privacy-core';

export const LOCK_RULES = {
  /** 同一個框：IoU ≥ sameIoU */
  sameIoU: 0.9,
  /** 位置移動（捲動）時的同尺寸容差（px） */
  sizeTol: 2,
  /** 增長量的門檻：max(minGrowPx, growH × 框裡 det 框高的最小值)（用 det 框高，比墨跡高大 → 比較嚴） */
  minGrowPx: 3,
  growH: 0.5,
  /** 左緣不動的容差（px） */
  leftTol: 2,
  /** 兩次增長要在這個時間窗內（ms，分析時間） */
  growWindowMs: 4000,
  /** 框沒被偵測到、或框裡沒字，超過這個時間就解除（ms，分析時間） */
  releaseMs: 2000,
  /** 休眠（PM 12-31 裁定 (i)）：上鎖、有字的框「看不見」超過 releaseMs 後，記錄再保留到 dormantMs（從最後看到起算）。
   *  休眠期間不輸出遮罩，只用 IoU ≥ sameIoU（同位置同尺寸）重新對應，對上就當幀繼承上鎖；不用同尺寸對應，也不讓別的框繼承 */
  dormantMs: 30000,
  /** 「從空白一次增長」：框要連續這麼多幀沒字才算空白（一幀沒讀到字是 det 抖動，不是清空） */
  minEmptyFrames: 2,
  /** 游標的時間窗：原位變化前後幾幀內看到游標 */
  caretWindow: 2,
  /** 兩幀之間最多算多少分析時間（ms） */
  maxDtMs: 1000,
  maxRecords: 64,
} as const;

/** 一幀裡的一個輸入框和框裡的文字（只有幾何） */
export type LockObs = Rect & {
  /** 框裡 det 框（中心在框裡）的外接左右緣；沒字 = null */
  textL: number | null;
  textR: number | null;
  /** 框裡 det 框的數量 */
  nDet: number;
  /** 框裡 det 框高的最小值（沒字 = 0） */
  minH: number;
  /** 這一幀在框裡看到游標（E2） */
  caret: boolean;
};

type Rec = {
  x: number; y: number; w: number; h: number;
  /** 相對框左緣的文字左右緣（null = 沒字） */
  relL: number | null; relR: number | null;
  nDet: number;
  /** 時間窗內的增長次數、第一次增長的時間 */
  grows: number; growT0: number;
  locked: boolean;
  lastSeenT: number; lastSeenF: number;
  emptySinceT: number | null;
  /** 連續沒字的幀數 */
  emptyF: number;
  /** 最近一次原位變化、最近一次看到游標的幀序號 */
  changeF: number; caretF: number;
};

export type LockReason = 'grow2' | 'pasteFromEmpty' | 'caret' | 'caretNearChange' | 'inherit';

/** records：全部記錄（含休眠）；locked：使用中而且上鎖的；dormant：休眠的 */
export type LockStats = { records: number; locked: number; dormant: number; lockedNow: Partial<Record<LockReason, number>> };

const iou = (a: Rect, b: Rect): number => {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const i = ix * iy;
  return i / (a.w * a.h + b.w * b.h - i || 1);
};

/** 框裡的文字（det 框的中心在框裡）：外接左右緣、數量、最矮的高度 */
export function textIn(r: Rect, boxes: readonly TextBox[]): Pick<LockObs, 'textL' | 'textR' | 'nDet' | 'minH'> {
  let L = Infinity, Rr = -Infinity, n = 0, minH = Infinity;
  for (const b of boxes) {
    const cx = b.rect.x + b.rect.w / 2, cy = b.rect.y + b.rect.h / 2;
    if (cx < r.x || cx > r.x + r.w || cy < r.y || cy > r.y + r.h) continue;
    n++;
    L = Math.min(L, b.rect.x);
    Rr = Math.max(Rr, b.rect.x + b.rect.w);
    minH = Math.min(minH, b.rect.h);
  }
  return n ? { textL: L, textR: Rr, nDet: n, minH } : { textL: null, textR: null, nDet: 0, minH: 0 };
}

export class InputLocks {
  private recs: Rec[] = [];
  private clock = 0;
  private lastNow: number | null = null;
  private frame = 0;
  constructor(private readonly R: typeof LOCK_RULES = LOCK_RULES) {}

  /** 換頁凍結、分享結束：全部清空 */
  reset(): void {
    this.recs = [];
    this.lastNow = null;
  }

  /**
   * 一幀：對應記錄、更新證據，回傳和 obs 同順序的「是否上鎖」。在 scope 之前呼叫，所以剛打的第一個字當幀就遮。
   * now：這一幀的時間（ms，performance.now）；兩幀之間最多算 maxDtMs。
   */
  update(now: number, obs: readonly LockObs[]): { locked: boolean[]; stats: LockStats } {
    const R = this.R;
    this.clock += this.lastNow === null ? 0 : Math.max(0, Math.min(R.maxDtMs, now - this.lastNow));
    this.lastNow = now;
    this.frame += 1;
    const T = this.clock, F = this.frame;
    const lockedNow: Partial<Record<LockReason, number>> = {};
    const lock = (r: Rec, why: LockReason) => {
      if (!r.locked) lockedNow[why] = (lockedNow[why] ?? 0) + 1;
      r.locked = true;
    };

    // 1. 對應：先 IoU，再同尺寸（捲動）；同尺寸的候選不唯一 → 有一個上鎖就全部當上鎖（偏向遮）
    const used = new Set<Rec>();
    const match: (Rec | null)[] = obs.map(() => null);
    const inheritLock: boolean[] = obs.map(() => false);
    obs.forEach((o, i) => {
      let best: Rec | null = null, bi: number = R.sameIoU;
      for (const r of this.recs) {
        if (used.has(r)) continue;
        const v = iou(o, r);
        if (v >= bi) { best = r; bi = v; }
      }
      if (best) { match[i] = best; used.add(best); }
    });
    // 休眠的記錄：上一幀時已經超過 releaseMs 沒看到（只剩上鎖、有字的，見第 3 步）
    const dormant = (r: Rec) => T - r.lastSeenT >= R.releaseMs;
    obs.forEach((o, i) => {
      if (match[i]) return;
      const cands = this.recs.filter((r) => !used.has(r) && !dormant(r) && Math.abs(r.w - o.w) <= R.sizeTol && Math.abs(r.h - o.h) <= R.sizeTol);
      if (cands.length === 1) { match[i] = cands[0]!; used.add(cands[0]!); }
      else if (cands.some((r) => r.locked)) inheritLock[i] = true;
    });

    // 2. 更新證據
    const out = obs.map((o, i) => {
      const relL = o.textL === null ? null : o.textL - o.x, relR = o.textR === null ? null : o.textR - o.x;
      let r = match[i];
      if (!r) {
        r = { x: o.x, y: o.y, w: o.w, h: o.h, relL, relR, nDet: o.nDet, grows: 0, growT0: T, locked: false, lastSeenT: T, lastSeenF: F, emptySinceT: relR === null ? T : null, emptyF: relR === null ? 1 : 0, changeF: -Infinity, caretF: -Infinity };
        this.recs.push(r);
        if (inheritLock[i]) lock(r, 'inherit');
      } else {
        const thr = Math.max(R.minGrowPx, R.growH * o.minH);
        const wasEmpty = r.relR === null;
        const stableEmpty = r.emptyF >= R.minEmptyFrames;
        let changed = false;
        // 基準（r.relL、r.relR、r.nDet）只在有明顯變化時才更新 → 一幀只多一個字（小於門檻）也會累積成增長，det 抖動不會
        let rebase = false;
        if (relR !== null && wasEmpty) {
          changed = true;
          rebase = true;
          // E1：從空白一次增長（貼上）；空白要連續 minEmptyFrames 幀（一幀沒讀到字是 det 抖動）
          if (stableEmpty) lock(r, 'pasteFromEmpty');
        } else if (relR !== null && r.relR !== null && r.relL !== null && relL !== null) {
          const grew = Math.abs(relL - r.relL) <= R.leftTol && relR - r.relR >= thr;
          const other = !grew && (Math.abs(relR - r.relR) >= thr || Math.abs(relL - r.relL) > R.leftTol || o.nDet !== r.nDet);
          if (grew) {
            changed = true;
            rebase = true;
            if (r.grows === 0 || T - r.growT0 > R.growWindowMs) { r.grows = 1; r.growT0 = T; }
            else r.grows += 1;
            if (r.grows >= 2) lock(r, 'grow2');
          } else if (other) {
            changed = true;
            rebase = true;
            r.grows = 0; // 縮短、左緣移動、換字：不是逐步輸入
          }
        } else if (relR === null && !wasEmpty) {
          changed = true;
          rebase = true;
          r.grows = 0;
        }
        if (changed) r.changeF = F;
        if (rebase) { r.relL = relL; r.relR = relR; r.nDet = o.nDet; }
        r.x = o.x; r.y = o.y; r.w = o.w; r.h = o.h;
        r.lastSeenT = T; r.lastSeenF = F;
        if (relR === null) { r.emptySinceT ??= T; r.emptyF += 1; }
        else { r.emptySinceT = null; r.emptyF = 0; }
      }
      // E2：游標（單獨成立）；原位變化前後 caretWindow 幀內看到游標也算（只是 E2 的時間窗放寬）
      // 游標在空白的框裡（沒有字、也沒有提示字）不單獨成立，但記下幀序號給時間窗用
      if (o.caret) {
        r.caretF = F;
        if (o.textR !== null) lock(r, 'caret');
      }
      // 時間窗只在當幀有變化或當幀看到游標時檢查（不然解除之後，舊的變化和游標會讓它立刻再上鎖）
      if ((r.changeF === F || r.caretF === F) && Math.abs(r.changeF - r.caretF) <= R.caretWindow) lock(r, 'caretNearChange');
      return r;
    });

    // 3. 解除：框裡沒字 releaseMs（框還在）→ 真正解除，不休眠；
    //    沒被偵測到 releaseMs → 上鎖而且有字的進入休眠，保留到 dormantMs；其餘丟掉
    for (const r of this.recs) {
      if (r.locked && r.emptySinceT !== null && T - r.emptySinceT >= R.releaseMs) { r.locked = false; r.grows = 0; }
    }
    this.recs = this.recs.filter(
      (r) => r.lastSeenF === F || T - r.lastSeenT < R.releaseMs || (r.locked && r.emptySinceT === null && T - r.lastSeenT < R.dormantMs),
    );
    // 最多 maxRecords 筆：先丟休眠的（最舊的先），再丟使用中沒上鎖的，使用中的鎖最後
    if (this.recs.length > R.maxRecords) {
      const rank = (r: Rec) => (T - r.lastSeenT >= R.releaseMs ? 2 : r.locked ? 0 : 1);
      this.recs = this.recs.sort((a, b) => rank(a) - rank(b) || b.lastSeenT - a.lastSeenT).slice(0, R.maxRecords);
    }
    const isDormant = (r: Rec) => T - r.lastSeenT >= R.releaseMs;
    return { locked: out.map((r) => r.locked), stats: { records: this.recs.length, locked: this.recs.filter((r) => r.locked && !isDormant(r)).length, dormant: this.recs.filter(isDormant).length, lockedNow } };
  }
}

/**
 * 交給核心的 inputRects（applyScopeV1 opts）：
 * - v181 第一輪的框全部交：上鎖的寫 add: true，其餘省略 add（照全域模式 recall；exactOptionalPropertyTypes 不能寫 add: undefined）；
 * - 墨跡那一輪的 inkOnly 框只有上鎖才交（add: true）；沒上鎖的不交 → 全部不上鎖時和 v1.8.1 recall 位元相同。
 * 只傳幾何，不傳 kind。
 */
export function scopeInputRects(v181: readonly Rect[], ink: readonly Rect[], lockedV181: readonly boolean[], lockedInk: readonly boolean[]): ScopeInputRect[] {
  const geo = (r: Rect) => ({ x: r.x, y: r.y, w: r.w, h: r.h });
  return [
    ...v181.map((r, i) => (lockedV181[i] ? { ...geo(r), add: true } : geo(r))),
    ...ink.flatMap((r, i) => (lockedInk[i] ? [{ ...geo(r), add: true }] : [])),
  ];
}

export const CARET_RULES = {
  /** 游標離文字右緣（det 框右緣）的距離上限，單位 det 框高（和 input-rects 的 caretReachH 相同） */
  reachH: 0.5,
  /** 游標最寬幾 px（反鋸齒可能佔 2 欄） */
  maxW: 2,
  /** 游標要比框裡文字的墨跡高至少這麼多倍（文字的直筆畫不會超過墨跡高；最後一個字的豎畫不算游標） */
  minOverInk: 1.15,
  /** 游標至少這麼長，單位 det 框高 */
  minH: 0.5,
  /** 和底色的亮度差 */
  contrast: 48,
} as const;

/**
 * E2 游標：框裡文字右緣附近一條細直線，比文字的墨跡高，而且碰不到框的上下邊（真的邊框會接上）。
 * 寧可嚴：淡色、很細、和文字一樣高的游標偵測不到（只是少一個證據，偏向不上鎖）。只讀亮度，不存。
 */
export function caretIn(luma: Uint8Array, W: number, H: number, r: Rect, textL: number, textR: number, detH: number, C: typeof CARET_RULES = CARET_RULES): boolean {
  const x0 = Math.max(0, Math.round(r.x)), x1 = Math.min(W - 1, Math.round(r.x + r.w) - 1);
  const y0 = Math.max(0, Math.round(r.y)), y1 = Math.min(H - 1, Math.round(r.y + r.h) - 1);
  if (x1 - x0 < 8 || y1 - y0 < 8) return false;
  // 底色：框內上下緣往內 3 列的眾數
  const hist = new Uint32Array(256);
  for (const y of [y0 + 3, y1 - 3]) for (let x = x0 + 3; x <= x1 - 3; x++) hist[luma[y * W + x]!]! += 1;
  let bg = 0;
  for (let v = 1; v < 256; v++) if (hist[v]! > hist[bg]!) bg = v;
  const dark = (x: number, y: number) => Math.abs(luma[y * W + x]! - bg) >= C.contrast;
  const top = y0 + 2, bot = y1 - 2; // 框線內側（框線本身和緊貼的一列不看）
  const reach = Math.ceil(C.reachH * detH);
  const lo = Math.max(x0 + 2, Math.round(textR) - reach), hi = Math.min(x1 - 2, Math.round(textR) + reach);
  for (let x = lo; x <= hi; x++) {
    // 這一欄連續的深色段
    let best = 0, bTop = -1, bBot = -1, run = 0;
    for (let y = top; y <= bot; y++) {
      if (dark(x, y)) {
        run++;
        if (run > best) { best = run; bBot = y; bTop = y - run + 1; }
      } else run = 0;
    }
    if (best < C.minH * detH) continue;
    // 碰不到框的上下邊：段的兩端再往外一列不是深色、而且離框線內側至少 1 列
    if (bTop <= top || bBot >= bot) continue;
    // 細：左右 C.maxW 欄之外是底色（在這一段的高度內）
    const clear = (xx: number) => {
      if (xx < x0 || xx > x1) return true;
      let n = 0;
      for (let y = bTop; y <= bBot; y++) if (dark(xx, y)) n++;
      return n <= 0.2 * best;
    };
    // x 是這條線的第一欄（由左往右掃）：左邊一欄、右邊 maxW 欄之外都要是底色
    if (!clear(x - 1) || !clear(x + C.maxW)) continue;
    // 文字的墨跡高：這條線左邊 2 欄以外、文字範圍內有深色的列
    let inkTop = Infinity, inkBot = -Infinity;
    for (let y = top; y <= bot; y++) {
      for (let xx = Math.max(x0 + 2, Math.round(textL)); xx <= x - 2; xx++) {
        if (dark(xx, y)) { inkTop = Math.min(inkTop, y); inkBot = Math.max(inkBot, y); break; }
      }
    }
    const inkH = inkBot >= inkTop ? inkBot - inkTop + 1 : 0;
    // 左邊沒有文字墨跡（線就是第一個字，例如 l、1、|）不算
    if (inkH > 0 && best >= C.minOverInk * inkH) return true;
  }
  return false;
}
