import { decodeWorkspaceSnapshot } from '../board/workspaceCodec.ts'
import { initialProtection, type HistoryKind } from './historyPolicyTypes.ts'
import {
  MAX_CHECKPOINT_ENVELOPE_BYTES,
  type CheckpointDraftEnvelope,
  type CheckpointEnvelope, type CheckpointLockEvent,
} from './checkpointEnvelopeTypes.ts'

function invalid(): never { throw new Error('invalid-checkpoint-envelope') }
function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid()
  const own = Object.keys(value)
  if (own.length !== keys.length || own.some(key => !keys.includes(key))) invalid()
  return value as Record<string, unknown>
}
function text(value: unknown, maximum: number): string {
  if (typeof value !== 'string' || value.length > maximum) invalid()
  return value
}
function uuid(value: unknown): string {
  const result = text(value, 36)
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(result)) invalid()
  return result
}
function count(value: unknown, minimum = 0): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum) invalid()
  return value
}
function instant(value: unknown): string {
  const result = text(value, 24)
  const ms = Date.parse(result)
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== result) invalid()
  return result
}
function optionalInstant(value: unknown): string | null {
  return value === null ? null : instant(value)
}
function list(value: unknown, maximum: number): unknown[] {
  if (!Array.isArray(value) || value.length > maximum) invalid()
  return value
}
function texts(value: unknown, maximum: number, length: number): string[] {
  return list(value, maximum).map(item => text(item, length))
}
export function assertEnvelopeByteLength(value: number): void {
  count(value)
  if (value > MAX_CHECKPOINT_ENVELOPE_BYTES) throw new Error('checkpoint-envelope-too-large')
}
// Count UTF-8 without allocating a second envelope-sized byte array.
function checkTextSize(value: string): void {
  assertEnvelopeByteLength(value.length)
  let size = 0
  for (const character of value) {
    const code = character.codePointAt(0)!
    size += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4
    if (size > MAX_CHECKPOINT_ENVELOPE_BYTES) throw new Error('checkpoint-envelope-too-large')
  }
}

const BASE_KEYS = [
  'format', 'projectId', 'checkpointId', 'sequence', 'kind', 'locked',
  'unlockedAtMs', 'lockEvents', 'eventAt', 'writtenAt', 'summaryAt',
  'parentIds', 'resume', 'workspace', 'attachmentRefs',
] as const
const V2_KEYS = [...BASE_KEYS, 'firstAttemptAt', 'recoveredAfterOffline'] as const

