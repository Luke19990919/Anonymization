/**
 * 語意模型與規則的版本綁定（ADR-014 §15、ADR-013 補充 E、semantic-model-evaluation §M.10 第 4 項）。
 *
 * 模型的輸入包含規則判定（rule）與理由代碼（reason id），所以模型只對「訓練時的那一版規則」有效
 * （§L.10d、§M.6）。這裡驗證下列各項，任何一項不成立就不得使用模型，呼叫端改走 fail-closed（ADR-015）：
 *   1. manifest 的規則指紋和這份程式碼內建的 RULES_FINGERPRINT 相同（policy/ 任何非測試 .ts 改了都會不同）；
 *   2. 規則可能輸出的每一個理由代碼，都要「明確」對應：不是在 reasonVocab 裡有自己的 id，
 *      就是列在 untrainedReasons 裡（訓練資料中沒出現過，訓練和執行期都對應到 <unk>；PM 2026-12-16 裁定）。
 *      兩邊都沒有就拒絕，避免某個理由默默落到 <unk>；
 *   3. 特徵版本（features）和呼叫端實作的一致（例如 fr=glyph-v1：fontPx 是字級，網頁端以 det 框高 ÷ k 估算）；
 *   4. 模型檔、斷詞器 vocab 檔的大小與 sha256 和 manifest 相同。
 * 本輪不允許「規則改了、只驗證對應關係、不重新訓練」（PM 2026-12-16 裁定）。
 *
 * manifest 格式和前端共同定案（2026-12-16）：模型資料夾不進 repo，由 ANON_SEMANTIC_MODEL_DIR 指定；
 * repo 只放 apps/web/semantic-model.lock.json。
 *
 * 不依賴 DOM 或 Node：sha256 用 globalThis.crypto.subtle（瀏覽器、Worker、Node ≥ 20 都有）。
 */
import { KEEP_REASONS, REASON_CODES } from '../policy/reasons.js';
import { RULES_FINGERPRINT } from './rulesFingerprint.generated.js';

export const MANIFEST_FORMAT = 1;
/** 模型每頁的框數上限（ADR-013 補充 D、§L.10c）。manifest 不得宣告更大的值。 */
export const MODEL_MAX_BOXES_LIMIT = 768;

export const PAD_TOKEN = '<pad>';
export const UNK_TOKEN = '<unk>';

export interface ManifestFile {
  readonly file: string;
  readonly sha256: string;
  readonly bytes: number;
}

export interface ModelManifest {
  readonly format: typeof MANIFEST_FORMAT;
  readonly model: ManifestFile & { readonly dtype: 'fp16' };
  readonly tokenizer: ManifestFile & {
    readonly doLowerCase: boolean;
    readonly tokenizeChineseChars: boolean;
    readonly stripAccents: boolean;
    readonly maxLen: number;
  };
  readonly rules: {
    readonly algorithm: typeof RULES_FINGERPRINT.algorithm;
    readonly digest: string;
    readonly reasonsSha256: string;
    /** 人看的版本標記（例如 "v8"），選填，不參與比對。 */
    readonly version?: string;
  };
  /** 理由代碼 → embedding id。必須有 <pad> = 0、<unk> = 1（train_page.py 的慣例）。 */
  readonly reasonVocab: Readonly<Record<string, number>>;
  /**
   * 訓練資料裡沒出現過的理由代碼，明確對應到 <unk>（訓練時以小機率把理由換成 <unk>，讓 <unk> 有訓練到）。
   * 必填（可以是空陣列）；不得和 reasonVocab 重複，也不得含 <pad>、<unk>。
   */
  readonly untrainedReasons: readonly string[];
  /** 判遮門檻，0 < threshold < 1。 */
  readonly threshold: number;
  /** 1 ≤ maxBoxes ≤ MODEL_MAX_BOXES_LIMIT。 */
  readonly maxBoxes: number;
  /** 特徵版本，例如 'fr=glyph-v1'（fontPx 是字級；網頁端用 det 框高 ÷ k 估算，PM 2026-12-16 裁定 (a)）。 */
  readonly features: string;
  /**
   * 會影響 explain() 輸入、但在規則指紋範圍外的前端前處理（PM 2026-12-16）。
   * - fontPxScale：網頁端 fontPx = det 框高 ÷ fontPxScale（apps/web segments.ts 的 WEB_FONT_K）。必填，數值必須完全相同。
   *   模型本身是用產生器的字級訓練的；綁定的意思是「這個模型加規則是在這個 k 下驗收的」，k 改了就要重新驗收。
   * - digest：前端的 PREPROCESS_FINGERPRINT（det 後處理參數、OCR 模型 sha256、長框切段、框的順序、分析解析度與 dpiScale）。
   *   今晚先選填、兩邊都有才比對；開旗標之前（QA 對模型建置的正式 E2E）改成必填，見 PREPROCESS_DIGEST_REQUIRED。
   */
  readonly preprocess: { readonly fontPxScale: number; readonly digest?: string };
  /** 選填的追溯資訊（checkpoint 名稱、匯出時間等），不參與比對。 */
  readonly training?: Readonly<Record<string, string>>;
}

