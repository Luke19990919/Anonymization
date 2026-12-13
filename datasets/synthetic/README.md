# 合成資料集（datasets/synthetic）

全部為隨機合成的假資料，不含任何真實個資。姓名由常見姓氏與單字隨機組合；身分證、卡號只要求格式與檢查碼正確，數字隨機產生；卡號使用測試用 BIN 前綴；email 只用 RFC 2606 保留網域（example.com / .org / .net）。

`out/` 已列入 `.gitignore`，產出檔不進 repo，需要時以固定 seed 重新產生。結果可重現：同一個 seed 產生兩次，檔案雜湊完全相同（2026-12-14 驗證）。

## 三份資料集

| 檔案 | 生成器 | 撰寫者 | seed | 場景數 | 用途 |
|---|---|---|---|---|---|
| `out/dev.json` | `src/dev/generate.ts` | AI 科學家（政策作者） | 20261213 | 1600 | 開發與調參 |
| `out/holdout.json`（holdout-A） | `src/holdout/generate.ts` | 獨立標註者 A（沒看過政策程式） | 20261213 | 600 | 第一次盲測；之後**被用來調參**，已不再獨立 |
| `out/holdout-b.json`（holdout-B） | `src/holdout-b/generate.ts` | 獨立標註者 B（沒看過政策程式，也沒看過 A） | 777001 | 600 | 盲測只跑過一次。**已用過，不再當獨立驗收集，也不得依它調參** |
| `out/holdout-c.json`（holdout-C） | `src/holdout-c/generate.ts` | 獨立標註者 C（只讀過 ANNOTATION-GUIDE、schema、fake） | 880123 | 600 | **凍結**：語意模型完成前不評測（eval 預設拒絕） |

各生成器的版型與標註決定，見 `src/holdout/README.md` 和 `src/holdout-b/README.md`。

## 產生指令（在專案根目錄執行）

```bash
npx -y tsx datasets/synthetic/src/cli.ts              # dev：seed 20261213，1600 個場景
npx -y tsx datasets/synthetic/src/holdout/cli.ts      # holdout-A：seed 20261213，600 個場景
npx -y tsx datasets/synthetic/src/holdout-b/cli.ts    # holdout-B：seed 777001，600 個場景
pnpm exec tsx datasets/synthetic/src/holdout-c/cli.ts # holdout-C：seed 880123，600 個場景（凍結）
```

不需要手動產生：評測腳本 `tests/routing-recall/eval.ts` 找不到檔案時，會自動以相同 seed 在記憶體中產生並寫入 `out/`，場景內容與 CLI 產生的逐位元相同。

標註規則見 `ANNOTATION-GUIDE.md`（v2，含 ADR-006「可用額度視同餘額」；holdout-C 起適用）。

## 格式

見 `src/schema.ts`。每個場景包含：

- `boxes`：TextBox[]，與 `packages/privacy-core/src/types.ts` 相同。
- `truth[boxId]`：`{ sensitive, kind, optional?, inline? }`。
- `icons`：App 圖示矩形，任何遮罩都不得覆蓋。
- `isPiiForm`：這一頁是否為個資填寫頁。

`kind` 的分類：敏感的有 id_number、phone、email、account、card、password、pii_value、input_value、balance_labeled、balance_unlabeled、notification_text；保留的有 other_amount、notification_meta、label、placeholder、text。

## 限制（請一併閱讀）

- 這是 OCR 之後的文字框，不是影像，所以沒有測到 OCR 本身的漏字、切字錯誤與座標誤差。OCR 雜訊只是用字元替換來模擬（全形數字、O/0、l/1、S/5、B/8、多餘空白）。
- 生成器以範本為基礎。即使由獨立標註者撰寫，版型的多樣性仍遠低於真實 App。
- 三份資料集的標註規則不完全相同，例如信用額度、損益、薪資的歸類。目前政策採用標註者 A 的決定：損益與信用額度是一般金額。
