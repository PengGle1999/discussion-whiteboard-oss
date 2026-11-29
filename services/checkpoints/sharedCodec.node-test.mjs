import test from 'node:test'
import assert from 'node:assert/strict'
import { parseCheckpointEnvelope } from '../../src/checkpoints/checkpointEnvelope.ts'
import { defaultProjectLimitBytes } from '../../src/checkpoints/storagePolicy.ts'

test('Node imports original validators without loaders or a package install', async () => {
  assert.equal(defaultProjectLimitBytes(), 10_000_000_000)
  await assert.rejects(parseCheckpointEnvelope('{}', '11111111-1111-4111-8111-111111111111'),
    /invalid-checkpoint-envelope/)
})
