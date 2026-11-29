# 修改版重建 / Modified-package rebuild

此流程取代依賴維護者暫存路徑的歷史 REBUILD 流程。不要覆寫現有白板安裝或原始壓縮包。先在獨立目錄產生候選，再驗證採用。
This replaces historical machine-specific instructions. Build a candidate in separate directories; do not overwrite an existing installation or archive.

## Inputs

- Node.js 24.19.0 and npm 11.17.0 were used for the Windows validation.
- Upstream source commit: `a2ec2889babf7d2295469c6d90ebe77fae57df84` from https://github.com/excalidraw/excalidraw . Download/extract that commit, not the moving main branch.
- Source ZIP SHA-256: `80bdb81e83369f3c455a421197b093cd481fcfa01478ec59348ebbc17977eb52`.
- Apply `public-source.patch` with `git apply --check` first, then `git apply`, from the extracted source root. Use an absolute path to the patch. All 15 modified files are listed in `public-source.json`; the driver verifies their normalized text hashes before loading build tools or creating output.
- Copy `build-tools/package.json` and `build-tools/package-lock.json` into a separate empty tools directory and run `npm ci --ignore-scripts` there. No installation in the upstream checkout is required for the JS/CSS build.
- Install the application's locked dependencies in a separate clean application checkout. Its TypeScript compiler emits the declarations below.

## Build

Run from the application repository root. In these PowerShell examples, assign absolute paths to `$sourceRoot`, `$outputRoot`, and `$toolsRoot`. The output must be outside the source tree.

```powershell
node --max-old-space-size=2048 vendor/excalidraw/maintenance/rebuild-package.mjs $sourceRoot $outputRoot development $toolsRoot
node --max-old-space-size=2048 vendor/excalidraw/maintenance/rebuild-package.mjs $sourceRoot $outputRoot production $toolsRoot
& ./node_modules/.bin/tsc.cmd --project "$sourceRoot/packages/excalidraw/tsconfig.json" --noCheck --moduleResolution bundler --rootDir "$sourceRoot/packages" --outDir "$outputRoot/full-package-dist/types"
node --test vendor/excalidraw/maintenance/rebuild-package.test.mjs
```

The declaration command emits types; `--noCheck` is **not** an upstream type-check pass. The consumer application must subsequently pass its ordinary `tsc --noEmit`, build and tests with the resulting package installed.

The Sass adapter resolves `.module` stylesheet imports explicitly as `.module.scss`, preserving compatibility with the upstream stylesheet naming convention. Environment values are parsed from the fixed upstream source using the separate pinned dotenv dependency. No current shell environment or installed modified package is used as a source overlay.

## Package and verify

Create a new staging directory with:

1. `dist/`: the contents of `full-package-dist/`, including `dev`, `prod` and freshly generated `types`.
2. `package.json`: the upstream package manifest; set the modified distribution's `license` to `AGPL-3.0-only` and include `dist/*`, `LICENSE`, `LICENSES/*`, and `THIRD_PARTY_NOTICES.md` in `files`.
3. `LICENSE`: the application's AGPL text; `LICENSES/Excalidraw-MIT.txt`: the complete upstream MIT notice.
4. `LICENSES/fonts/`: all font license texts and provenance manifests; `THIRD_PARTY_NOTICES.md`: the application's third-party notices.

Run `npm pack --ignore-scripts --pack-destination <candidate-directory>` from staging. Keep the consolidated patch, source identity, build-tool lock and this document alongside the candidate when distributing source.

Use a fresh application directory and point its Excalidraw dependency to the candidate. Generate its lock, then perform a clean `npm ci --ignore-scripts`, `npm run build`, and `npm test -- --maxWorkers 1`. Re-run relevant browser acceptance before runtime adoption. Do not use `npm audit fix --force` as a substitute for compatibility checks.

## Verification scope

2026-11-21: rebuilt both modes with esbuild 0.25.12 / esbuild-sass-plugin 3.3.1 / Sass 1.97.3. Fresh consumer installation and build passed, as did the 1,611 browser unit tests under bounded worker execution. Both dependency locks have zero known audit findings. See [the current evidence and limitations](../../docs/security/publication-dependency-review.md).


2026-11-17: both JS/CSS modes were rebuilt from a separately extracted and patched source tree using freshly installed build tools. Declarations were regenerated. The candidate passed clean install, application type checking/build, and 160 test files / 1,611 tests on Windows. Two rejection tests cover unverified source and output nested in the source tree.

This is functional rebuild evidence, not a promise of byte-for-byte archive reproducibility. Archive timestamps and development source-map paths can vary. Linux/macOS installation and the final public snapshot have not been validated. Existing production dependencies were not replaced by this verification.

Update when upstream identity, patch, build tools, package layout or validation changes.
