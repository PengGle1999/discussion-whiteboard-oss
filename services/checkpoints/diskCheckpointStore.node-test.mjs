import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { createDiskCheckpointStore } from './diskCheckpointStore.mjs'
import { createWindowsProbe } from './windowsMetadataProbe.mjs'
import { fixtureDirectory, envelope, source, PROJECT, OTHER, PNG } from './test-support/diskFixture.mjs'

const diskPath = (root, ...parts) => path.join(root, '.runtime', 'checkpoints', ...parts)
const probeFactory = () => createWindowsProbe({
  powershellExe: process.env.DISCUSSION_WHITEBOARD_POWERSHELL_EXE,
})
async function setup(dependencies = {}) {
  const root = await fixtureDirectory()
  const store = await createDiskCheckpointStore(
    { projectRoot: root, projectId: PROJECT, initialize: true },
    { probeFactory, ...dependencies },
  )
  return { root, store }
}
const save = (store, value, read = source()) => store.create(JSON.stringify(value), read)

test('complete scene, resume card and raw unknown-format bytes survive a fresh store', async () => {
  const { root, store } = await setup()
  const value = await envelope()
  try {
    assert.equal((await save(store, value)).status, 'committed')
    assert.deepEqual(await store.read(value.checkpointId), value)
    assert.deepEqual((await store.readAttachment(value.checkpointId, 'attachment-1')).bytes, Buffer.from('原始內容'))
    assert.equal(value.workspace.body.scene.files.raster.dataURL, 'data:image/png;base64,' + PNG.toString('base64'))
  } finally { store.close() }
  const reopened = await createDiskCheckpointStore({ projectRoot: root, projectId: PROJECT }, { probeFactory })
  try {
    assert.deepEqual(await reopened.read(value.checkpointId), value)
    const list = await reopened.list()
    assert.equal(list.rows.length, 1)
    assert.deepEqual(list.invalidIds, [])
    assert.ok(list.usage.logicalBytes > 0)
    assert.ok(list.usage.allocatedUpperBytes >= list.usage.allocatedLowerBytes)
    assert.equal(list.usage.reclaimableBytes, null)
    const projection = await reopened.cleanupProjection()
    assert.equal(projection.projectId, PROJECT)
    assert.equal(projection.rows[0].references[0].sha256, value.attachmentRefs[0].sha256)
    assert.deepEqual(Object.keys(projection.rows[0].references[0]).sort(), ['sha256', 'size'])
    assert.doesNotMatch(JSON.stringify(projection), /attachmentId|mimeType|workspace|resume/)
  } finally { reopened.close() }
})

test('v1 and v2 time contracts coexist, list in sequence order and survive protection updates', async () => {
  const { root, store } = await setup()
  let legacy
  let automatic
  try {
    legacy = await envelope({ sequence: 1 })
    automatic = await envelope({
      sequence: 2,
      parents: [legacy.checkpointId],
      format: 2,
    })
    await save(store, legacy)
    await save(store, automatic)

    const before = await store.list()
    assert.deepEqual(before.rows.map(row => ({
      checkpointId: row.checkpointId,
      firstAttemptAt: row.firstAttemptAt,
      recoveredAfterOffline: row.recoveredAfterOffline,
    })), [
      { checkpointId: legacy.checkpointId, firstAttemptAt: null, recoveredAfterOffline: false },
      { checkpointId: automatic.checkpointId, firstAttemptAt: automatic.firstAttemptAt,
        recoveredAfterOffline: false },
    ])

    await store.setProtection({ checkpointId: automatic.checkpointId, requestId: randomUUID(),
      expectedRevision: 0, action: 'lock', atMs: 100 })
    const protectedAutomatic = await store.read(automatic.checkpointId)
    assert.equal(protectedAutomatic.format, 2)
    assert.equal(protectedAutomatic.firstAttemptAt, automatic.firstAttemptAt)
    assert.equal(protectedAutomatic.recoveredAfterOffline, false)
    assert.equal(protectedAutomatic.locked, true)
    assert.equal(JSON.parse(await readFile(diskPath(root, 'nodes', automatic.checkpointId, 'commit.json'))).format, 1)
    assert.equal((await store.rebuildIndex()).index, 'current')
  } finally { store.close() }

  const reopened = await createDiskCheckpointStore({ projectRoot: root, projectId: PROJECT }, { probeFactory })
  try {
    const rows = (await reopened.list()).rows
    assert.deepEqual(rows.map(row => row.checkpointId), [legacy.checkpointId, automatic.checkpointId])
    assert.equal(rows[0].sequence, 1)
    assert.equal(rows[0].firstAttemptAt, null)
    assert.equal(rows[1].sequence, 2)
    assert.equal(rows[1].firstAttemptAt, '2026-08-29T00:00:00.000Z')
    assert.equal((await reopened.read(rows[1].checkpointId)).format, 2)
  } finally { reopened.close() }
})

