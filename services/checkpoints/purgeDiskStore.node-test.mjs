import { fixtureRoot } from './test-support/projectPaths.mjs'
import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import path from 'node:path'
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createDiskCheckpointStore } from './diskCheckpointStore.mjs'
import { createWindowsProbe } from './windowsMetadataProbe.mjs'
import { envelope, source, PROJECT } from './test-support/diskFixture.mjs'
import { analyzeCleanupImpact } from './cleanupImpact.mjs'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

const ROOT = fixtureRoot('b4-registry-tests')
const nowMs = Date.parse('2026-09-13T00:00:00.000Z')
const probeFactory = () => createWindowsProbe({ powershellExe: process.env.DISCUSSION_WHITEBOARD_POWERSHELL_EXE })
async function root(prefix) {
  if (process.env.DISCUSSION_WHITEBOARD_B4_TEST_ROOT !== ROOT) throw new Error('explicit-isolated-fixture-root-required')
  await mkdir(ROOT, { recursive: true })
  return mkdtemp(path.join(ROOT, prefix))
}
async function baseline() {
  const projectRoot = await root('purge-base-')
  const store = await createDiskCheckpointStore({ projectRoot, projectId: PROJECT, initialize: true }, {
    probeFactory, now: () => nowMs,
  })
  const values = []
  try {
    for (let sequence = 1; sequence <= 12; sequence++) {
      const stamp = new Date(nowMs - (20 - sequence) * 10 * 3_600_000).toISOString()
      const payload = Buffer.from(`payload-${sequence === 1 ? 12 : sequence}`)
      const value = await envelope({ sequence, format: 2, raster: false,
        payload })
      const timed = { ...value, eventAt: stamp, writtenAt: stamp, firstAttemptAt: stamp }
      await store.create(JSON.stringify(timed), source(payload))
      values.push(timed)
    }
  } finally { store.close() }
  return { projectRoot, values }
}
async function clone(sourceRoot, prefix) {
  const destination = await root(prefix)
  await cp(sourceRoot, destination, { recursive: true })
  return destination
}
async function crossModeGraph(direction) {
  const projectRoot = await root(`purge-cross-${direction}-`)
  const store = await createDiskCheckpointStore({ projectRoot, projectId: PROJECT, initialize: true }, {
    probeFactory, now: () => nowMs,
  })
  const ids = Array.from({ length: 12 }, () => randomUUID())
  const values = []
  for (let sequence = 1; sequence <= 12; sequence++) {
    const milestone = direction === 'automatic-parent' ? sequence === 12 : sequence === 1
    const child = direction === 'automatic-parent' ? sequence === 12 : sequence === 12
    const payload = Buffer.from(`cross-${direction}-${sequence}`)
    const base = await envelope({ id: ids[sequence - 1], sequence,
      format: milestone ? 1 : 2, raster: false, payload,
      parents: child ? [ids[0]] : [] })
    const writtenAt = `2025-01-${String(sequence).padStart(2, '0')}T00:00:00.000Z`
    const timed = { ...base, writtenAt,
      ...(base.format === 2 ? { eventAt: writtenAt, firstAttemptAt: writtenAt } : {}) }
    await store.create(JSON.stringify(timed), source(payload))
    if (milestone) await store.setProtection({ checkpointId: timed.checkpointId,
      requestId: randomUUID(), expectedRevision: 0, action: 'unlock',
      atMs: Date.parse('2025-02-01T00:00:00.000Z') })
    values.push(timed)
  }
  return { projectRoot, store, values }
}
const clock = { nowMs, lastObservedMs: nowMs }
async function fileSnapshot(rootPath, relative = '') {
  const result = []
  for (const entry of await readdir(path.join(rootPath, relative), { withFileTypes: true })) {
    const child = path.join(relative, entry.name)
    if (entry.isDirectory()) result.push(...await fileSnapshot(rootPath, child))
    else result.push([child.replaceAll('\\', '/'), (await readFile(path.join(rootPath, child))).toString('base64')])
  }
  return result.sort((a, b) => a[0].localeCompare(b[0]))
}
async function coordinatorProcess(projectRoot, action) {
  const child = spawn(process.execPath, [fileURLToPath(new URL('./test-support/checkpointCoordinatorProcess.mjs', import.meta.url)),
    path.join(projectRoot, '.runtime', 'checkpoints', 'coordinator.sqlite'), action], {
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  })
  const stderr = []
  child.stderr.on('data', value => stderr.push(value))
  const [code] = await once(child, 'exit')
  assert.equal(code, 0, Buffer.concat(stderr).toString('utf8'))
}
function completedGrantResult(projectRoot) {
  const database = path.join(projectRoot, '.runtime', 'checkpoints', 'purge-coordinator.sqlite')
  const db = new DatabaseSync(database, { readOnly: true, timeout: 0,
    allowExtension: false, defensive: true })
  try {
    const row = db.prepare('SELECT phase, result_json FROM purge_grant WHERE id = 1').get()
    assert.equal(row?.phase, 'completed')
    return JSON.parse(row.result_json)
  } finally { db.close() }
}
function resultEvidence(result) {
  const { completedAt, ...counts } = result
  assert.equal(new Date(completedAt).toISOString(), completedAt)
  return counts
}
async function expectedRemovalEvidence(projectRoot, values) {
  assert.equal(values[0].attachmentRefs[0].sha256, values[11].attachmentRefs[0].sha256)
  assert.notEqual(values[1].attachmentRefs[0].sha256, values[11].attachmentRefs[0].sha256)
  const names = (await fileSnapshot(projectRoot)).map(([name]) => name)
  const nodePrefixes = values.slice(0, 2).map(value =>
    `.runtime/checkpoints/nodes/${value.checkpointId}/`)
  const removedBlob = `.runtime/checkpoints/blobs/${values[1].attachmentRefs[0].sha256}.bin`
  const removedFiles = names.filter(name => nodePrefixes.some(prefix => name.startsWith(prefix)))
  removedFiles.push(removedBlob)
  assert.equal(names.includes(removedBlob), true)
  let reclaimedLogicalBytes = 0
  let reclaimedAllocatedLowerBytes = 0
  let reclaimedAllocatedUpperBytes = 0
  for (const name of removedFiles) {
    const stat = await lstat(path.join(projectRoot, ...name.split('/')), { bigint: true })
    const allocated = Number(stat.blocks * 512n)
    reclaimedLogicalBytes += Number(stat.size)
    reclaimedAllocatedLowerBytes += allocated
    reclaimedAllocatedUpperBytes += allocated + 511
  }
  return { projectId: PROJECT, mode: 'automatic', removedNodeCount: 2, removedBlobCount: 1,
    reclaimedLogicalBytes, reclaimedAllocatedLowerBytes, reclaimedAllocatedUpperBytes }
}

