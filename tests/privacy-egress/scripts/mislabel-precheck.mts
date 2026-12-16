/**
 * mislabel 頁的 box 層級預檢（QA，2026-12-15）。在跑嚴格 E2E 之前，用和 strict-e2e.mjs 同一份版面
 * （e2e/mislabel-layout.mjs，第 0、1、2 頁）直接餵 classify：紅色的值在每一種 OCR 變體下都必須被判成要遮。
 *
 * 變體來自實跑觀察：rec 會吃掉 token 間的窄空白（8471.30.00tsai,jh）、把英文黏到中文（huang,mh交換器），
 * 也會把帳號裡的點讀成逗號（tsai,jh）。框寬是近似值；預檢通過不代表 E2E 通過，判定以 E2E 為準。
 *
 * 用法（repo 根目錄）：
 *   pnpm --filter privacy-egress mislabel-precheck
 *   CORE=/abs/path/to/privacy-core/src/index.ts pnpm --filter privacy-egress mislabel-precheck   # 比對別的版本
 * 結束碼：任何變體有紅色值沒遮 → 1。
 */
import { fileURLToPath } from 'node:url';
import { mislabelItems } from '../e2e/mislabel-layout.mjs';

type Box = { id: string; text: string; rect: { x: number; y: number; w: number; h: number }; confidence: number; fontPx: number; red: boolean };

const corePath = process.env.CORE ?? fileURLToPath(new URL('../../../packages/privacy-core/src/index.ts', import.meta.url));
const core = (await import(corePath)) as { classify: (boxes: unknown[], ctx: { frameWidth: number; frameHeight: number }) => Array<{ boxId: string }> };

// 16px sans-serif 的近似字寬
const measure = (s: string) => [...s].reduce((a, ch) => a + (/[　-鿿＀-￯]/.test(ch) ? 16 : ch === ' ' ? 4.5 : 9), 0);
// 框高和 fontPx 要和網頁送進 classify 的一樣（PM 2026-12-16）：網頁的 det 框經過 unclip 外擴，16px 字的實測框高是 19–29 px
// （第六輪實跑 OCR 幀，中位數 24）。網頁 v7 的 segments.ts 是 fontPx = det 框高；v8 改成 fontPx = det 框高 ÷ k。
// 所以預檢用三種框高各跑一次，fontPx = 框高 ÷ WEB_FONT_K（預設 1 ＝ v7 網頁；v8 定案後設成前端給的 k）。
const DET_H = [20, 24, 28];
const WEB_FONT_K = Number(process.env.WEB_FONT_K ?? 1);
const pageBoxes = (page: number, h: number): Box[] => (mislabelItems(measure, page) as Array<{ x: number; y: number; segs: Array<[string, boolean]> }>).map((it, i) => {
  const text = it.segs.map((s) => s[0]).join('');
  return { id: String(i), text, rect: { x: it.x - 2, y: it.y - (h - 16) / 2, w: measure(text) + 4, h }, confidence: 0.95, fontPx: h / WEB_FONT_K, red: it.segs.some((s) => s[1]) };
});

const CJK = '[\\u3000-\\u9fff\\uff00-\\uffef]';
const VARIANTS: Record<string, (s: string) => string> = {
  orig: (s) => s,
  digitAlphaGlue: (s) => s.replace(/(\d) (?=[A-Za-z])/g, '$1').replace(/([A-Za-z]) (?=\d)/g, '$1'),
  cjkGlue: (s) => s.replace(new RegExp(`([\\x21-\\x7e]) (?=${CJK})`, 'g'), '$1').replace(new RegExp(`(${CJK}) (?=[\\x21-\\x7e])`, 'g'), '$1'),
  allGlue: (s) => s.replace(/ /g, ''),
  dotComma: (s) => s.replace(/([a-z])\.([a-z])/g, '$1,$2'),
};

let missTotal = 0;
for (const page of [0, 1, 2, 3, 4]) for (const h of DET_H) {
  const boxes = pageBoxes(page, h);
  const redCount = boxes.filter((b) => b.red).length;
  for (const [name, f] of Object.entries(VARIANTS)) {
    const bx = boxes.map((b) => ({ ...b, text: f(b.text) }));
    const masked = new Set(core.classify(bx, { frameWidth: 1920, frameHeight: 1080 }).map((c) => c.boxId));
    const miss = bx.filter((b) => b.red && !masked.has(b.id));
    missTotal += miss.length;
    console.log(`page ${page} h${h} ${name.padEnd(15)} red ${redCount}  unmasked ${miss.length}${miss.length ? '  ' + miss.map((b) => JSON.stringify(b.text)).join(' ') : ''}`);
  }
}
console.log(`mislabel-precheck: ${missTotal === 0 ? 'OK' : `FAIL (${missTotal} unmasked red box-variants)`} — det h ${DET_H.join('/')}, fontPx = h / ${WEB_FONT_K} — core ${corePath}`);
process.exit(missTotal === 0 ? 0 : 1);
