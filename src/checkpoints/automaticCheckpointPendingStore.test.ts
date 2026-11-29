import { describe, expect, it } from 'vitest'
import { createAutomaticCheckpointPendingStore } from './automaticCheckpointPendingStore'

const firstProject = '11111111-1111-4111-8111-111111111111'
const secondProject = '22222222-2222-4222-8222-222222222222'
const firstAttemptTime = '2026-09-11T00:01:00.000Z'

describe('automatic checkpoint pending store', () => {
  it('round-trips only the first attempt time and clears it', () => {
    const storage = new Map<string, string>()
    const store = createAutomaticCheckpointPendingStore(storage, () => firstProject)

    store.write({ firstAttemptTime })
    expect(store.read()).toEqual({ firstAttemptTime })
    expect([...storage.values()].join('')).not.toContain('workspace')

    store.clear()
    expect(store.read()).toBeNull()
  })

  it('fails closed for malformed or extra persisted fields', () => {
    const storage = new Map<string, string>()
    const store = createAutomaticCheckpointPendingStore(storage, () => firstProject)
    storage.set(
      `discussion-whiteboard.automatic-checkpoint-pending.v1.${firstProject}`,
      JSON.stringify({ firstAttemptTime, workspace: 'must-not-load' }),
    )

    expect(store.read()).toBeNull()
  })

  it('keeps pending metadata scoped to the exact project id', () => {
    const storage = new Map<string, string>()
    createAutomaticCheckpointPendingStore(storage, () => firstProject)
      .write({ firstAttemptTime })

    expect(createAutomaticCheckpointPendingStore(storage, () => secondProject).read()).toBeNull()
  })
})
