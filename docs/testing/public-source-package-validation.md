# Final source-package validation / 最終來源包驗收

Event date: 2026-11-29 (Asia/Taipei). Environment: Windows, Node.js 24.19.0, npm 11.17.0. This is same-machine clean-directory acceptance, not cross-machine or cross-platform acceptance.

## Artifact and integrity

The r7 source archive was extracted into a new isolated directory. Archive SHA-256: `b78fe0d87b17bcc22820817bc2de4c7145655af794ea9c2de9430ae2dc65ea52`. All 719 source-file SHA-256 entries and ZIP CRC passed. All source hashes remained unchanged after installation, builds and acceptance. The initial public root commit `faa7d24a8abc93ed1a97090cd086efc12bcde7cd` contains these files plus PUBLIC-SNAPSHOT.json. No original Git history, real documents, private configuration, installed dependencies, test logs or runtime board data were included.

## Executed verification

- `npm.cmd ci --ignore-scripts`: clean installation passed; 620 packages installed. npm reported zero known vulnerabilities.
- `npm.cmd run build`: consumer TypeScript check, production application build and shared-storage service build passed.
- `npm.cmd test -- --maxWorkers 1`: 160 test files / 1,611 tests passed.
- `npm.cmd run build:meeting-broker` and the dependency-compatibility, projectPaths, MCP stdio and rebuild-package Node suites: all 9 tests passed.
- `npm.cmd audit --package-lock-only --json` in the independent build-tools directory: zero known advisories.
- Source hashes were rechecked against the manifest after these operations.

## Actual browser acceptance

A fresh loopback port and isolated storage were used. Created a synthetic board, typed two lines of text, drew a rectangle, undid the rectangle, redid it, explicitly saved, left to the library, reopened the board and reloaded the page. Text and rectangle remained visible. The library displayed the formal save time. No browser error logs were captured. No real user board or document was used; no AI authorization was enabled.

## Execution limits and warnings

The first sandbox installation failed with EPERM while creating a dependency directory. The initial sandbox Vitest run could not rename its temporary cache and executed no tests; this was not counted as a test pass. Retrying the isolated installation and test run under the actual user succeeded, without changing PowerShell execution policy. Existing production dependencies and data were not replaced.

npm deprecation warnings, the Vite large-chunk warning and a future config-loader warning remain. Zero advisories is not a security certification. Full document-format acceptance, full English UI localization, another computer, Linux/macOS and portable AI integration remain open. No production internet service was deployed. Later publication follow-up modifies documentation and the manifest only; executable source and lockfiles remain the verified r7 versions.

Update when distributed source, runtime requirements, validation evidence or support boundaries change.
