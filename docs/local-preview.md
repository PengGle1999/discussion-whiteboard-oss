# 本機入口 / Local entry

先依 [安裝說明](getting-started.md)建置，再使用 `開啟白板.cmd` 或 `node scripts/whiteboard-launcher.mjs --no-browser`。服務僅監聽 loopback；保留服務視窗，Ctrl+C 停止。關閉瀏覽器不會停止服務。

Build using [getting started](getting-started.md), then use the launcher. Keep its service console open. Closing the browser does not stop the service; Ctrl+C does.

`node scripts/whiteboard-launcher.mjs --status` 只查詢。連接埠被其他服務使用時，先辨認該程序；不自動殺程序、安裝依賴或更換連接埠。

The status command is read-only. Identify a conflicting listener before taking action. The launcher does not install dependencies, kill processes or silently change ports.

白板與設定共用同一本機 SQLite 資料庫；網址的 `board` 選定白板。服務根目錄的 `.runtime/shared-whiteboards/` 是正式資料。改連接埠不會隔離資料庫。其他視窗先儲存時，舊版本寫入會被拒絕，請保留畫面並另存。

Boards and preference profiles share the local SQLite store. Changing the port does not isolate data. Concurrent stale writes are rejected; preserve your changes and save a separate copy.

「儲存」更新正式白板；背景草稿用於復原。「另存」建立新白板。刪除經使用者兩次確認後進入可還原垃圾桶。不要以刪除資料庫修復啟動問題。

Save updates the formal board; drafts support recovery and Save As creates a new board. User-confirmed deletion goes to Trash. Never delete the database as a startup repair.

Update when launcher behavior or local storage changes.
