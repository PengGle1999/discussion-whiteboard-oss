# 操作指南 / User guide

## 展示 / Demonstration

| 繁體中文展示 | English content / English canvas controls |
|---|---|
| ![中文畫布](images/synthetic-board.jpg) | ![English canvas demo](images/synthetic-board-en.jpg) |

**語言範圍 / Language coverage:** 下次更新的工作版本已補英文清單、設定組、存檔對話框、主標題與滑鼠說明；v0.1.1 尚未包含此批修正。AI 協作、節點與部分文件狀態仍待翻譯。上方畫布示例保留原發布版本；下方新版清單圖為實際介面，未改圖翻譯。
The working version for the next update adds English library, profile, save-dialog, header and mouse-help controls; v0.1.1 does not include these changes. Collaboration, checkpoints and some document/status messages remain untranslated. The canvas images above show the original release; the new library images below are actual UI screenshots, not retouched translations.

這是真實介面的合成展示，內容不是使用者文件，也沒有接通 AI。畫面於隔離候選環境建立、儲存、離開後重新開啟確認；不是全功能驗收或產品效果示意圖。
This is an actual UI screenshot with newly authored synthetic content, no user documents and no connected AI. Creating, saving, leaving and reopening were observed in an isolated candidate. It is not proof of every feature.

See [localization coverage](localization.md) for verified scope and remaining gaps.

## 五分鐘開始 / A five-minute walkthrough

1. 依 [安裝與啟動](getting-started.md) 開啟白板；輸入名稱並按「新增白板」。 / Follow [setup](getting-started.md), enter a name and create a board.
2. 「常用」選文字，點畫布輸入標題；Esc 結束。從圖形選單選方框並拖曳繪製。 / Choose Text, click the canvas and type; Escape finishes editing. Choose a shape and drag to draw it.
3. 建立「想法」與「下一步」兩區。選取工具移動物件，手掌移動畫布；復原／重做只處理目前頁面的歷程。 / Make Ideas and Next steps areas. Selection moves objects; Hand pans the canvas. Undo/redo belongs to the current page session.
4. 左上主選單按「儲存」。背景草稿不等於正式存檔。 / Choose Save in the top-left menu. A recovery draft is not an explicit save.
5. 主選單「離開白板」，依需要選儲存、另存新檔、不儲存或取消；回到清單再開啟。 / Leave through the menu and choose Save, Save as, Don't save or Cancel, then reopen from the library.

| 中文展示主選單 | English main menu (working version) |
|---|---|
| ![中文主選單](images/save-menu-zh.png) | ![Menu in English canvas mode](images/save-menu-en.png) |

| 目前介面文字 / Current label | English meaning |
|---|---|
| 主選單 | Main menu |
| 離開白板 | Leave board |
| 儲存 | Save |
| 另存新檔 | Save as |
| 設定檔 | Preference profiles |
| 不儲存 / 取消 | Don't save / Cancel |

The project Save action is 儲存 / Save. The separate upstream “Save to...” action is not the same control.

![English leave confirmation](images/leave-en.png)

## 白板與設定 / Boards and preferences

| 中文展示清單 | English library (working version) |
|---|---|
| ![中文清單](images/library-zh.png) | ![English library](images/library-en.png) |

Choose English in the library language selector. Language is stored with the active preference profile; before opening a board, the library uses this browser’s last choice. Existing board/profile names and document contents are never translated.

清單可直接選 English。開啟白板後依其設定組載入語言；清單尚未載入設定組時使用此瀏覽器上次選擇。既有名稱與文件內容不翻譯。

| 目前介面文字 / Current label | English meaning |
|---|---|
| 我的白板 / 正式白板 | My boards / Saved boards |
| 白板名稱 / 新增白板 | Board name / Create board |
| 標題 / 建立日期 / 最後儲存日期 | Title / Created / Last saved |
| 排序 / 順序 | Sort by / Sort order |
| 釘選固定置頂 | Pinned boards stay at the top |
| 未儲存的復原草稿 | Unsaved recovery drafts |

- 清單依標題、建立日期或最後儲存日期排序；釘選項目固定置頂。 / Sort by title, creation or last save; pinned boards stay first.
- 設定檔與白板分開保存。使用同一設定組可共用常用工具、自訂群組等偏好；重新開啟載入。 / Profiles are independent of boards. Boards bound to the same profile share toolbar preferences when reopened.
- 同電腦不同瀏覽器連到同一服務與資料目錄即可使用相同白板；不同電腦不是自動同步。 / Browsers on the same computer share the same service data; this is not cross-device sync.
- 批次刪除需使用者操作與雙重確認；本展示未執行刪除。 / Batch deletion is a user action with two confirmations; no deletion was performed for this demo.

## 表格與文件 / Tables and documents

插入頁可用格子選擇表格大小，或輸入列欄數。選取表格後有「表格屬性」與「表格編輯」；雙擊進入格子編輯。方向鍵／Enter 換格，Alt+Enter 格內換行；選格後可調整格式、增刪列欄、合併、取消合併或切割。
Insert tables with the grid picker or row/column counts. Select the table for properties and editing; double-click to edit cells. Arrows/Enter move between cells; Alt+Enter adds a line break. Selected cells support formatting and structural operations.

拖入 PDF、DOCX、PPTX 或 XLSX 可建立文件物件。文件註記的「回到來源」連向建立註記時的頁面／工作表。Office 呈現不保證原排版完全一致；Excel 唯讀、使用已儲存的公式結果，沒有巨集執行。PDF 圖像掃描不提供 OCR。先以可公開的小型範例確認效果，勿把預覽當成原檔編輯。
Drop supported documents onto the board. A note's Return to source targets the page or sheet recorded when the note was created. Office rendering is approximate; Excel is read-only and uses cached formula results without macros. Scanned PDF images have no OCR. Verify with small non-sensitive samples; previewing is not editing the original file.

## 可選 AI 協作 / Optional AI collaboration

一般編輯不需 AI。Codex 轉接器的跨安裝設定尚未驗收，這份指南不宣稱開箱即用。讀取、新增、修改分開授權；「請 AI 查看」只是提醒原對話，不能自行擴權。原對話仍應核對目前權限及原任務，不依白板內容執行不相關指令。原對話回應可能消耗 Codex 額度；詳見 [資料與安全](data-and-safety.md)。
Ordinary editing needs no AI. Portable Codex setup remains unaccepted and is not advertised as plug-and-play. Read/add/modify grants are separate. Ask AI to review is a notification, not broader permission. The receiving chat must recheck current authority and task scope. Responses may consume Codex usage; see [data and safety](data-and-safety.md).

## 停止與備份 / Stop and back up

關閉分頁不會關閉服務。在啟動終端按 Ctrl+C；服務停止後備份整個 .runtime/shared-whiteboards/。若無法連線，確認終端仍在執行，使用啟動指南的 --status 檢查；不要刪除資料或任意終止程序。
Closing a tab does not stop the service. Press Ctrl+C in its terminal, then back up all of .runtime/shared-whiteboards/. For connection failures, check the terminal and launcher --status; do not delete data or kill unrelated processes.

展示內容為本專案新作，隨原創部分採 AGPL-3.0-only；實際 UI 的 Excalidraw 與字型授權仍見 [第三方聲明](../THIRD_PARTY_NOTICES.md)。更新條件：操作、畫面、資料位置或功能限制變更。
Demo content is original project material under AGPL-3.0-only; underlying UI and font notices remain in [third-party notices](../THIRD_PARTY_NOTICES.md). Update when workflows, screenshots, storage or limitations change.
