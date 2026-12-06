# File compatibility and preview validation / 檔案相容性與預覽驗證

This is a scoped evidence record, not a claim of complete platform support. Update it when a platform/version is retested.
本頁區分測試回報與開發端驗證，重測時更新版本與範圍。

## Scope: defects versus test environments / 問題範圍與測試環境

Classify these issues by file content, parser/guard, preview rendering, feedback and control geometry. Linux and Windows are evidence environments, not separate defect categories. A report from one OS does not make the issue OS-specific or exempt another OS from investigation. Only discriminating evidence can establish an OS-specific cause.

問題依檔案內容、解析／檢查、預覽、結果訊息與控制列定位分類；Linux／Windows 是驗證環境，不是忽略另一平台的理由。前述 Word CSS 與 PPT 印表機設定誤判已用原附檔在 Windows 重現。PPT SVG、Excel 部分物件未呈現與誤導訊息，也應列為共用相容性問題／待核驗項目，不預設為 Linux 限定。

Maintain one shared issue and fix, with Windows and Linux verification results recorded separately. Untested environments remain unverified, not assumed unaffected or passed. The historical filename is retained to avoid breaking existing references.
每個問題維持同一修正主線，分別記錄 Windows 與 Linux 的驗證；未測環境標為未驗，不能視為無問題或通過。保留既有文件路徑以免斷鏈。

## Linux report — v0.1.1 / Linux 回報

Reported on 2026-12-06 by the user from a collaborator's test. Tested release: v0.1.1 (`b76e3f0`), clean Linux x86_64 installation, Node 24.22.3, npm 11.19.1, Chromium 141. Execution time was not independently verified.

- PDF: canvas display and save/reopen passed.
- Excel: cell reading, sheet switching and save/reopen passed. Browse worksheet controls twice fell outside a 1440×900 viewport; enlarging the window allowed access.
- Word: a python-docx single-paragraph file was retained as an attachment but rejected as external content.
- PowerPoint: a python-pptx title-only slide was retained but rejected as unsupported embedded content.

## Working fixes / 尚未發布的修正

- Word: docx-preview emits a CSS tab escape (`\9` before a closing double quote) for numbering styles. Normalize only this escape in the validation copy; other escapes, imports and external URLs remain rejected. Rendered CSS is not rewritten.
- PowerPoint: allow only bounded `ppt/printerSettings/printerSettings[1-9]\d*.bin` metadata, analogous to the existing Excel exception. No printer operation or binary execution is introduced. Other embedded binaries remain rejected.
- Excel: measure controls and constrain them to the canvas area; remeasure after wrapping or entering/leaving browsing. A regression covers 1440×900 and a smaller canvas.

## Verification boundary / 驗證範圍

- Two original user-supplied synthetic files reproduced the two separate guard failures in local diagnostics. They were not copied into the public source package.
- 7 test files / 33 tests, typecheck and build passed after the fixes. Static review found no P1/P2 issue in the bounded changes; it does not replace browser verification.
- Windows in-app browser, isolated port 4187: the original DOCX and PPTX source-card previews rendered; after Save and Reload both images loaded (DOCX 1236×1600, PPTX 1600×1200). PowerPoint canvas rendering was also observed.
- Linux retest of the fixes remains pending. Excel control placement with real wrapping/error text and browsing transitions still needs browser-level acceptance. This is not a full Office compatibility matrix.

## Reported size and structure boundaries — v0.1.1 / 回報的大小與結構邊界

Recorded 2026-12-06 from a follow-up collaborator report supplied by the user. These are release v0.1.1 observations, not a retest of the unpublished fixes above. Boundary fixtures, raw logs, hashes and exact generator versions were not supplied for this follow-up; execution time is unknown. Do not extrapolate first-page rendering to all-page fidelity.
以下為使用者轉述的公開版實測；本輪僅記錄，未自行重跑。附件保存與畫布預覽是不同結果。

