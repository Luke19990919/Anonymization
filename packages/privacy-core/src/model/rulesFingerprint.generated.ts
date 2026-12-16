// 自動產生，不要手改：node scripts/gen-rules-fingerprint.mjs
// 範圍與演算法見 scripts/gen-rules-fingerprint.mjs。CI（tests/rulesFingerprint.test.ts）會重算並比對。
export const RULES_FINGERPRINT = {
  algorithm: 'sha256-closure-v1',
  digest: '7d6016afbda261da80333fae04ea87e4084a4bc15604ffd7845ff1a4eca9f70d',
  reasonsSha256: '8b57b3577fa9911bcc059a84f7b97c73cb2eaed2f22a5f27b5f815e064a4121f',
  files: [
    { path: 'policy/classify.ts', sha256: '33549c84a8c388529c5cda4b00fc175e12d7d097ec56d548179695fccb9e608a' },
    { path: 'policy/context.ts', sha256: 'c8bfc72c2d418eef5db9e115629760a35f487300b1bc915d43333e7a7bc6c2aa' },
    { path: 'policy/lexicon.ts', sha256: '4f26f198df4a5a4c6d4d9ac599ad7e0721987dfe596407b18af86f8885c6ce30' },
    { path: 'policy/reasons.ts', sha256: '8b57b3577fa9911bcc059a84f7b97c73cb2eaed2f22a5f27b5f815e064a4121f' },
    { path: 'policy/text.ts', sha256: 'd07952532c6246067ec00013f9d501d7a710a6dd04c9399b75254cb3d41dfe22' },
    { path: 'types.ts', sha256: 'a0f6975e3c651782e9edcc1a2e2eb3c24a56df8ce6372f99b68113c335b3db5d' },
  ],
} as const;
