# Release notes / 版本說明

## v0.1.2

### 文件預覽與儲存

- 修正 Word 清單編號與部分文件被誤判為外部資源的問題，改善 PowerPoint 內嵌 SVG 和圖片相容性。
- Excel 新增圖片、離線地圖、曲面、雙軸組合、年月刻度、趨勢線與自訂誤差線預覽。修正等高線色帶範圍，瀏覽時自動將工作表移入可視區。
- 改善附件卡預覽狀態、儲存順序與英文介面。預覽依賴檔內快取，部分圖表簡化呈現，未支援的內容可能只保留原檔。
- Windows 已檢視合成樣本。Linux 在提交 85e0087 通過 22 張工作表的切換、儲存、重開及三份原檔雜湊比對。

### Document previews and saving

- Fixed Word list numbering and false external-resource warnings. Improved embedded SVG and image handling in PowerPoint.
- Added Excel images, offline maps, surfaces, dual-axis combinations, calendar ticks, trendlines and custom error bars. Corrected contour ranges and brought worksheets into view when browsing.
- Improved attachment status, save ordering and English UI coverage. Previews rely on cached data. Some charts are simplified and unsupported files may only be available as downloads.
- Windows checks covered synthetic samples. Independent Linux testing on commit 85e0087 verified switching, saving and reopening 22 sheets and matching hashes for three original workbooks.

### 升級與回復 / Upgrade and rollback

請下載下方 Source code (zip)，依更新說明備份並保留舊版。程式只通知更新，需手動安裝。
Download Source code (zip) below. Keep the previous version and a backup as described in the update instructions. Update notifications require manual installation.

## v0.1.1

Release v0.1.1 — 2026-12-01 / 正式版本 v0.1.1

- Local-first whiteboard with shared local storage, document previews and optional AI collaboration.
- Fix property controls hidden in narrow layouts.
- Add manual update checks and optional startup checks, off by default. No automatic installation.
- 本機優先白板、跨瀏覽器共用本機資料、文件預覽與選用 AI 協作。
- 修正窄版屬性空白；新增手動與選用啟動更新檢查，預設不連線、不自動安裝。

Limitations / 限制：another computer's file-drop failure is awaiting reproduction; a successful local file-picker test does not resolve it. 另一台電腦的拖放失敗仍待截圖與重現。完整英文 UI、跨作業系統驗收仍未完成。 Full English UI and cross-platform acceptance remain incomplete.

Validation / 驗證：All 1,620 tests in 162 files, the release metadata test and consumer type/build checks passed after review fixes. Independent static review addressed overlapping update requests and stale results. Browser acceptance verified manual GitHub lookup and the opt-in control; After publication, a live GitHub check in an isolated UI with simulated installed version 0.1.0 displayed version 0.1.1; the actual 0.1.1 UI reported no newer release. Existing 0.1.0 installations lack this feature and need one manual upgrade. 發布審閱後全套 162 檔／1,620 項與 metadata 測試、型別／建置通過；已修正重疊查詢及舊結果覆蓋。實際畫面已驗手動查詢與開關；發布後已用隔離 UI 模擬已安裝 0.1.0、連線真實 GitHub，顯示新版 0.1.1；實際 0.1.1 顯示無較新版。既有 0.1.0 無此功能，需先手動升級一次。

## 更新方式

1. 儲存白板並停止本機服務，備份 `.runtime/shared-whiteboards/`；不要刪除或以新版本目錄覆蓋這份資料。
2. Git 安裝：確認工作目錄沒有自己的程式修改後，取得指定 Release tag；保留舊版本供回復。ZIP 安裝：在另一目錄解壓新版本，服務停止時複製備份資料到新版本同一路徑，保留原版本與備份。
3. 依 [安裝指南](getting-started.md) 執行 `npm ci --ignore-scripts`、`npm run build`，再啟動服務。不要同時讓兩個版本操作同一資料目錄。
4. 核對版本、原有白板與設定、儲存及重新開啟。失敗時停止新版，以原版本及其備份恢復；資料格式變更須遵循該版遷移說明，不可盲目降版。

## Update instructions

Save and stop the local service. Back up `.runtime/shared-whiteboards/`; never delete or replace it with a fresh checkout. For Git installations, preserve local code changes and obtain the specified release tag. For ZIP installations, extract to a separate directory and copy the backup to the same relative data path while both services are stopped; retain the original and backup. Follow the [installation guide](getting-started.md): `npm ci --ignore-scripts`, `npm run build`, then start. Never run two versions against the same data directory. Verify version, boards, preferences, save and reopen. On failure stop the new version and restore the old version with its matching backup; follow migration notes before any downgrade.
