// 自動產生，不要手改：node scripts/gen-rules-fingerprint.mjs
// 範圍與演算法見 scripts/gen-rules-fingerprint.mjs。CI（tests/rulesFingerprint.test.ts）會重算並比對。
export const RULES_FINGERPRINT = {
  algorithm: 'sha256-closure-v1',
  digest: '071f7d939828cdfe6ab2668a48020364a4db34699866b1cc9d3310df6bc4a8e8',
  reasonsSha256: '671ba4e5515e4ebc04b9172f05e05171a380a0da84d5607f7973086e211c9bc7',
  files: [
    { path: 'policy/classify.ts', sha256: '254ed49c6477d067dee525f1b6f988dba4f6911c8867abe193e484bf3d59f6ed' },
    { path: 'policy/context.ts', sha256: 'c8bfc72c2d418eef5db9e115629760a35f487300b1bc915d43333e7a7bc6c2aa' },
    { path: 'policy/lexicon.ts', sha256: 'fb28db50d88552c883e6239b1dc3d088ac893dc4ea89d66b31ec95d06842ca98' },
    { path: 'policy/reasons.ts', sha256: '671ba4e5515e4ebc04b9172f05e05171a380a0da84d5607f7973086e211c9bc7' },
    { path: 'policy/text.ts', sha256: 'b5df7ce321931f8296f5b0e1f17fd22571ceeec33b27196adcc4e592cb017b7f' },
    { path: 'types.ts', sha256: 'a0f6975e3c651782e9edcc1a2e2eb3c24a56df8ce6372f99b68113c335b3db5d' },
  ],
} as const;
