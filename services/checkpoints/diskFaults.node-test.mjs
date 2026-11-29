import test from 'node:test'
import assert from 'node:assert/strict'
import { createDiskCheckpointStore } from './diskCheckpointStore.mjs'
import { createWindowsProbe } from './windowsMetadataProbe.mjs'
import { fixtureDirectory, envelope, source, PROJECT } from './test-support/diskFixture.mjs'

const probeFactory = () => createWindowsProbe({
  powershellExe: process.env.DISCUSSION_WHITEBOARD_POWERSHELL_EXE,
})

test('fault matrix: staged data never becomes healthy; published data survives index failure', async () => {
  for (const point of ['staging-created', 'chunk-written', 'blob-staged', 'blob-published',
    'manifest-written', 'marker-written', 'node-published', 'index-staged', 'index-published']) {
    const root = await fixtureDirectory()
    let armed = false
    let fired = false
    const store = await createDiskCheckpointStore(
      { projectRoot: root, projectId: PROJECT, initialize: true },
      { probeFactory, fault: async phase => {
        if (armed && !fired && phase === point) {
          fired = true
          throw new Error('injected-disk-fault')
        }
      } },
    )
    const first = await envelope()
    const secondPayload = Buffer.from('second raw binary')
    const second = await envelope({ sequence: 2, payload: secondPayload })
    try {
      await store.create(JSON.stringify(first), source())
      armed = true
      const operation = store.create(JSON.stringify(second), source(secondPayload))
      if (point.startsWith('index-')) {
        const result = await operation
        assert.equal(result.status, 'committed')
        assert.equal(result.index, 'stale')
      } else {
        await assert.rejects(operation, /checkpoint-store-unavailable/)
      }
      assert.equal(fired, true, point)
    } finally {
      store.close()
    }

    const reopened = await createDiskCheckpointStore(
      { projectRoot: root, projectId: PROJECT },
      { probeFactory },
    )
    try {
      assert.deepEqual(await reopened.read(first.checkpointId), first)
      const published = ['node-published', 'index-staged', 'index-published'].includes(point)
      const list = await reopened.list()
      assert.equal(list.rows.length, published ? 2 : 1, point)
      assert.deepEqual(list.invalidIds, [], point)
      if (published) assert.deepEqual(await reopened.read(second.checkpointId), second)
      else await assert.rejects(reopened.read(second.checkpointId), /checkpoint-node-invalid/)
      const retry = await reopened.create(JSON.stringify(second), source(secondPayload))
      assert.equal(retry.status, published ? 'already-committed' : 'committed', point)
      assert.equal((await reopened.list()).rows.length, 2)
    } finally {
      reopened.close()
    }
  }
})

test('protection interruption does not rewrite the immutable manifest or lose earlier events', async () => {
  for (const point of ['protection-staged', 'protection-published']) {
    const root = await fixtureDirectory()
    let armed = false
    const store = await createDiskCheckpointStore(
      { projectRoot: root, projectId: PROJECT, initialize: true },
      { probeFactory, fault: async phase => {
        if (armed && phase === point) throw new Error('injected-protection-fault')
      } },
    )
    const value = await envelope()
    const request = {
      checkpointId: value.checkpointId,
      requestId: '33333333-3333-4333-8333-333333333333',
      expectedRevision: 0,
      action: 'unlock',
      atMs: null,
    }
    try {
      await store.create(JSON.stringify(value), source())
      armed = true
      await assert.rejects(store.setProtection(request), /checkpoint-store-unavailable/)
    } finally {
      store.close()
    }

    const reopened = await createDiskCheckpointStore(
      { projectRoot: root, projectId: PROJECT },
      { probeFactory },
    )
    try {
      assert.equal((await reopened.read(value.checkpointId)).locked, point === 'protection-staged')
      assert.equal(
        (await reopened.setProtection(request)).status,
        point === 'protection-published' ? 'already-committed' : 'committed',
      )
      assert.equal((await reopened.read(value.checkpointId)).lockEvents.length, 1)
    } finally {
      reopened.close()
    }
  }
})
