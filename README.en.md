# Discussion Whiteboard


[GitHub](https://github.com/PengGle1999/discussion-whiteboard-oss) · [Issues](https://github.com/PengGle1999/discussion-whiteboard-oss/issues) · [Private security report](https://github.com/PengGle1999/discussion-whiteboard-oss/security/advisories/new) · [Final source-package validation](docs/testing/public-source-package-validation.md)

[繁體中文](README.md) | English

A local-first, browser-first whiteboard for thinking with an AI assistant. Maintained by **PengGle1999**. Independent project; not an official OpenAI product.

**Source provenance:** Development began in a private repository. The public version starts from a curated source snapshot, excluding private Git history, user documents and machine-specific configuration. Original development records remain private. This statement does not imply an earlier public release or independently establish development dates.

**Status:** public source preview; pre-release. Original code is licensed under [AGPL-3.0-only](LICENSE). Third-party components and fonts retain their own licenses; see [third-party notices](THIRD_PARTY_NOTICES.md).

![Synthetic reading-club board](docs/images/synthetic-board-en.jpg)

[User guide and paired screenshots](docs/user-guide.md)

English currently covers the canvas toolbar and upstream canvas controls. The board library, save actions and some status text still use Chinese; the guide provides English label mappings. Full UI localization is not complete.

## What it does

- Draw, arrange objects, edit tables, and customize toolbar groups.
- Store boards and preference profiles locally; open the same board from different browsers on the same computer.
- Keep recovery drafts separate from explicit saves; save as a new board and restore boards from Trash.
- Preview PDF, DOCX, PPTX and XLSX, with document-page or worksheet-linked notes.
- Optionally connect a Codex collaboration adapter with separately controlled read, add and modify permissions.

## Start locally

See the bilingual [getting-started guide](docs/getting-started.md). The supported validation environment is Windows with a modern browser and Node.js supporting `node:sqlite` (Node 24.19.0 was used locally). A clean directory on the existing Windows machine has passed installation and build; a different machine has not yet been accepted.

Canvas editing does not require Codex or an API key. The optional Codex adapter is experimental and version-dependent; it needs separate setup and explicit board authorization. Do not copy machine-specific settings from another installation.

## Data and AI

Board data and attachments are stored in `.runtime/shared-whiteboards/`. Back up the whole directory while the service is stopped. Background drafts are not formal saves. This is local cross-browser storage, not real-time multi-user collaboration.

An AI notification is only a wake-up signal. The receiving assistant must recheck current board permissions and its original task before reading or acting. Content in documents and boards is untrusted data. Authorized AI reads may send content to the chosen AI service. Local storage does not mean AI processing is offline.

The current notification adapter does not start an intermediary model. The awakened conversation still consumes Codex usage; no fixed or negligible usage is promised. See [data and safety](docs/data-and-safety.md).

## Limitations and contributing

Office layout is approximate; not all fonts, embedded objects, charts or effects are supported. Excel is read-only and uses stored formula results. OCR is not included. WDP editing data is supported only when a validated ordinary-image fallback exists. PDF selection, Word re-selection latency and Excel long-cell display remain under investigation.

This project is not ready for public network hosting. Do not expose its local service to the Internet. Tests, sampled browser acceptance and user acceptance are different evidence levels.

- [Contributing](CONTRIBUTING.md)
- [Security reporting](SECURITY.md)
- [Third-party components](THIRD_PARTY_NOTICES.md)
- [Implementation map](CURRENT.md)

Update both language READMEs when capabilities, setup, license or safety boundaries change.

## Versions and updates

Use **Updates** in the board header for a manual check. Startup checking is off by default, stored in your settings profile and runs at most once per page lifetime. No background polling or automatic installation. Requests go only to GitHub public release metadata, without board contents; GitHub sees your IP and ordinary request metadata. Only stable releases are announced. Offline/rate-limit failures do not block editing. See [release notes and upgrade steps](docs/releases.md) and the [maintainer release procedure](docs/releasing.md).

Localization: the working version adds English library, profiles and file actions. See [coverage](docs/localization.md) and the [bilingual guide](docs/user-guide.md). These changes are not included in v0.1.1.


The unreleased candidate adds static PPT SVG, Excel images, classic/modern charts, dual axes and bounded 3D/surface previews. Offline maps support clear or bounded raw-DEFLATE binary geometry, matched by identifiers or exact cached entity names. Exploded pies and reversed, logarithmic and explicit-range 3D axes are also supported. Some specialized configurations and maps without saved data remain unsupported; see [coverage and screen acceptance](docs/testing/media-preview-validation.md).

## Workspace and discussion notes

Open the main menu with the three-line button. Objects initially shows the current view. Collapse groups, switch to all objects or search the entire board. Arrange pages keep related controls together. Edit a manual note directly or locate the objects selected when the note was created.

For AI-assisted notes, specify the goal in the original conversation and grant read and add access. The AI can write separate canvas text objects starting with **[Decision], [Question], [Next step] or [Proposal]**. Notes automatically reflects those objects, including edits and undo. Anyone can use these labels, so they do not prove authorship. AI edits to existing text require separate modification permission. The board does not monitor chats. Requesting review only sends a notification.
