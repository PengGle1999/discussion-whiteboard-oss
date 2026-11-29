import type { StoredWorkspaceSnapshot } from '../board/workspaceTypes'
import type { HistoryKind } from './historyPolicyTypes'

export const MAX_CHECKPOINT_ENVELOPE_BYTES = 129 * 1024 * 1024
export interface CheckpointAttachmentRef {
  readonly attachmentId: string
  readonly sha256: string
  readonly size: number
  readonly mimeType: string
}
export interface CheckpointLockEvent {
  readonly sequence: number
  readonly action: 'lock' | 'unlock'
  readonly atMs: number | null
}
export interface CheckpointEnvelopeBase {
  readonly projectId: string
  readonly checkpointId: string
  readonly sequence: number
  readonly kind: HistoryKind
  readonly locked: boolean
  readonly unlockedAtMs: number | null
  readonly lockEvents: readonly CheckpointLockEvent[]
  readonly eventAt: string | null
  readonly summaryAt: string | null
  readonly parentIds: readonly string[]
  readonly resume: {
    readonly topic: string
    readonly summary: string
    readonly questions: readonly string[]
    readonly nextSteps: readonly string[]
    readonly tags: readonly string[]
  }
  readonly workspace: StoredWorkspaceSnapshot
  readonly attachmentRefs: readonly CheckpointAttachmentRef[]
}

export interface CheckpointEnvelopeV1 extends CheckpointEnvelopeBase {
  readonly format: 1
  readonly writtenAt: string
}

export interface CheckpointEnvelopeV2 extends CheckpointEnvelopeBase {
  readonly format: 2
  readonly writtenAt: string
  readonly firstAttemptAt: string | null
  readonly recoveredAfterOffline: boolean
}

export type CheckpointEnvelope = CheckpointEnvelopeV1 | CheckpointEnvelopeV2

export type AutomaticCheckpointDraftEnvelope =
  Omit<CheckpointEnvelopeV2, 'writtenAt'> & { readonly writtenAt: null }

export type CheckpointDraftEnvelope = CheckpointEnvelopeV1 | AutomaticCheckpointDraftEnvelope
