# 發布審閱 / Publication review

Original validation date: 2026-11-21. Source candidate only; no repository has been created or published by this review. Confirmed new repository name: discussion-whiteboard-oss; intended owner: PengGle1999; default branch: main. The original discussion-whiteboard repository remains private with its history unchanged.

## 已核對 / Checked

- Explicit source manifest excludes original Git history, private configuration, runtime databases, user documents, dependencies and build output.
- Both READMEs explain the private-development origin and source-snapshot publication without claiming earlier public history or an independently verified development date.
- The public snapshot includes only the selected rebuilt Excalidraw distribution and its notices. Historical private archives are not part of this release; their separate licensing review is not represented as complete.
- Original code has AGPL-3.0-only; upstream Excalidraw MIT and separate font notices, source patch and build locks are retained.
- Dated dependency, clean-install/build and regression evidence is in [publication verification](publication-dependency-review.md). Zero advisories is not security certification.
- [Setup](../getting-started.md) explains Windows source installation, subsequent startup, stopping and backup. There is no one-click installer. Windows uses npm.cmd without changing PowerShell policy.
- [User guide](../user-guide.md) includes six actual synthetic UI screenshots in paired Chinese/English-content views. Creating text/shapes, saving, leaving and reopening were observed; no real documents or AI connection were used. Screenshots were not AI-generated or retouched.
- README files link to setup, operation, licenses and security. The public snapshot's local Markdown links and manifest hashes are checked when packaged.

## 公開前待確認 / Before publication

- Maintainer reviews the exact source manifest and accepts the clearly stated pre-release scope.
- Create the new repository with main, without copying the original Git history. Verify owner, visibility and commit author privacy before the first push.
- Enable and verify Issues and GitHub private vulnerability reporting. No working reporting-channel claim until verified.
- Recheck the final repository links and application form after a real public URL exists. No usage/popularity claims without evidence.

## 功能與支援限制 / Remaining acceptance boundaries

- English UI localization is incomplete: the toolbar and some upstream controls are translated, while the library, save actions and app status still contain Chinese. English documentation includes label mappings and does not imply full localization.

- A different Windows computer and Linux/macOS have not been accepted. Clean-directory validation on one machine is narrower evidence.
- Portable Codex adapter setup and version-update behavior require separate acceptance. Ordinary editing does not require this integration.
- Complete document-format/Mermaid UI coverage remains open; sampled text rendering and save/reopen do not close it.
- Optional checkpoint service startup under default Restricted policy and the complete disk/deletion suite remain separate. The authorized one-time metadata/protocol test passed six cases without permanent policy changes.
- Codex Security review and the OSS application are not completed. Selecting an interest in the service is not service activation or a submitted application.
- Internet hosting and multi-user deployment are outside this local pre-release's supported scope.

These limits must remain visible if publishing an early source preview. This review is not approval to create, push or publish a repository.

Update after source-snapshot changes, fresh validation, repository creation or release approval.

## Publication readback / 發布讀回

2026-11-29: published the verified r7 source snapshot as root commit `faa7d24a8abc93ed1a97090cd086efc12bcde7cd` in `PengGle1999/discussion-whiteboard-oss`, branch `main`. GitHub API confirmed public visibility, Issues and private vulnerability reporting. Original private repository remains private and its history was not rewritten. The preceding checklist records the preparation stage; current evidence is in [final package validation](../testing/public-source-package-validation.md). This follow-up changes documentation and the manifest only.