/**
 * preprocess.digest 是否必填（manifest 和呼叫端兩邊都要有，而且相同）。
 * PM 2026-12-16：開旗標之前（QA 對模型建置的正式 E2E）一定要改成 true，ADR-013 補充 E 記載這一條。
 */
export const PREPROCESS_DIGEST_REQUIRED = false;

export type BindingErrorCode =
  | 'MANIFEST_INVALID'
  | 'RULES_FINGERPRINT_MISMATCH'
  | 'REASONS_SHA256_MISMATCH'
  | 'REASON_VOCAB_INVALID'
  | 'REASON_VOCAB_INCOMPLETE'
  | 'FEATURES_MISMATCH'
  | 'PREPROCESS_MISMATCH'
  | 'MODEL_SIZE_MISMATCH'
  | 'MODEL_SHA256_MISMATCH'
  | 'TOKENIZER_SIZE_MISMATCH'
  | 'TOKENIZER_SHA256_MISMATCH'
  | 'CRYPTO_UNAVAILABLE';

export interface ModelBinding {
  readonly manifest: ModelManifest;
  /** 理由代碼 → id（untrainedReasons 明確對應到 <unk> 的 id）。查不到的代碼一律視為錯誤（見 encodeReasonIds）。 */
  readonly reasonIds: ReadonlyMap<string, number>;
}

export type BindingResult =
  | { readonly ok: true; readonly binding: ModelBinding }
  | { readonly ok: false; readonly code: BindingErrorCode; readonly detail: string };

/**
 * reasonVocab 必須涵蓋的理由代碼：REASON_CODES 和 KEEP_REASONS 的全部值（排序過）。
 *
 * 用靜態的全集，而不是「訓練資料裡出現過的」：Decision.reason 的型別是 string，explain() 會輸出哪些代碼
 * 無法靜態列舉，而且有些代碼在訓練來源裡從沒出現（第八輪掃描：CARD_FORMAT、FORM_KNOWN_INPUT_FIELD、
 * NOTIF_REGION_TEXT、NON_SENSITIVE_NUMBER_LABEL）。所以訓練端必須先用這份清單建好 vocab，再開始訓練。
 * explain() 對每一框都有 decision（兜底是 KEEP_REASONS.NO_RULE），所以不含 dump_pages 的 'NONE'；
 * 若呼叫端真的遇到沒有 decision 的框，encodeReasonIds 會回錯誤，該幀走 fail-closed。
 */
export function requiredReasonCodes(): readonly string[] {
  return [...new Set<string>([...Object.values(REASON_CODES), ...Object.values(KEEP_REASONS)])].sort();
}

const HEX64 = /^[0-9a-f]{64}$/;
const fail = (code: BindingErrorCode, detail: string): BindingResult => ({ ok: false, code, detail });
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const posInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;

