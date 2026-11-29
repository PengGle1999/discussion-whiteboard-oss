import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createCleanupSuggestions } from './cleanupSuggestions.mjs'

const projectId = '11111111-1111-4111-8111-111111111111'
const nowMs = Date.parse('2026-09-13T00:00:00.000Z')
const id = sequence => `${String(sequence).padStart(8, '0')}-1111-4111-8111-111111111111`
function row(sequence, patch = {}) {
  return { checkpointId: id(sequence), sequence, kind: 'automatic', locked: false,
    unlockedAtMs: null, protectionRevision: 0,
    writtenAt: new Date(nowMs - (20 - sequence) * 10 * 3_600_000).toISOString(),
    parentIds: [], referenceBytes: 0, references: [], ...patch }
}
function setup({ physicalBytes = 7_100_000_000, milestoneCount = 0,
  globalMilestoneCount = 0, initialRows = null } = {}) {
  let revision = 4
  let currentNow = nowMs
  let rows = initialRows ?? Array.from({ length: 12 }, (_, index) => row(12 - index))
  const purgeCalls = []
  const registry = { async read() { return { revision, projects: [{ projectId,
    rootLocator: 'E:\\registered', displayLabel: 'Alpha', observedAt: new Date(nowMs).toISOString(),
    lastKnown: { physicalBytes: 1, checkpointCount: 1, milestoneCount: globalMilestoneCount,
      measuredAt: new Date(nowMs).toISOString() } }] } } }
  const store = { async cleanupProjection() { return { projectId, rows, invalidIds: [], stagedFileCount: 0,
    usage: { allocatedLowerBytes: physicalBytes, nodeCount: rows.length, milestoneCount },
    limitBytes: 10_000_000_000 } },
    async purgeAutomatic(clock) { purgeCalls.push(['automatic', clock]); return { mode: 'automatic' } },
    async purgeMilestones(input) { purgeCalls.push(['milestone', input]); return { mode: 'milestone' } },
    close() {} }
  const manager = createCleanupSuggestions({ registry,
    readIdentity: async () => ({ projectId }), openStore: async () => store, now: () => currentNow })
  return { manager, registry, setRows: value => { rows = value }, setRevision: value => { revision = value },
    setNow: value => { currentNow = value }, purgeCalls }
}

