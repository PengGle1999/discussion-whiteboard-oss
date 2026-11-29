import type { GenerationPointer, GenerationRepository } from './generationTypes'
import type { WorkspaceRepository } from './workspaceRepository'
import type { AttachmentRepository } from '../attachments/attachmentRepository'
import { recoverWorkspace, type StorageLike } from './workspaceRecovery'
import { decodeWorkspaceSnapshot } from './workspaceCodec'
import { captureData, capturePointer, copySnapshot, verifyData } from './generationRepository'
import type { StoredWorkspaceSnapshot } from './workspaceTypes'

export interface GenerationMigrationInput {
  repository: GenerationRepository
  legacyWorkspace: WorkspaceRepository
  legacyAttachments: AttachmentRepository
  legacyStorage: StorageLike
  now: () => Date
  createId: () => string
}

export async function migrateGeneration(input: GenerationMigrationInput): Promise<GenerationPointer> {
  try {
    try { return capturePointer(await input.repository.getActivePointer()) } catch (error) {
      if (!(error instanceof Error) || error.message !== 'generation-uninitialized') throw error
    }
    const latest = await input.legacyWorkspace.readLatest()
    const previous = await input.legacyWorkspace.readPreviousKnownGood()
    const healthy = async (value: StoredWorkspaceSnapshot | null) => {
      if (value === null) return null
      try { const copy = copySnapshot(value); await decodeWorkspaceSnapshot(copy); return copy } catch { return null }
    }
    let workspace = await healthy(latest)
    let previousKnownGood = await healthy(previous)
    if (workspace === null) { workspace = previousKnownGood; previousKnownGood = null }
    if (workspace === null) {
      if (latest !== null || previous !== null) throw new Error('generation-migration-failed')
      // Reuse Phase A's bootstrap semantics, capturing its write in memory only.
      await recoverWorkspace({ repository: {
        readLatest: async () => null, readPreviousKnownGood: async () => null,
        commit: async snapshot => { workspace = copySnapshot(snapshot) },
      }, legacyStorage: input.legacyStorage, attachmentRepository: input.legacyAttachments,
      now: input.now, createId: input.createId })
    }
    if (workspace === null) throw new Error('generation-migration-failed')
    const ids = new Set<string>()
    for (const value of [workspace, previousKnownGood]) {
      if (value) for (const ref of value.body.scene.attachmentReferences) ids.add(ref.attachmentId)
    }
    const attachments = []
    for (const id of ids) {
      const blob = await input.legacyAttachments.get(id)
      if (blob === null) throw new Error('generation-migration-failed')
      attachments.push({ attachmentId: id, blob })
    }
    const candidate = { generationId: input.createId(), workspace, previousKnownGood, attachments }
    await verifyData(captureData(candidate, true, input.now().toISOString()))
    return capturePointer(await input.repository.initializeFromLegacy(candidate))
  } catch { throw new Error('generation-migration-failed') }
}
