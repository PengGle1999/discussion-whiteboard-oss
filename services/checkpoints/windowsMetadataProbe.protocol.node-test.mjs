import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { createWindowsProbe } from './windowsMetadataProbe.mjs'

function fakeProcess(response) {
  const child = new EventEmitter()
  child.stdin = new PassThrough()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  let ended = false
  child.kill = () => {
    if (!ended) { ended = true; queueMicrotask(() => child.emit('close', null, 'SIGTERM')) }
    return true
  }
  child.stdin.on('finish', child.kill)
  child.stdin.on('data', () => {
    if (response !== null) queueMicrotask(() => child.stdout.write(response))
  })
  return child
}
test('protocol refuses malformed, extra, oversized and timed-out replies and closes owned child', async () => {
  for (const response of ['not-json\n', '{"ok":true,"kind":"file","format":"NTFS","extra":1}\n',
    'x'.repeat(8193), '{"ok":true,"kind":"file","format":"NTFS"}\nextra', null]) {
    const child = fakeProcess(response)
    const probe = createWindowsProbe({ timeoutMs: 10, spawnProcess: (exe, args, options) => {
      assert.equal(exe, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
      assert.ok(args.includes('-File'))
      assert.equal(args.includes('-Command'), false)
      assert.equal(options.shell, false)
      assert.equal(options.windowsHide, true)
      return child
    } })
    try {
      await assert.rejects(probe.inspect('E:\\project\\board', 'E:\\project\\board\\file'), /checkpoint-(path-unsafe|probe-unavailable)/)
    } finally { await probe.close() }
  }
})
test('one owned child is reused across valid requests, then closed', async () => {
  const child = fakeProcess('{"ok":true,"kind":"file","format":"NTFS"}\n')
  let starts = 0
  const probe = createWindowsProbe({ spawnProcess: () => { starts++; return child } })
  try {
    for (let i = 0; i < 3; i++) assert.equal(await probe.inspect('E:\\project\\board', 'E:\\project\\board\\file'), 'file')
    assert.equal(starts, 1)
  } finally { await probe.close() }
})

test('trusted caller can select one fixed local PowerShell executable without changing arguments', async () => {
  const child = fakeProcess('{"ok":true,"kind":"directory","format":"NTFS"}\n')
  const executable = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe'
  let observed
  const probe = createWindowsProbe({ powershellExe: executable, spawnProcess: (exe, args, options) => {
    observed = { exe, args, options }
    return child
  } })
  try {
    assert.equal(await probe.inspect('E:\\project\\board', 'E:\\project\\board'), 'directory')
    assert.equal(observed.exe, executable)
    assert.deepEqual(observed.args.slice(0, 4), ['-NoLogo', '-NoProfile', '-NonInteractive', '-File'])
    assert.equal(observed.args.includes('-Command'), false)
    assert.equal(observed.options.shell, false)
    assert.equal(observed.options.windowsHide, true)
  } finally { await probe.close() }

  for (const unsafe of ['pwsh.exe', '\\\\host\\share\\pwsh.exe', '\\\\?\\C:\\pwsh.exe',
    'C:/Program Files/PowerShell/7/pwsh.exe', 'C:\\tools\\pwsh.exe:stream',
    'C:\\\\tools\\pwsh.exe', 'C:\\COM1\\pwsh.exe', 'C:\\PROGRA~1\\pwsh.exe']) {
    assert.throws(() => createWindowsProbe({ powershellExe: unsafe, spawnProcess: () => {
      assert.fail('unsafe executable must be rejected before spawn')
    } }), /checkpoint-probe-unavailable/)
  }
})
