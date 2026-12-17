// 自動產生，不要手改：node scripts/gen-rules-fingerprint.mjs
// 範圍與演算法見 scripts/gen-rules-fingerprint.mjs。CI（tests/rulesFingerprint.test.ts）會重算並比對。
export const RULES_FINGERPRINT = {
  algorithm: 'sha256-closure-v1',
  digest: '63785f7394224d97db48255ddfcb27d2a66a536926993dbec888f28f241f2fd9',
  reasonsSha256: '671ba4e5515e4ebc04b9172f05e05171a380a0da84d5607f7973086e211c9bc7',
  files: [
    { path: 'policy/classify.ts', sha256: '41f09c80287c4c2953a8873f5295955c41a1868acffe57091700958f387e186f' },
    { path: 'policy/context.ts', sha256: 'c8bfc72c2d418eef5db9e115629760a35f487300b1bc915d43333e7a7bc6c2aa' },
    { path: 'policy/lexicon.ts', sha256: 'fb28db50d88552c883e6239b1dc3d088ac893dc4ea89d66b31ec95d06842ca98' },
    { path: 'policy/reasons.ts', sha256: '671ba4e5515e4ebc04b9172f05e05171a380a0da84d5607f7973086e211c9bc7' },
    { path: 'policy/text.ts', sha256: 'f44f82cdfa7703e2e8ab2e710beaa2fbba3bb9dbb928e5f45a490d03e7cbf087' },
    { path: 'types.ts', sha256: 'a0f6975e3c651782e9edcc1a2e2eb3c24a56df8ce6372f99b68113c335b3db5d' },
  ],
} as const;
