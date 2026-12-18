/**
 * 受測者的 resumeSecret（host-session-contract v2 §2.5）：S2 產生 128-bit 的值，只存在分頁記憶體；
 * join 只帶 resumeHash = sha256(secret)。最短路徑不做自動重連（PM 12-17），但照契約帶 resumeHash，以後可以加。
 * 分頁重新整理或關閉後就沒了，這時視同斷線。
 */
type Rand = (a: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer>;
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

export function newResumeSecret(rand: Rand = (a) => crypto.getRandomValues(a)): string {
  return hex(rand(new Uint8Array(16)));
}

export async function resumeHash(secret: string): Promise<string> {
  if (!/^[0-9a-f]{32}$/.test(secret)) throw new Error('bad_resume_secret');
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))));
}
