// 自動產生，不要手改：node scripts/gen-rules-fingerprint.mjs
// 範圍與演算法見 scripts/gen-rules-fingerprint.mjs。CI（tests/rulesFingerprint.test.ts）會重算並比對。
export const RULES_FINGERPRINT = {
  algorithm: 'sha256-closure-v1',
  digest: '0361c1d3dc8aa03f49ad60f61f7c3e43a0b4f01006bc7aeaee4e18e445a4dc66',
  reasonsSha256: 'f14ed32f904f68c132c1a7a33273ac522c4e26e86de288300445bdc14522a27a',
  files: [
    { path: 'policy/classify.ts', sha256: '73f9d5f351ed44bb82da7ce4efecea011d36eb63046c9eb245fef068bbed9583' },
    { path: 'policy/context.ts', sha256: 'c8bfc72c2d418eef5db9e115629760a35f487300b1bc915d43333e7a7bc6c2aa' },
    { path: 'policy/lexicon.ts', sha256: 'fb28db50d88552c883e6239b1dc3d088ac893dc4ea89d66b31ec95d06842ca98' },
    { path: 'policy/reasons.ts', sha256: 'f14ed32f904f68c132c1a7a33273ac522c4e26e86de288300445bdc14522a27a' },
    { path: 'policy/text.ts', sha256: 'c8bf773089a3c413c6c9fd7622f0677fba8d00969f25edec19b915883aeb5574' },
    { path: 'types.ts', sha256: 'a0f6975e3c651782e9edcc1a2e2eb3c24a56df8ce6372f99b68113c335b3db5d' },
  ],
} as const;
