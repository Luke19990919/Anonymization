/**
 * 語意模型的交付與載入（ADR-013 補充 E；和核心定案的 manifest／鎖檔）。全部用測試時產生的假模型，不讀任何真模型。
 * - 建置腳本 verifyModelDir：sha256、位元組數、規則指紋、結構；任何不符都要列出錯誤（建置失敗）。
 * - 執行時 loadSemantic：用 privacy-core 的 verifyModelBinding；不符 → SEMANTIC_VERSION_MISMATCH（工作階段層級，S2 擋下）。
 * - 鎖檔：存在時，規則指紋必須和目前原始碼一致（policy/ 改了，鎖檔和模型一定要跟著換）。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { RULES_FINGERPRINT, requiredReasonCodes } from '@anon/privacy-core';
import { findProbeMarkers } from '../scripts/check-dist-probe.mjs';
import { verifyModelDir } from '../scripts/fetch-semantic-model.mjs';
import { fakeSemanticBundle, fakeSemanticOnnx } from './helpers/fake-semantic-model';

const created = vi.hoisted(() => ({ inputs: ['ids', 'tmask', 'geo', 'cxy', 'fr', 'rule', 'rid', 'bmask'], outputs: ['prob'] }));
vi.mock('onnxruntime-web/jspi', () => ({
  env: { wasm: {}, webgpu: {} },
  Tensor: class {},
  InferenceSession: { create: async () => ({ inputNames: created.inputs, outputNames: created.outputs }) },
}));
vi.mock('onnxruntime-web/ort-wasm-simd-threaded.jspi.wasm?url', () => ({ default: '/assets/ort.wasm' }));

const vocabAll = (): Record<string, number> => {
  const v: Record<string, number> = { '<pad>': 0, '<unk>': 1 };
  requiredReasonCodes().forEach((c, i) => (v[c] = i + 2));
  return v;
};

const dirs: string[] = [];
type Rules = { algorithm: string; digest: string; reasonsSha256: string };
function writeBundle(over: Partial<{ rules: Rules; mutateManifest: (m: Record<string, unknown>) => void }> = {}) {
  const b = fakeSemanticBundle(over.rules ?? RULES_FINGERPRINT, vocabAll());
  let manifestBytes = b.manifestBytes;
  if (over.mutateManifest) {
    const m = JSON.parse(new TextDecoder().decode(b.manifestBytes)) as Record<string, unknown>;
    over.mutateManifest(m);
    manifestBytes = new TextEncoder().encode(JSON.stringify(m));
  }
  const dir = mkdtempSync(join(tmpdir(), 'anon-semantic-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'manifest.json'), manifestBytes);
  writeFileSync(join(dir, 'page.fp16.onnx'), b.model);
  writeFileSync(join(dir, 'vocab.txt'), b.vocab);
  return { dir, ...b };
}
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe('假 ONNX', () => {
  it('是合法的 protobuf 開頭（ir_version 7），而且很小', () => {
    const m = fakeSemanticOnnx();
    expect(m[0]).toBe(0x08);
    expect(m[1]).toBe(7);
    expect(m.length).toBeLessThan(2048);
  });
});

describe('建置腳本 verifyModelDir', () => {
  it('全部一致 → ok，列出三個檔案', () => {
    const b = writeBundle();
    const r = verifyModelDir(b.dir, b.lock);
    expect(r.errors).toEqual([]);
    expect(r.files.map((p: string) => p.split('/').pop()).sort()).toEqual(['manifest.json', 'page.fp16.onnx', 'vocab.txt']);
  });

  it('模型被改過 → sha256 不符', () => {
    const b = writeBundle();
    const bad = Uint8Array.from(b.model);
    bad[bad.length - 1] = bad[bad.length - 1]! ^ 1;
    writeFileSync(join(b.dir, 'page.fp16.onnx'), bad);
    const r = verifyModelDir(b.dir, b.lock);
    expect(r.ok).toBe(false);
    expect(r.errors.join('\n')).toMatch(/model sha256/);
  });

  it('規則改了（指紋和鎖檔不同）→ 失敗，並提示要更新鎖檔與模型', () => {
    const b = writeBundle({ rules: { ...RULES_FINGERPRINT, digest: '0'.repeat(64) } });
    const r = verifyModelDir(b.dir, b.lock);
    expect(r.ok).toBe(false);
    expect(r.errors.join('\n')).toMatch(/manifest\.rules\.digest/);
    expect(r.errors.join('\n')).toMatch(/rules changed: update the lock and the model/);
  });

  it('結構錯誤：dtype、features、maxBoxes、untrainedReasons', () => {
    const b = writeBundle({
      mutateManifest: (m) => {
        (m.model as Record<string, unknown>).dtype = 'fp32';
        m.features = 'fr=boxh-v1';
        m.maxBoxes = 769;
        delete m.untrainedReasons;
      },
    });
    const lock = { ...b.lock, manifest: { sha256: '', bytes: 0 } };
    const e = verifyModelDir(b.dir, lock).errors.join('\n');
    expect(e).toMatch(/dtype fp32/);
    expect(e).toMatch(/features fr=boxh-v1/);
    expect(e).toMatch(/maxBoxes 769/);
    expect(e).toMatch(/untrainedReasons/);
    expect(e).toMatch(/manifest\.json size/);
  });

  it('manifest 的檔名不能帶路徑', () => {
    const b = writeBundle({ mutateManifest: (m) => ((m.model as Record<string, unknown>).file = '../page.fp16.onnx') });
    expect(verifyModelDir(b.dir, b.lock).errors.join('\n')).toMatch(/missing file: \.\.\/page\.fp16\.onnx/);
  });
});

describe('執行時 loadSemantic', () => {
  const serve = (b: ReturnType<typeof writeBundle>) =>
    vi.stubGlobal('fetch', async (url: string) => {
      const name = new URL(url).pathname.replace('/semantic/', '');
      const p = join(b.dir, name);
      if (!existsSync(p)) return new Response(null, { status: 404 });
      return new Response(readFileSync(p));
    });

  it('綁定正確 → 載入成功，門檻與 maxBoxes 來自 manifest', async () => {
    serve(writeBundle());
    const { loadSemantic } = await import('../src/sender/semantic/model');
    const m = await loadSemantic('http://localhost');
    expect(m.threshold).toBe(0.9);
    expect(m.maxBoxes).toBe(768);
    expect(m.tokenizer.encode('電話')).toEqual([6, 7]);
  });

  it('規則指紋不符 → SEMANTIC_VERSION_MISMATCH（detail 是核心的代碼）', async () => {
    serve(writeBundle({ rules: { ...RULES_FINGERPRINT, digest: 'f'.repeat(64) } }));
    const { loadSemantic } = await import('../src/sender/semantic/model');
    await expect(loadSemantic('http://localhost')).rejects.toMatchObject({ diag: 'SEMANTIC_VERSION_MISMATCH', detail: 'RULES_FINGERPRINT_MISMATCH' });
  });

  it('模型檔抓不到 → SEMANTIC_LOAD_FAILED（可重試）', async () => {
    const b = writeBundle();
    rmSync(join(b.dir, 'page.fp16.onnx'));
    serve(b);
    const { loadSemantic } = await import('../src/sender/semantic/model');
    await expect(loadSemantic('http://localhost')).rejects.toMatchObject({ diag: 'SEMANTIC_LOAD_FAILED' });
  });

  it('模型的輸入輸出名稱不對 → SEMANTIC_VERSION_MISMATCH（MODEL_IO_MISMATCH）', async () => {
    serve(writeBundle());
    created.outputs = ['logits'];
    try {
      const { loadSemantic } = await import('../src/sender/semantic/model');
      await expect(loadSemantic('http://localhost')).rejects.toMatchObject({ diag: 'SEMANTIC_VERSION_MISMATCH', detail: 'MODEL_IO_MISMATCH' });
    } finally {
      created.outputs = ['prob'];
    }
  });
});

describe('鎖檔（apps/web/semantic-model.lock.json）', () => {
  const LOCK = new URL('../semantic-model.lock.json', import.meta.url);
  // 第八輪：v8 模型出來之前還沒有鎖檔（核心 12-16：不要把舊指紋寫死）。有鎖檔之後，這一項一定會執行
  it.skipIf(!existsSync(LOCK))('規則指紋和目前原始碼一致（policy/ 改了就要換鎖檔與模型）', () => {
    const lock = JSON.parse(readFileSync(LOCK, 'utf8')) as { rules: { digest: string; reasonsSha256: string } };
    expect(lock.rules.digest).toBe(RULES_FINGERPRINT.digest);
    expect(lock.rules.reasonsSha256).toBe(RULES_FINGERPRINT.reasonsSha256);
  });
});

describe('UNBOUND 量測建置的防護（PM 12-16）', () => {
  // 12-16 瀏覽器實測：r7 manifest 有 4 個 untrainedReasons，requiredReasons: [] 讓它們全被當成 stray
  // → REASON_VOCAB_INVALID，S2 擋下。unboundOptions 用 manifest 自己的 untrainedReasons。
  it('unboundOptions：舊版規則、帶 untrainedReasons、vocab 缺理由的 manifest 照樣綁定成功', async () => {
    const { unboundOptions } = await import('../src/sender/semantic/model');
    const { verifyModelBinding } = await import('@anon/privacy-core');
    const stale = { algorithm: RULES_FINGERPRINT.algorithm, digest: 'a'.repeat(64), reasonsSha256: 'b'.repeat(64) };
    const b = fakeSemanticBundle(stale, { '<pad>': 0, '<unk>': 1, OLD_REASON_ONLY_IN_R7: 2 }, ['GONE_IN_V8', 'ALSO_UNTRAINED']);
    const files = { model: b.model, tokenizer: b.vocab };
    const r = await verifyModelBinding(b.manifest, files, unboundOptions(b.manifest));
    expect(r.ok, JSON.stringify(r)).toBe(true);
    // 正式綁定照樣擋下
    const strict = await verifyModelBinding(b.manifest, files, { features: 'fr=glyph-v1', preprocess: b.manifest.preprocess });
    expect(strict.ok).toBe(false);
  });
  it('unboundOptions：前處理取 manifest 自己的值（UNBOUND 只量時間，不宣稱綁定）', async () => {
    const { unboundOptions } = await import('../src/sender/semantic/model');
    const { verifyModelBinding } = await import('@anon/privacy-core');
    const b = fakeSemanticBundle(RULES_FINGERPRINT, { '<pad>': 0, '<unk>': 1 }, [], { fontPxScale: 1.37, digest: 'c'.repeat(64) });
    expect(unboundOptions(b.manifest).preprocess).toEqual({ fontPxScale: 1.37, digest: 'c'.repeat(64) });
    const r = await verifyModelBinding(b.manifest, { model: b.model, tokenizer: b.vocab }, unboundOptions(b.manifest));
    expect(r.ok, JSON.stringify(r)).toBe(true);
  });
  it('verifyModelDir 的 unbound 只跳過規則指紋，sha256 照驗', () => {
    const b = writeBundle({ rules: { ...RULES_FINGERPRINT, digest: '0'.repeat(64) } });
    expect(verifyModelDir(b.dir, b.lock, undefined, { unbound: true }).errors).toEqual([]);
    writeFileSync(join(b.dir, 'vocab.txt'), 'tampered');
    expect(verifyModelDir(b.dir, b.lock, undefined, { unbound: true }).errors.join('\n')).toMatch(/tokenizer sha256/);
  });

  it('只開 VITE_PERF_SEMANTIC_UNBOUND、沒開 VITE_PERF_PROBE → 建置腳本失敗', () => {
    const script = fileURLToPath(new URL('../scripts/fetch-semantic-model.mjs', import.meta.url));
    const out = mkdtempSync(join(tmpdir(), 'anon-semantic-out-'));
    dirs.push(out);
    const env = { ...process.env, VITE_PERF_SEMANTIC_UNBOUND: '1', VITE_PERF_PROBE: '', VITE_SEMANTIC_MODEL: '' };
    const r = spawnSync(process.execPath, [script, '--out', out], { env, encoding: 'utf8' });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/only allowed together with VITE_PERF_PROBE=1/);
  });

  it('旗標關閉 → 清空輸出資料夾', () => {
    const script = fileURLToPath(new URL('../scripts/fetch-semantic-model.mjs', import.meta.url));
    const out = mkdtempSync(join(tmpdir(), 'anon-semantic-out-'));
    writeFileSync(join(out, 'manifest.json'), '{}');
    const env = { ...process.env, VITE_PERF_SEMANTIC_UNBOUND: '', VITE_PERF_PROBE: '', VITE_SEMANTIC_MODEL: '' };
    const r = spawnSync(process.execPath, [script, '--out', out], { env, encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(existsSync(out)).toBe(false);
  });

  it('check-dist-probe 找得到 UNBOUND 與探針字串；乾淨的 dist 通過', () => {
    const d = mkdtempSync(join(tmpdir(), 'anon-dist-'));
    dirs.push(d);
    writeFileSync(join(d, 'clean.js'), 'console.log("ok")');
    expect(findProbeMarkers(d)).toEqual([]);
    writeFileSync(join(d, 'bad.js'), 'const x="UNBOUND_PROBE"; globalThis.__anonPerf=[]');
    expect(findProbeMarkers(d).map((h: { marker: string }) => h.marker).sort()).toEqual(['UNBOUND', '__anon']);
  });

  it('check-dist-probe 擋 rec 跳過的故障注入與 T_hold 開關（PM 12-16：只在量測建置）', () => {
    for (const [code, marker] of <[string, string][]>[
      ['const m=/^random30:(\\d+)$/', 'random30'],
      ['if(v==="halfbudget")b*=.5', 'halfbudget'],
      ['const REC_FAULT=null', 'REC_FAULT'],
      ['rec_fault_plan', 'rec_fault'],
      ['import.meta.env.VITE_PERF_HOLD_MS', 'VITE_PERF'],
      ['import.meta.env.VITE_PERF_REC_FAULT', 'VITE_PERF'],
    ]) {
      const d = mkdtempSync(join(tmpdir(), 'anon-dist-'));
      dirs.push(d);
      writeFileSync(join(d, 'a.js'), code);
      expect(findProbeMarkers(d).map((h: { marker: string }) => h.marker), code).toContain(marker);
    }
    // 正式建置的行為代碼不是標記
    const d = mkdtempSync(join(tmpdir(), 'anon-dist-'));
    dirs.push(d);
    writeFileSync(join(d, 'ok.js'), 'const r="HOLD_CONSERVATIVE",o="HELD_REC_INCOMPLETE"');
    expect(findProbeMarkers(d)).toEqual([]);
  });
});

describe('授權檔（Apache-2.0 §4，PM 12-16）', () => {
  it('旗標開啟時，授權全文和 NOTICE 和模型一起放進輸出資料夾', () => {
    const b = writeBundle();
    const lockPath = join(b.dir, 'lock.json');
    writeFileSync(lockPath, JSON.stringify(b.lock));
    const out = mkdtempSync(join(tmpdir(), 'anon-semantic-out-'));
    dirs.push(out);
    const script = fileURLToPath(new URL('../scripts/fetch-semantic-model.mjs', import.meta.url));
    const env = { ...process.env, VITE_SEMANTIC_MODEL: '1', ANON_SEMANTIC_MODEL_DIR: b.dir, VITE_PERF_SEMANTIC_UNBOUND: '', VITE_PERF_PROBE: '' };
    const r = spawnSync(process.execPath, [script, '--out', out, '--lock', lockPath], { env, encoding: 'utf8' });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    for (const f of ['manifest.json', 'page.fp16.onnx', 'vocab.txt', 'LICENSE-Apache-2.0.txt', 'NOTICE.txt']) expect(existsSync(join(out, f)), f).toBe(true);
    expect(readFileSync(join(out, 'LICENSE-Apache-2.0.txt'), 'utf8')).toMatch(/Apache License/);
    expect(readFileSync(join(out, 'NOTICE.txt'), 'utf8')).toMatch(/hfl\/rbt3[\s\S]*MODIFIED/);
  });
});

describe('PREPROCESS_FINGERPRINT 綁定（PM 裁定，核心 12-16）', () => {
  const vocab = () => {
    const v: Record<string, number> = { '<pad>': 0, '<unk>': 1 };
    requiredReasonCodes().forEach((c, i) => (v[c] = i + 2));
    return v;
  };
  it('runtime 用 WEB_FONT_K 和 preprocessFingerprint()；相同 → 綁定成功', async () => {
    const { WEB_FONT_K } = await import('../src/sender/segments');
    const { preprocessFingerprint } = await import('../src/sender/preprocess');
    const { verifyModelBinding } = await import('@anon/privacy-core');
    const digest = await preprocessFingerprint();
    const b = fakeSemanticBundle(RULES_FINGERPRINT, vocab(), [], { fontPxScale: WEB_FONT_K, digest });
    const r = await verifyModelBinding(b.manifest, { model: b.model, tokenizer: b.vocab }, { features: 'fr=glyph-v1', preprocess: { fontPxScale: WEB_FONT_K, digest } });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    // 開旗標前改成必填：兩邊都有且相同照樣通過
    const req = await verifyModelBinding(b.manifest, { model: b.model, tokenizer: b.vocab }, { features: 'fr=glyph-v1', preprocess: { fontPxScale: WEB_FONT_K, digest }, requirePreprocessDigest: true });
    expect(req.ok, JSON.stringify(req)).toBe(true);
  });
  it('fontPxScale 或 digest 不符 → PREPROCESS_MISMATCH；必填時缺 digest 也是', async () => {
    const { WEB_FONT_K } = await import('../src/sender/segments');
    const { preprocessFingerprint } = await import('../src/sender/preprocess');
    const { verifyModelBinding } = await import('@anon/privacy-core');
    const digest = await preprocessFingerprint();
    const files = (b: ReturnType<typeof fakeSemanticBundle>) => ({ model: b.model, tokenizer: b.vocab });
    const k = fakeSemanticBundle(RULES_FINGERPRINT, vocab(), [], { fontPxScale: WEB_FONT_K + 0.1, digest });
    expect(await verifyModelBinding(k.manifest, files(k), { features: 'fr=glyph-v1', preprocess: { fontPxScale: WEB_FONT_K, digest } })).toMatchObject({ ok: false, code: 'PREPROCESS_MISMATCH' });
    const d = fakeSemanticBundle(RULES_FINGERPRINT, vocab(), [], { fontPxScale: WEB_FONT_K, digest: 'd'.repeat(64) });
    expect(await verifyModelBinding(d.manifest, files(d), { features: 'fr=glyph-v1', preprocess: { fontPxScale: WEB_FONT_K, digest } })).toMatchObject({ ok: false, code: 'PREPROCESS_MISMATCH' });
    const none = fakeSemanticBundle(RULES_FINGERPRINT, vocab(), [], { fontPxScale: WEB_FONT_K });
    expect(await verifyModelBinding(none.manifest, files(none), { features: 'fr=glyph-v1', preprocess: { fontPxScale: WEB_FONT_K, digest }, requirePreprocessDigest: true })).toMatchObject({ ok: false, code: 'PREPROCESS_MISMATCH' });
  });
  it('model.ts 的正式路徑傳 preprocess（WEB_FONT_K＋preprocessFingerprint）', () => {
    const src = readFileSync(new URL('../src/sender/semantic/model.ts', import.meta.url), 'utf8');
    expect(src).toContain('const preprocess = { fontPxScale: WEB_FONT_K, digest: await preprocessFingerprint() };');
    expect(src).toContain(': { features: FEATURES_ID, preprocess });');
  });
});
