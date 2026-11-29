import type { AttachmentRepository } from '../attachments/attachmentRepository'
import type { StoredWorkspaceSnapshot } from '../board/workspaceTypes'
import { copySnapshot } from '../board/generationRepository'
import { decodeWorkspaceSnapshot } from '../board/workspaceCodec'
import { parseCheckpointEnvelope } from './checkpointEnvelope'
import type { CheckpointClient } from './checkpointClient'
import type {
  AutomaticCheckpointDraftEnvelope,
  CheckpointAttachmentRef,
  CheckpointEnvelope,
} from './checkpointEnvelopeTypes'

export interface ManualCheckpointInput {
  readonly title: string
  readonly note: string
  readonly tags: readonly string[]
}

export interface ManualCheckpointResult {
  readonly checkpointId: string
  readonly sequence: number
  readonly kind: 'manual'
  readonly locked: true
}

export interface CheckpointCoordinator {
  createManual(input: ManualCheckpointInput): Promise<ManualCheckpointResult>
  createSafety(): Promise<SafetyCheckpointResult>
  createAutomatic(input: AutomaticCheckpointInput): Promise<AutomaticCheckpointResult>
}

export interface AutomaticCheckpointInput {
  readonly workspace: StoredWorkspaceSnapshot
  readonly stateTime: string
  readonly firstAttemptTime: string
  readonly recoveredAfterOffline: boolean
}

export interface AutomaticCheckpointResult {
  readonly checkpointId: string
  readonly sequence: number
  readonly kind: 'automatic'
  readonly locked: false
}

export interface SafetyCheckpointResult {
  readonly checkpointId: string
  readonly sequence: number
  readonly kind: 'safety'
  readonly locked: true
  readonly projectId: string
  readonly workspace: StoredWorkspaceSnapshot
}

function validateInput(input: ManualCheckpointInput): void {
  if (input === null || typeof input !== 'object'
    || typeof input.title !== 'string' || input.title.length > 200
    || typeof input.note !== 'string' || input.note.length > 8000
    || !Array.isArray(input.tags) || input.tags.length > 32
    || input.tags.some(tag => typeof tag !== 'string' || tag.length > 64)) {
    throw new Error('invalid-checkpoint-input')
  }
}

function canonicalInstant(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false
  const parsed = new Date(value)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value
}

function validateAutomaticInput(input: AutomaticCheckpointInput): void {
  if (input === null || typeof input !== 'object'
    || Object.keys(input).sort().join(',') !== 'firstAttemptTime,recoveredAfterOffline,stateTime,workspace'
    || !canonicalInstant(input.stateTime) || !canonicalInstant(input.firstAttemptTime)
    || typeof input.recoveredAfterOffline !== 'boolean') {
    throw new Error('automatic-checkpoint-failed')
  }
}

async function sha256(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

async function loadVerifiedAttachment(
  repository: AttachmentRepository,
  ref: CheckpointAttachmentRef,
): Promise<Blob> {
  const blob = await repository.get(ref.attachmentId)
  if (!blob) throw new Error('attachment-missing')
  if (blob.size !== ref.size || blob.type !== ref.mimeType || await sha256(blob) !== ref.sha256) {
    throw new Error('integrity-mismatch')
  }
  return blob
}

/** Network data stays untrusted even when a client implementation is injected. */
export async function readVerifiedCheckpoint(client: CheckpointClient, projectId: string, checkpointId: string) {
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(checkpointId)) throw new Error('checkpoint-unhealthy')
  if (client.getProjectId() !== projectId) throw new Error('checkpoint-unhealthy')
  const envelope = await parseCheckpointEnvelope(JSON.stringify(await client.read(checkpointId)), projectId)
  if (envelope.checkpointId !== checkpointId) throw new Error('checkpoint-unhealthy')
  const attachments = []
  for (const ref of envelope.attachmentRefs) {
    const blob = await client.readAttachment(checkpointId, ref)
    if (blob.size !== ref.size || blob.type !== ref.mimeType || await sha256(blob) !== ref.sha256) {
      throw new Error('checkpoint-unhealthy')
    }
    attachments.push({ attachmentId: ref.attachmentId, blob })
  }
  if (client.getProjectId() !== projectId) throw new Error('checkpoint-unhealthy')
  return { envelope, attachments }
}

