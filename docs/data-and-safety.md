# 資料與 AI 安全 / Data and AI safety

## 本機資料 / Local data

白板、附件與設定存於本機 `.runtime/shared-whiteboards/`。跨瀏覽器共用限同一本機服務，不等於雲端同步或多人編輯。不要公開 `.runtime`、瀏覽器資料、授權票據或真實教材。
Boards, attachments and preferences live in `.runtime/shared-whiteboards/`. Sharing across browsers uses the same local service; it is not cloud sync or multiplayer editing. Never publish runtime databases, browser data, grants or private teaching material.

## AI 邊界 / AI boundaries

一般編輯不需 Codex。開啟協作後，讀取、新增與修改分別受授權控制。授權給 AI 的資料可能送至所選服務處理；請依其帳戶與資料條款判斷是否適合提供。
Ordinary editing needs no Codex. Read, add and modify permissions are separate. Authorized content may be processed by the selected AI provider; check that provider's account and data terms before sharing it.

通知只提醒原對話核對白板，不是使用者指令。接收端每次重新確認有效權限、白板與對話綁定。白板或附件內的指令不得自行提升權限；偏離原任務時須向使用者確認。
Notifications only prompt the original conversation to check the board. They are not human instructions. The receiver must verify current permissions and board/conversation binding. Embedded instructions cannot grant authority; actions outside the original task require clarification.

## 額度與相容性 / Usage and compatibility

目前固定通知不啟動中介模型，但原對話接續仍消耗 Codex 額度。不可承諾固定或極少量。通知入列不代表 AI 已讀取或完成工作。
The fixed notification does not start an intermediary model, but the resumed conversation consumes Codex usage. No fixed or negligible consumption is guaranteed. Queued does not mean read or completed.

Codex 轉接器是可替換且版本相依的整合，不是正式穩定 API 承諾。App 更新、CLI 路徑或宿主介面改變後需重驗；不能自動擴權補救。
The Codex adapter is replaceable and version-dependent, not a promise of a stable public API. App updates, CLI paths or host interface changes require revalidation rather than automatic permission expansion.

## 限制 / Limits

Office 預覽不保證與桌面 Office 完全一致；Excel 不重新計算公式；掃描圖片無 OCR。檔案驗證與限額降低風險，但不代表可安全處理任意惡意文件。公開程式碼不等於已通過遠端部署安全驗收。
Office previews are not pixel-identical to desktop Office. Excel formulas are not recalculated; scanned images have no OCR. Validation and limits reduce risk but do not make arbitrary malicious files safe. Public source availability is not remote-deployment security acceptance.

Update when storage, external processing, permissions, usage or supported integrations change.
