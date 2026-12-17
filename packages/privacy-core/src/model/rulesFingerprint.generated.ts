// 自動產生，不要手改：node scripts/gen-rules-fingerprint.mjs
// 範圍與演算法見 scripts/gen-rules-fingerprint.mjs。CI（tests/rulesFingerprint.test.ts）會重算並比對。
export const RULES_FINGERPRINT = {
  algorithm: 'sha256-closure-v1',
  digest: 'e87684a24f6d99c3bdce48de44eab6731a0e1944d7096c3776786bcc711088d3',
  reasonsSha256: 'f14ed32f904f68c132c1a7a33273ac522c4e26e86de288300445bdc14522a27a',
  files: [
    { path: 'policy/classify.ts', sha256: '7b941662a68dc0b7ff9a8d49bf83c1f1ae876ff7ff73516510fc051208cb4adb' },
    { path: 'policy/context.ts', sha256: 'c8bfc72c2d418eef5db9e115629760a35f487300b1bc915d43333e7a7bc6c2aa' },
    { path: 'policy/lexicon.ts', sha256: 'fb28db50d88552c883e6239b1dc3d088ac893dc4ea89d66b31ec95d06842ca98' },
    { path: 'policy/reasons.ts', sha256: 'f14ed32f904f68c132c1a7a33273ac522c4e26e86de288300445bdc14522a27a' },
    { path: 'policy/text.ts', sha256: '09c91ad8ef7e10c63b3a20cfd8ebf25a0d160796cc2ff6e607eafff51896aeb8' },
    { path: 'types.ts', sha256: 'a0f6975e3c651782e9edcc1a2e2eb3c24a56df8ce6372f99b68113c335b3db5d' },
  ],
} as const;
