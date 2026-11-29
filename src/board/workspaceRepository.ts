import type { StoredWorkspaceSnapshot } from './workspaceTypes'

export interface WorkspaceRepository {
  readLatest(): Promise<StoredWorkspaceSnapshot | null>
  readPreviousKnownGood(): Promise<StoredWorkspaceSnapshot | null>
  commit(snapshot: StoredWorkspaceSnapshot): Promise<void>
}

function copySnapshot(snapshot: StoredWorkspaceSnapshot): StoredWorkspaceSnapshot {
  return structuredClone(snapshot)
}

export class MemoryWorkspaceRepository implements WorkspaceRepository {
  private latest: StoredWorkspaceSnapshot | null = null
  private previousKnownGood: StoredWorkspaceSnapshot | null = null
  private commitQueue: Promise<void> = Promise.resolve()

  async readLatest(): Promise<StoredWorkspaceSnapshot | null> {
    return this.latest === null ? null : copySnapshot(this.latest)
  }

  async readPreviousKnownGood(): Promise<StoredWorkspaceSnapshot | null> {
    return this.previousKnownGood === null ? null : copySnapshot(this.previousKnownGood)
  }

  commit(snapshot: StoredWorkspaceSnapshot): Promise<void> {
    const candidate = copySnapshot(snapshot)
    const operation = this.commitQueue.then(() => {
      if (this.latest !== null && candidate.body.sequence <= this.latest.body.sequence) {
        throw new Error('workspace-sequence-conflict')
      }
      this.previousKnownGood = this.latest
      this.latest = candidate
    })
    this.commitQueue = operation.catch(() => undefined)
    return operation
  }
}
