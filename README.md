# Anonymization：受測者螢幕即時去識別化

可用性測試時，受測者螢幕上的個資、帳戶餘額與通知內容會**在受測者電腦端**即時遮蔽。遮蔽完成後才串流給管理者，原始畫面不離開本機。

> ⚠️ 開發中，尚未通過隱私驗收，請勿用於真實受測者（見 `PROJECT_STATUS.md`）。

## 兩個版本

| 版本 | 位置 | 定位 |
|---|---|---|
| 網頁版 | `apps/web` + `services/signaling`，部署在 Cloudflare | 免安裝試用；遮蔽在瀏覽器分頁內完成 |
| 桌面版 | `apps/desktop` + `crates/` + `native/` | 正式產品（Tauri + Rust），具無障礙樹與原生通知能力 |

為什麼網站行得通、又有哪些限制：見 [ADR-001](docs/decisions/ADR-001-web-edition-on-cloudflare.md)。

## 文件

- 需求 brief：[docs/brief.md](docs/brief.md)
- 技術棧與系統串接（現況）：[docs/architecture/tech-stack.md](docs/architecture/tech-stack.md)
- 系統架構 v0.2（設計藍圖）：[docs/architecture/architecture-v0.2.md](docs/architecture/architecture-v0.2.md)
- 介面契約：[docs/architecture/contracts.md](docs/architecture/contracts.md)
- 團隊分工：[docs/team/roles.md](docs/team/roles.md)
- 決策紀錄（ADR）索引：[docs/decisions/README.md](docs/decisions/README.md)

## 開發

```bash
pnpm install
pnpm test
pnpm --filter web dev          # 網頁版
pnpm --filter signaling dev    # 信令 Worker（wrangler）
```
