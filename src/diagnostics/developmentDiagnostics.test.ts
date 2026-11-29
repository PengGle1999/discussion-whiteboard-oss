import { describe, expect, it, vi } from 'vitest'
import { MemoryAttachmentRepository } from '../attachments/attachmentRepository'
import { createAttachmentMetadata, createSourceCard } from '../attachments/attachmentTypes'
import { saveBoard } from '../board/boardPersistence'
import type { BoardState } from '../board/boardStore'
import { encodeWorkspaceSnapshot } from '../board/workspaceCodec'
import { MemoryWorkspaceRepository } from '../board/workspaceRepository'
import type { StoredWorkspaceSnapshot } from '../board/workspaceTypes'
import {
  DevelopmentFaultController,
  inspectAttachment,
  inspectWorkspaceRecovery,
  probeMissingAttachments,
  shouldEnableDevelopmentDiagnostics,
  summarizePersistence,
  updateMissingBinarySimulation,
  verifyAttachmentDownload,
} from './developmentDiagnostics'

function boardWithAttachment(): BoardState {
  const metadata = createAttachmentMetadata({
    id: 'attachment-1',
    fileName: 'fixture.bin',
    mimeType: 'application/octet-stream',
    size: 4,
    sha256: '9f64a747e1b97f131fabb6b447296c9b6f0201e79fb3c5356e6c77e89b6a806a',
    importedAt: '2026-08-12T13:00:00.000Z',
    writtenAt: '2026-08-12T13:00:01.000Z',
  })
  return {
    elements: [],
    attachments: [metadata],
    sourceCards: [createSourceCard('source-1', metadata.id, { x: 3, y: 4 })],
    selections: [],
    checkpoints: [],
  }
}

