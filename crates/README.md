# Rust crates（桌面版核心）

這些 crate 是從 `packages/privacy-core`（TypeScript 參考實作）移植過來的。兩邊共用 `packages/privacy-core/test-vectors/*.json`，行為必須一致。

```bash
source ~/.cargo/env
cargo test --workspace
cargo clippy --workspace --all-targets
```

| crate | 內容 |
|---|---|
| `frame-contracts` | contracts §2 型別，以及 `RawFrame`／`SanitizedFrame`／`MaskPlan`／`sanitize()` |
| `mask-planner` | `plan_masks`（v0.10 起合併成聯集，`union_pieces`、`MERGE_PIECE_CAP`）、`refine_to_ink`（v0.10 逐邊釘住）、`resolve_source_region`（span，v0.5）、`expand_rect`、`coverage_bounds`、`px_per_pt` |
| `release-gate` | 逐幀狀態機、`release_gate`、`release` → `ReleasedFrame`、`sweep_overdue`、終止判斷 |
| `recording-lifecycle` | 錄影生命週期 reducer（§5.1／§5.2） |
| `risk-router` | `triage()`（L0–L3 分流，§4.1）、`compare_tiles()`；`TriageRoute` 可轉成 `release_gate::TriageOutcome` |
| `egress-contracts` | 跨程序放行憑證 ReleaseCertificate v1：固定版面編解碼、Ed25519 簽章、egress 端 `verify()` → `EgressFrame`（ADR-007、desktop-process-isolation §5） |

## 型別層級的保證（架構 §3）

- `RawFrame` 和 `SanitizedFrame` 是不同型別，欄位都是私有的。
- `RawFrame` 只能經 `from_capture()`（會驗證緩衝長度）建立。它不能 Clone、不能序列化，Debug 不會印出像素，Drop 時會把緩衝清零。
- `SanitizedFrame` 只能由 `sanitize(raw, &plan)` 產生。這個函式會消耗 `RawFrame`，把像素複製到獨立的輸出緩衝，再用不透明色填滿遮罩。frame_id 或幾何版本不符、遮罩不是影格內的整數矩形時，會直接拒絕。
- `ReleasedFrame` 只能由 `release_gate::release()` 在通過 gate 後產生。媒體出口應該只接受 `ReleasedFrame`。
- 上面這些限制都用 `compile_fail` doctest 鎖住，也已人工確認編譯錯誤是 E0451（私有欄位）／E0308（型別不符、不可 Clone）。

## 跨語言一致性

- `geometry/plan-masks-random.json` 的期望值由 TS 實作產生（`pnpm vectors:update`），Rust 端逐筆比對。內容是 300 組隨機案例，包含小數座標、超出影格的框和合併情況。
- 浮點運算順序和 TS 相同：`dpiScale * 96 / 72`。字串排序用 UTF-16 code unit 順序（`js_str_cmp`），和 JS 的預設排序一致。
- 時間用 `f64` 毫秒，和 TS 的 number 一致。

## 保證邊界

- 清零是盡力而為：OS swap、GPU 驅動副本等不在控制範圍內（見架構 §4.2）。
- `RawFrame::from_capture` 是公開的，因為擷取端需要用它建立影格。真正的隔離還要靠程序隔離與 IPC 權限（架構 §3），不能只靠型別。

## egress-contracts

- `EgressFrame` 只能由 `EgressVerifier::verify()` 產生，欄位私有、不可 Clone，用 compile_fail doctest 鎖住；已人工確認錯誤分別是 E0451（私有欄位）和 E0308（不可 Clone）。編碼器只接受 `EgressFrame`；用完以 `return_slot()` 消耗它並產生 `SLOT_RETURN`。
- 驗證順序：結構 → `verify_strict` 簽章 → 終止／session／epoch → frame_id 嚴格遞增 → slot（範圍、未持有、generation）→ 尺寸格式 → 必要檢查位元 → 時間（交接預算、deadline）→ 租約。
- frame_id 在**簽章有效且屬於本 session／epoch** 時就被消耗：即使後面的檢查失敗，同一張憑證也不能在之後重放。
- slot 已合法交付但影格不能送出時（格式、檢查、時間、租約失敗），`VerifyRejection.reclaim` 會帶出要歸還給 core 的 slot，避免 slot 卡死；該 slot 的預期 generation 同時加 1。
- 測試向量：`crates/egress-contracts/test-vectors/release-certificate.json`，只有 Rust 端（網頁版不使用）。用 `UPDATE_VECTORS=1 cargo test -p egress-contracts --test vectors` 重新產生，平常為逐位元組比對；測試另外只用 JSON 內的公鑰與 wire 重新驗證一次。向量裡的金鑰是公開測試種子，不能用於正式流程。

### 簽章相依審查（2026-12-14）