async function parseEnvelope(
  serialized: unknown,
  expectedProjectId: string,
  mode: 'stored' | 'draft',
): Promise<CheckpointEnvelope | CheckpointDraftEnvelope> {
  try {
    if (typeof serialized !== 'string') invalid()
    checkTextSize(serialized)
    const parsed = JSON.parse(serialized) as unknown
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) invalid()
    const format = (parsed as Record<string, unknown>).format
    if (format !== 1 && format !== 2) invalid()
    const input = record(parsed, format === 1 ? BASE_KEYS : V2_KEYS)
    if (uuid(input.projectId) !== uuid(expectedProjectId)) invalid()
    const projectId = uuid(input.projectId)
    const checkpointId = uuid(input.checkpointId)
    const sequence = count(input.sequence, 1)
    const kinds = ['automatic', 'milestone', 'manual', 'branch', 'safety']
    if (!kinds.includes(text(input.kind, 16))) invalid()
    const kind = input.kind as HistoryKind
    let locked = initialProtection(kind).locked
    let unlockedAtMs: number | null = null
    const lockEvents: CheckpointLockEvent[] = list(input.lockEvents, 1024).map((raw, index) => {
      const event = record(raw, ['sequence', 'action', 'atMs'])
      if (count(event.sequence, 1) !== index + 1) invalid()
      if (event.action !== 'lock' && event.action !== 'unlock') invalid()
      const nextLocked = event.action === 'lock'
      if (nextLocked === locked) invalid()
      const atMs = event.atMs === null ? null : count(event.atMs)
      // Reject unrepresentable dates; null remains explicitly unknown.
      if (atMs !== null && !Number.isFinite(new Date(atMs).getTime())) invalid()
      locked = nextLocked
      unlockedAtMs = locked ? null : atMs
      return { sequence: index + 1, action: event.action, atMs }
    })
    if (input.locked !== locked || input.unlockedAtMs !== unlockedAtMs) invalid()
    const eventAt = optionalInstant(input.eventAt)
    const writtenAt = format === 2 && mode === 'draft'
      ? (input.writtenAt === null ? null : invalid())
      : instant(input.writtenAt)
    const summaryAt = optionalInstant(input.summaryAt)
    const firstAttemptAt = format === 2 ? optionalInstant(input.firstAttemptAt) : null
    const recoveredAfterOffline = format === 2
      ? (typeof input.recoveredAfterOffline === 'boolean' ? input.recoveredAfterOffline : invalid())
      : false
    if (format === 2 && (kind !== 'automatic' || eventAt === null
      || firstAttemptAt === null || summaryAt !== null
      || (mode === 'draft' && (locked || lockEvents.length !== 0)))) invalid()
    const parentIds = list(input.parentIds, 64).map(uuid)
    if (new Set(parentIds).size !== parentIds.length || parentIds.includes(checkpointId)) invalid()
    const rawResume = record(input.resume, ['topic', 'summary', 'questions', 'nextSteps', 'tags'])
    const resume = {
      topic: text(rawResume.topic, 200), summary: text(rawResume.summary, 8000),
      questions: texts(rawResume.questions, 64, 2000),
      nextSteps: texts(rawResume.nextSteps, 64, 2000),
      tags: texts(rawResume.tags, 32, 64),
    }
    // This remains the existing full canonical safe-tree/relation/integrity boundary.
    const body = await decodeWorkspaceSnapshot(input.workspace)
    const stored = input.workspace as { integrity: { sha256: string } }
    const workspace = {
      body, integrity: { algorithm: 'SHA-256' as const, sha256: stored.integrity.sha256 },
    }
    const expected = new Map(body.scene.attachmentReferences.map(ref => [ref.attachmentId, ref]))
    const rawRefs = list(input.attachmentRefs, expected.size)
    if (rawRefs.length !== expected.size) invalid()
    const seen = new Set<string>()
    const attachmentRefs = rawRefs.map(raw => {
      const ref = record(raw, ['attachmentId', 'sha256', 'size', 'mimeType'])
      if (typeof ref.attachmentId !== 'string') invalid()
      const attachmentId = ref.attachmentId
      const original = expected.get(attachmentId)
      if (!original || seen.has(attachmentId)) invalid()
      seen.add(attachmentId)
      if (ref.sha256 !== original.sha256 || ref.size !== original.size || ref.mimeType !== original.mimeType) invalid()
      return { attachmentId, sha256: original.sha256, size: original.size, mimeType: original.mimeType }
    })
    const base = {
      projectId, checkpointId, sequence, kind, locked, unlockedAtMs,
      lockEvents, eventAt, writtenAt, summaryAt, parentIds, resume, workspace, attachmentRefs,
    }
    return format === 1
      ? { ...base, format: 1, writtenAt: writtenAt as string }
      : { ...base, format: 2, writtenAt, firstAttemptAt, recoveredAfterOffline }
  } catch (error) {
    const allowed = [
      'invalid-checkpoint-envelope', 'checkpoint-envelope-too-large',
      'unsupported-workspace-state', 'workspace-too-large', 'workspace-integrity-failed',
    ]
    if (error instanceof Error && allowed.includes(error.message)) throw error
    invalid()
  }
}

export function parseCheckpointEnvelope(
  serialized: unknown, expectedProjectId: string,
): Promise<CheckpointEnvelope> {
  return parseEnvelope(serialized, expectedProjectId, 'stored') as Promise<CheckpointEnvelope>
}

export function parseCheckpointDraftEnvelope(
  serialized: unknown, expectedProjectId: string,
): Promise<CheckpointDraftEnvelope> {
  return parseEnvelope(serialized, expectedProjectId, 'draft') as Promise<CheckpointDraftEnvelope>
}

export function checkpointAttemptMetadata(envelope: CheckpointEnvelope): {
  readonly firstAttemptAt: string | null
  readonly recoveredAfterOffline: boolean
} {
  return envelope.format === 2
    ? { firstAttemptAt: envelope.firstAttemptAt, recoveredAfterOffline: envelope.recoveredAfterOffline }
    : { firstAttemptAt: null, recoveredAfterOffline: false }
}
