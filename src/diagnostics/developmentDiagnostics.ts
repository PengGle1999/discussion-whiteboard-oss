import type { AttachmentRepository } from '../attachments/attachmentRepository'
import { BOARD_STORAGE_KEY, loadBoard } from '../board/boardPersistence'
import type { BoardState } from '../board/boardStore'
import { decodeWorkspaceSnapshot } from '../board/workspaceCodec'
import type { WorkspaceRepository } from '../board/workspaceRepository'
import type { StoredWorkspaceSnapshot } from '../board/workspaceTypes'

export type DiagnosticStorage = Pick<Storage, 'getItem' | 'setItem'> | Map<string, string>

export type AttachmentDiagnostic = {
  attachmentId: string
  exists: boolean
  metadataLinked: boolean
  size: number | null
  mimeType: string | null
  sha256: string | null
  sizeMatch: boolean
  mimeTypeMatch: boolean
  sha256Match: boolean
  integrityMatch: boolean
}

export type PersistenceDiagnostic = {
  present: boolean
  validV2: boolean
  metadataOnly: boolean
  containsDataUrl: boolean
  containsBinaryField: boolean
  serializedBytes: number
  elementCount: number
  attachmentCount: number
  sourceCardCount: number
  selectionCount: number
  checkpointCount: number
}

export type DownloadDiagnostic = {
  attachmentId: string
  fileNameMatch: boolean
  size: number
  sizeMatch: boolean
  mimeType: string
  mimeTypeMatch: boolean
  sha256: string
  sha256Match: boolean
  integrityMatch: boolean
}

export type MissingAttachmentDiagnostic = {
  attachmentCount: number
  missingAttachmentCount: number
  checkFailedCount: number
}

export type WorkspaceDiagnostic = {
  snapshotIdSuffix: string | null
  sequence: number | null
  integrityValid: boolean
  recoverySource: 'latest' | 'previous-known-good' | 'empty' | 'fatal'
  elementCount: number
  attachmentCount: number
  sourceCardCount: number
  selectionCount: number
  checkpointCount: number
}

const BINARY_FIELD_NAMES = new Set([
  'arraybuffer',
  'binary',
  'blob',
  'bytes',
  'data',
  'file',
  'files',
])

const BOARD_KEYS = ['attachments', 'checkpoints', 'elements', 'selections', 'sourceCards']
const ELEMENT_KEYS = ['createdAt', 'id', 'kind', 'sourceIds', 'text']
const ATTACHMENT_KEYS = [
  'extension', 'fileName', 'id', 'importedAt', 'mimeType', 'sha256', 'size', 'storageRef',
  'writtenAt',
]
const SOURCE_CARD_KEYS = [
  'annotationIds', 'attachmentId', 'collapsed', 'id', 'position', 'preview',
]
const POSITION_KEYS = ['x', 'y']
const PREVIEW_KEYS = ['adapterId', 'adapterVersion', 'errorCode', 'status']
const SELECTION_KEYS = ['createdAt', 'end', 'id', 'selectedText', 'sourceCardId', 'start']
const CHECKPOINT_KEYS = ['eventTime', 'id', 'reason', 'writeTime']

function exactKeys(value: unknown, expected: string[]): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const actual = Object.keys(value).sort()
  const sortedExpected = [...expected].sort()
  return actual.length === sortedExpected.length
    && actual.every((key, index) => key === sortedExpected[index])
}

function isExactPersistenceShape(value: unknown): boolean {
  if (!exactKeys(value, ['board', 'version'])) return false
  const envelope = value as { version: unknown; board: unknown }
  if (envelope.version !== 2 || !exactKeys(envelope.board, BOARD_KEYS)) return false
  const board = envelope.board as Record<string, unknown>
  if (
    !Array.isArray(board.elements)
    || !Array.isArray(board.attachments)
    || !Array.isArray(board.sourceCards)
    || !Array.isArray(board.selections)
    || !Array.isArray(board.checkpoints)
  ) return false
  return board.elements.every((item) => exactKeys(item, ELEMENT_KEYS))
    && board.attachments.every((item) => exactKeys(item, ATTACHMENT_KEYS))
    && board.sourceCards.every((item) => {
      if (!exactKeys(item, SOURCE_CARD_KEYS)) return false
      const card = item as Record<string, unknown>
      return exactKeys(card.position, POSITION_KEYS) && exactKeys(card.preview, PREVIEW_KEYS)
    })
    && board.selections.every((item) => exactKeys(item, SELECTION_KEYS))
    && board.checkpoints.every((item) => exactKeys(item, CHECKPOINT_KEYS))
}

