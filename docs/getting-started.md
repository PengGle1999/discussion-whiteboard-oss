# 開始使用 / Getting started

## 狀態 / Status

目前為本機預發布版本。2026-11-21 已在同一台 Windows 的全新隔離目錄完成乾淨安裝、建置與回歸；尚未驗證全新電腦或 Linux/macOS。
Local pre-release. Clean installation, build and regression passed in a fresh isolated directory on the existing Windows machine on 2026-11-21. A fresh machine and Linux/macOS remain untested.

## 前置需求 / Prerequisites

- 支援內建 `node:sqlite` 的 Node.js；既有驗證使用 24.19.0。 / Node.js with built-in `node:sqlite`; local validation used 24.19.0.
- npm、現代瀏覽器；建置需保留 lockfile 與指定的 vendor 套件。 / npm, a modern browser, the lockfile and the pinned vendored package.
- 正式公開倉庫網址待建立；不要從示範文字猜測下載位置。 / The public repository URL is not assigned yet.

## 從原始碼建置 / Build from source

目前提供原始碼，沒有一鍵安裝程式。下載並解壓至自己的資料夾後，在含 package.json 的專案根目錄開啟終端機。先確認 `node --version` 與 `npm.cmd --version` 可用；Windows 安裝 Node.js 後需重開終端機。

This is a source distribution, not a one-click installer. Extract it to a folder you own, open a terminal beside package.json, and check `node --version` and `npm.cmd --version`. Reopen the terminal after installing Node.js on Windows.

在確認下載的是維護者提供的版本後，於專案根目錄執行：
After verifying the source, run from the repository root:

```sh
npm.cmd ci --ignore-scripts
npm.cmd run build
node scripts/whiteboard-launcher.mjs --no-browser
```

以上是 Windows 指令；使用 `npm.cmd` 避免 PowerShell 將 npm 解析成被政策阻擋的 npm.ps1，不需修改執行政策。其他平台通常使用 `npm`，但尚未完成本專案跨平台驗收。
These are Windows commands. `npm.cmd` avoids the PowerShell npm.ps1 wrapper without changing execution policy. Other platforms typically use `npm`, but have not been accepted for this project.

前兩步會下載相依套件及執行專案建置；驗證範圍見 [相依審查](security/publication-dependency-review.md)。不要使用 `npm audit fix --force` 修復不明問題。
The first steps install dependencies and build the project. See the [verification scope](security/publication-dependency-review.md). Do not use forced dependency fixes without reviewing the changes.

開啟 `http://127.0.0.1:4173/`。Windows 日後可雙擊 `開啟白板.cmd`；需先有上述建置。保留服務視窗，按 Ctrl+C 停止。關閉瀏覽器不會停止服務。
Open `http://127.0.0.1:4173/`. On Windows, subsequent launches can use `開啟白板.cmd` after building. Keep the service console open; Ctrl+C stops it. Closing the browser does not stop the service.

首次安裝需要網路下載相依；日後一般本機編輯不需 API key。更新版本前先停止服務並備份，不要用新版本資料覆蓋既有 .runtime。
Dependency installation needs network access. Later local editing needs no API key. Stop the service and back up before updating; never overwrite existing .runtime with sample data.

完整操作與合成示範：[操作指南](user-guide.md)。
For everyday operation and a synthetic walkthrough, see the [user guide](user-guide.md).

## 第一次使用 / First use

1. 新增白板，加入幾個圖形或文字。 / Create a board and add shapes or text.
2. 主選單按「儲存」建立正式版本。 / Choose Save from the main menu.
3. 在同電腦另一瀏覽器開啟相同入口及白板。 / Open the same board in another browser on the same computer.
4. 從設定檔選擇共用或獨立偏好；白板與偏好是不同資料。 / Select shared or separate preference profiles; boards and preferences are separate.

請先以不含私人資料的範例驗證。多個視窗衝突時保留畫面並另存，不要覆蓋其他視窗的新版本。
Start with non-sensitive examples. If concurrent windows conflict, retain your work and save a separate copy rather than overwriting newer data.

## 備份與故障 / Backup and troubleshooting

先停止服務，再備份整個 `.runtime/shared-whiteboards/`，包含存在的 WAL/SHM 檔案。不要刪除此目錄來修復啟動問題。
Stop the service before backing up the entire `.runtime/shared-whiteboards/` directory, including any WAL/SHM files. Do not delete it as a startup fix.

```sh
node scripts/whiteboard-launcher.mjs --status
```

只有確認既有服務的身分後才處理連接埠占用；不要任意終止程序。一般編輯不需 AI；AI 協作的跨安裝設定尚待獨立驗收。
Identify the process before resolving a port conflict; do not kill arbitrary processes. Ordinary editing needs no AI; portable AI adapter setup still requires separate acceptance.

詳細本機說明：[local-preview.md](local-preview.md)。更新條件：安裝方式、執行環境或資料位置改變。
Detailed local reference: [local-preview.md](local-preview.md). Update when setup, runtime requirements or data paths change.
