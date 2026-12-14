// GOOD: type-only import does not load onnxruntime-web, so no wasmPaths needed
import type { InferenceSession } from 'onnxruntime-web';

export type Sessions = { det: InferenceSession; rec: InferenceSession };