function scanSerializedTree(value: unknown): {
  containsDataUrl: boolean
  containsBinaryField: boolean
} {
  let containsDataUrl = false
  let containsBinaryField = false
  const visit = (current: unknown): void => {
    if (typeof current === 'string') {
      if (/^[\s\u0000-\u001f\u007f]*data:/i.test(current)) containsDataUrl = true
      return
    }
    if (!current || typeof current !== 'object') return
    if (Array.isArray(current)) {
      current.forEach(visit)
      return
    }
    for (const [key, nested] of Object.entries(current)) {
      if (BINARY_FIELD_NAMES.has(key.toLowerCase())) containsBinaryField = true
      visit(nested)
    }
  }
  visit(value)
  return { containsDataUrl, containsBinaryField }
}

function readSerialized(storage: DiagnosticStorage): string | null {
  return storage instanceof Map
    ? storage.get(BOARD_STORAGE_KEY) ?? null
    : storage.getItem(BOARD_STORAGE_KEY)
}

export function shouldEnableDevelopmentDiagnostics(dev: boolean, search: string): boolean {
  return dev && new URLSearchParams(search).get('diagnostics') === '1'
}

export async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return [...new Uint8Array(digest)]
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')
}

function allowlistedMetadata(board: BoardState, attachmentId: string) {
  const metadata = board.attachments.find((item) => item.id === attachmentId)
  if (!metadata) throw new Error('diagnostic-attachment-not-allowlisted')
  return metadata
}

export function updateMissingBinarySimulation(
  board: BoardState,
  current: ReadonlySet<string>,
  attachmentId: string,
  simulatedMissing: boolean,
): ReadonlySet<string> {
  allowlistedMetadata(board, attachmentId)
  const next = new Set(current)
  if (simulatedMissing) next.add(attachmentId)
  else next.delete(attachmentId)
  return next
}

export async function inspectAttachment(
  board: BoardState,
  repository: AttachmentRepository,
  attachmentId: string,
): Promise<AttachmentDiagnostic> {
  const metadata = allowlistedMetadata(board, attachmentId)
  const blob = await repository.get(attachmentId)
  if (!blob) {
    return {
      attachmentId,
      exists: false,
      metadataLinked: true,
      size: null,
      mimeType: null,
      sha256: null,
      sizeMatch: false,
      mimeTypeMatch: false,
      sha256Match: false,
      integrityMatch: false,
    }
  }
  const digest = await sha256Hex(blob)
  const sizeMatch = blob.size === metadata.size
  const mimeTypeMatch = blob.type === metadata.mimeType
  const sha256Match = digest === metadata.sha256
  return {
    attachmentId,
    exists: true,
    metadataLinked: true,
    size: blob.size,
    mimeType: blob.type,
    sha256: digest,
    sizeMatch,
    mimeTypeMatch,
    sha256Match,
    integrityMatch: sizeMatch && mimeTypeMatch && sha256Match,
  }
}

export async function probeMissingAttachments(
  board: BoardState,
  repository: AttachmentRepository,
): Promise<MissingAttachmentDiagnostic> {
  let missingAttachmentCount = 0
  let checkFailedCount = 0
  for (const metadata of board.attachments) {
    try {
      if (!await repository.has(metadata.id)) missingAttachmentCount += 1
    } catch {
      checkFailedCount += 1
    }
  }
  return { attachmentCount: board.attachments.length, missingAttachmentCount, checkFailedCount }
}

