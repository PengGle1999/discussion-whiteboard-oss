# 節點啟動測試 / Checkpoint startup tests

## 執行 / Run

```sh
npm run test:checkpoint-startup
```

Uses the existing Rolldown dependency to compile the startup argument test and its module graph into a fresh `tmp/checkpoint-startup-test-*` directory, then invokes Node's test runner. No dependency installation is performed. Outputs are retained for inspection; the command does not delete fixtures.

Modules remain separate so `startCheckpointSidecar.mjs` retains its main-entry guard and is not accidentally started by a combined test bundle. This command accepts no arguments and runs only the startup argument suite. It does not run disk deletion tests, initialize a project, start a service, or launch a PowerShell helper.

## 驗證 / Evidence

2026-11-21: direct Node execution reproduced `ERR_MODULE_NOT_FOUND` for an extensionless TypeScript import. The compiled entry passed both existing tests: valid startup arguments and rejection of missing, duplicate, relative and extra arguments. An attempt to pass another test path was rejected before creating output. This does not establish the complete checkpoint filesystem suite or real service startup.

## PowerShell 診斷 / PowerShell diagnosis

On the validation machine, the helper's discovered Windows PowerShell executable reported effective policy `Restricted`. `MachinePolicy`, `UserPolicy`, `Process`, `CurrentUser` and `LocalMachine` were all `Undefined`, including a separate host-context readback. This is Windows client default behavior, not an explicitly configured execution-policy Group Policy.

The checked `windowsMetadataProbe.ps1` has no `Zone.Identifier` stream and is unsigned. Its observed failure is script execution being disabled; removing a download marker or signing alone does not resolve `Restricted`. No policy, file unblock, signature or environment setting was changed. See [Microsoft's policy reference](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_execution_policies?view=powershell-5.1).

2026-11-21: with explicit user approval, a single Windows PowerShell process launched with `-ExecutionPolicy RemoteSigned` ran `node --test services/checkpoints/windowsMetadataProbe.node-test.mjs services/checkpoints/windowsMetadataProbe.protocol.node-test.mjs`. All 6 tests passed, none skipped. This covers real metadata reads, sibling/path rejection, and protocol handling; it does not establish the full checkpoint disk/deletion suite. A fresh PowerShell process after exit reported effective `Restricted`, all five scopes `Undefined`, and an empty `PSExecutionPolicyPreference`. No persistent policy was changed. The default helper launch remains subject to Restricted; this one-time test authorization is not a product default.

Update when the test entry, module compilation, PowerShell helper or validation changes.
