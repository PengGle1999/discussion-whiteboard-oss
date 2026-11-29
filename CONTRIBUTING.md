# 貢獻指南 / Contributing

感謝協助改善 Discussion Whiteboard。維護者：PengGle1999。目前為預發布版本，原創程式採 AGPL-3.0-only。提交貢獻時，請確認有權依此授權提供；第三方程式與素材須保留其原授權。
Maintainer: PengGle1999. This is a pre-release project. Original code is licensed under AGPL-3.0-only. Contributions must be provided with the necessary rights under that license; retain the original licenses of third-party code and assets.

## 回報問題 / Report an issue

一般問題使用 Issues。提供版本/commit、作業系統、瀏覽器、最短重現步驟、預期與實際結果。附上合成範例；不要上傳私人白板、原文件、金鑰、授權連結或整份資料庫。安全漏洞請見 [SECURITY.md](SECURITY.md)。
Use Issues for ordinary problems. Include the commit, OS/browser, minimal reproduction, expected and actual behavior. Use synthetic examples; never upload private boards, documents, keys, authorization links or databases. See [SECURITY.md](SECURITY.md) for vulnerabilities.

## 修改範圍 / Changes

先討論涉及資料格式、授權、刪除、網路或新依賴的改動。保持 PR 小而完整，說明問題、行為改變、測試及已知限制。不要順便改 lockfile、重新格式化整個專案或加入本機設定。
Discuss changes to persistence, authorization, deletion, networking or dependencies first. Describe the problem, resulting behavior, checks and limitations. Avoid unrelated lockfile changes, repository-wide formatting and machine-specific settings.

AI 協助的貢獻須由提交者理解、審查並驗證；不把 AI 回覆當作測試證據。第三方素材需有可再散布的來源與授權。
Contributors remain responsible for reviewing AI-assisted work. An AI response is not test evidence. Include provenance and redistribution permissions for third-party material.

## 驗證 / Verification

使用已安裝的相依環境；執行與變更相符的測試。可用命令：
With dependencies installed, run checks appropriate to the change:

```sh
npm run build
npm test -- src/preview --maxWorkers 1
```

此測試命令只涵蓋預覽；其他修改需選對應測試。不得將其標示全套回歸。UI 變更另附實際畫面驗證，授權/儲存變更補拒絕與恢復案例。
The example test command covers previews only, not the full suite. Select relevant tests for other changes. Add browser evidence for UI changes and denial/recovery cases for authorization or persistence changes.

更新條件 / Update when contribution, licensing or verification procedures change.
