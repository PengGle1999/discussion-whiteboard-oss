import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { analyzeCleanupImpact } from './cleanupImpact.mjs'

const projectId = '11111111-1111-4111-8111-111111111111'
const nowMs = Date.parse('2026-09-13T00:00:00.000Z')
const id = sequence => `${String(sequence).padStart(8, '0')}-1111-4111-8111-111111111111`
const hash = digit => digit.repeat(64)
function row(sequence, patch = {}) {
  return { checkpointId: id(sequence), sequence, kind: 'automatic', locked: false,
    unlockedAtMs: null, protectionRevision: 0,
    writtenAt: new Date(nowMs - (20 - sequence) * 10 * 3_600_000).toISOString(),
    parentIds: [], referenceBytes: 0, references: [], ...patch }
}

describe('cleanup impact', () => {
  it('separates logical references from blobs exclusively owned by the candidate set', () => {
    const shared = { sha256: hash('a'), size: 10 }
    const exclusive = { sha256: hash('b'), size: 20 }
    const rows = Array.from({ length: 12 }, (_, index) => row(12 - index))
    rows[10] = row(2, { references: [shared, exclusive], referenceBytes: 30 })
    rows[11] = row(1, { references: [exclusive], referenceBytes: 20 })
    rows[0] = row(12, { references: [shared], referenceBytes: 10 })
    const result = analyzeCleanupImpact({ projectId, rows, invalidIds: [], stagedFileCount: 0,
      clock: { nowMs, lastObservedMs: nowMs } })
    assert.deepEqual(result.automaticCandidateIds, [id(2), id(1)])
    assert.equal(result.logicalReferenceBytes, 50)
    assert.equal(result.reclaimableLowerBytes, 0)
    assert.equal(result.reclaimableUpperBytes, 20)
    assert.equal(result.complete, true)
  })

  it('keeps a candidate non-executable when a retained node points to it', () => {
    const rows = Array.from({ length: 12 }, (_, index) => row(12 - index))
    rows[0] = row(12, { kind: 'safety', locked: true, parentIds: [id(1)] })
    const result = analyzeCleanupImpact({ projectId, rows, invalidIds: [], stagedFileCount: 0,
      clock: { nowMs, lastObservedMs: nowMs } })
    assert.deepEqual(result.blockedCandidateIds, [id(1)])
    assert.equal(result.complete, false)
    assert.equal(result.incompleteReason, 'retained-reference')
  })

  it('evaluates retained parents against each actual deletion set', () => {
    const old = (sequence, patch = {}) => row(sequence, {
      writtenAt: `2025-01-${String(sequence).padStart(2, '0')}T00:00:00.000Z`, ...patch,
    })
    const automaticParent = Array.from({ length: 12 }, (_, index) => old(12 - index))
    automaticParent[0] = old(12, { kind: 'milestone',
      unlockedAtMs: Date.parse('2025-02-01T00:00:00.000Z'), parentIds: [id(1)] })
    const first = analyzeCleanupImpact({ projectId, rows: automaticParent, invalidIds: [],
      stagedFileCount: 0, clock: { nowMs, lastObservedMs: nowMs } })
    assert.deepEqual(first.automaticBlockedCandidateIds, [id(1)])
    assert.deepEqual(first.milestoneBlockedCandidateIds, [])

    const milestoneParent = Array.from({ length: 12 }, (_, index) => old(12 - index))
    milestoneParent[11] = old(1, { kind: 'milestone',
      unlockedAtMs: Date.parse('2025-02-01T00:00:00.000Z') })
    milestoneParent[0] = old(12, { parentIds: [id(1)] })
    const second = analyzeCleanupImpact({ projectId, rows: milestoneParent, invalidIds: [],
      stagedFileCount: 0, clock: { nowMs, lastObservedMs: nowMs } })
    assert.deepEqual(second.milestoneBlockedCandidateIds, [id(1)])
    assert.deepEqual(second.automaticBlockedCandidateIds, [])
  })

  it('fails closed for invalid manifests, staging and time reversal', () => {
    const rows = Array.from({ length: 12 }, (_, index) => row(12 - index))
    for (const patch of [
      { invalidIds: [id(99)], stagedFileCount: 0, clock: { nowMs, lastObservedMs: nowMs } },
      { invalidIds: [], stagedFileCount: 1, clock: { nowMs, lastObservedMs: nowMs } },
      { invalidIds: [], stagedFileCount: 0, clock: { nowMs, lastObservedMs: nowMs + 1 } },
    ]) {
      const result = analyzeCleanupImpact({ projectId, rows, ...patch })
      assert.equal(result.complete, false)
      assert.equal(result.snapshotDigest, null)
    }
  })
})
