import { describe, expect, it, vi } from 'vitest'
import type { AttachmentRepository } from '../attachments/attachmentRepository'
import type { BoardState } from './boardStore'
import { BOARD_STORAGE_KEY, saveBoard } from './boardPersistence'
import { encodeWorkspaceSnapshot, type WorkspaceDraft } from './workspaceCodec'
import type { WorkspaceRepository } from './workspaceRepository'
import { MemoryWorkspaceRepository } from './workspaceRepository'
import type { StoredWorkspaceSnapshot } from './workspaceTypes'
import { recoverWorkspace } from './workspaceRecovery'

const emptyBoard = (): BoardState => ({
  elements: [], attachments: [], sourceCards: [], selections: [], checkpoints: [],
})

function boardWithAttachment(): BoardState {
  return {
    ...emptyBoard(),
    attachments: [{
      id: 'attachment-1', fileName: 'source.txt', mimeType: 'text/plain', extension: 'txt',
      size: 5, sha256: 'a'.repeat(64), importedAt: '2026-08-13T00:00:00.000Z',
      writtenAt: '2026-08-13T00:00:01.000Z',
      storageRef: 'indexeddb:attachments:attachment-1',
    }],
    sourceCards: [{
      id: 'source-card-1', attachmentId: 'attachment-1', collapsed: true,
      position: { x: 1, y: 2 }, annotationIds: [],
      preview: { status: 'unavailable', adapterId: null, adapterVersion: null, errorCode: null },
    }],
  }
}

function draft(sequence: number, boardState: BoardState = emptyBoard()): WorkspaceDraft {
  return {
    boardState,
    elements: [],
    appState: {
      viewBackgroundColor: '#ffffff', gridSize: null, gridStep: 5,
      gridModeEnabled: false, zenModeEnabled: false, viewModeEnabled: false,
      scrollX: 0, scrollY: 0, zoom: { value: 1 }, theme: 'light',
    },
    files: {}, reason: 'autosave', parentSnapshotId: sequence === 1 ? null : `snapshot-${sequence - 1}`,
    sequence, now: new Date(`2026-08-13T00:00:0${sequence}.000Z`), snapshotId: `snapshot-${sequence}`,
  }
}

function repository(latest: unknown, previous: unknown = null) {
  const commit = vi.fn(async (_snapshot: StoredWorkspaceSnapshot): Promise<void> => undefined)
  return {
    readLatest: vi.fn(async () => latest as StoredWorkspaceSnapshot | null),
    readPreviousKnownGood: vi.fn(async () => previous as StoredWorkspaceSnapshot | null),
    commit,
  } satisfies WorkspaceRepository
}

function input(
  workspaceRepository: WorkspaceRepository,
  legacyStorage: Map<string, string> | Pick<Storage, 'getItem' | 'setItem'> = new Map(),
  has: AttachmentRepository['has'] = async () => true,
) {
  return {
    repository: workspaceRepository,
    legacyStorage,
    attachmentRepository: { has },
    now: () => new Date('2026-08-13T01:00:00.000Z'),
    createId: () => 'migration-snapshot',
  }
}

