// 自動產生，不要手改：node scripts/gen-rules-fingerprint.mjs
// 範圍與演算法見 scripts/gen-rules-fingerprint.mjs。CI（tests/rulesFingerprint.test.ts）會重算並比對。
export const RULES_FINGERPRINT = {
  algorithm: 'sha256-closure-v1',
  digest: '57045d6a29cf7b4badd743bed90e1b21c2cd4d1d07e9fbe7ba575e5e564ffe9d',
  reasonsSha256: '671ba4e5515e4ebc04b9172f05e05171a380a0da84d5607f7973086e211c9bc7',
  files: [
    { path: 'policy/classify.ts', sha256: 'a7b59d28bee971553e1f5d96f6c4d0caabf27bcd911dbcebbcc7336c7fb94f44' },
    { path: 'policy/context.ts', sha256: 'c8bfc72c2d418eef5db9e115629760a35f487300b1bc915d43333e7a7bc6c2aa' },
    { path: 'policy/lexicon.ts', sha256: 'fb28db50d88552c883e6239b1dc3d088ac893dc4ea89d66b31ec95d06842ca98' },
    { path: 'policy/reasons.ts', sha256: '671ba4e5515e4ebc04b9172f05e05171a380a0da84d5607f7973086e211c9bc7' },
    { path: 'policy/text.ts', sha256: 'd10d2c92572c8f7d0f2e5cfffe612ab70d999822c7e14453934ff25c240b184d' },
    { path: 'types.ts', sha256: 'a0f6975e3c651782e9edcc1a2e2eb3c24a56df8ce6372f99b68113c335b3db5d' },
  ],
} as const;