test('a malformed format 2 manifest is quarantined in invalidIds', async () => {
  const { root, store } = await setup()
  const value = await envelope({ format: 2 })
  try { await save(store, value) } finally { store.close() }

  const { firstAttemptAt: _missing, ...malformed } = value
  const bytes = Buffer.from(JSON.stringify(malformed))
  const marker = {
    format: 1,
    projectId: value.projectId,
    checkpointId: value.checkpointId,
    sequence: value.sequence,
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  }
  await writeFile(diskPath(root, 'nodes', value.checkpointId, 'manifest.json'), bytes)
  await writeFile(diskPath(root, 'nodes', value.checkpointId, 'commit.json'), JSON.stringify(marker))

  const reopened = await createDiskCheckpointStore({ projectRoot: root, projectId: PROJECT }, { probeFactory })
  try {
    const list = await reopened.list()
    assert.deepEqual(list.rows, [])
    assert.deepEqual(list.invalidIds, [value.checkpointId])
  } finally { reopened.close() }
})

test('dedup is project-local and validates every attachment ID; empty binary is valid', async () => {
  const { root, store } = await setup()
  try {
    const first = await envelope({ duplicates: true })
    let calls = 0
    await save(store, first, async () => { calls++; return source()() })
    assert.equal(calls, 2)
    const second = await envelope({ sequence: 2, parents: [first.checkpointId] })
    await save(store, second)
    assert.equal((await readdir(diskPath(root, 'blobs'))).length, 1)
    assert.equal((await store.list()).usage.deduplicatedLogicalBytes, Buffer.byteLength('原始內容') * 2)
    const empty = await envelope({ sequence: 3, payload: Buffer.alloc(0) })
    await save(store, empty, source(Buffer.alloc(0)))
    assert.equal((await store.readAttachment(empty.checkpointId, 'attachment-1')).bytes.length, 0)
    const otherRoot = await fixtureDirectory()
    const other = await createDiskCheckpointStore(
      { projectRoot: otherRoot, projectId: OTHER, initialize: true }, { probeFactory },
    )
    try {
      await save(other, await envelope({ projectId: OTHER }))
      assert.equal((await readdir(diskPath(otherRoot, 'blobs'))).length, 1)
      assert.notEqual(otherRoot, root)
    } finally { other.close() }
  } finally { store.close() }
})

test('exact retry is idempotent; same ID different body, sequence, parent and project fail', async () => {
  const { store } = await setup()
  try {
    const value = await envelope()
    await save(store, value)
    const retry = await save(store, value, async () => { throw new Error('must-not-fetch') })
    assert.equal(retry.status, 'already-committed')
    await assert.rejects(save(store, { ...value, resume: { ...value.resume, topic: 'different' } }), /checkpoint-id-conflict/)
    await assert.rejects(save(store, await envelope()), /checkpoint-sequence-conflict/)
    await assert.rejects(save(store, await envelope({ sequence: 2, parents: [randomUUID()] })), /checkpoint-parent-invalid/)
    await assert.rejects(save(store, await envelope({ sequence: 2, projectId: OTHER })))
    await assert.rejects(store.readAttachment(value.checkpointId, '../outside'), /checkpoint-binary-invalid/)
    assert.equal((await store.list()).rows.length, 1)
  } finally { store.close() }
})

test('wrong bytes and MIME never publish a healthy node; invalid envelope does not fetch bytes', async () => {
  const { store } = await setup()
  try {
    await assert.rejects(save(store, await envelope(), source(Buffer.from('wrong'))), /checkpoint-binary-invalid/)
    await assert.rejects(save(store, await envelope(), async () => ({
      bytes: Buffer.from('原始內容'), mimeType: 'text/plain',
    })), /checkpoint-binary-invalid/)
    let fetched = false
    const oversized = await envelope({ payload: Buffer.alloc(25 * 1024 * 1024 + 1), raster: false })
    await assert.rejects(save(store, oversized, async () => { fetched = true; return source()() }), /checkpoint-binary-invalid/)
    assert.equal(fetched, false)
    await assert.rejects(store.create('{"unexpected":true}', source()))
    assert.equal((await store.list()).rows.length, 0)
  } finally { store.close() }
})

test('corrupt binary or manifest is reported, not restored or silently dropped from write validation', async () => {
  for (const target of ['binary', 'manifest']) {
    const { root, store } = await setup()
    const value = await envelope()
    try { await save(store, value) } finally { store.close() }
    const file = target === 'binary'
      ? diskPath(root, 'blobs', value.attachmentRefs[0].sha256 + '.bin')
      : diskPath(root, 'nodes', value.checkpointId, 'manifest.json')
    await writeFile(file, Buffer.from('corrupt fixture'))
    const reopened = await createDiskCheckpointStore({ projectRoot: root, projectId: PROJECT }, { probeFactory })
    try {
      assert.deepEqual((await reopened.list()).invalidIds, [value.checkpointId])
      await assert.rejects(reopened.read(value.checkpointId), /checkpoint-node-invalid/)
      await assert.rejects(save(reopened, await envelope({ sequence: 2 })), /checkpoint-recovery-required/)
    } finally { reopened.close() }
  }
})

