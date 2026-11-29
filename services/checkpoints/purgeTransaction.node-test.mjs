import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parsePurgeJournal } from './purgeTransaction.mjs'

const transactionId = '11111111-1111-4111-8111-111111111111'
const projectId = '22222222-2222-4222-8222-222222222222'
const checkpointId = '33333333-3333-4333-8333-333333333333'
describe('purge transaction journal', () => {
  it('accepts only a bounded exact journal', () => {
    const value = { format: 2, transactionId, projectId, mode: 'milestone',
      policyVersion: 'phase-b1-retention-v1', candidateIds: [checkpointId],
      graphDigest: 'a'.repeat(64), authorizationId: checkpointId, phase: 'prepared', startedAtMs: 1 }
    assert.deepEqual(parsePurgeJournal(value), value)
    for (const invalid of [{ ...value, path: 'E:\\private' }, { ...value, candidateIds: [] },
      { ...value, authorizationId: null }, { ...value, phase: 'completed' }]) {
      assert.throws(() => parsePurgeJournal(invalid), /checkpoint-purge-journal-invalid|checkpoint-store-invalid/)
    }
  })
})
