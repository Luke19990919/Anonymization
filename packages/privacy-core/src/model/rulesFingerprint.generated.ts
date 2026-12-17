// 自動產生，不要手改：node scripts/gen-rules-fingerprint.mjs
// 範圍與演算法見 scripts/gen-rules-fingerprint.mjs。CI（tests/rulesFingerprint.test.ts）會重算並比對。
export const RULES_FINGERPRINT = {
  algorithm: 'sha256-closure-v1',
  digest: '499118bb78b4a9c61b6c17351736beb01fc4a5f50d3b39c3d74779b81fb501bf',
  reasonsSha256: '671ba4e5515e4ebc04b9172f05e05171a380a0da84d5607f7973086e211c9bc7',
  files: [
    { path: 'policy/classify.ts', sha256: '8d83c331b6c2781ca93c25f5e092e658ce1884be13f710e04e801f7adfd2aabb' },
    { path: 'policy/context.ts', sha256: 'c8bfc72c2d418eef5db9e115629760a35f487300b1bc915d43333e7a7bc6c2aa' },
    { path: 'policy/lexicon.ts', sha256: 'fb28db50d88552c883e6239b1dc3d088ac893dc4ea89d66b31ec95d06842ca98' },
    { path: 'policy/reasons.ts', sha256: '671ba4e5515e4ebc04b9172f05e05171a380a0da84d5607f7973086e211c9bc7' },
    { path: 'policy/text.ts', sha256: '921c27cf3ece6aa87851c6e2b9dec15da74f85be9d651bc5be078c5f229ba9ba' },
    { path: 'types.ts', sha256: 'a0f6975e3c651782e9edcc1a2e2eb3c24a56df8ce6372f99b68113c335b3db5d' },
  ],
} as const;