export function createCheckpointCoordinator({
  commitCurrent,
  attachments,
  client,
  now = () => new Date(),
  randomUUID = crypto.randomUUID.bind(crypto),
}: {
  readonly commitCurrent: () => Promise<StoredWorkspaceSnapshot>
  readonly attachments: AttachmentRepository
  readonly client: CheckpointClient
  readonly now?: () => Date
  readonly randomUUID?: () => string
}): CheckpointCoordinator {
  async function createManual(input: ManualCheckpointInput): Promise<ManualCheckpointResult> {
    validateInput(input)
    const workspace = await commitCurrent()
    const { result } = await writeCheckpoint(input, 'manual', workspace, client.getProjectId())
    return { ...result, kind: 'manual', locked: true }
  }

  async function writeCheckpoint(input: ManualCheckpointInput, kind: 'manual' | 'safety',
    workspace: StoredWorkspaceSnapshot, projectId: string) {
    const rows = await client.list()
    const latest = rows.reduce((current, row) => row.sequence > current.sequence ? row : current,
      { checkpointId: '', sequence: 0 })
    const checkpointId = randomUUID()
    const sequence = latest.sequence + 1
    const writtenAt = now().toISOString()
    const attachmentRefs: CheckpointAttachmentRef[] = workspace.body.scene.attachmentReferences.map(ref => ({
      attachmentId: ref.attachmentId,
      sha256: ref.sha256,
      size: ref.size,
      mimeType: ref.mimeType,
    }))
    const envelope: CheckpointEnvelope = {
      format: 1,
      projectId,
      checkpointId,
      sequence,
      kind,
      locked: true,
      unlockedAtMs: null,
      lockEvents: [],
      eventAt: writtenAt,
      writtenAt,
      summaryAt: writtenAt,
      parentIds: latest.checkpointId ? [latest.checkpointId] : [],
      resume: {
        topic: input.title,
        summary: input.note,
        questions: [],
        nextSteps: [],
        tags: [...input.tags],
      },
      workspace,
      attachmentRefs,
    }

    const requestId = checkpointId
    await client.beginDraft(requestId, envelope)
    for (const ref of attachmentRefs) {
      const blob = await loadVerifiedAttachment(attachments, ref)
      await client.uploadAttachment(requestId, ref, blob)
    }
    const result = await client.commitDraft(requestId)
    return { result, envelope }
  }

  async function createSafety(): Promise<SafetyCheckpointResult> {
    try {
      const projectId = client.getProjectId()
      // Capture before any further asynchronous operation; the runtime has drained edits.
      const workspace = copySnapshot(await commitCurrent())
      await decodeWorkspaceSnapshot(workspace)
      const { result, envelope } = await writeCheckpoint({ title:'還原前安全節點', note:'', tags:[] },
        'safety', workspace, projectId)
      if (result.checkpointId !== envelope.checkpointId || result.sequence !== envelope.sequence) {
        throw new Error('safety-checkpoint-failed')
      }
      const { envelope: stored } = await readVerifiedCheckpoint(client, projectId, envelope.checkpointId)
      if (stored.kind !== 'safety' || !stored.locked || stored.sequence !== envelope.sequence
        || stored.workspace.integrity.sha256 !== workspace.integrity.sha256) {
        throw new Error('safety-checkpoint-failed')
      }
      return { ...result, projectId, kind:'safety', locked:true, workspace:stored.workspace }
    } catch { throw new Error('safety-checkpoint-failed') }
  }

  async function createAutomatic(input: AutomaticCheckpointInput): Promise<AutomaticCheckpointResult> {
    try {
      validateAutomaticInput(input)
      const projectId = client.getProjectId()
      await decodeWorkspaceSnapshot(input.workspace)
      const rows = await client.list()
      const latest = rows.reduce((current, row) => row.sequence > current.sequence ? row : current,
        { checkpointId: '', sequence: 0 })
      const checkpointId = randomUUID()
      const sequence = latest.sequence + 1
      const attachmentRefs: CheckpointAttachmentRef[] = input.workspace.body.scene.attachmentReferences.map(ref => ({
        attachmentId: ref.attachmentId, sha256: ref.sha256, size: ref.size, mimeType: ref.mimeType,
      }))
      const envelope: AutomaticCheckpointDraftEnvelope = {
        format: 2, projectId, checkpointId, sequence, kind: 'automatic', locked: false,
        unlockedAtMs: null, lockEvents: [], eventAt: input.stateTime, writtenAt: null,
        summaryAt: null, firstAttemptAt: input.firstAttemptTime,
        recoveredAfterOffline: input.recoveredAfterOffline,
        parentIds: latest.checkpointId ? [latest.checkpointId] : [],
        resume: { topic: '自動歷史節點', summary: '', questions: [], nextSteps: [], tags: [] },
        workspace: input.workspace, attachmentRefs,
      }
      await client.beginDraft(checkpointId, envelope)
      for (const ref of attachmentRefs) {
        await client.uploadAttachment(checkpointId, ref, await loadVerifiedAttachment(attachments, ref))
      }
      const result = await client.commitDraft(checkpointId)
      if (result.checkpointId !== checkpointId || result.sequence !== sequence) {
        throw new Error('automatic-checkpoint-failed')
      }
      const { envelope: stored } = await readVerifiedCheckpoint(client, projectId, checkpointId)
      if (stored.format !== 2 || stored.kind !== 'automatic' || stored.locked
        || stored.sequence !== sequence
        || stored.workspace.integrity.sha256 !== input.workspace.integrity.sha256
        || stored.eventAt !== input.stateTime
        || stored.firstAttemptAt !== input.firstAttemptTime
        || stored.recoveredAfterOffline !== input.recoveredAfterOffline) {
        throw new Error('automatic-checkpoint-failed')
      }
      return { checkpointId, sequence, kind: 'automatic', locked: false }
    } catch {
      throw new Error('automatic-checkpoint-failed')
    }
  }
  return Object.freeze({ createManual, createSafety, createAutomatic })
}
