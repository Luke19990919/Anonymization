// BAD: tesseract.js defaults to jsDelivr when paths are not set (W7)
import { createWorker } from 'tesseract.js';

export async function ocr() {
  return createWorker('eng+chi_tra', 1, { logger: () => undefined }); // expect: ocr-self-hosted
}
