// 自動產生，不要手改：node scripts/gen-rules-fingerprint.mjs
// 範圍與演算法見 scripts/gen-rules-fingerprint.mjs。CI（tests/rulesFingerprint.test.ts）會重算並比對。
export const RULES_FINGERPRINT = {
  algorithm: 'sha256-closure-v1',
  digest: 'a1ad1b9e0925bf96c0f2134a6e2131c20a8ae804a6f50e0065ef17cfa446a646',
  reasonsSha256: '8b57b3577fa9911bcc059a84f7b97c73cb2eaed2f22a5f27b5f815e064a4121f',
  files: [
    { path: 'policy/classify.ts', sha256: '9551ee32fab96648a1d924762a394fa76d6798add98a724e627477353e8e08a1' },
    { path: 'policy/context.ts', sha256: 'c8bfc72c2d418eef5db9e115629760a35f487300b1bc915d43333e7a7bc6c2aa' },
    { path: 'policy/lexicon.ts', sha256: '4f26f198df4a5a4c6d4d9ac599ad7e0721987dfe596407b18af86f8885c6ce30' },
    { path: 'policy/reasons.ts', sha256: '8b57b3577fa9911bcc059a84f7b97c73cb2eaed2f22a5f27b5f815e064a4121f' },
    { path: 'policy/text.ts', sha256: '829fe6136c6757ed94069d404d3c5a09cbc2f135d76a19af34c24676d36899b2' },
    { path: 'types.ts', sha256: 'a0f6975e3c651782e9edcc1a2e2eb3c24a56df8ce6372f99b68113c335b3db5d' },
  ],
} as const;
