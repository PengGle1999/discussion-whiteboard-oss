import type { AttachmentRepository } from '../attachments/attachmentRepository'
import { BOARD_STORAGE_KEY, loadBoard } from './boardPersistence'
import type { BoardState } from './boardStore'
import { decodeWorkspaceSnapshot, encodeWorkspaceSnapshot } from './workspaceCodec'
import type { WorkspaceRepository } from './workspaceRepository'
import type { WorkspaceSnapshotBody } from './workspaceTypes'

export type RecoverySource = 'latest' | 'previous-known-good' | 'legacy-v2' | 'empty'

export interface WorkspaceRecoveryResult {
  readonly body: WorkspaceSnapshotBody
  readonly source: RecoverySource
  readonly recovered: boolean
  readonly warningCodes: readonly string[]
}

export type StorageLike = Pick<Storage, 'getItem' | 'setItem'> | Map<string, string>

const emptyBoard = (): BoardState => ({
  elements: [], attachments: [], sourceCards: [], selections: [], checkpoints: [],
})

const emptyAppState = () => ({
  viewBackgroundColor: '#ffffff',
  gridSize: null,
  gridStep: 5,
  gridModeEnabled: false,
  zenModeEnabled: false,
  viewModeEnabled: false,
  scrollX: 0,
  scrollY: 0,
  zoom: { value: 1 },
  theme: 'light',
})

function readLegacyEnvelope(storage: StorageLike): string | null {
  if (storage instanceof Map) return storage.get(BOARD_STORAGE_KEY) ?? null
  return storage.getItem(BOARD_STORAGE_KEY)
}

function hasOwnErrorCode(value: unknown, code: string): boolean {
  try {
    if ((typeof value !== 'object' && typeof value !== 'function') || value === null) return false
    const descriptor = Object.getOwnPropertyDescriptor(value, 'message')
    return descriptor !== undefined && 'value' in descriptor && descriptor.value === code
  } catch {
    return false
  }
}

async function attachmentWarnings(
  body: WorkspaceSnapshotBody,
  repository: Pick<AttachmentRepository, 'has'>,
): Promise<string[]> {
  let missing = false
  let checkFailed = false
  for (const attachment of body.boardState.attachments) {
    try {
      if (!await repository.has(attachment.id)) missing = true
    } catch {
      checkFailed = true
    }
  }
  return [
    ...(missing ? ['attachment-binary-missing'] : []),
    ...(checkFailed ? ['attachment-check-failed'] : []),
  ]
}

async function result(
  body: WorkspaceSnapshotBody,
  source: RecoverySource,
  attachmentRepository: Pick<AttachmentRepository, 'has'>,
): Promise<WorkspaceRecoveryResult> {
  return {
    body,
    source,
    recovered: source === 'previous-known-good' || source === 'legacy-v2',
    warningCodes: await attachmentWarnings(body, attachmentRepository),
  }
}

export async function recoverWorkspace(input: {
  repository: WorkspaceRepository
  legacyStorage: StorageLike
  attachmentRepository: Pick<AttachmentRepository, 'has'>
  now: () => Date
  createId: () => string
}): Promise<WorkspaceRecoveryResult> {
  const latest = await input.repository.readLatest()
  if (latest !== null) {
    try {
      return await result(await decodeWorkspaceSnapshot(latest), 'latest', input.attachmentRepository)
    } catch {
      const previous = await input.repository.readPreviousKnownGood()
      if (previous !== null) {
        try {
          return await result(
            await decodeWorkspaceSnapshot(previous),
            'previous-known-good',
            input.attachmentRepository,
          )
        } catch {
          // The workspace store exists, so stale legacy state is not an authorized fallback.
        }
      }
      throw new Error('workspace-recovery-failed')
    }
  }

  const previous = await input.repository.readPreviousKnownGood()
  if (previous !== null) {
    try {
      return await result(
        await decodeWorkspaceSnapshot(previous),
        'previous-known-good',
        input.attachmentRepository,
      )
    } catch {
      throw new Error('workspace-recovery-failed')
    }
  }

  const serializedLegacy = readLegacyEnvelope(input.legacyStorage)
  const source: RecoverySource = serializedLegacy === null ? 'empty' : 'legacy-v2'
  const boardState = serializedLegacy === null
    ? emptyBoard()
    : loadBoard(new Map([[BOARD_STORAGE_KEY, serializedLegacy]]))
  const snapshot = await encodeWorkspaceSnapshot({
    boardState,
    elements: [],
    appState: emptyAppState(),
    files: {},
    reason: 'migration',
    parentSnapshotId: null,
    sequence: 1,
    now: input.now(),
    snapshotId: input.createId(),
  })
  try {
    await input.repository.commit(snapshot)
  } catch (error) {
    if (!hasOwnErrorCode(error, 'workspace-sequence-conflict')) throw error
    const winner = await input.repository.readLatest()
    if (winner === null) throw new Error('workspace-recovery-failed')
    try {
      return await result(
        await decodeWorkspaceSnapshot(winner),
        'latest',
        input.attachmentRepository,
      )
    } catch {
      throw new Error('workspace-recovery-failed')
    }
  }
  return result(snapshot.body, source, input.attachmentRepository)
}
