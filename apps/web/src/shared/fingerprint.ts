/**
 * 遮蔽程式指紋（host-session-contract v2 §2.7，C4）。
 * 只是部署一致性的 UX 關卡，不是安全邊界：受測者端永遠用自己載入的規則和模型遮蔽，S2 的 verifyModelBinding 照常執行。
 */
export type FingerprintInput = {
  /** RULES_FINGERPRINT.digest（64 hex） */
  rulesDigest: string;
  /** 鎖檔的模型 sha256；旗標關閉時 null → "none" */
  modelSha256: string | null;
  /** 模型門檻；旗標關閉時 null → "none"。固定 6 位小數 */
  threshold: number | null;
  uncertainPolicy: string;
  /** Vite 建置 id（define 注入） */
  buildId: string;
};

/** 用 JSON 陣列避免串接的歧義；各欄位都是固定格式的字串。 */
export function fingerprintPayload(i: FingerprintInput): string {
  if (!/^[0-9a-f]{64}$/.test(i.rulesDigest)) throw new Error('bad_rules_digest');
  if (i.modelSha256 !== null && !/^[0-9a-f]{64}$/.test(i.modelSha256)) throw new Error('bad_model_sha256');
  if (i.threshold !== null && !Number.isFinite(i.threshold)) throw new Error('bad_threshold');
  return JSON.stringify(['anon-fp-v1', i.rulesDigest, i.modelSha256 ?? 'none', i.threshold === null ? 'none' : i.threshold.toFixed(6), i.uncertainPolicy, i.buildId]);
}

export async function computeFingerprint(i: FingerprintInput): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(fingerprintPayload(i)));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}
