// 自動產生，不要手改：node scripts/gen-rules-fingerprint.mjs
// 範圍與演算法見 scripts/gen-rules-fingerprint.mjs。CI（tests/rulesFingerprint.test.ts）會重算並比對。
export const RULES_FINGERPRINT = {
  algorithm: 'sha256-closure-v1',
  digest: '5b22024c36237e838ab47bbe7e9e71d58719e1ba729dc1d3659391121f67546a',
  reasonsSha256: '671ba4e5515e4ebc04b9172f05e05171a380a0da84d5607f7973086e211c9bc7',
  files: [
    { path: 'policy/classify.ts', sha256: '3012ea5aabdfbcca0113b72f120e6fe21bd92ea94a46bd00d6850d7bdea69c0e' },
    { path: 'policy/context.ts', sha256: 'c8bfc72c2d418eef5db9e115629760a35f487300b1bc915d43333e7a7bc6c2aa' },
    { path: 'policy/lexicon.ts', sha256: 'fb28db50d88552c883e6239b1dc3d088ac893dc4ea89d66b31ec95d06842ca98' },
    { path: 'policy/reasons.ts', sha256: '671ba4e5515e4ebc04b9172f05e05171a380a0da84d5607f7973086e211c9bc7' },
    { path: 'policy/text.ts', sha256: '411973ceb601010b31afea71e1da1127b7a44597f77bb6dfe637a8a7047af5a3' },
    { path: 'types.ts', sha256: 'a0f6975e3c651782e9edcc1a2e2eb3c24a56df8ce6372f99b68113c335b3db5d' },
  ],
} as const;
