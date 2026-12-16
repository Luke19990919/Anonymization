export const FEATURES_ID: string;
export const MAX_BOXES_LIMIT: number;
export const LICENSE_FILES: string[];
export type LockEntry = { sha256: string; bytes: number };
export type SemanticLock = { manifest: LockEntry; model: LockEntry; tokenizer: LockEntry; rules: { digest: string; reasonsSha256: string } };
export function verifyModelDir(
  dir: string,
  lock: SemanticLock,
  rules?: { algorithm: string; digest: string; reasonsSha256: string },
  opts?: { unbound?: boolean },
): { ok: boolean; errors: string[]; files: string[] };