describe('development diagnostics', () => {
  describe('updates missing-binary simulation', () => {
    it('adds only the exact attachment ID without mutating the current set', () => {
      const board = boardWithAttachment()
      const current = new Set(['attachment-2'])

      const result = updateMissingBinarySimulation(board, current, 'attachment-1', true)

      expect([...result]).toEqual(['attachment-2', 'attachment-1'])
      expect([...current]).toEqual(['attachment-2'])
      expect(result).not.toBe(current)
    })

    it('is idempotent when the exact attachment ID is already simulated missing', () => {
      const current = new Set(['attachment-1'])

      const result = updateMissingBinarySimulation(
        boardWithAttachment(),
        current,
        'attachment-1',
        true,
      )

      expect([...result]).toEqual(['attachment-1'])
      expect([...current]).toEqual(['attachment-1'])
      expect(result).not.toBe(current)
    })

    it('removes the exact attachment ID without mutating the current set', () => {
      const current = new Set(['attachment-1', 'attachment-2'])

      const result = updateMissingBinarySimulation(
        boardWithAttachment(),
        current,
        'attachment-1',
        false,
      )

      expect([...result]).toEqual(['attachment-2'])
      expect([...current]).toEqual(['attachment-1', 'attachment-2'])
      expect(result).not.toBe(current)
    })

    it('rejects stale IDs and non-ID attachment lookups with a fixed error', () => {
      const board = boardWithAttachment()
      const current = new Set<string>()

      for (const invalidId of [
        'not-in-board',
        'fixture.bin',
        'folder/attachment-1',
        'https://example.test/attachment-1',
      ]) {
        try {
          updateMissingBinarySimulation(board, current, invalidId, true)
          throw new Error('expected-missing-binary-simulation-to-reject')
        } catch (error) {
          expect(error).toBeInstanceOf(Error)
          expect((error as Error).message).toBe('diagnostic-attachment-not-allowlisted')
        }
      }
      expect([...current]).toEqual([])
    })

    it('does not perform repository, workspace, storage, or network I/O', () => {
      const getSpy = vi.spyOn(MemoryAttachmentRepository.prototype, 'get')
      const hasSpy = vi.spyOn(MemoryAttachmentRepository.prototype, 'has')
      const putSpy = vi.spyOn(MemoryAttachmentRepository.prototype, 'put')
      const putIfAbsentSpy = vi.spyOn(MemoryAttachmentRepository.prototype, 'putIfAbsent')
      const deleteSpy = vi.spyOn(MemoryAttachmentRepository.prototype, 'delete')
      const readLatestSpy = vi.spyOn(MemoryWorkspaceRepository.prototype, 'readLatest')
      const readPreviousKnownGoodSpy = vi.spyOn(
        MemoryWorkspaceRepository.prototype,
        'readPreviousKnownGood',
      )
      const commitSpy = vi.spyOn(MemoryWorkspaceRepository.prototype, 'commit')
      const storageGetSpy = vi.spyOn(Storage.prototype, 'getItem')
      const storageSetSpy = vi.spyOn(Storage.prototype, 'setItem')
      const storageRemoveSpy = vi.spyOn(Storage.prototype, 'removeItem')
      const fetchSpy = vi.fn()
      vi.stubGlobal('fetch', fetchSpy)

      try {
        updateMissingBinarySimulation(
          boardWithAttachment(),
          new Set<string>(),
          'attachment-1',
          true,
        )

        expect(getSpy).not.toHaveBeenCalled()
        expect(hasSpy).not.toHaveBeenCalled()
        expect(putSpy).not.toHaveBeenCalled()
        expect(putIfAbsentSpy).not.toHaveBeenCalled()
        expect(deleteSpy).not.toHaveBeenCalled()
        expect(readLatestSpy).not.toHaveBeenCalled()
        expect(readPreviousKnownGoodSpy).not.toHaveBeenCalled()
        expect(commitSpy).not.toHaveBeenCalled()
        expect(storageGetSpy).not.toHaveBeenCalled()
        expect(storageSetSpy).not.toHaveBeenCalled()
        expect(storageRemoveSpy).not.toHaveBeenCalled()
        expect(fetchSpy).not.toHaveBeenCalled()
      } finally {
        vi.restoreAllMocks()
        vi.unstubAllGlobals()
      }
    })
  })

  it('requires both a development build and the explicit diagnostics query', () => {
    expect(shouldEnableDevelopmentDiagnostics(false, '?diagnostics=1')).toBe(false)
    expect(shouldEnableDevelopmentDiagnostics(true, '')).toBe(false)
    expect(shouldEnableDevelopmentDiagnostics(true, '?diagnostics=0')).toBe(false)
    expect(shouldEnableDevelopmentDiagnostics(true, '?diagnostics=1')).toBe(true)
  })

  it('inspects only allowlisted attachment metadata without returning bytes', async () => {
    const board = boardWithAttachment()
    const repository = new MemoryAttachmentRepository()
    await repository.put('attachment-1', new Blob([new Uint8Array([1, 2, 3, 4])], {
      type: 'application/octet-stream',
    }))

    await expect(inspectAttachment(board, repository, 'not-in-metadata'))
      .rejects.toThrow('diagnostic-attachment-not-allowlisted')
    const result = await inspectAttachment(board, repository, 'attachment-1')

    expect(result).toEqual({
      attachmentId: 'attachment-1',
      exists: true,
      metadataLinked: true,
      size: 4,
      mimeType: 'application/octet-stream',
      sha256: '9f64a747e1b97f131fabb6b447296c9b6f0201e79fb3c5356e6c77e89b6a806a',
      sizeMatch: true,
      mimeTypeMatch: true,
      sha256Match: true,
      integrityMatch: true,
    })
    expect(JSON.stringify(result)).not.toContain('1,2,3,4')
    expect(JSON.stringify(result)).not.toContain('fixture.bin')
  })

  it('summarizes the actual persistence envelope without returning serialized content', () => {
    const storage = new Map<string, string>()
    saveBoard(storage, boardWithAttachment())

    const result = summarizePersistence(storage)

    expect(result).toMatchObject({
      present: true,
      validV2: true,
      metadataOnly: true,
      containsDataUrl: false,
      containsBinaryField: false,
      elementCount: 0,
      attachmentCount: 1,
      sourceCardCount: 1,
      selectionCount: 0,
      checkpointCount: 0,
    })
    expect(result.serializedBytes).toBeGreaterThan(0)
    expect(JSON.stringify(result)).not.toContain('fixture.bin')
    expect(JSON.stringify(result)).not.toContain('indexeddb:attachments')
  })

  it('detects data URLs and non-allowlisted binary-bearing fields in serialized state', () => {
    const storage = new Map<string, string>([[
      'discussion-whiteboard.board.v2',
      JSON.stringify({
        version: 2,
        board: {
          elements: [], attachments: [], sourceCards: [], selections: [], checkpoints: [],
          blob: 'data:application/octet-stream;base64,AQID',
        },
      }),
    ]])

    expect(summarizePersistence(storage)).toMatchObject({
      present: true,
      validV2: false,
      metadataOnly: false,
      containsDataUrl: true,
      containsBinaryField: true,
    })
  })

  it('arms, consumes once, records the target, and can be cancelled', () => {
    const faults = new DevelopmentFaultController()
    const snapshots: Array<{ armed: boolean; targetAttachmentId: string | null }> = []
    const unsubscribe = faults.subscribe((snapshot) => snapshots.push(snapshot))
    faults.arm()
    expect(faults.snapshot()).toEqual({ armed: true, targetAttachmentId: null })
    expect(faults.consume('attachment-1')).toBe(true)
    expect(faults.consume('attachment-2')).toBe(false)
    expect(faults.snapshot()).toEqual({ armed: false, targetAttachmentId: 'attachment-1' })
    faults.arm()
    faults.cancel()
    expect(faults.consume('attachment-3')).toBe(false)
    unsubscribe()
    faults.arm()
    expect(snapshots).toEqual([
      { armed: true, targetAttachmentId: null },
      { armed: false, targetAttachmentId: 'attachment-1' },
      { armed: true, targetAttachmentId: null },
      { armed: false, targetAttachmentId: null },
    ])
  })

  it('arms and consumes a workspace quota-like failure exactly once before a commit', () => {
    const faults = new DevelopmentFaultController()

    faults.armWorkspaceQuotaFailure()
    expect(faults.workspaceSnapshot()).toEqual({ quotaFailureArmed: true, corruptLatestArmed: false })
    expect(faults.consumeWorkspaceQuotaFailure()).toBe(true)
    expect(faults.consumeWorkspaceQuotaFailure()).toBe(false)
    expect(faults.workspaceSnapshot()).toEqual({ quotaFailureArmed: false, corruptLatestArmed: false })
    faults.armWorkspaceQuotaFailure()
    faults.cancelWorkspaceFaults()
    expect(faults.consumeWorkspaceQuotaFailure()).toBe(false)
  })

  it('exposes only bounded automatic-checkpoint fault codes and a bounded warning offset', () => {
    const faults = new DevelopmentFaultController()

    faults.armAutomaticCheckpointFailure('operation-timeout')
    expect(faults.automaticCheckpointSnapshot()).toEqual({
      faultCode: 'operation-timeout', warningOffsetMs: 0,
    })
    expect(faults.readAutomaticCheckpointFailure()).toBe('operation-timeout')

    faults.advanceAutomaticCheckpointWarningWindow()
    expect(faults.automaticCheckpointWarningOffsetMs()).toBe(900_000)
    expect(faults.automaticCheckpointSnapshot()).toEqual({
      faultCode: 'operation-timeout', warningOffsetMs: 900_000,
    })

    faults.armAutomaticCheckpointFailure('storage-full')
    expect(faults.readAutomaticCheckpointFailure()).toBe('storage-full')
    faults.cancelAutomaticCheckpointFailure()
    expect(faults.automaticCheckpointSnapshot()).toEqual({ faultCode: null, warningOffsetMs: 900_000 })
  })

  it('arms reversible corrupt-latest reads without accepting snapshot content', () => {
    const faults = new DevelopmentFaultController()
    const snapshot = { body: { secret: 'never-returned' }, integrity: {
      algorithm: 'SHA-256', sha256: 'a'.repeat(64),
    } } as unknown as StoredWorkspaceSnapshot

    faults.armCorruptLatest()
    const corrupted = faults.corruptLatestForTesting(snapshot)
    expect(corrupted.integrity.sha256).toBe('0'.repeat(64))
    expect(snapshot.integrity.sha256).toBe('a'.repeat(64))
    expect(faults.corruptLatestForTesting(snapshot).integrity.sha256).toBe('a'.repeat(64))
    expect(JSON.stringify(faults.workspaceSnapshot())).not.toContain('body')
  })

  it('probes missing attachments without reading or deleting content', async () => {
    const board = boardWithAttachment()
    const repository = new MemoryAttachmentRepository()
    let getCalls = 0
    let deleteCalls = 0
    repository.get = async () => { getCalls += 1; return null }
    repository.delete = async () => { deleteCalls += 1 }

    await expect(probeMissingAttachments(board, repository)).resolves.toEqual({
      attachmentCount: 1, missingAttachmentCount: 1, checkFailedCount: 0,
    })
    expect({ getCalls, deleteCalls }).toEqual({ getCalls: 0, deleteCalls: 0 })
  })

  it('projects corrupt latest to previous-known-good without changing stored records', async () => {
    const repository = new MemoryWorkspaceRepository()
    const draft = (sequence: number) => ({
      snapshotId: `snapshot-${sequence}`,
      parentSnapshotId: sequence === 1 ? null : `snapshot-${sequence - 1}`,
      sequence,
      reason: 'autosave' as const,
      now: new Date('2026-08-14T00:00:01.000Z'),
      boardState: { elements: [], attachments: [], sourceCards: [], selections: [], checkpoints: [] },
      elements: [], files: {}, appState: {
        viewBackgroundColor: '#ffffff', gridSize: null, gridStep: 5,
        gridModeEnabled: false, zenModeEnabled: false, viewModeEnabled: false,
        scrollX: 0, scrollY: 0, zoom: { value: 1 }, theme: 'light' as const,
      },
    })
    await repository.commit(await encodeWorkspaceSnapshot(draft(1)))
    await repository.commit(await encodeWorkspaceSnapshot(draft(2)))
    const latestBefore = await repository.readLatest()
    const previousBefore = await repository.readPreviousKnownGood()
    const faults = new DevelopmentFaultController()
    faults.armCorruptLatest()

    const result = await inspectWorkspaceRecovery(repository, faults)

    expect(result).toMatchObject({ recoverySource: 'previous-known-good', sequence: 1, integrityValid: true })
    expect(JSON.stringify(result)).not.toContain('body')
    expect(await repository.readLatest()).toEqual(latestBefore)
    expect(await repository.readPreviousKnownGood()).toEqual(previousBefore)
  })

  it('verifies the exact blob prepared for download without exposing it in the summary', async () => {
    const board = boardWithAttachment()
    const repository = new MemoryAttachmentRepository()
    await repository.put('attachment-1', new Blob([new Uint8Array([1, 2, 3, 4])], {
      type: 'application/octet-stream',
    }))

    const result = await verifyAttachmentDownload(board, repository, 'source-1')

    expect(result).toEqual({
      attachmentId: 'attachment-1',
      fileNameMatch: true,
      size: 4,
      sizeMatch: true,
      mimeType: 'application/octet-stream',
      mimeTypeMatch: true,
      sha256: '9f64a747e1b97f131fabb6b447296c9b6f0201e79fb3c5356e6c77e89b6a806a',
      sha256Match: true,
      integrityMatch: true,
    })
  })
})
