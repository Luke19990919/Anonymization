# 決策紀錄（ADR）索引

每份 ADR 記錄一個決定、為什麼這樣決定，以及影響範圍。**要改變已採用的決定，請新增一份 ADR 取代它，不要直接改寫舊檔**（勘誤和補充可以附加在原檔末尾，並標上日期）。

| # | 標題 | 日期 | 決定者 | 影響範圍 |
|---|---|---|---|---|
| [001](ADR-001-web-edition-on-cloudflare.md) | 在 Cloudflare 上提供網頁版 | 2026-12-13 | PM | 網頁版、Cloudflare |
| [002](ADR-002-web-security-decisions.md) | 網頁版安全決策（Room ID、CSP、自架 OCR、不用 DataChannel、TURN） | 2026-12-14 | PM | apps/web、signaling |
| [003](ADR-003-web-ux-decisions.md) | 網頁版 UX 決策（試用橫幅、停止、管理者離開、放行門檻） | 2026-12-14 | PM | apps/web、UI 規格 |
| [004](ADR-004-web-display-support.md) | 網頁版支援的螢幕規格（s×dpr ≥ 1）；補充 A：頁面縮放；勘誤 | 2026-12-14 | PM | apps/web |
| [005](ADR-005-web-ocr-performance.md) | 網頁版 OCR 效能（不放寬 deadline、並行、變動區域） | 2026-12-14 | PM | apps/web |
| [006](ADR-006-user-decisions-2026-12-14.md) | 使用者決定（可用額度要遮、延後部署、PR 自行合併、螢幕錄製權限） | 2026-12-14 | **使用者** | policy、部署、流程 |
| [007](ADR-007-desktop-process-isolation.md) | 桌面版程序隔離 | 2026-12-14 | PM | 桌面版 |
| [008](ADR-008-dependency-and-license-policy.md) | 相依套件與授權政策 | 2026-12-14 | PM | Rust 相依、CI |
| [009](ADR-009-evaluation-data-governance.md) | 評測資料治理（holdout 狀態） | 2026-12-14 | PM | datasets、評測 |
| [010](ADR-010-ink-snapping-and-pixel-leak-metric.md) | 遮罩依墨水邊界校正；像素層級外露驗收；watchdog 15 s；補充 B：INK_UNRESOLVED 逐邊外擴 | 2026-12-14（補充 B 12-16） | PM | privacy-core、apps/web、評測 |
| [011](ADR-011-web-scroll-and-scene-change.md) | 網頁版捲動與場景切換（先不縮小範圍、捲動位移沿用、延遲提示） | 2026-12-14 | PM | apps/web、privacy-core |
| [012](ADR-012-staging-site-behind-access.md) | 只限授權者登入的 Cloudflare 測試站（Access＋TURN） | 2026-12-14 | **使用者** | 部署 |
| [013](ADR-013-web-ocr-engine-and-semantic-model.md) | 網頁版改用 PP-OCRv5 WebGPU；語意模型暫不整合；外露判定 | 2026-12-14 | PM | apps/web、評測 |
| [014](ADR-014-masking-scope-boundaries.md) | 遮蔽範圍邊界：可識別編號、車牌、病名、備用碼、外國身分號都遮；部分遮蔽的殘留碼也遮；規則在新生成器上驗證格式型召回 ≥ 99% | 2026-12-14 | PM | privacy-core policy、標註指引、評測 |
| [015](ADR-015-semantic-model-failure-behavior.md) | 語意模型逾時或失敗時的行為（**草稿**，等使用者確認；模型旗標維持關閉） | 2026-12-16 | 核心工程師草擬 | privacy-core、apps/web |
| [016](ADR-016-web-v1-masking-principle.md) | 網頁版 v1 的遮蔽原則（形狀原則：只遮個資形狀、輸入框內容、通知）與網頁版優先 | 2026-12-19 | **使用者** | privacy-core scope、apps/web、驗收 |

## 其他記錄變更的地方

- **介面契約的變更**：`docs/architecture/contracts.md` §4 變更紀錄（v0.2–v0.6）。
- **驗收數字**：`docs/acceptance/`。
- **架構原文**：`docs/architecture/architecture-v0.2.md`，使用者提供，不直接修改；偏離架構時以 ADR 記錄。