describe('recoverWorkspace', () => {
  it('returns a valid latest workspace without consulting stale legacy state', async () => {
    const latest = await encodeWorkspaceSnapshot(draft(2))
    const workspaceRepository = repository(latest)
    const legacyStorage = {
      getItem: vi.fn(() => { throw new Error('stale-legacy-must-not-be-read') }),
      setItem: vi.fn(),
    }

    const result = await recoverWorkspace(input(workspaceRepository, legacyStorage))

    expect(result).toEqual({ body: latest.body, source: 'latest', recovered: false, warningCodes: [] })
    expect(workspaceRepository.readPreviousKnownGood).not.toHaveBeenCalled()
    expect(legacyStorage.getItem).not.toHaveBeenCalled()
  })

  it('falls back from corrupt latest to a valid previous-known-good workspace', async () => {
    const previous = await encodeWorkspaceSnapshot(draft(1))
    const corrupt = { ...previous, integrity: { ...previous.integrity, sha256: '0'.repeat(64) } }

    const result = await recoverWorkspace(input(repository(corrupt, previous)))

    expect(result).toEqual({
      body: previous.body, source: 'previous-known-good', recovered: true, warningCodes: [],
    })
  })

  it('fails closed when workspace records exist but neither is valid', async () => {
    const legacyStorage = new Map<string, string>()
    saveBoard(legacyStorage, emptyBoard())

    await expect(recoverWorkspace(input(repository({ broken: 'latest' }, { broken: 'previous' }), legacyStorage)))
      .rejects.toThrow('workspace-recovery-failed')
  })

  it('waits for a valid legacy-v2 migration commit before returning an empty scene', async () => {
    const legacyBoard: BoardState = {
      ...emptyBoard(),
      elements: [{
        id: 'legacy-card', kind: 'decision', text: 'keep me', sourceIds: [],
        createdAt: '2026-08-12T00:00:00.000Z',
      }],
    }
    const legacyStorage = new Map<string, string>()
    saveBoard(legacyStorage, legacyBoard)
    let releaseCommit!: () => void
    const commitGate = new Promise<void>((resolve) => { releaseCommit = resolve })
    const workspaceRepository = repository(null, null)
    workspaceRepository.commit.mockImplementation(async () => commitGate)

    const recovery = recoverWorkspace(input(workspaceRepository, legacyStorage))
    let settled = false
    void recovery.finally(() => { settled = true })
    await vi.waitFor(() => expect(workspaceRepository.commit).toHaveBeenCalledOnce())
    expect(settled).toBe(false)
    const committed = workspaceRepository.commit.mock.calls[0]![0]
    expect(committed.body.boardState).toEqual(legacyBoard)
    expect(committed.body.scene.elements).toEqual([])
    expect(committed.body.reason).toBe('migration')
    releaseCommit()

    await expect(recovery).resolves.toMatchObject({
      source: 'legacy-v2', recovered: true, warningCodes: [], body: { boardState: legacyBoard },
    })
  })

  it('creates and commits an empty workspace only when legacy-v2 is absent', async () => {
    const workspaceRepository = repository(null, null)

    const result = await recoverWorkspace(input(workspaceRepository))

    expect(result.source).toBe('empty')
    expect(result.recovered).toBe(false)
    expect(result.body.boardState).toEqual(emptyBoard())
    expect(result.body.scene.elements).toEqual([])
    expect(workspaceRepository.commit).toHaveBeenCalledOnce()
  })

  it('lets concurrent empty bootstrap recovery converge on the committed migration winner', async () => {
    const workspaceRepository = new MemoryWorkspaceRepository()
    let nextId = 0
    const shared = {
      repository: workspaceRepository,
      legacyStorage: new Map<string, string>(),
      attachmentRepository: { has: async () => true },
      now: () => new Date('2026-08-13T01:00:00.000Z'),
    }

    const [first, second] = await Promise.all([
      recoverWorkspace({ ...shared, createId: () => `migration-${++nextId}` }),
      recoverWorkspace({ ...shared, createId: () => `migration-${++nextId}` }),
    ])
    const latest = await workspaceRepository.readLatest()

    expect(latest).not.toBeNull()
    expect(first.body).toEqual(latest?.body)
    expect(second.body).toEqual(latest?.body)
    expect([first.source, second.source].sort()).toEqual(['empty', 'latest'])
    expect(await workspaceRepository.readPreviousKnownGood()).toBeNull()
  })

  it('does not reinterpret an unrelated migration commit failure as a bootstrap race', async () => {
    const failure = new Error('indexeddb-transaction-aborted')
    const workspaceRepository = repository(null, null)
    workspaceRepository.commit.mockRejectedValue(failure)

    await expect(recoverWorkspace(input(workspaceRepository))).rejects.toBe(failure)
    expect(workspaceRepository.readLatest).toHaveBeenCalledOnce()
  })

  it('fails closed when the sequence-conflict winner cannot be decoded', async () => {
    const workspaceRepository = repository(null, null)
    workspaceRepository.readLatest
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ broken: 'winner' } as unknown as StoredWorkspaceSnapshot)
    workspaceRepository.commit.mockRejectedValue(new Error('workspace-sequence-conflict'))

    await expect(recoverWorkspace(input(workspaceRepository)))
      .rejects.toThrow('workspace-recovery-failed')
    expect(workspaceRepository.readLatest).toHaveBeenCalledTimes(2)
  })

  it('keeps an unsupported legacy-v2 envelope fatal', async () => {
    const legacyStorage = new Map([[BOARD_STORAGE_KEY, JSON.stringify({ version: 1, board: {} })]])

    await expect(recoverWorkspace(input(repository(null, null), legacyStorage)))
      .rejects.toThrow('unsupported-board-state')
  })

  it('preserves attachment and source-card state while warning about missing binary', async () => {
    const latest = await encodeWorkspaceSnapshot(draft(1, boardWithAttachment()))

    const result = await recoverWorkspace(input(repository(latest), new Map(), async () => false))

    expect(result.warningCodes).toEqual(['attachment-binary-missing'])
    expect(result.body.boardState.attachments).toEqual(latest.body.boardState.attachments)
    expect(result.body.boardState.sourceCards).toEqual(latest.body.boardState.sourceCards)
  })

  it('makes attachment lookup failure visible without reporting the binary as present', async () => {
    const latest = await encodeWorkspaceSnapshot(draft(1, boardWithAttachment()))

    const result = await recoverWorkspace(input(repository(latest), new Map(), async () => {
      throw new Error('private-storage-error')
    }))

    expect(result.warningCodes).toEqual(['attachment-check-failed'])
    expect(result.warningCodes).not.toContain('attachment-binary-present')
    expect(result.body.boardState).toEqual(latest.body.boardState)
  })
})
