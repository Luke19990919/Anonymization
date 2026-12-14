# ADR-008：相依套件與授權政策

狀態：已採用（PM，2026-12-14）

## 背景

核心工程師引入 Ed25519 簽章套件時，發現 curve25519-dalek 有新公告的漏洞。QA 加上 cargo-deny 後，又碰到授權與重複版本的問題。這些決定目前只寫在 `deny.toml` 的註解裡，在這裡正式記錄。

## 決定

1. **CI 強制執行 cargo-deny**（advisories、licenses、bans、sources），任何一項失敗 CI 就是紅燈。**不得為了讓 CI 轉綠而移除檢查項目。**
2. **允許的授權**：MIT、Apache-2.0、BSD-3-Clause。其他授權一律拒絕，除非 PM 逐一核准單一 crate 的例外。
3. **已核准的例外**（都只針對單一 crate，不放寬全域規則）：
   | 項目 | 內容 | 理由 | 移除條件 |
   |---|---|---|---|
   | unicode-ident | 允許 Unicode-3.0 | OSI 核准的寬鬆授權；proc-macro2／syn 必然帶入；只在編譯期使用；需保留著作權聲明 | 不需移除 |
   | syn@2.0.119 | 允許與 syn 3 並存 | curve25519-dalek-derive 最新版仍用 syn 2；proc-macro 不進入執行檔 | 上游升級到 syn 3 後移除 |
4. **安全版本下限**：`curve25519-dalek >= 5.1.0`（RUSTSEC-2026-0620，AVX-512 後端純量乘法錯誤）。
5. **來源**：只允許 crates.io，不允許 git 或其他 registry 的相依。
6. **桌面版發佈時必須附第三方授權聲明**（BSD-3-Clause、Unicode-3.0 都要求保留著作權聲明），流程見 `crates/README.md`。
7. **GitHub Actions 一律以 commit SHA 釘選**，工具版本（Rust、cargo-deny）也要固定。
