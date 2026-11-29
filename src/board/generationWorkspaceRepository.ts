import type { GenerationRepository } from './generationTypes'
import type { WorkspaceRepository } from './workspaceRepository'
import type { StoredWorkspaceSnapshot } from './workspaceTypes'

export class GenerationWorkspaceRepository implements WorkspaceRepository {
  constructor(private readonly repo: GenerationRepository, private readonly generationId: string) {}

  readLatest(): Promise<StoredWorkspaceSnapshot | null> {
    return this.repo.readWorkspace(this.generationId, 'latest')
  }

  readPreviousKnownGood(): Promise<StoredWorkspaceSnapshot | null> {
    return this.repo.readWorkspace(this.generationId, 'previous-known-good')
  }

  commit(snapshot: StoredWorkspaceSnapshot): Promise<void> {
    return this.repo.commitWorkspace(this.generationId, snapshot)
  }
}