| crate | 版本 | 授權 | 維護狀態 | 已知公告（RustSec） |
|---|---|---|---|---|
| `ed25519-dalek` | 3.0.0（2026-07-06） | BSD-3-Clause | dalek-cryptography 持續維護；3.0 經過 pre／rc 共 9 個預發版；下載量 3.19 億 | RUSTSEC-2022-0093（double public key oracle），>= 2 已修補 |
| `curve25519-dalek` | 5.1.0（2026-11-29） | BSD-3-Clause | 同上 | RUSTSEC-2024-0344（>= 4.1.3 已修補）；**RUSTSEC-2026-0620**（AVX-512 後端純量乘法錯誤），**>= 5.1.0 已修補** |
| `sha2` | 0.11.3 | MIT OR Apache-2.0 | RustCrypto | RUSTSEC-2021-0100（>= 0.9.8 已修補） |
| `getrandom` | 0.4.4 | MIT OR Apache-2.0 | rust-random | 無 |
| `zeroize` | 1.9.2 | Apache-2.0 OR MIT | RustCrypto | 無 |

決定與理由：

- 用 `ed25519-dalek` 3.0，`default-features = false`，只開 `fast`（預先計算表）和 `zeroize`（`SigningKey` Drop 時清零）。不開 `rand_core`、`batch`、`serde`、`pkcs8`、`hazmat`、`legacy_compatibility`。
- **在 `Cargo.toml` 明確寫 `curve25519-dalek = "5.1.0"`**，雖然程式碼不直接用它，目的是把版本下限鎖在 RUSTSEC-2026-0620 已修補的版本，避免日後 lockfile 退回 5.0.x。Apple Silicon 不走 AVX-512 後端，但 Windows x86_64 可能會。
- 驗證一律用 `verify_strict`（拒絕非正規 s 與小階 R），建構 verifier 時另外拒絕弱公鑰（`is_weak`）。
- 私鑰種子用 `getrandom::fill`（系統 CSPRNG）產生，用完 `zeroize`；不另外引入 `rand`。
- 授權都是 BSD-3-Clause 或 MIT／Apache-2.0，可商用；BSD-3-Clause 要求在發佈物中保留版權聲明，桌面版打包時要放進第三方授權清單。
- 上表是審查當時（2026-12-14）直接查 crates.io 與 RustSec advisory-db 的人工結果。之後的持續檢查由 CI 的 `cargo deny`（advisories、licenses、bans、sources；設定見根目錄 `deny.toml`，QA 維護）負責，以 CI 結果為準。

### 已知測試缺口

- **`verify_strict` 沒有行為層級的測試。** 把 `verify_strict` 換成 `verify` 的突變之所以失敗，是因為 3.0 的 `VerifyingKey` 沒有 inherent `verify`，編譯就過不了，不是測試抓到的。弱公鑰在建立 verifier 時已經被 `is_weak()` 擋掉；在這個前提下，`verify` 和 `verify_strict` 的差別只剩小階 R 等邊角情況，用正常金鑰很難構造會被其中一個接受、另一個拒絕的簽章。日後如果要補，可以用 Wycheproof 或 RFC 8032 的邊角簽章向量（含 small-order R、非正規 s）做負向測試。
- 時間檢查只測了交接預算的邊界值；deadline 的邊界由相同的 `>` 比較實作，沒有另外測。
- 真正的跨程序行為（XPC／named pipe、slot handle、租約計時）要等平台原型完成後，由 desktop-process-isolation §9 的 N1–N8 驗證，不在這個 crate 的範圍內。

## 第三方授權聲明的打包流程

桌面版發佈物（macOS `.app`／`.dmg`、Windows 安裝檔）**必須附上第三方授權聲明**。BSD-3-Clause 第 2 款要求「以二進位形式散布時，須在文件或其他附隨資料中重現版權聲明、條件清單與免責聲明」；MIT 和 Apache-2.0 同樣要求保留版權與授權全文，Apache-2.0 另外要求附上相依套件的 `NOTICE` 檔（如果有）。

### 目前 workspace 的執行期相依（2026-12-14，`cargo metadata`，不含 dev-dependencies）

| 授權 | crate |
|---|---|
| **BSD-3-Clause** | `curve25519-dalek` 5.1.0、`ed25519-dalek` 3.0.0、`subtle` 2.6.1 |
| MIT OR Apache-2.0（含 `MIT/Apache-2.0` 舊寫法） | `ed25519`、`signature`、`zeroize`、`sha2`、`digest`、`block-buffer`、`crypto-common`、`hybrid-array`、`typenum`、`cpufeatures`、`cfg-if`、`getrandom`、`libc`、`serde`、`serde_core`；建置期 proc-macro：`serde_derive`、`syn`、`quote`、`proc-macro2`、`curve25519-dalek-derive` |
| MIT OR Apache-2.0 OR BSD-1-Clause | `fiat-crypto` |
| MIT OR Apache-2.0 OR LGPL-2.1-or-later | `r-efi`（只在 UEFI 目標才會編進去；我們選 MIT／Apache-2.0） |
| (MIT OR Apache-2.0) AND Unicode-3.0 | `unicode-ident` 1.0.27（由 `proc-macro2`／`syn` 帶入，`serde_derive` 必需；只在編譯期使用；`deny.toml` 單一 crate 例外，PM 核准） |

