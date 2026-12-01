# Release notes / 版本說明

## v0.1.1

Release v0.1.1 — 2026-12-01 / 正式版本 v0.1.1

- Local-first whiteboard with shared local storage, document previews and optional AI collaboration.
- Fix property controls hidden in narrow layouts.
- Add manual update checks and optional startup checks, off by default. No automatic installation.
- 本機優先白板、跨瀏覽器共用本機資料、文件預覽與選用 AI 協作。
- 修正窄版屬性空白；新增手動與選用啟動更新檢查，預設不連線、不自動安裝。

Limitations / 限制：another computer's file-drop failure is awaiting reproduction; a successful local file-picker test does not resolve it. 另一台電腦的拖放失敗仍待截圖與重現。完整英文 UI、跨作業系統驗收仍未完成。 Full English UI and cross-platform acceptance remain incomplete.

Validation / 驗證：All 1,620 tests in 162 files, the release metadata test and consumer type/build checks passed after review fixes. Independent static review addressed overlapping update requests and stale results. Browser acceptance verified manual GitHub lookup and the opt-in control; detection of a newer published Release still awaits first publication. 發布審閱後全套 162 檔／1,620 項與 metadata 測試、型別／建置通過；已修正重疊查詢及舊結果覆蓋。實際畫面已驗手動查詢與開關；首次發布後的新版本通知仍待驗證。

## 更新方式

1. 儲存白板並停止本機服務，備份 `.runtime/shared-whiteboards/`；不要刪除或以新版本目錄覆蓋這份資料。
2. Git 安裝：確認工作目錄沒有自己的程式修改後，取得指定 Release tag；保留舊版本供回復。ZIP 安裝：在另一目錄解壓新版本，服務停止時複製備份資料到新版本同一路徑，保留原版本與備份。
3. 依 [安裝指南](getting-started.md) 執行 `npm ci --ignore-scripts`、`npm run build`，再啟動服務。不要同時讓兩個版本操作同一資料目錄。
4. 核對版本、原有白板與設定、儲存及重新開啟。失敗時停止新版，以原版本及其備份恢復；資料格式變更須遵循該版遷移說明，不可盲目降版。

## Update instructions

Save and stop the local service. Back up `.runtime/shared-whiteboards/`; never delete or replace it with a fresh checkout. For Git installations, preserve local code changes and obtain the specified release tag. For ZIP installations, extract to a separate directory and copy the backup to the same relative data path while both services are stopped; retain the original and backup. Follow the [installation guide](getting-started.md): `npm ci --ignore-scripts`, `npm run build`, then start. Never run two versions against the same data directory. Verify version, boards, preferences, save and reopen. On failure stop the new version and restore the old version with its matching backup; follow migration notes before any downgrade.
