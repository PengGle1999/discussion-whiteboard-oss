# Release procedure / 發布流程

This procedure prepares a reviewable release; no script publishes automatically. 此流程不自動推送、建 tag 或發布。

1. Use the public `discussion-whiteboard-oss` checkout. Review changes and privacy; exclude `.runtime`, personal fixtures, private history and credentials. Keep all third-party notices. / 僅在公開 checkout 核對差異、隱私與授權。
2. Use `MAJOR.MINOR.PATCH` in `package.json` and both root version fields of `package-lock.json`. The tag is exactly `vMAJOR.MINOR.PATCH`; released tags are never moved. The UI imports the package version. / 版本、lock 與 tag 一致，既有 tag 不重寫。
3. Add a bilingual version entry to `docs/releases.md` covering fixes, known limits, validation and migration/rollback. Keep the shared update instructions. / 補中英版本說明、驗證及限制。
4. Refresh `PUBLIC-SNAPSHOT.json` hashes and byte counts for reviewed source changes/new files (exclude the manifest itself); compare its inventory with `git ls-files` after staging. / 清單只含審閱過的來源。
5. Run `npm test -- --maxWorkers 1`, `npm run build`, `node --test scripts/release-check.node-test.mjs`, and `node scripts/release-check.mjs v0.1.1` (replace the version). Run other affected Node tests and browser acceptance separately. / 機器檢查不取代實際畫面與資料驗收。
6. Review exact diff and evidence; commit only release work. Check clean status and target commit. With explicit publication authorization, push that commit and create a new annotated tag on it. Create a GitHub **draft** Release from that existing tag; paste the reviewed bilingual entry and update instructions. / 取得具體發布批准後才推送、建立 tag 與草稿。
7. Verify repository, tag commit, source archive, license/manifest and draft notes, then publish the approved draft. Use a normal Release for the supported update channel; prereleases are opt-in testing and are not announced by this first updater. / 正式 Release 才進入本版通知管道。
8. Read back the published Release and verify the app on an older version detects it. A push or draft alone does not notify release subscribers. / 發布後驗證舊版可發現更新。

Users may subscribe with GitHub Watch → Custom → Releases. The app's manual/startup checks use the fixed repository's `/releases/latest` endpoint, without credentials or board data. Startup checks are opt-in, at most once per page lifetime; there is no background polling or installer. GitHub sees the connection IP and ordinary browser request metadata. Errors/limits do not stop editing. / 啟動檢查預設關閉；GitHub 可見連線 IP 與一般請求資訊，失敗不影響編輯。

Reference: [GitHub releases API](https://docs.github.com/en/rest/releases/releases).

Update this procedure when versioning, packaging, release channel or data migration changes. / 發布或遷移機制改變時同步更新。
