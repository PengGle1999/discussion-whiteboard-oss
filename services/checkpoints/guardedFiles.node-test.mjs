import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { mkdir, symlink, link, rename, readFile, writeFile } from 'node:fs/promises'
import { withGuard } from './guardedFiles.mjs'
import { createWindowsProbe } from './windowsMetadataProbe.mjs'
import { fixtureDirectory } from './test-support/diskFixture.mjs'

const powershellExe = process.env.DISCUSSION_WHITEBOARD_POWERSHELL_EXE
const realProbe = { probeFactory: () => createWindowsProbe({ powershellExe }) }

test('guard does exclusive bounded writes and readback', async () => {
  const root = await fixtureDirectory()
  await withGuard(root, new Map(), async guard => {
    await guard.ensure('.runtime')
    await guard.ensure('.runtime/checkpoints')
    await guard.write('.runtime/checkpoints/probe.bin', Buffer.from('bytes'))
    assert.equal((await guard.read('.runtime/checkpoints/probe.bin', 5)).toString(), 'bytes')
    await assert.rejects(guard.read('.runtime/checkpoints/probe.bin', 4), /too-large/)
    await assert.rejects(guard.write('.runtime/checkpoints/probe.bin', Buffer.from('overwrite')), /destination-exists/)
    for (const input of ['../outside', '.runtime/checkpoints/../outside', '.runtime/checkpoints-other/a',
      '.runtime/checkpoints/x:stream', '.runtime/checkpoints/COM1', '.runtime/checkpoints/a.']) {
      assert.throws(() => guard.absolute(input), /path-unsafe/)
    }
  }, realProbe)
})
test('junction and hard-link are rejected without touching target contents', async () => {
  const root = await fixtureDirectory()
  const target = await fixtureDirectory()
  const sentinel = path.join(target, 'sentinel.bin')
  await writeFile(sentinel, 'unchanged', { flag: 'wx' })
  await mkdir(path.join(root, '.runtime'))
  await symlink(target, path.join(root, '.runtime', 'checkpoints'), 'junction')
  await assert.rejects(withGuard(root, new Map(), guard =>
    guard.checked('.runtime/checkpoints', 'directory'), realProbe), /path-unsafe/)
  assert.equal((await readFile(sentinel)).toString(), 'unchanged')
  const second = await fixtureDirectory()
  await withGuard(second, new Map(), async guard => {
    await guard.ensure('.runtime')
    await guard.ensure('.runtime/checkpoints')
    await link(sentinel, guard.absolute('.runtime/checkpoints/hard.bin'))
    await assert.rejects(guard.read('.runtime/checkpoints/hard.bin', 1024), /path-unsafe/)
  }, realProbe)
  assert.equal((await readFile(sentinel)).toString(), 'unchanged')
})
test('observed root replacement fails and does not adopt a new identity', async () => {
  const root = await fixtureDirectory()
  const pins = new Map()
  await withGuard(root, pins, async () => {}, realProbe)
  await rename(root, root + '-retained')
  await mkdir(root)
  await assert.rejects(withGuard(root, pins, async () => {}, realProbe), /root-changed/)
})
test('unknown filesystem/probe failure is not treated as safe', async () => {
  const root = await fixtureDirectory()
  let closed = false
  await assert.rejects(withGuard(root, new Map(), async () => { assert.fail('unreachable') }, {
    probeFactory: () => ({
      inspect: async () => { throw new Error('checkpoint-filesystem-unsupported') },
      close: async () => { closed = true },
    }),
  }), /filesystem-unsupported/)
  assert.equal(closed, true)
})
