# 公開候選相依與重建驗證 / Publication candidate verification

Verified 2026-11-21. This records a local source-release candidate, not a published repository, deployment, or security certification.

## 修補 / Remediation

Both the application lock and the separate Excalidraw build-tool lock report **0 critical / 0 high / 0 moderate / 0 low** in fresh `npm audit --json` results. The preceding candidate had 8 moderate / 4 low application entries and 2 moderate build-tool entries. Counts are affected package entries, not independent exploits.

| Area | Selected version / action |
|---|---|
| MCP SDK / Vite | 1.32.2 / 8.3.8 retained from the preceding candidate |
| Hono / Node adapter | 4.13.19 / 2.1.11 overrides |
| Vitest | 4.1.12 |
| fast-uri / ip-address | 3.1.9 / 10.7.6 |
| KaTeX | 0.18.2 |
| ExcelJS | 4.4.0 retained; nested UUID overridden to 11.1.1, preserving CommonJS support |
| Excalidraw build | esbuild 0.25.12; esbuild-sass-plugin 3.3.1; Sass and sass-embedded 1.97.3 |

Earlier DOMPurify, lodash-es, source-map-js, nanoid, body-parser, undici and zod overrides remain pinned in package.json. No forced audit fix or ExcelJS downgrade was used. The original installed dependencies and running user service were not replaced.

## Evidence / 證據

- New application and build-tool locks: zero known advisories, including development dependencies. No severity filtering or advisory waiver.
- Fresh application installation in the isolated public-source candidate: `npm ci --ignore-scripts`, 620 installed packages, passed.
- Consumer type checking, browser production build and shared-service build: passed in both the dependency candidate and clean public-source candidate.
- Browser unit regression: 160 files / 1,611 tests passed (157 source files / 1,592 tests plus 3 configuration/shared-service files / 19 tests), with one worker. Assertions were retained.
- Initial sandbox execution failed before tests because Windows denied temporary-file rename. An unrestricted run in the same isolated candidate reached tests; parallel execution exposed short-deadline/canvas-shim timing failures. The 30 affected-suite tests passed individually, followed by the complete bounded-worker regression. This is not proof that unrestricted parallel execution is reliable.
- Vitest explicitly collects TypeScript browser/config/service tests. Node-only rebuild tests no longer run through the browser test runner. Default worker count is one; explicit command-line overrides remain possible.
- Nine Node tests passed in the clean candidate: UUID undersized-buffer rejection, Excel conditional-format round trip, KaTeX untrusted-link refusal, portable fixture confinement, two official MCP STDIO/owned-listener tests and two source-rebuild rejection tests.
- The UUID rejection test failed against the previous dependency and passed with 11.1.1; it does not merely check a version string.
- New Excalidraw development and production builds succeeded from the fixed patched upstream source. Declarations were freshly emitted with `--noCheck`; consumer type checking passed. Declaration emission is not an upstream type-check pass.
- Browser on an isolated local port: synthetic board loaded, Chinese/Latin text rendered, Undo removed it and Redo restored it. No user board was read or modified. This is a smoke test, not the complete document-format matrix.
- The final archive differs from the browser-tested archive only in third-party notice text; every executable/font/type member hash was compared. Its SHA-512 integrity is recorded in the lock and was verified by clean installation.

## Source distribution / 原始碼公開範圍

The prepared source snapshot uses an explicit file list: application and service sources, tests, launcher, current public documentation, contribution/reporting templates, license files, and one selected Excalidraw archive with its patch, source identity and build locks. It excludes Git history, private governance/configuration, runtime databases, real documents, logs, installed dependencies and generated application bundles. Test fixture roots follow the checkout while retaining fixed directory allowlists and existing environment guards.

`LICENSES/dependency-inventory.json` records both locks and hashes of installed notice files. Package metadata alone is not legal certification. The three metadata omissions were checked against installed MIT notices (fuzzy, khroma) and the author's MIT/X11 commit for buffers; its runtime entry hash matches the installed file. Excalidraw upstream MIT and the bundled font notices remain separate from the project's AGPL license.

## Additional legacy-tool checks

The startup argument test now runs through `npm run test:checkpoint-startup`: Rolldown emits separate JavaScript modules, preserving the service entry guard. Both existing tests passed in the working checkout and clean candidate; extra arguments were rejected without output creation. Direct Node previously failed on extensionless TypeScript imports.

The optional Windows metadata and protocol tests passed all 6 cases under an explicitly approved, one-time process-scoped `RemoteSigned` run. Fresh post-test readback confirmed effective `Restricted`, all five scopes `Undefined`, and no process policy environment value. No persistent policy was changed; normal helper startup and the full disk suite are not established by this result. See [startup test and policy evidence](../testing/checkpoint-startup-tests.md).

## Boundaries / 尚未完成

Zero known advisories does not establish absence of undisclosed vulnerabilities or safe arbitrary document processing. Fresh-machine and Linux/macOS acceptance, complete document/Mermaid UI acceptance, Codex Security review, repository creation/private-reporting settings and final publication remain separate steps. npm deprecation warnings and Vite bundle-size/future-loader warnings remain; they are not hidden or counted as vulnerability findings.

Update when the lock, vendored archive, build tooling, snapshot contents or validation changes.
