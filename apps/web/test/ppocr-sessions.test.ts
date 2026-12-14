import { afterEach, describe, expect, it, vi } from 'vitest';

// onnxruntime-web 1.31.1 的行為：WebGPU session 建立中再建立另一個 → 丟錯（QA 發現的競態）
let creating = 0;
const created: string[] = [];
vi.mock('onnxruntime-web/jspi', () => ({
  env: { wasm: {} },
  Tensor: class {},
  InferenceSession: {
    create: async (url: string) => {
      if (creating > 0) throw new Error('another WebGPU EP inference session is being created');
      creating++;
      await new Promise((r) => setTimeout(r, 5)); // 模擬下載與編譯
      creating--;
      created.push(url);
      return { inputNames: ['x'], outputNames: url.includes('rec') ? ['idx', 'max'] : ['y'] };
    },
  },
}));
vi.mock('onnxruntime-web/ort-wasm-simd-threaded.jspi.wasm?url', () => ({ default: '/assets/ort.wasm' }));

describe('createPpOcr creates WebGPU sessions one at a time', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    created.length = 0;
  });

  it('det then rec, never concurrently; wasmPaths is set explicitly (W7)', async () => {
    vi.stubGlobal('navigator', { gpu: {} });
    vi.stubGlobal('self', { navigator: { gpu: {} } });
    vi.stubGlobal('fetch', async () => ({ json: async () => Array.from({ length: 18383 }, (_, i) => String(i)) }));
    const ort = await import('onnxruntime-web/jspi');
    const { createPpOcr } = await import('../src/sender/ppocr');
    const ocr = await createPpOcr('http://127.0.0.1:4173');
    expect(created).toEqual(['http://127.0.0.1:4173/ocr/ppocr/det.onnx', 'http://127.0.0.1:4173/ocr/ppocr/rec.onnx']);
    expect(ocr.chars).toHaveLength(18385);
    expect((ort.env.wasm as { wasmPaths?: unknown }).wasmPaths).toEqual({ wasm: '/assets/ort.wasm' });
  });
});

describe('S2 init diagnostics are classified, never swallowed', () => {
  it('maps the concurrent-session race and other failures to codes without content', async () => {
    const { InitError, classifyInitError } = await import('../src/sender/init-diag');
    expect(classifyInitError(new InitError('rec', new Error('another WebGPU EP inference session is being created')))).toBe('GPU_SESSION_BUSY');
    expect(classifyInitError(new Error('no_webgpu'))).toBe('NO_WEBGPU');
    expect(classifyInitError(new InitError('det', new Error('Failed to load model because protobuf parsing failed.')))).toBe('MODEL_FETCH_FAILED');
    expect(classifyInitError(new InitError('det', new Error('webgpu device lost')))).toBe('GPU_SESSION_CREATE_FAILED');
    expect(classifyInitError(new InitError('dict', new Error('bad_dict')))).toBe('DICT_INVALID');
    expect(classifyInitError(new InitError('rec', new Error('rec_not_fused')))).toBe('REC_NOT_FUSED');
    expect(classifyInitError(new InitError('warmup', new Error('x')))).toBe('GPU_WARMUP_FAILED');
    expect(classifyInitError('weird')).toBe('UNKNOWN');
  });
});