export async function inspectWorkspaceRecovery(
  repository: WorkspaceRepository,
  faults: DevelopmentFaultController,
): Promise<WorkspaceDiagnostic> {
  const corruptLatest = faults.consumeCorruptLatest()
  const latest = await repository.readLatest()
  const testedLatest = latest === null
    ? null
    : corruptLatest
      ? { ...structuredClone(latest), integrity: { ...latest.integrity, sha256: '0'.repeat(64) } }
      : structuredClone(latest)
  let body = null
  let recoverySource: WorkspaceDiagnostic['recoverySource'] = 'empty'
  if (testedLatest !== null) {
    try {
      body = await decodeWorkspaceSnapshot(testedLatest)
      recoverySource = 'latest'
    } catch {
      const previous = await repository.readPreviousKnownGood()
      if (previous === null) recoverySource = 'fatal'
      else {
        try {
          body = await decodeWorkspaceSnapshot(previous)
          recoverySource = 'previous-known-good'
        } catch {
          recoverySource = 'fatal'
        }
      }
    }
  }
  return {
    snapshotIdSuffix: body?.snapshotId.slice(-8) ?? null,
    sequence: body?.sequence ?? null,
    integrityValid: body !== null,
    recoverySource,
    elementCount: body?.scene.elements.length ?? 0,
    attachmentCount: body?.boardState.attachments.length ?? 0,
    sourceCardCount: body?.boardState.sourceCards.length ?? 0,
    selectionCount: body?.boardState.selections.length ?? 0,
    checkpointCount: body?.boardState.checkpoints.length ?? 0,
  }
}

export function summarizePersistence(storage: DiagnosticStorage): PersistenceDiagnostic {
  const serialized = readSerialized(storage)
  const empty = {
    present: false,
    validV2: false,
    metadataOnly: false,
    containsDataUrl: false,
    containsBinaryField: false,
    serializedBytes: 0,
    elementCount: 0,
    attachmentCount: 0,
    sourceCardCount: 0,
    selectionCount: 0,
    checkpointCount: 0,
  }
  if (serialized === null) return empty

  let parsed: unknown
  try {
    parsed = JSON.parse(serialized) as unknown
  } catch {
    return { ...empty, present: true, serializedBytes: new TextEncoder().encode(serialized).length }
  }
  const scan = scanSerializedTree(parsed)
  const exactShape = isExactPersistenceShape(parsed)
  try {
    const board = loadBoard(storage)
    const validV2 = exactShape
    return {
      present: true,
      validV2,
      metadataOnly: validV2 && !scan.containsDataUrl && !scan.containsBinaryField,
      ...scan,
      serializedBytes: new TextEncoder().encode(serialized).length,
      elementCount: board.elements.length,
      attachmentCount: board.attachments.length,
      sourceCardCount: board.sourceCards.length,
      selectionCount: board.selections.length,
      checkpointCount: board.checkpoints.length,
    }
  } catch {
    return {
      ...empty,
      present: true,
      ...scan,
      serializedBytes: new TextEncoder().encode(serialized).length,
    }
  }
}

export async function prepareVerifiedDownload(
  board: BoardState,
  repository: AttachmentRepository,
  cardId: string,
): Promise<{ blob: Blob; fileName: string; diagnostic: DownloadDiagnostic }> {
  const card = board.sourceCards.find((item) => item.id === cardId)
  if (!card) throw new Error('source-card-not-found')
  const metadata = allowlistedMetadata(board, card.attachmentId)
  const blob = await repository.get(card.attachmentId)
  if (!blob) throw new Error('attachment-missing')
  const digest = await sha256Hex(blob)
  const sizeMatch = blob.size === metadata.size
  const mimeTypeMatch = blob.type === metadata.mimeType
  const sha256Match = digest === metadata.sha256
  const integrityMatch = sizeMatch && mimeTypeMatch && sha256Match
  if (!integrityMatch) throw new Error('attachment-integrity-mismatch')
  return {
    blob,
    fileName: metadata.fileName,
    diagnostic: {
      attachmentId: metadata.id,
      fileNameMatch: true,
      size: blob.size,
      sizeMatch,
      mimeType: blob.type,
      mimeTypeMatch,
      sha256: digest,
      sha256Match,
      integrityMatch,
    },
  }
}

