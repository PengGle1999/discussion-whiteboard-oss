import { vi } from 'vitest'
import * as codec from '../board/workspaceCodec'
import type { StoredWorkspaceSnapshot } from '../board/workspaceTypes'

// Test-only observation: return the original Promise so production consumers
// retain their ordering. Register the barrier after invoking the consumer.
// This acknowledges encoding and its already-registered consumer reaction,
// not an asynchronous repository transaction or arbitrary downstream work.
export function observeWorkspaceEncoding() {
  const encode = codec.encodeWorkspaceSnapshot
  const operations: Array<{ id: string; promise: Promise<StoredWorkspaceSnapshot> }> = []
  vi.spyOn(codec, 'encodeWorkspaceSnapshot').mockImplementation((draft) => {
    const promise = encode(draft)
    operations.push({ id: draft.snapshotId, promise })
    return promise
  })

  return {
    async waitFor(snapshotId: string): Promise<void> {
      const matches = operations.filter((operation) => operation.id === snapshotId)
      if (matches.length === 0) throw new Error('unobserved-workspace-encoding')
      await Promise.allSettled(matches.map((operation) => operation.promise))
    },
    async drain(): Promise<void> {
      let observed = 0
      do {
        const batch = operations.slice(observed)
        observed = operations.length
        await Promise.allSettled(batch.map((operation) => operation.promise))
      } while (observed !== operations.length)
    },
  }
}