| Scope / 項目 | Reported observation / 回報結果 | Interpretation / 判讀 |
|---|---|---|
| Attachment / 附件 | 24.95 MiB PDF stored and downloaded unchanged; 25.05 MiB rejected without an attachment / 前者可保存與原樣下載，後者拒絕且未建立附件 | Report states a 25 MiB per-file cap; storage success does not establish preview support / 回報指出單檔上限為 25 MiB，能存不等於能預覽 |
| PDF size / PDF 大小 | 4.99 MiB rendered page 1; 5.02 MiB retained only as original / 前者顯示第一頁，後者僅保留原檔 | Preview boundary is separate from attachment limit / 預覽與附件限制分開 |
| PDF pages / PDF 頁數 | 100 pages rendered page 1; 101 pages retained only as original / 100 頁樣本可顯示第一頁，101 頁只留原檔 | Does not establish rendering of every page / 未代表逐頁驗收 |
| Excel dimensions / Excel 維度 | Separately: 10,000 rows, 256 columns, 100 sheets readable on canvas; each +1 retained only as attachment / 分別測試上述邊界，各多 1 則只留附件 | Not one workbook simultaneously reaching all maxima / 不是同一工作簿同時達到各項上限 |
| Excel dense numeric sample / 密集數字表 | 24,763 cells rendered; 24,764 blocked / 前者可顯示、後者被擋 | Report attributes this to internal-structure limits; not a fixed cell-count cap. Exact guard/log not independently checked / 回報歸因內部結構限制，不應記為固定格數上限，尚未核對具體 guard 與原始 log |
| PowerPoint pages / PowerPoint 頁數 | With another generator, a 100-slide text/color-block deck rendered slide 1; 101 retained only as original / 更換產生工具後 100 頁可顯示第一張，101 頁僅留原檔 | Earlier one-slide printer-metadata rejection is a separate compatibility issue / 先前單頁印表機設定誤拒與頁數限制分開 |
| Word pages / Word 頁數 | One-page plain-text samples from two generators stored as attachments but previews blocked / 兩種工具的單頁文字樣本皆可保存但預覽被擋 | Reliable page boundary not established / 尚無可靠頁數界線 |

**Open diagnostic issue:** the file-selection flow sometimes displays `attachment-import-failed` after a preview limit is reached, although the original attachment has already been saved. Do not infer upload/storage failure from that message alone. Track attachment persistence, preview outcome and canvas insertion separately; the misleading feedback still needs reproduction and correction.

**待處理訊息問題：**超出預覽限制時，有時顯示 `attachment-import-failed`，但原檔已保存。必須分辨「附件保存／預覽／加入畫布」三個階段；目前只記錄回報，尚未修正或驗收此訊息。

## Reported content-complexity comparison — v0.1.1 / 複雜內容對照回報

Reported by the user on 2026-12-06 from a collaborator's v0.1.1 test: 32 small files, adding one content type at a time and then testing mixed variants. All 32 were retained as attachments. This is reported evidence, not an independently repeated test or acceptance of the unpublished fixes. Exact execution date, fixture matrix, generators, raw logs and hashes were not supplied. The report mentions PNG/SVG comparison files, but they were not attached to this message.
使用者轉述 32 份小檔對照，全部可存附件；本輪只記錄，不自行重測，也不推定未提供的逐檔組合與結果。

| Format / 格式 | Observed / 回報結果 | Boundary / 判讀限制 |
|---|---|---|
| PDF and PowerPoint / PDF 與 PPT | URL text, ordinary hyperlinks, embedded PNG/JPG and tables did not block canvas display / 網址文字、一般超連結、內嵌 PNG／JPG 與表格未阻擋畫布顯示 | External image links were NOT tested. This does not establish link navigation or full layout fidelity / 未測外部圖片連結，也不代表連結可點擊或排版完整還原 |
| PowerPoint SVG / PPT 內嵌 SVG | Same-slide comparison: PNG/JPG displayed, SVG prevented the whole slide from appearing; original remained downloadable / 同張投影片改用 SVG 後整頁不顯示，原檔仍可下載 | Current source explicitly rejects SVG/SVGZ package entries, consistent with the report; exact fixtures remain unavailable. No SVG support or relaxed security check is implemented / 現行套件檢查拒絕 SVG／SVGZ，與回報相符；未取得對照檔核驗，未開放 SVG |
| Excel supported content / Excel 可見內容 | Hyperlink text, tables, merged cells and saved formula results were visible / 超連結文字、表格、合併儲存格及公式已存結果可見 | Saved results, not formula recalculation; does not establish hyperlink navigation / 不代表公式重算或超連結導航 |
| Excel images and charts / Excel 圖片與圖表 | Did not fail the entire sheet, but the objects themselves were absent from preview / 不使整表失敗，但預覽缺少圖片與圖表 | Partial preview omission, not attachment upload failure / 屬部分內容未呈現，不是附件上傳失敗 |
| Word / Word | Plain-text controls already failed; variants with URLs, images or tables also failed / 純文字對照與加入網址、圖片、表格的樣本皆失敗 | Cannot attribute failure to an added content type; retest the corrected baseline first / 無法歸因於某種新增內容，應先重測修正版純文字基準 |

Follow-up: obtain the PNG/SVG comparison pair before precise reproduction; keep unsupported-content feedback separate from storage failure and partial-preview omissions. This report does not authorize enabling SVG or expanding file parsers.
後續應取得 PNG／SVG 對照檔重現，並分開呈現附件保存、整頁預覽被拒與部分物件未支援；此次紀錄不等於批准開放 SVG 或擴充解析器。

## Fixture identity / 重現檔案識別

- `check.docx`: SHA-256 `f3fa12706fca0001e93fb322f6342e5fa0693d3b416a9ca5987ee9f58738d68e`
- `check.pptx`: SHA-256 `6b479e7fa27d9de52b4a59ad456bd413457ab5b7a062daf234d73e9660d8b4fc`
