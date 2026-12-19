/**
 * 顯示卡診斷（PM 12-19，下一版；設計 gpu-diag-design §3）。
 *
 * S2 速度不夠時（perf.busy、perf.fail.slow），第 4 項下面加一行小字：這次用的顯示卡和每張約幾秒（sender.selfcheck.perf.gpu），
 * 讓受測者在主持人問起時唸出來。**只顯示在受測者自己的畫面**：不進 signaling、心跳、遙測、探針，也不寫 console
 * （test/gpu-info.test.ts 守住）。
 *
 * 來源是 ORT 實際在用的 GPUDevice（OCR session 建立並暖機之後，env.webgpu.device）的 adapterInfo，
 * 只取 vendor、architecture（瀏覽器回傳的短字串，例如 nvidia／ampere、intel／gen-12lp），不取 description、device。
 * vendor 是空的或拿不到 → null（整行不顯示）；只有 architecture 是空的 → 只顯示 vendor（設計師 12-19 確認）。
 */
export type GpuInfo = { vendor: string; architecture: string };

/** 每個欄位最多幾個字元（過濾之後）。 */
export const GPU_FIELD_MAX = 32;
/** 等 GPUDevice 的上限（ms）：拿不到就當作沒有，不能讓 S2 卡住。 */
export const GPU_INFO_WAIT_MS = 500;

/** 只保留 [a-z0-9 _-]，連續空白收成一個，最多 GPU_FIELD_MAX 字元。 */
function clean(v: unknown): string {
  if (typeof v !== 'string') return '';
  return v
    .toLowerCase()
    .replace(/[^a-z0-9 _-]/g, '')
    .replace(/ +/g, ' ')
    .trim()
    .slice(0, GPU_FIELD_MAX)
    .trim();
}

/** adapterInfo（或任何物件）→ GpuInfo；vendor 過濾後是空的 → null。 */
export function sanitizeGpuInfo(info: unknown): GpuInfo | null {
  if (!info || typeof info !== 'object') return null;
  const o = info as { vendor?: unknown; architecture?: unknown };
  const vendor = clean(o.vendor);
  if (!vendor) return null;
  return { vendor, architecture: clean(o.architecture) };
}

/** 畫面上的 {gpu}：vendor 和 architecture 中間一個空格；architecture 是空的就只有 vendor。 */
export function gpuLabel(g: GpuInfo): string {
  return g.architecture ? `${g.vendor} ${g.architecture}` : g.vendor;
}

/**
 * worker 內：讀 GPUDevice 的 adapterInfo。device 用函式傳進來（讀 env 本身也可能丟例外）。
 * 任何失敗、或 GPU_INFO_WAIT_MS 內拿不到，都回傳 null。
 */
export async function readGpuInfo(device: () => unknown, waitMs = GPU_INFO_WAIT_MS): Promise<GpuInfo | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), waitMs);
    });
    const d = (await Promise.race([Promise.resolve().then(device), timeout])) as { adapterInfo?: unknown } | null | undefined;
    return sanitizeGpuInfo(d?.adapterInfo);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
