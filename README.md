# shift-scheduler（藥局排班 App）

規劃與決策：[`docs/排班軟體-規劃.md`](docs/排班軟體-規劃.md)　·　Spec：#1

## 一次性環境設定

在**另外開的終端機視窗**執行（輸入的值只會寫進本機 `.env`，不會進 git）：

```bash
./scripts/setup-wizard.sh
```

可重複執行；已完成的步驟會詢問是否跳過。

## 開發

```bash
npm install
npm run dev          # 本機 http://localhost:5173/shift-scheduler/ （沒設 VITE_GAS_URL 時用假名示範資料）
npm run check        # 型別檢查 + 測試
npm run deploy:gas   # 打包並推送 Apps Script，更新既有網頁應用程式部署（網址不變）
```

推到 `main` 後 GitHub Actions 自動部署到 GitHub Pages（Apps Script 網址取自 repo 變數 `GAS_URL`）。
T1 尚無登入：網址加 `?me=<人員 id>` 模擬「我」。
