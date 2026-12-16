// 自動產生，不要手改：node scripts/gen-rules-fingerprint.mjs
// 範圍與演算法見 scripts/gen-rules-fingerprint.mjs。CI（tests/rulesFingerprint.test.ts）會重算並比對。
export const RULES_FINGERPRINT = {
  algorithm: 'sha256-closure-v1',
  digest: '4005f728c57745224218237612d1f5ae00b223356867c1d64d7a2c86f7d16c38',
  reasonsSha256: '8b57b3577fa9911bcc059a84f7b97c73cb2eaed2f22a5f27b5f815e064a4121f',
  files: [
    { path: 'policy/classify.ts', sha256: '596ec711cb50d702234fd9d8e7ad7309bd5c5b3563a43e3f25ee6f49223c201d' },
    { path: 'policy/context.ts', sha256: 'c8bfc72c2d418eef5db9e115629760a35f487300b1bc915d43333e7a7bc6c2aa' },
    { path: 'policy/lexicon.ts', sha256: '4f26f198df4a5a4c6d4d9ac599ad7e0721987dfe596407b18af86f8885c6ce30' },
    { path: 'policy/reasons.ts', sha256: '8b57b3577fa9911bcc059a84f7b97c73cb2eaed2f22a5f27b5f815e064a4121f' },
    { path: 'policy/text.ts', sha256: '338701efe8e8edae954e8700f847c6e392427d6082d029f3b2fb5345846a95df' },
    { path: 'types.ts', sha256: 'a0f6975e3c651782e9edcc1a2e2eb3c24a56df8ce6372f99b68113c335b3db5d' },
  ],
} as const;