export async function verifyAttachmentDownload(
  board: BoardState,
  repository: AttachmentRepository,
  cardId: string,
): Promise<DownloadDiagnostic> {
  return (await prepareVerifiedDownload(board, repository, cardId)).diagnostic
}

export class DevelopmentFaultController {
  private armed = false
  private workspaceQuotaArmed = false
  private corruptLatestArmed = false
  private automaticCheckpointFault: 'operation-timeout' | 'storage-full' | null = null
  private automaticCheckpointWarningOffset = 0
  private targetAttachmentId: string | null = null
  private readonly listeners = new Set<(
    snapshot: { armed: boolean; targetAttachmentId: string | null },
  ) => void>()

  private notify(): void {
    const snapshot = this.snapshot()
    this.listeners.forEach((listener) => listener(snapshot))
  }

  subscribe(
    listener: (snapshot: { armed: boolean; targetAttachmentId: string | null }) => void,
  ): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  arm(): void {
    this.armed = true
    this.targetAttachmentId = null
    this.notify()
  }

  cancel(): void {
    this.armed = false
    this.notify()
  }

  consume(attachmentId: string): boolean {
    if (!this.armed) return false
    this.armed = false
    this.targetAttachmentId = attachmentId
    this.notify()
    return true
  }

  snapshot(): { armed: boolean; targetAttachmentId: string | null } {
    return { armed: this.armed, targetAttachmentId: this.targetAttachmentId }
  }

  armWorkspaceQuotaFailure(): void {
    this.workspaceQuotaArmed = true
    this.notify()
  }

  armCorruptLatest(): void {
    this.corruptLatestArmed = true
    this.notify()
  }

  cancelWorkspaceFaults(): void {
    this.workspaceQuotaArmed = false
    this.corruptLatestArmed = false
    this.notify()
  }

  consumeWorkspaceQuotaFailure(): boolean {
    if (!this.workspaceQuotaArmed) return false
    this.workspaceQuotaArmed = false
    this.notify()
    return true
  }

  consumeCorruptLatest(): boolean {
    if (!this.corruptLatestArmed) return false
    this.corruptLatestArmed = false
    this.notify()
    return true
  }

  workspaceSnapshot(): { quotaFailureArmed: boolean; corruptLatestArmed: boolean } {
    return {
      quotaFailureArmed: this.workspaceQuotaArmed,
      corruptLatestArmed: this.corruptLatestArmed,
    }
  }

  armAutomaticCheckpointFailure(code: 'operation-timeout' | 'storage-full'): void {
    this.automaticCheckpointFault = code
    this.notify()
  }

  cancelAutomaticCheckpointFailure(): void {
    this.automaticCheckpointFault = null
    this.notify()
  }

  readAutomaticCheckpointFailure(): 'operation-timeout' | 'storage-full' | null {
    return this.automaticCheckpointFault
  }

  advanceAutomaticCheckpointWarningWindow(): void {
    this.automaticCheckpointWarningOffset = 900_000
    this.notify()
  }

  automaticCheckpointWarningOffsetMs(): number {
    return this.automaticCheckpointWarningOffset
  }

  automaticCheckpointSnapshot(): {
    faultCode: 'operation-timeout' | 'storage-full' | null
    warningOffsetMs: number
  } {
    return {
      faultCode: this.automaticCheckpointFault,
      warningOffsetMs: this.automaticCheckpointWarningOffset,
    }
  }

  corruptLatestForTesting(snapshot: StoredWorkspaceSnapshot): StoredWorkspaceSnapshot {
    const copy = structuredClone(snapshot)
    if (!this.consumeCorruptLatest()) return copy
    return { ...copy, integrity: { ...copy.integrity, sha256: '0'.repeat(64) } }
  }
}