describe('disk purge transaction', () => {
  it('opens pending recovery in a zero-write read-only mode', async () => {
    const base = await baseline()
    const projectRoot = await clone(base.projectRoot, 'purge-read-only-')
    const interrupted = await createDiskCheckpointStore({ projectRoot, projectId: PROJECT }, {
      probeFactory, fault: async name => {
        if (name === 'purge-journal-published') throw new Error('simulated-purge-crash')
      },
    })
    await assert.rejects(() => interrupted.purgeAutomatic(clock), /checkpoint-store-unavailable/)
    interrupted.close()
    const before = await fileSnapshot(projectRoot)
    await assert.rejects(() => createDiskCheckpointStore({ projectRoot, projectId: PROJECT,
      readOnly: true }, { probeFactory }), /checkpoint-purge-recovery-required/)
    assert.deepEqual(await fileSnapshot(projectRoot), before)
  })

  it('keeps default-store GET operations read-only and reports pending recovery without mutation', async () => {
    const base = await baseline()
    const healthyRoot = await clone(base.projectRoot, 'purge-default-get-')
    const healthy = await createDiskCheckpointStore({ projectRoot: healthyRoot, projectId: PROJECT },
      { probeFactory })
    const beforeReads = await fileSnapshot(healthyRoot)
    try {
      assert.equal((await healthy.list()).rows.length, 12)
      assert.equal((await healthy.cleanupProjection()).rows.length, 12)
      assert.equal((await healthy.read(base.values[0].checkpointId)).checkpointId,
        base.values[0].checkpointId)
      assert.equal((await healthy.readAttachment(base.values[0].checkpointId,
        'attachment-1')).bytes.toString(), 'payload-12')
    } finally { healthy.close() }
    assert.deepEqual(await fileSnapshot(healthyRoot), beforeReads)

    const pendingRoot = await clone(base.projectRoot, 'purge-default-get-pending-')
    const interrupted = await createDiskCheckpointStore({ projectRoot: pendingRoot, projectId: PROJECT }, {
      probeFactory, fault: async name => {
        if (name === 'purge-journal-published') throw new Error('simulated-purge-crash')
      },
    })
    await assert.rejects(() => interrupted.purgeAutomatic(clock), /checkpoint-store-unavailable/)
    const beforePendingRead = await fileSnapshot(pendingRoot)
    try {
      for (const read of [
        () => interrupted.list(),
        () => interrupted.cleanupProjection(),
        () => interrupted.read(base.values[0].checkpointId),
        () => interrupted.readAttachment(base.values[0].checkpointId, 'attachment-1'),
      ]) await assert.rejects(read, /checkpoint-purge-recovery-required/)
      assert.deepEqual(await fileSnapshot(pendingRoot), beforePendingRead)
    } finally { interrupted.close() }
  })

  it('lists a healthy store through the zero-write read-only path', async () => {
    const base = await baseline()
    const before = await fileSnapshot(base.projectRoot)
    const store = await createDiskCheckpointStore({ projectRoot: base.projectRoot, projectId: PROJECT,
      readOnly: true }, { probeFactory })
    try { assert.equal((await store.list()).rows.length, 12) }
    finally { store.close() }
    assert.deepEqual(await fileSnapshot(base.projectRoot), before)
  })

  it('detects a cross-process writer commit but accepts a completed rollback without changing files', async () => {
    const base = await baseline()
    await assert.rejects(() => createDiskCheckpointStore({ projectRoot: base.projectRoot,
      projectId: PROJECT, readOnly: true }, { probeFactory,
      availableBytes: async free => { await coordinatorProcess(base.projectRoot, 'commit'); return free },
    }), /checkpoint-read-stale/)

    const beforeRollback = await fileSnapshot(base.projectRoot)
    const store = await createDiskCheckpointStore({ projectRoot: base.projectRoot,
      projectId: PROJECT, readOnly: true }, { probeFactory,
      availableBytes: async free => { await coordinatorProcess(base.projectRoot, 'rollback'); return free },
    })
    try { assert.equal((await store.list()).rows.length, 12) }
    finally { store.close() }
    assert.deepEqual(await fileSnapshot(base.projectRoot), beforeRollback)
  })

  it('fails a same-size checkpoint file replacement during read-only inspection without deleting data', async () => {
    const base = await baseline()
    const indexPath = path.join(base.projectRoot, '.runtime', 'checkpoints', 'index.json')
    const original = await readFile(indexPath)
    const replacement = Buffer.from(original)
    replacement[0] = replacement[0] === 0x7b ? 0x5b : 0x7b
    let replaced = false
    const before = await fileSnapshot(base.projectRoot)
    await assert.rejects(() => createDiskCheckpointStore({ projectRoot: base.projectRoot,
      projectId: PROJECT, readOnly: true }, { probeFactory, availableBytes: async free => {
        if (!replaced) {
          replaced = true
          const temporary = path.join(base.projectRoot, 'same-size-replacement.tmp')
          await writeFile(temporary, replacement)
          await rename(temporary, indexPath)
        }
        return free
      } }), /checkpoint-read-stale/)
    const after = await fileSnapshot(base.projectRoot)
    assert.deepEqual(after.filter(([name]) => name !== '.runtime/checkpoints/index.json'),
      before.filter(([name]) => name !== '.runtime/checkpoints/index.json'))
  })

  it('abandons a committed grant that crashed before journal publication without deleting nodes', async () => {
    const base = await baseline()
    const projectRoot = await clone(base.projectRoot, 'purge-grant-only-')
    const interrupted = await createDiskCheckpointStore({ projectRoot, projectId: PROJECT }, {
      probeFactory, fault: async name => {
        if (name === 'purge-grant-committed') throw new Error('simulated-purge-crash')
      },
    })
    await assert.rejects(() => interrupted.purgeAutomatic(clock), /checkpoint-store-unavailable/)
    interrupted.close()
    const recovered = await createDiskCheckpointStore({ projectRoot, projectId: PROJECT }, { probeFactory })
    try { assert.equal((await recovered.list()).rows.length, 12) }
    finally { recovered.close() }
  })
  it('retires only current automatic candidates and deletes only their exclusive blobs', async () => {
    const base = await baseline()
    const projectRoot = await clone(base.projectRoot, 'purge-normal-')
    const store = await createDiskCheckpointStore({ projectRoot, projectId: PROJECT }, { probeFactory })
    try {
      const result = await store.purgeAutomatic(clock)
      assert.equal(result.removedNodeCount, 2)
      assert.equal(result.removedBlobCount, 1)
      assert.deepEqual((await store.list()).rows.map(row => row.sequence),
        [3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
      assert.equal((await store.readAttachment(base.values[2].checkpointId, 'attachment-1')).bytes.toString(),
        'payload-3')
    } finally { store.close() }
  })

  it('refuses automatic-parent to milestone-child retirement and keeps every node readable', async () => {
    const fixture = await crossModeGraph('automatic-parent')
    try {
      await assert.rejects(() => fixture.store.purgeAutomatic(clock), /checkpoint-purge-stale/)
      assert.equal((await fixture.store.list()).rows.length, 12)
      for (const value of fixture.values) assert.equal((await fixture.store.read(value.checkpointId)).checkpointId,
        value.checkpointId)
    } finally { fixture.store.close() }
  })

  it('refuses milestone-parent to automatic-child retirement and keeps every node readable', async () => {
    const fixture = await crossModeGraph('milestone-parent')
    try {
      const projection = await fixture.store.cleanupProjection()
      const impact = analyzeCleanupImpact({ projectId: PROJECT, rows: projection.rows,
        invalidIds: projection.invalidIds, stagedFileCount: projection.stagedFileCount, clock })
      await assert.rejects(() => fixture.store.purgeMilestones({
        candidateIds: impact.milestoneCandidateIds, snapshotDigest: impact.snapshotDigest,
        authorizationId: randomUUID(), expiresAtMs: nowMs + 5 * 60_000, clock }), /checkpoint-purge-stale/)
      assert.equal((await fixture.store.list()).rows.length, 12)
      for (const value of fixture.values) assert.equal((await fixture.store.read(value.checkpointId)).checkpointId,
        value.checkpointId)
    } finally { fixture.store.close() }
  })

  describe('durable purge recovery boundaries', () => {
    let base
    before(async () => { base = await baseline() })

    for (const point of ['purge-journal-published', 'purge-candidate-retired',
      'purge-manifests-retired', 'purge-retired-journal-staged', 'index-staged',
      'purge-index-published', 'purge-indexed-journal-staged', 'purge-blob-removed',
      'purge-retired-file-removed', 'purge-retired-cleaned', 'purge-grant-completed',
      'purge-journal-removed']) {
      it(`recovers ${point} without breaking surviving attachments`, async () => {
        const projectRoot = await clone(base.projectRoot, `purge-${point.slice(6)}-`)
        const expected = await expectedRemovalEvidence(projectRoot, base.values)
        let fired = false
        let completed = null
        const observeCompleted = name => {
          if (name === 'purge-grant-completed') completed = completedGrantResult(projectRoot)
        }
        const interrupted = await createDiskCheckpointStore({ projectRoot, projectId: PROJECT }, {
          probeFactory, fault: async name => {
            observeCompleted(name)
            if (!fired && name === point) { fired = true; throw new Error('simulated-purge-crash') }
          },
        })
        await assert.rejects(() => interrupted.purgeAutomatic(clock))
        assert.equal(fired, true)
        interrupted.close()
        const recovered = await createDiskCheckpointStore({ projectRoot, projectId: PROJECT }, {
          probeFactory, fault: async name => { observeCompleted(name) },
        })
        try {
          assert.deepEqual(resultEvidence(completed), expected, point)
          const rows = (await recovered.list()).rows
          assert.deepEqual(rows.map(row => row.sequence), [3, 4, 5, 6, 7, 8, 9, 10, 11, 12], point)
          for (const value of base.values.slice(2)) {
            assert.equal((await recovered.readAttachment(value.checkpointId, 'attachment-1')).bytes.toString(),
              `payload-${value.sequence}`, point)
          }
          for (const value of base.values.slice(0, 2)) {
            await assert.rejects(() => recovered.read(value.checkpointId), /checkpoint-node-invalid/, point)
          }
          const removedHash = base.values[1].attachmentRefs[0].sha256
          await assert.rejects(() => readFile(path.join(projectRoot, '.runtime', 'checkpoints',
            'blobs', `${removedHash}.bin`)), error => error?.code === 'ENOENT', point)
          await assert.rejects(() => readFile(path.join(projectRoot, '.runtime', 'checkpoints',
            'purge-journal.json')), error => error?.code === 'ENOENT', point)
        } finally { recovered.close() }
      })
    }
  })

  it('rejects a correctly shaped journal without a durable grant before mutation', async () => {
    const base = await baseline()
    const projectRoot = await clone(base.projectRoot, 'purge-forged-journal-')
    const journal = { format: 2, transactionId: randomUUID(), projectId: PROJECT,
      mode: 'automatic', policyVersion: 'phase-b1-retention-v1',
      candidateIds: [base.values[0].checkpointId], graphDigest: 'a'.repeat(64),
      authorizationId: null, phase: 'prepared', startedAtMs: nowMs }
    await writeFile(path.join(projectRoot, '.runtime', 'checkpoints', 'purge-journal.json'),
      JSON.stringify(journal))
    const before = await fileSnapshot(projectRoot)
    await assert.rejects(() => createDiskCheckpointStore({ projectRoot, projectId: PROJECT },
      { probeFactory }), /checkpoint-purge-journal-invalid/)
    assert.deepEqual(await fileSnapshot(projectRoot), before)
  })

  it('rejects a replaced authorized candidate file before any recovery mutation', async () => {
    const base = await baseline()
    const projectRoot = await clone(base.projectRoot, 'purge-replaced-candidate-')
    const interrupted = await createDiskCheckpointStore({ projectRoot, projectId: PROJECT }, {
      probeFactory, fault: async name => {
        if (name === 'purge-journal-published') throw new Error('simulated-purge-crash')
      },
    })
    await assert.rejects(() => interrupted.purgeAutomatic(clock), /checkpoint-store-unavailable/)
    interrupted.close()
    const manifest = path.join(projectRoot, '.runtime', 'checkpoints', 'nodes',
      base.values[0].checkpointId, 'manifest.json')
    const replacement = path.join(projectRoot, 'candidate-replacement.tmp')
    await writeFile(replacement, await readFile(manifest))
    await rename(replacement, manifest)
    const before = await fileSnapshot(projectRoot)
    await assert.rejects(() => createDiskCheckpointStore({ projectRoot, projectId: PROJECT },
      { probeFactory }), /checkpoint-purge-grant-invalid/)
    assert.deepEqual(await fileSnapshot(projectRoot), before)
  })

  it('requires the exact current digest and candidate set for unlocked milestones', async () => {
    const projectRoot = await root('purge-milestone-')
    let currentNow = () => nowMs
    const store = await createDiskCheckpointStore({ projectRoot, projectId: PROJECT, initialize: true }, {
      probeFactory, now: () => currentNow(),
    })
    try {
      for (let sequence = 1; sequence <= 2; sequence++) {
        const value = await envelope({ sequence, raster: false, payload: Buffer.from(`milestone-${sequence}`) })
        const writtenAt = `2025-01-0${sequence}T00:00:00.000Z`
        const timed = { ...value, writtenAt }
        await store.create(JSON.stringify(timed), source(Buffer.from(`milestone-${sequence}`)))
        await store.setProtection({ checkpointId: timed.checkpointId, requestId: randomUUID(),
          expectedRevision: 0, action: 'unlock', atMs: nowMs - 180 * 86_400_000 })
      }
      const projection = await store.cleanupProjection()
      const impact = analyzeCleanupImpact({ projectId: PROJECT, rows: projection.rows,
        invalidIds: projection.invalidIds, stagedFileCount: projection.stagedFileCount, clock })
      let nowReads = 0
      currentNow = () => ++nowReads === 1 ? nowMs : nowMs + 5 * 60_000
      await assert.rejects(() => store.purgeMilestones({ candidateIds: impact.milestoneCandidateIds,
        snapshotDigest: impact.snapshotDigest, authorizationId: randomUUID(),
        expiresAtMs: nowMs + 5 * 60_000, clock }), /cleanup-snapshot-expired/)
      assert.equal((await store.list()).rows.length, 2)
      currentNow = () => nowMs
      await assert.rejects(() => store.purgeMilestones({ candidateIds: impact.milestoneCandidateIds,
        snapshotDigest: 'b'.repeat(64), authorizationId: randomUUID(),
        expiresAtMs: nowMs + 5 * 60_000, clock }), /checkpoint-purge-stale/)
      assert.equal((await store.list()).rows.length, 2)
      const result = await store.purgeMilestones({ candidateIds: impact.milestoneCandidateIds,
        snapshotDigest: impact.snapshotDigest, authorizationId: randomUUID(),
        expiresAtMs: nowMs + 5 * 60_000, clock })
      assert.equal(result.removedNodeCount, 2)
      assert.equal((await store.list()).rows.length, 0)
    } finally { store.close() }
  })
})
