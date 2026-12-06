import type { StoredWorkspaceSnapshot } from './workspaceTypes'

export const GENERATION_DB_NAME = 'discussion-whiteboard-generations'
export const GENERATION_DB_VERSION = 1
export const GENERATION_STORES = ['control', 'generations', 'workspace-snapshots', 'attachments'] as const

export interface GenerationReturnTarget {
  readonly projectId: string
  readonly safetyCheckpointId: string
}

export interface GenerationPointer {
  readonly format: 1
  readonly activeGenerationId: string
  readonly previousGenerationId: string | null
  readonly revision: number
  readonly returnTarget: GenerationReturnTarget | null
}

export interface GenerationRecord {
  readonly format: 1
  readonly generationId: string
  readonly state: 'staging' | 'ready'
  readonly sourceCheckpointId: string | null
  readonly createdAt: string
  readonly verifiedAt: string | null
}

export interface GenerationAttachment {
  readonly attachmentId: string
  readonly blob: Blob
}

export interface LegacyGenerationInput {
  generationId: string
  workspace: StoredWorkspaceSnapshot
  previousKnownGood?: StoredWorkspaceSnapshot | null
  attachments: readonly GenerationAttachment[]
}

export interface StagedGenerationInput {
  generationId: string
  sourceCheckpointId: string | null
  workspace: StoredWorkspaceSnapshot
  attachments: readonly GenerationAttachment[]
}

export interface ActivateGenerationInput {
  readonly expectedRevision: number
  readonly generationId: string
  readonly returnTarget: GenerationReturnTarget
}

export type GenerationWorkspaceSlot = 'latest' | 'previous-known-good'

export interface GenerationRepository {
  setCurrentWorkspaceFlusher?(flush: () => Promise<StoredWorkspaceSnapshot>): () => void
  setCurrentSnapshotProvider?(provider: () => Promise<StoredWorkspaceSnapshot>): () => void
  initializeFromLegacy(input: LegacyGenerationInput): Promise<GenerationPointer>
  getActivePointer(): Promise<GenerationPointer>
  readWorkspace(generationId: string, slot: GenerationWorkspaceSlot): Promise<StoredWorkspaceSnapshot | null>
  commitWorkspace(generationId: string, snapshot: StoredWorkspaceSnapshot): Promise<void>
  getAttachment(generationId: string, attachmentId: string): Promise<Blob | null>
  putAttachment(generationId: string, attachmentId: string, blob: Blob): Promise<void>
  putAttachmentIfAbsent(generationId: string, attachmentId: string, blob: Blob): Promise<boolean>
  deleteAttachment(generationId: string, attachmentId: string): Promise<void>
  stage(input: StagedGenerationInput): Promise<void>
  verify(generationId: string): Promise<void>
  activate(input: ActivateGenerationInput): Promise<GenerationPointer>
}
