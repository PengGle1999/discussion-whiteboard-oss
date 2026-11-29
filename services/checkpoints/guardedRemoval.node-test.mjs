import { fixtureRoot } from './test-support/projectPaths.mjs'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import path from 'node:path'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { withGuard } from './guardedFiles.mjs'
import { createWindowsProbe } from './windowsMetadataProbe.mjs'

const ROOT = fixtureRoot('b4-registry-tests')
async function fixture() {
  if (process.env.DISCUSSION_WHITEBOARD_B4_TEST_ROOT !== ROOT) throw new Error('explicit-isolated-fixture-root-required')
  await mkdir(ROOT, { recursive: true })
  const root = await mkdtemp(path.join(ROOT, 'remove-'))
  await mkdir(path.join(root, '.runtime/checkpoints/blobs'), { recursive: true })
  await mkdir(path.join(root, '.runtime/checkpoints/nodes'), { recursive: true })
  await mkdir(path.join(root, '.runtime/checkpoints/staging'), { recursive: true })
  return root
}
const probeFactory = () => createWindowsProbe({
  powershellExe: process.env.DISCUSSION_WHITEBOARD_POWERSHELL_EXE,
})

describe('guarded exact removal', () => {
  it('removes one checked file and then its empty private directory', async () => {
    const root = await fixture()
    const tx = '11111111-1111-4111-8111-111111111111'
    const node = '22222222-2222-4222-8222-222222222222'
    const relative = `.runtime/checkpoints/retired/${tx}/${node}/manifest.json`
    await mkdir(path.dirname(path.join(root, relative)), { recursive: true })
    await writeFile(path.join(root, relative), '{}')
    await withGuard(root, new Map(), async guard => {
      await guard.removeFile(relative)
      assert.equal(await guard.checked(relative, 'file', true), null)
      await guard.removeEmptyDirectory(`.runtime/checkpoints/retired/${tx}/${node}`)
      assert.equal(await guard.checked(`.runtime/checkpoints/retired/${tx}/${node}`, 'directory', true), null)
    }, { probeFactory })
  })

  it('rejects protected roots, non-empty directories and wildcard spellings', async () => {
    const root = await fixture()
    await writeFile(path.join(root, '.runtime/checkpoints/blobs/a.bin'), 'x')
    await withGuard(root, new Map(), async guard => {
      await assert.rejects(() => guard.removeEmptyDirectory('.runtime/checkpoints'), /checkpoint-path-unsafe/)
      await assert.rejects(() => guard.removeEmptyDirectory('.runtime/checkpoints/blobs'), /checkpoint-path-unsafe/)
      await assert.rejects(() => guard.removeFile('.runtime/checkpoints/blobs/*.bin'), /checkpoint-path-unsafe/)
    }, { probeFactory })
  })
})