建置期的 proc-macro 不會編進發佈的二進位檔，嚴格說不需要附聲明；但為了簡單和保守，**一律列入**。

### 流程

1. **授權檢查（CI 的 `cargo deny check licenses`；設定檔是根目錄 `deny.toml`，由 QA 維護）**：
   - 全域 allow **只有 `MIT`、`Apache-2.0`、`BSD-3-Clause`**。其他授權一律讓 CI 失敗。
   - 需要其他授權時，要由 PM 核准，再以**單一 crate 的例外**加進 `deny.toml` 的 `exceptions`，不擴大全域 allow。目前的例外只有 `unicode-ident` → `Unicode-3.0`（PM 核准，2026-12-14）。
   - 多授權的 crate（例如 `fiat-crypto`、`r-efi`），只要其中一個選項在 allow 內即可，聲明中記錄選用的授權。
   - `deny.toml` 另有 `bans.skip` 放行 `syn@2.0.119` 的重複版本（`curve25519-dalek-derive` 0.1.1 仍依賴 syn 2，只在編譯期使用；PM 核准）。**上游改用 syn 3，或換掉 curve25519-dalek 時，核心工程師要通知 QA 移除這個 skip。**
2. **產生聲明**：發佈建置時用 `cargo about generate`（設定檔 `about.toml` 使用同一份允許清單、範本 `about.hbs`）產生 `THIRD_PARTY_LICENSES.html`。它會從每個 crate 的原始碼目錄取出**實際的** `LICENSE*`／`COPYING*` 全文和版權行，而不是套用通用範本。BSD-3-Clause 的版權行必須和原檔一致。2026-12-14 從原始碼確認如下（升級後以 crate 內 `LICENSE` 為準）：
   - `curve25519-dalek` 5.1.0：isis agora lovecruft（2016-2021）、Henry de Valence（2016-2021）、The Beneficial AI Foundation（2025-2026）
   - `ed25519-dalek` 3.0.0：isis agora lovecruft（2017-2019）
   - `subtle` 2.6.1：Isis Agora Lovecruft、Henry de Valence（2016-2017）；Isis Agora Lovecruft（2016-2024）
   - **Unicode-3.0**：`unicode-ident` 1.0.27 的授權是 `(MIT OR Apache-2.0) AND Unicode-3.0`，`AND` 表示兩部分都要遵守。聲明要附上 MIT（或 Apache-2.0）全文，加上 `LICENSE-UNICODE` 全文（`Copyright © 1991-2023 Unicode, Inc.`）。Unicode-3.0 要求「著作權與許可聲明隨所有副本出現」。它只在編譯期使用，不會編進執行檔，但依上方「建置期相依一律列入」的原則仍然列入。
3. **`NOTICE` 檔**：檢查每個 Apache-2.0 相依的原始碼目錄有沒有 `NOTICE`；有就把全文附在聲明後面。2026-12-14 檢查過，目前清單裡的 crate 都沒有，但 CI 要自動檢查，不能靠人記。
4. **前端與其他來源**：Tauri UI 的 npm 相依（`pnpm licenses list --prod`）、Tauri 本身、模型權重（OCR／VLM 的授權可能不是 OSI 授權，要個別審查）、系統框架以外的原生函式庫，合併進同一份 `THIRD_PARTY_LICENSES`。
5. **放進發佈物**：
   - macOS：`Contents/Resources/THIRD_PARTY_LICENSES.html`，在 App 的「關於」視窗提供連結。
   - Windows：安裝目錄內附同名檔案，安裝程式的授權頁也附上連結。
   - 兩個平台的 UI 都在「設定 → 關於 → 開放原始碼授權」顯示同一份內容。這個頁面只讀取打包內的靜態檔，不連網。
6. **發佈前檢查（CI 的 release job）**：
   - `cargo deny check licenses advisories bans` 通過。
   - 重新產生聲明，和這次發佈物裡的那份比對；相依有變動但聲明沒更新就失敗。
   - 確認發佈物裡確實有 `THIRD_PARTY_LICENSES.html`，而且 BSD-3-Clause 的三個 crate 都在其中。
7. **相依變更時**：新增或升級相依的 PR 必須通過第 1 步；授權類型改變（例如某 crate 從 MIT 改成其他授權）時，要在 PR 說明中標出，由 PM 確認。

> `cargo deny` 已由 QA 加進 CI（`deny.toml`，cargo-deny 0.22.3），檢查 advisories、licenses、bans、sources。`cargo-about` 尚未導入，第 2 步還沒實際跑過。