test('index is derived: corruption is ignored on read and explicit rebuild repairs it', async () => {
  const { root, store } = await setup()
  try {
    const value = await envelope()
    await save(store, value)
    await writeFile(diskPath(root, 'index.json'), 'not json')
    assert.deepEqual(await store.read(value.checkpointId), value)
    assert.equal((await store.rebuildIndex()).index, 'current')
    const index = JSON.parse(await readFile(diskPath(root, 'index.json'), 'utf8'))
    assert.equal(index.rows[0].checkpointId, value.checkpointId)
  } finally { store.close() }
})

test('logical reservation and available-space failures create no healthy node and never fill a real disk', async () => {
  const root = await fixtureDirectory()
  const limited = await createDiskCheckpointStore(
    { projectRoot: root, projectId: PROJECT, initialize: true, limitBytes: 1 }, { probeFactory },
  )
  try {
    await assert.rejects(save(limited, await envelope()), /checkpoint-space-unavailable/)
    assert.equal((await limited.list()).rows.length, 0)
  } finally { limited.close() }
  const { store } = await setup({ availableBytes: async () => 0 })
  try {
    await assert.rejects(save(store, await envelope()), /checkpoint-space-unavailable/)
    assert.equal((await store.list()).rows.length, 0)
  } finally { store.close() }
})

test('lock events are immutable, idempotent and revision-checked; unknown time does not authorize deletion', async () => {
  const { root, store } = await setup()
  const value = await envelope()
  try {
    await save(store, value)
    const manifest = await readFile(diskPath(root, 'nodes', value.checkpointId, 'manifest.json'))
    const unlock = { checkpointId: value.checkpointId, requestId: randomUUID(), expectedRevision: 0, action: 'unlock', atMs: null }
    assert.equal((await store.setProtection(unlock)).protectionRevision, 1)
    assert.equal((await store.setProtection(unlock)).status, 'already-committed')
    const unlocked = await store.read(value.checkpointId)
    assert.equal(unlocked.locked, false)
    assert.equal(unlocked.unlockedAtMs, null)
    await assert.rejects(store.setProtection({ ...unlock, requestId: randomUUID() }), /checkpoint-protection-conflict/)
    await assert.rejects(store.setProtection({ ...unlock, atMs: 1 }), /checkpoint-id-conflict/)
    const lock = { ...unlock, requestId: randomUUID(), expectedRevision: 1, action: 'lock', atMs: 100 }
    await store.setProtection(lock)
    assert.equal((await store.read(value.checkpointId)).locked, true)
    assert.deepEqual(await readFile(diskPath(root, 'nodes', value.checkpointId, 'manifest.json')), manifest)
    assert.equal((await store.list()).rows.length, 1)
    assert.equal(Object.hasOwn(store, 'purge'), false)
    await assert.rejects(store.setProtection({ ...lock, requestId: randomUUID(), expectedRevision: 2, action: 'unlock', atMs: -1 }))
  } finally { store.close() }
})

test('interrupted initialization is not silently adopted, and a wrong-project coordinator is not rebuilt', async () => {
  const { root, store } = await setup()
  store.close()
  const before = await readFile(diskPath(root, 'coordinator.sqlite'))
  await assert.rejects(createDiskCheckpointStore(
    { projectRoot: root, projectId: OTHER, initialize: true }, { probeFactory },
  ))
  assert.deepEqual(await readFile(diskPath(root, 'coordinator.sqlite')), before)
  const incomplete = await fixtureDirectory()
  await mkdir(path.join(incomplete, '.runtime'))
  await mkdir(diskPath(incomplete))
  await writeFile(diskPath(incomplete, 'coordinator.sqlite'), Buffer.alloc(0), { flag: 'wx' })
  await assert.rejects(createDiskCheckpointStore(
    { projectRoot: incomplete, projectId: PROJECT, initialize: true }, { probeFactory },
  ),
    /checkpoint-coordinator-invalid/)
  assert.equal((await readFile(diskPath(incomplete, 'coordinator.sqlite'))).length, 0)
})

test('bounded 25 MiB shared-attachment sample records latency and process high-water memory', async t => {
  const { store } = await setup()
  const payload = Buffer.alloc(25 * 1024 * 1024, 7)
  const started = performance.now()
  try {
    for (let sequence = 1; sequence <= 3; sequence++) {
      await save(store, await envelope({ sequence, payload, raster: false }), source(payload))
    }
    const list = await store.list()
    assert.equal(list.rows.length, 3)
    assert.equal(list.usage.uniqueReferencedBlobBytes, payload.length)
    assert.equal(list.usage.deduplicatedLogicalBytes, payload.length * 2)
    t.diagnostic(JSON.stringify({ sample: 'three-nodes-one-25MiB-attachment',
      elapsedMs: performance.now() - started, processMaxRSSKiB: process.resourceUsage().maxRSS,
      logicalBytes: list.usage.logicalBytes, allocationUpperBytes: list.usage.allocatedUpperBytes }))
  } finally { store.close() }
})