function fileErr(f: unknown, name: string): string | undefined {
  if (!isObj(f)) return `${name} missing`;
  if (typeof f.file !== 'string' || f.file === '' || f.file.includes('/') || f.file.includes('\\') || f.file.startsWith('.'))
    return `${name}.file must be a plain file name`;
  if (typeof f.sha256 !== 'string' || !HEX64.test(f.sha256)) return `${name}.sha256 must be 64 lowercase hex`;
  if (!posInt(f.bytes)) return `${name}.bytes must be a positive integer`;
  return undefined;
}

/** 結構檢查。不認得的欄位不拒絕（之後加欄位時，舊程式仍能驗證必要欄位）。 */
export function parseManifest(raw: unknown): { ok: true; manifest: ModelManifest } | { ok: false; detail: string } {
  const bad = (detail: string) => ({ ok: false as const, detail });
  if (!isObj(raw)) return bad('manifest is not an object');
  if (raw.format !== MANIFEST_FORMAT) return bad(`format must be ${MANIFEST_FORMAT}`);
  const me = fileErr(raw.model, 'model');
  if (me) return bad(me);
  if ((raw.model as Record<string, unknown>).dtype !== 'fp16') return bad('model.dtype must be fp16 (ADR-013 補充 C-1)');
  const te = fileErr(raw.tokenizer, 'tokenizer');
  if (te) return bad(te);
  const t = raw.tokenizer as Record<string, unknown>;
  for (const k of ['doLowerCase', 'tokenizeChineseChars', 'stripAccents'] as const)
    if (typeof t[k] !== 'boolean') return bad(`tokenizer.${k} must be boolean`);
  if (!posInt(t.maxLen)) return bad('tokenizer.maxLen must be a positive integer');
  const r = raw.rules;
  if (!isObj(r)) return bad('rules missing');
  if (r.algorithm !== RULES_FINGERPRINT.algorithm) return bad(`rules.algorithm must be ${RULES_FINGERPRINT.algorithm}`);
  if (typeof r.digest !== 'string' || !HEX64.test(r.digest)) return bad('rules.digest must be 64 lowercase hex');
  if (typeof r.reasonsSha256 !== 'string' || !HEX64.test(r.reasonsSha256)) return bad('rules.reasonsSha256 must be 64 lowercase hex');
  if (r.version !== undefined && typeof r.version !== 'string') return bad('rules.version must be a string');
  if (!isObj(raw.reasonVocab)) return bad('reasonVocab missing');
  if (!Array.isArray(raw.untrainedReasons) || !raw.untrainedReasons.every((v) => typeof v === 'string' && v !== ''))
    return bad('untrainedReasons must be an array of reason codes');
  const th = raw.threshold;
  if (typeof th !== 'number' || !Number.isFinite(th) || th <= 0 || th >= 1) return bad('threshold must be in (0, 1)');
  if (!posInt(raw.maxBoxes) || raw.maxBoxes > MODEL_MAX_BOXES_LIMIT) return bad(`maxBoxes must be 1..${MODEL_MAX_BOXES_LIMIT}`);
  if (typeof raw.features !== 'string' || raw.features === '') return bad('features missing');
  const pp = raw.preprocess;
  if (!isObj(pp)) return bad('preprocess missing');
  if (typeof pp.fontPxScale !== 'number' || !Number.isFinite(pp.fontPxScale) || pp.fontPxScale <= 0) return bad('preprocess.fontPxScale must be a positive number');
  if (pp.digest !== undefined && (typeof pp.digest !== 'string' || !HEX64.test(pp.digest))) return bad('preprocess.digest must be 64 lowercase hex');
  if (raw.training !== undefined && (!isObj(raw.training) || !Object.values(raw.training).every((v) => typeof v === 'string')))
    return bad('training must map strings to strings');
  return { ok: true, manifest: raw as unknown as ModelManifest };
}

