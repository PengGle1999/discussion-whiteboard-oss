# 安全回報 / Security reporting

## 回報管道 / Reporting channel

一般問題使用 Issues。漏洞使用 GitHub 的 **Security → Advisories → Report a vulnerability** 私密回報；公開倉庫建立後須由維護者確認此功能已啟用。若按鈕尚未提供，只在一般 Issue 詢問私密聯絡方式，不公開漏洞細節。
Use Issues for ordinary problems. Report vulnerabilities privately through **Security → Advisories → Report a vulnerability**. This channel must be enabled and verified when the public repository is created. If unavailable, ask for a private contact route without posting vulnerability details.

請提供受影響版本、重現條件、影響及合成範例。不要提供有效憑證、私人文件或其他人的資料。尚無回覆時限或付費獎勵承諾。
Include affected versions, reproduction conditions, impact and synthetic examples. Do not send active credentials, private documents or other people's data. No response-time or bounty commitment is currently offered.

## 支援範圍 / Support scope

目前只有開發中的本機版本，尚無正式長期支援版本。不要把服務對外開放；不宣稱同帳號惡意程式隔離。維護者會依可重現證據處理，不以歷史測試取代當前安全評估。
Only the local development version is maintained; there is no stable LTS release. Do not expose the service publicly. It does not provide isolation from malicious software running as the same OS user. Historical tests do not replace current security assessment.

請只在自己的隔離資料與環境進行測試。授權撤銷不能收回已交付給 AI 的內容，也不能收回已送出的通知。
Test only in your own isolated environment. Revocation cannot recall data already delivered to an AI or notifications already queued.

See [data and safety](docs/data-and-safety.md). Update when supported versions, reporting channels or security boundaries change.

## 公開準備中的相依通報 / Pre-publication dependency findings

2026-11-21：應用與 Excalidraw 獨立建置工具的鎖檔掃描均為 **0 critical／0 high／0 moderate／0 low**。這是指定版本、指定日期的已知通報結果，不代表沒有未知漏洞，也不是安全認證。正式執行環境的套件未由候選驗證自動替換。
On 2026-11-21, both the application and separate Excalidraw build-tool lockfiles reported **0 critical / 0 high / 0 moderate / 0 low** known advisories. This is a dated result for specific versions, not proof of no vulnerabilities or a security certification. Candidate validation did not replace the existing runtime installation.

完整驗證範圍、歷史修補與未完成事項見 [相依與重建驗證](docs/security/publication-dependency-review.md)。
See [publication candidate verification](docs/security/publication-dependency-review.md) for remediation, evidence and remaining limitations.

## 已啟用的公開倉回報管道 / Enabled public-repository reporting

2026-11-29 已透過 GitHub API 核對 Issues 與私密漏洞回報啟用。一般問題：[Issues](https://github.com/PengGle1999/discussion-whiteboard-oss/issues)；漏洞：[私密回報](https://github.com/PengGle1999/discussion-whiteboard-oss/security/advisories/new)。

Verified through GitHub API on 2026-11-29: Issues and private vulnerability reporting are enabled at the links above. Do not post vulnerability details in public issues.

## 更新查詢 / Update checks

手動查詢與使用者自行開啟的啟動查詢只讀固定公開倉庫的 GitHub Release 資訊，不送白板資料、憑證或 referrer。GitHub 可見連線 IP 與一般請求資訊。每次頁面生命週期最多一次自動查詢，不輪詢；失敗不自動重試。版本須通過數字格式檢查，連結由本機組合，不採用遠端 HTML 或網址。此功能不安裝、不執行命令、不修改白板資料。開關隨設定檔共用；共享該設定檔的瀏覽器亦會沿用。

Manual and opt-in startup checks query only this public repository's release metadata, without board content, credentials or referrer. GitHub sees connection metadata. One startup check per page lifetime, no polling or automatic retries. Only validated stable numeric versions are accepted; links are constructed locally and remote HTML/URLs are never executed. No installer, command execution or board mutation. Opt-in follows the selected settings profile, including other browsers sharing it.
