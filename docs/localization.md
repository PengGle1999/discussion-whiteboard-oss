# Interface language coverage / 介面語言範圍

Working changes after v0.1.1; not included in that tag. / 本頁描述 v0.1.1 後的工作版本，尚未包含在該標籤。

| Area / 區域 | Coverage / 範圍 |
|---|---|
| Library / 白板清單 | Language selector, dates, sorting, pinning, drafts, Trash and both deletion confirmations / 語言、日期、排序、釘選、草稿、垃圾桶與兩次刪除確認 |
| Profiles / 設定組 | Selection, sharing, creation, apply and failure explanations / 選用、共用、建立、套用與失敗說明 |
| File menu / 存檔選單 | Save, Save as, Leave, recovery dialogs and fixed save statuses / 儲存、另存、離開、復原與固定存檔狀態 |
| Header and help / 標題與說明 | Title, controls, keyboard/mouse guide; existing Ribbon translations / 標題、控制項、鍵盤與滑鼠說明；既有功能區翻譯 |
| Collaboration / 協作 | Read/add/modify controls, permission explanation and review notification translated; summary cards and batch-operation details remain / 讀取、新增、修改控制、授權說明與查看通知已翻譯；重點卡與批次操作細節仍待續補 |
| Checkpoints / 節點 | History and restore confirmations, automatic checkpoint warnings translated; service, storage and cleanup controls remain / 歷史、還原確認與自動節點警告已翻譯；服務、儲存與清理控制仍待續補 |
| Document failures / 文件失敗提示 | Fixed PDF/Office/Excel parser errors in canvas controls and PDF preview translated; attachment operations and other document UI remain / 畫布控制與 PDF 預覽的固定 PDF／Office／Excel 解析錯誤已翻譯；附件操作與其他文件介面仍待續補 |
| Accessibility / 無障礙 | Updated labels in the above controls; no full accessibility or narrow-screen English audit / 上述控制項標籤已翻譯，未宣稱完整無障礙或英文窄螢幕驗收 |

The active profile owns the existing language preference. Before opening a board, the library uses the browser's last choice. Profile changes notify mounted controls. Failed browser writes keep the current session usable; this does not claim durable saving. Board names, profile names and imported contents are data and are never automatically translated.

語言沿用既有設定組偏好；未開白板時，清單使用該瀏覽器上次選擇。切換設定組會更新畫面。瀏覽器寫入失敗仍保留本次使用的選擇，但不宣稱已持久保存。白板名稱、設定組名稱與匯入內容不自動翻譯。

## Evidence / 證據

- 2026-12-06: second-batch targeted regression: 8 files / 38 tests passed; typecheck and build passed. English history still requires restore confirmation, expired permissions remain disabled, and browsing errors retain the source. Static review found two missing render translations; both were fixed and retested.
- 隔離本機合成白板已驗中→英切換及重載，未連線的授權與查看按鈕保持停用；未操作真實 AI 授權或還原使用者白板。完整格式／跨機驗收不在本次證據內。

![English collaboration controls, synthetic board](images/collaboration-en.png)


- 2026-12-02: library Chinese → English, page reload, profile dialog, English board entry, Save success, Leave/Cancel and Chinese switch-back observed in an isolated local instance. No user document or live AI grant was used.
- 新增測試涵蓋名稱保留、英文刪除說明、同步／重掛載、設定組切換、儲存受限及英文滑鼠說明。首輪全套 163 檔／1623 項通過；審查補強後定向 22 項及最新型別／建置通過。
- 本頁不是另一台電腦的驗收結果。拖放失敗仍待該電腦截圖與重現。

Update this matrix when a translated surface or its verification scope changes. / 翻譯範圍或驗證範圍改變時更新。
