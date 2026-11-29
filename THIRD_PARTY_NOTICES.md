# 第三方元件 / Third-party components

本清單是公開準備中的盤點，不是完整授權清查證明。專案授權不取代第三方授權。
This is a release-preparation inventory, not a completed license audit. The project license does not replace third-party licenses.

| Component | Installed version | Package license metadata |
|---|---|---|
| @excalidraw/excalidraw (modified) | 0.18.1 | AGPL-3.0-only modifications; upstream MIT retained |
| @aiden0z/pptx-renderer | 1.4.0 | Apache-2.0 |
| @modelcontextprotocol/sdk | 1.32.2 candidate | MIT |
| docx-preview | 0.4.1 | Apache-2.0 |
| exceljs | 4.4.0 | MIT |
| html-to-image | 1.11.13 | MIT |
| jszip | 3.10.2 | MIT OR GPL-3.0-or-later |
| pdfjs-dist | 6.4.299 | Apache-2.0 |
| react / react-dom | 18.3.1 | MIT |

## Modified Excalidraw

Upstream: https://github.com/excalidraw/excalidraw

Recorded source commit: `a2ec2889babf7d2295469c6d90ebe77fae57df84`.

Current archive: `vendor/excalidraw/excalidraw-0.18.1-public.20261121.tgz`.
Local modifications concern native history/Undo, input, font and toolbar integration; provenance and patches are under `vendor/excalidraw/`.

## 授權檔 / License files

- Original application code: AGPL-3.0-only, [LICENSE](LICENSE).
- Upstream Excalidraw: MIT, [copyright and license](LICENSES/Excalidraw-MIT.txt). Our modifications do not remove the upstream MIT notice. The modified distribution also carries the project's AGPL license.
- Comic Shanns Mono: MIT; Assistant, Cascadia Code, Excalifont, Liberation Sans, Lilita One, Nunito, Virgil and Xiaolai: SIL OFL 1.1. Full notices are in [LICENSES/fonts](LICENSES/fonts).
- [Font provenance](LICENSES/fonts/sources.json) records the notice sources and hashes; [asset inventory](LICENSES/fonts/assets.json) identifies the 468 WOFF2 files in the historical package (including development/production copies). Emoji and Helvetica directories use local/system fonts; no font binaries from those families occur in that inventory.

字型授權不改成 AGPL。再散布時須保留相應版權與授權；修改 OFL 字型另須遵守保留名稱等條件。使用字型製作的白板或文件，不因此自動改成 AGPL 或 OFL。
Font licenses remain separate. Preserve their notices when redistributing; font modifications must also respect OFL reserved-name conditions. Documents and boards created using these fonts do not thereby become AGPL/OFL licensed.

## 可重建來源 / Rebuildable source

[Rebuild instructions](vendor/excalidraw/PUBLIC-REBUILD.md) use the fixed upstream commit and [consolidated patch](vendor/excalidraw/public-source.patch), not the maintainer's temporary overlay or installed modified package. The release candidate is `excalidraw-0.18.1-public.20261121.tgz`.

原始歷史壓縮包保留供私人倉庫追溯；新公開倉庫只應包含目前鎖檔使用的候選及其來源／授權資料。完整相依與資產的發行清單仍須在公開快照產出後再核對，不能把套件 metadata 當成法律或安全認證。
Historical archives remain for private provenance. The new public snapshot should carry only the selected archive and its source/license materials. Recheck the full dependency/asset distribution inventory against that snapshot; package metadata is not legal or security certification.

## Dependency inventory

[Dependency metadata and notice hashes](LICENSES/dependency-inventory.json) cover the application and isolated build-tool locks. Missing npm license metadata for fuzzy and khroma was checked against installed MIT notices. buffers 0.1.1 is byte-identical at its runtime entry to [the author’s MIT/X11 license commit](https://github.com/bitpay/node-buffers/commit/1b745ee35d33eb166e15ef1866073a07c6d7de87). Do not treat an absent metadata field as permission or automatically infer a license. The source snapshot does not redistribute node_modules or generated application bundles.

Update when dependencies, vendored assets or distribution contents change.
