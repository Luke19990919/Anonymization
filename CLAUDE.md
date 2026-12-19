# AI 協作規則

給在這個 repo 工作的 AI 程式助理（Claude Code 等）。只列「每次都成立、而且和工具預設行為不同」的規則；分工見 [docs/team/roles.md](docs/team/roles.md)。

## 這是隱私產品

- 任何改動都不能讓沒分析完、沒通過檢查的畫面送出。拿不準時偏向遮蔽或暫停，不要放行。
- 不得放寬 `tests/privacy-egress` 的測試，也不得為了讓測試通過而改預期的遮蔽結果；要改預期，先說明理由並取得 PM 同意。
- 漏遮的判定只能來自 repo 內的 harness 或記錄了 commit sha 的執行結果，scratch 的複本只能拿來診斷。
- 規則改動會改變 policy 指紋：模型要用新的匯出重新訓練，不得重新簽署 manifest。

## repo 是公開的

- 只用合成假資料。不得提交真實畫面、截圖、影片、OCR 原文、模型權重或秘密。
- 測試字串用明顯虛構的值。不得取自開發者自己的帳號名稱、email、使用者名稱或機器名稱。
- 不得寫入絕對路徑、部署網址、存取控制的網域或任何個人識別資訊。
- 真實網站和品牌的名稱不進 repo；重現頁面用虛構品牌。
- push 前檢查新增的行和 commit 訊息，確認沒有以上內容。

## 改動與文件

- `git add` 用明確的檔案路徑，不要加整個目錄；commit 前看 `git diff --cached --stat`。
- 成員不 commit、不 push，由 PM 整合（見 roles.md）。
- 改變行為、介面、安全、授權或驗收標準的決定寫成 ADR（`docs/decisions/`）。
- 改動讓文件失真時，同一個 PR 一起改：README、PROJECT_STATUS.md、tech-stack.md、contracts.md、ui-spec.md。
- 改介面契約（`docs/architecture/contracts.md`）前先通知 PM。
- 改常數或符號前，先在整個 repo 搜尋用到它的地方（包括 tests、deploy、apps/web）。

## 語言

文件、UI 文案用繁體中文；commit 訊息和 PR 用英文；程式中的識別字用英文。
