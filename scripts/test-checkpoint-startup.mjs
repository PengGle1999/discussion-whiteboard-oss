import { mkdir, mkdtemp } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { rolldown } from 'rolldown'

// Only the read-only startup argument suite is authorized by this entry.
// Do not expand this into a glob over disk/cleanup tests with other fixture gates.
if (process.argv.length !== 2) throw new Error('checkpoint-startup-test-takes-no-arguments')
const root = fileURLToPath(new URL('../', import.meta.url))
const input = resolve(root, 'services/checkpoints/startCheckpointSidecar.node-test.mjs')
const tempRoot = resolve(root, 'tmp')
await mkdir(tempRoot, { recursive: true })
const output = await mkdtemp(resolve(tempRoot, 'checkpoint-startup-test-'))
const build = await rolldown({
  cwd: root, input, platform: 'node',
  external: id => id.startsWith('node:') || (!id.startsWith('.') && !isAbsolute(id)),
})
let entry
try {
  const result = await build.write({
    dir: output, format: 'es', preserveModules: true, preserveModulesRoot: root,
    entryFileNames: '[name].mjs', sourcemap: false,
  })
  entry = result.output.find(item => item.type === 'chunk' && item.isEntry)?.fileName
} finally {
  await build.close()
}
if (!entry) throw new Error('checkpoint-startup-test-entry-missing')
// Separate emitted modules preserve the service's invokedAsScript guard.
// No service, PowerShell helper, installation or deletion is initiated here.
const result = spawnSync(process.execPath, ['--test', resolve(output, entry)], {
  cwd: root, stdio: 'inherit', windowsHide: true, timeout: 30_000,
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
