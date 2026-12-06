# Manual save ordering / 手動存檔順序

Unreleased candidate based on v0.1.1 (`b76e3f0`). No persisted schema change.

## Reproduced mechanism

A material edit can remain in the 750 ms autosave debounce. Previously `SharedGenerationRepository.flushDraft` captured and committed a higher-sequence snapshot directly. The older candidate then reached the repository and correctly failed `workspace-sequence-conflict`. This is reproducible in one client without reloads or another browser; it distinguishes this cause from a stale cross-browser writer.

Manual Save/Save As now call the registered workspace flusher, which uses the existing `AutosaveController.commitNow` queue and invalidates the older debounce candidate. A separate capture-only provider remains for rescue copies after a real conflict. Sequence and revision checks remain unchanged. Flush failure blocks formal Save; it is not hidden or retried with a fabricated revision.

## Evidence

- RED: integration regression failed with save status `error` on old behavior (30 existing tests passed).
- GREEN: 138 tests across autosave, shared client, library and App passed; type-check and production build passed.
- Read-only independent review found no blocking issue in this bounded fix; reviewer did not execute tests.
- Windows in-app browser: on an isolated synthetic Excel gallery board, change background and immediately Save, reload, change background again and immediately Save, reload. Both formal saves reported success; each changed background and the original chart/image content remained.
- Reopened the original synthetic board that had reported the conflict; changed its background, saved, reloaded and observed the saved result. No user library or documents were modified.
- Failure regression verifies no formal save request after flusher failure and capture-only rescue still works. Existing lost-response/CAS tests remain passing.

This does not promise every simultaneous editor race succeeds: genuine revision conflicts still stop writes and offer recovery. A window already holding a failed operation must preserve its edits through the existing rescue flow; this fix does not silently replace its CAS token.

## Update conditions

Re-run these cases when manual Save, snapshot capture, debounce scheduling, recovery copies or shared revision handling changes.