describe('cleanup suggestions', () => {
  it('creates a bounded first-run suggestion and server-owned complete snapshot', async () => {
    const { manager } = setup()
    const result = await manager.preview(projectId)
    assert.equal(result.suggestionDue, true)
    assert.equal(result.triggers.projectUsage70, true)
    assert.deepEqual(result.automaticCandidates.map(item => item.checkpointId), [id(2), id(1)])
    assert.equal(result.milestoneCandidates.length, 0)
    assert.equal(result.snapshotId, null)
    assert.equal(JSON.stringify(result).includes('registered'), false)
  })

  it('invalidates snapshots on registry, protection, expiry and clock reversal', async () => {
    const milestone = row(1, { kind: 'milestone', locked: false,
      writtenAt: '2025-01-01T00:00:00.000Z', unlockedAtMs: nowMs - 180 * 86_400_000 })
    const state = setup({ initialRows: [milestone], milestoneCount: 1 })
    const first = await state.manager.preview(projectId)
    state.setRevision(5)
    await assert.rejects(() => state.manager.validateSnapshot(first.snapshotId), /cleanup-snapshot-stale/)

    state.setRevision(4)
    const second = await state.manager.preview(projectId)
    state.setRows([{ ...milestone, protectionRevision: 1, locked: true }])
    await assert.rejects(() => state.manager.validateSnapshot(second.snapshotId), /cleanup-snapshot-stale/)

    state.setRows([milestone])
    const third = await state.manager.preview(projectId)
    state.setNow(nowMs + 5 * 60_000)
    await assert.rejects(() => state.manager.validateSnapshot(third.snapshotId), /cleanup-snapshot-expired/)

    state.setNow(nowMs - 1)
    const reversed = await state.manager.preview(projectId)
    assert.equal(reversed.snapshotId, null)
    assert.equal(reversed.incompleteReason, 'time-untrusted')
  })

  it('uses exact 90-day and usage or milestone suggestion boundaries', async () => {
    const state = setup({ physicalBytes: 9_000_000_000, milestoneCount: 100,
      globalMilestoneCount: 500 })
    assert.equal((await state.manager.preview(projectId)).suggestionDue, true)
    assert.equal((await state.manager.preview(projectId)).suggestionDue, false)
    state.setNow(nowMs + 90 * 86_400_000)
    const due = await state.manager.preview(projectId)
    assert.equal(due.suggestionDue, true)
    assert.deepEqual(due.triggers, { projectUsage70: true, projectUsage90: true,
      projectMilestones100: true, globalMilestones500: true })
  })

  it('binds milestone purge to one exact single-use snapshot and confirmation', async () => {
    const milestone = row(1, { kind: 'milestone', locked: false,
      writtenAt: '2025-01-01T00:00:00.000Z', unlockedAtMs: nowMs - 180 * 86_400_000 })
    const state = setup({ initialRows: [milestone], milestoneCount: 1 })
    const preview = await state.manager.preview(projectId)
    assert.deepEqual(preview.milestoneCandidates.map(item => item.checkpointId), [id(1)])
    await assert.rejects(() => state.manager.purgeMilestones(projectId, preview.snapshotId, 'yes'),
      /cleanup-confirmation-invalid/)
    assert.equal((await state.manager.purgeMilestones(projectId, preview.snapshotId,
      preview.confirmationPhrase)).mode, 'milestone')
    await assert.rejects(() => state.manager.purgeMilestones(projectId, preview.snapshotId,
      preview.confirmationPhrase), /cleanup-snapshot-stale/)
    assert.equal(state.purgeCalls.length, 1)
  })

  it('invalidates an older snapshot even when a new preview has the same candidate count', async () => {
    const milestone = row(1, { kind: 'milestone', locked: false,
      writtenAt: '2025-01-01T00:00:00.000Z', unlockedAtMs: nowMs - 180 * 86_400_000 })
    const state = setup({ initialRows: [milestone], milestoneCount: 1 })
    const first = await state.manager.preview(projectId)
    const second = await state.manager.preview(projectId)
    assert.notEqual(first.snapshotId, second.snapshotId)
    assert.equal(first.confirmationPhrase, second.confirmationPhrase)
    await assert.rejects(() => state.manager.purgeMilestones(projectId, first.snapshotId,
      first.confirmationPhrase), /cleanup-snapshot-stale/)
  })

  it('claims one snapshot synchronously across concurrent purge requests', async () => {
    const milestone = row(1, { kind: 'milestone', locked: false,
      writtenAt: '2025-01-01T00:00:00.000Z', unlockedAtMs: nowMs - 180 * 86_400_000 })
    const state = setup({ initialRows: [milestone], milestoneCount: 1 })
    const preview = await state.manager.preview(projectId)
    const settled = await Promise.allSettled([
      state.manager.purgeMilestones(projectId, preview.snapshotId, preview.confirmationPhrase),
      state.manager.purgeMilestones(projectId, preview.snapshotId, preview.confirmationPhrase),
    ])
    assert.equal(settled.filter(item => item.status === 'fulfilled').length, 1)
    assert.equal(settled.filter(item => item.status === 'rejected'
      && /cleanup-snapshot-stale/.test(item.reason?.message)).length, 1)
    assert.equal(state.purgeCalls.length, 1)
  })

  it('rechecks snapshot expiry after acquiring the registry lease', async () => {
    const milestone = row(1, { kind: 'milestone', locked: false,
      writtenAt: '2025-01-01T00:00:00.000Z', unlockedAtMs: nowMs - 180 * 86_400_000 })
    const state = setup({ initialRows: [milestone], milestoneCount: 1 })
    const preview = await state.manager.preview(projectId)
    state.registry.withRevision = async (expectedRevision, work) => {
      assert.equal(expectedRevision, 4)
      state.setNow(nowMs + 5 * 60_000)
      return work(await state.registry.read())
    }
    await assert.rejects(() => state.manager.purgeMilestones(projectId, preview.snapshotId,
      preview.confirmationPhrase), /cleanup-snapshot-expired/)
    assert.equal(state.purgeCalls.length, 0)
  })
})
