/** 128-bit 房間 ID（32 個小寫十六進位字元），由受測者端產生。 */
export const ROOM_ID_RE = /^[0-9a-f]{32}$/;

type Rand = (a: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer>;

export function newRoomId(rand: Rand = (a) => crypto.getRandomValues(a)): string {
  const bytes = rand(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** 管理者連結。房間 ID 放在 #fragment，不會送到 Pages 伺服器。 */
export function viewerLink(origin: string, roomId: string): string {
  return `${origin}/view.html#room=${roomId}`;
}

export function parseRoomFromHash(hash: string): string | null {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const room = params.get('room');
  return room && ROOM_ID_RE.test(room) ? room : null;
}