/** reasonVocab 的形狀：id 是不重複的非負整數，<pad> = 0、<unk> = 1。 */
function vocabErr(vocab: Readonly<Record<string, unknown>>): string | undefined {
  const seen = new Map<number, string>();
  for (const [k, v] of Object.entries(vocab)) {
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) return `id for ${k} is not a non-negative integer`;
    const prev = seen.get(v);
    if (prev !== undefined) return `id ${v} used by both ${prev} and ${k}`;
    seen.set(v, k);
  }
  if (vocab[PAD_TOKEN] !== 0) return `${PAD_TOKEN} must be 0`;
  if (vocab[UNK_TOKEN] !== 1) return `${UNK_TOKEN} must be 1`;
  return undefined;
}

interface SubtleLike {
  digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer>;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string | undefined> {
  const subtle = (globalThis as { crypto?: { subtle?: SubtleLike } }).crypto?.subtle;
  if (!subtle) return undefined;
  const d = new Uint8Array(await subtle.digest('SHA-256', bytes));
  let s = '';
  for (const b of d) s += b.toString(16).padStart(2, '0');
  return s;
}

export interface VerifyOptions {
  /** 呼叫端特徵實作的版本（例如 'fr=glyph-v1'），必須和 manifest.features 完全相同。 */
  readonly features: string;
  /** 呼叫端的前處理（和 manifest.preprocess 比對）。digest 是前端的 PREPROCESS_FINGERPRINT，還沒做好時省略。 */
  readonly preprocess: { readonly fontPxScale: number; readonly digest?: string };
  /** 只給測試用：替換 PREPROCESS_DIGEST_REQUIRED。 */
  readonly requirePreprocessDigest?: boolean;
  /** 只給測試用：替換內建指紋。正式路徑不得傳入。 */
  readonly expectedRules?: { readonly digest: string; readonly reasonsSha256: string };
  /** 只給測試用：替換必須涵蓋的理由代碼。 */
  readonly requiredReasons?: readonly string[];
}

export interface ModelFiles {
  readonly model: Uint8Array | ArrayBuffer;
  readonly tokenizer: Uint8Array | ArrayBuffer;
}

const asBytes = (b: Uint8Array | ArrayBuffer): Uint8Array => (b instanceof Uint8Array ? b : new Uint8Array(b));

/**
 * 驗證模型檔、斷詞器和 manifest 屬於這一版規則與特徵實作。
 * 順序：結構 → 規則指紋 → reasons.ts → vocab → 特徵 → 前處理 → 大小 → sha256（便宜的先做；sha256 要讀完整個模型檔）。
 */
export async function verifyModelBinding(rawManifest: unknown, files: ModelFiles, opts: VerifyOptions): Promise<BindingResult> {
  const parsed = parseManifest(rawManifest);
  if (!parsed.ok) return fail('MANIFEST_INVALID', parsed.detail);
  const m = parsed.manifest;

  const rules = opts.expectedRules ?? RULES_FINGERPRINT;
  if (m.rules.digest !== rules.digest) return fail('RULES_FINGERPRINT_MISMATCH', `manifest ${m.rules.digest} != code ${rules.digest}`);
  // 指紋已涵蓋 reasons.ts；這一項是多一層、錯誤訊息比較好懂。
  if (m.rules.reasonsSha256 !== rules.reasonsSha256)
    return fail('REASONS_SHA256_MISMATCH', `manifest ${m.rules.reasonsSha256} != code ${rules.reasonsSha256}`);

  const ve = vocabErr(m.reasonVocab);
  if (ve !== undefined) return fail('REASON_VOCAB_INVALID', ve);
  const untrained = new Set(m.untrainedReasons);
  if (untrained.size !== m.untrainedReasons.length) return fail('REASON_VOCAB_INVALID', 'untrainedReasons has duplicates');
  for (const u of untrained) {
    if (u === PAD_TOKEN || u === UNK_TOKEN) return fail('REASON_VOCAB_INVALID', `untrainedReasons must not contain ${u}`);
    if (Object.hasOwn(m.reasonVocab, u)) return fail('REASON_VOCAB_INVALID', `${u} is both in reasonVocab and untrainedReasons`);
  }
  const required = opts.requiredReasons ?? requiredReasonCodes();
  const missing = required.filter((c) => !Object.hasOwn(m.reasonVocab, c) && !untrained.has(c));
  if (missing.length > 0) return fail('REASON_VOCAB_INCOMPLETE', `missing: ${missing.join(', ')}`);
  // untrainedReasons 只能列「這一版規則的理由」：列了不存在的代碼，代表 manifest 和程式碼不是同一版。
  const req = new Set(required);
  const stray = [...untrained].filter((u) => !req.has(u));
  if (stray.length > 0) return fail('REASON_VOCAB_INVALID', `untrainedReasons not in this rules version: ${stray.join(', ')}`);

  if (m.features !== opts.features) return fail('FEATURES_MISMATCH', `manifest ${m.features} != runtime ${opts.features}`);
  if (m.preprocess.fontPxScale !== opts.preprocess.fontPxScale)
    return fail('PREPROCESS_MISMATCH', `fontPxScale: manifest ${m.preprocess.fontPxScale} != runtime ${opts.preprocess.fontPxScale}`);
  const mpd = m.preprocess.digest;
  const rpd = opts.preprocess.digest;
  if (opts.requirePreprocessDigest ?? PREPROCESS_DIGEST_REQUIRED) {
    if (mpd === undefined || rpd === undefined) return fail('PREPROCESS_MISMATCH', `preprocess.digest is required (manifest ${mpd ?? 'missing'}, runtime ${rpd ?? 'missing'})`);
  }
  if (mpd !== undefined && rpd !== undefined && mpd !== rpd) return fail('PREPROCESS_MISMATCH', `digest: manifest ${mpd} != runtime ${rpd}`);

  const model = asBytes(files.model);
  const tok = asBytes(files.tokenizer);
  if (model.byteLength !== m.model.bytes) return fail('MODEL_SIZE_MISMATCH', `file ${model.byteLength} B != manifest ${m.model.bytes} B`);
  if (tok.byteLength !== m.tokenizer.bytes)
    return fail('TOKENIZER_SIZE_MISMATCH', `file ${tok.byteLength} B != manifest ${m.tokenizer.bytes} B`);
  const md = await sha256Hex(model);
  if (md === undefined) return fail('CRYPTO_UNAVAILABLE', 'globalThis.crypto.subtle is not available');
  if (md !== m.model.sha256) return fail('MODEL_SHA256_MISMATCH', `file ${md} != manifest ${m.model.sha256}`);
  const td = await sha256Hex(tok);
  if (td !== m.tokenizer.sha256) return fail('TOKENIZER_SHA256_MISMATCH', `file ${td ?? '?'} != manifest ${m.tokenizer.sha256}`);

  const reasonIds = new Map<string, number>(Object.entries(m.reasonVocab));
  for (const u of untrained) reasonIds.set(u, m.reasonVocab[UNK_TOKEN]!);
  return { ok: true, binding: { manifest: m, reasonIds } };
}

/**
 * 把每個框的理由代碼轉成模型的 reason id。untrainedReasons 裡的代碼明確對應到 <unk>；
 * 兩邊都沒有的代碼就回傳錯誤，**不**默默退回 <unk>：那代表規則輸出了 manifest 不認得的理由，
 * 呼叫端必須當作該幀模型失敗處理（fail-closed）。字面上的 '<pad>'、'<unk>' 也一律拒絕。
 */
export function encodeReasonIds(
  binding: ModelBinding,
  reasons: readonly string[],
): { ok: true; ids: Int32Array } | { ok: false; code: 'REASON_NOT_IN_VOCAB'; reason: string } {
  const ids = new Int32Array(reasons.length);
  for (let i = 0; i < reasons.length; i++) {
    const r = reasons[i]!;
    const id = r === PAD_TOKEN || r === UNK_TOKEN ? undefined : binding.reasonIds.get(r);
    if (id === undefined) return { ok: false, code: 'REASON_NOT_IN_VOCAB', reason: r };
    ids[i] = id;
  }
  return { ok: true, ids };
}
