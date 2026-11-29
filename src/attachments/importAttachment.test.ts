import { afterEach, describe, expect, it, vi } from 'vitest'
import { BoardStore } from '../board/boardStore'
import { MemoryAttachmentRepository } from './attachmentRepository'
import { createAttachmentMetadata, createSourceCard } from './attachmentTypes'
import { importAttachment, MAX_ATTACHMENT_BYTES } from './importAttachment'

afterEach(() => vi.restoreAllMocks())

describe('importAttachment', () => {
  it('atomically admits only one of two concurrent imports with the same generated UUID', async () => {
    const id = '00000000-0000-4000-8000-000000000099'
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(id)
    const store = new BoardStore()
    const repository = new MemoryAttachmentRepository()
    let markFirstStarted!: () => void
    let releaseFirst!: () => void
    const firstStarted = new Promise<void>((resolve) => { markFirstStarted = resolve })
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve })
    const originalPutIfAbsent = repository.putIfAbsent.bind(repository)
    let calls = 0
    repository.putIfAbsent = async (attachmentId, blob) => {
      calls += 1
      if (calls === 1) {
        markFirstStarted()
        await firstGate
      }
      return originalPutIfAbsent(attachmentId, blob)
    }

    const first = importAttachment(
      new File(['first'], 'first.bin'), { x: 1, y: 1 }, store, repository,
    )
    await firstStarted
    const second = importAttachment(
      new File(['second'], 'second.bin'), { x: 2, y: 2 }, store, repository,
    )
    await expect(second).resolves.toMatchObject({ metadata: { fileName: 'second.bin' } })
    releaseFirst()
    const results = await Promise.allSettled([first, second])

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find((result) => result.status === 'rejected') as PromiseRejectedResult
    expect(rejected.reason).toEqual(new Error('duplicate-attachment-id'))
    expect(store.getBoard().attachments).toHaveLength(1)
    expect(store.getBoard().sourceCards).toHaveLength(1)
    const stored = await repository.get(id)
    expect(stored).not.toBeNull()
    expect(await stored!.text()).toBe(store.getBoard().attachments[0].fileName === 'first.bin'
      ? 'first'
      : 'second')
  })

  it('does not roll back pre-existing board records when a board collision arrives during storage', async () => {
    const id = '00000000-0000-4000-8000-000000000098'
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(id)
    const store = new BoardStore()
    const repository = new MemoryAttachmentRepository()
    const originalPutIfAbsent = repository.putIfAbsent.bind(repository)
    let markStorageStarted!: () => void
    let releaseStorage!: () => void
    const storageStarted = new Promise<void>((resolve) => { markStorageStarted = resolve })
    const storageGate = new Promise<void>((resolve) => { releaseStorage = resolve })
    repository.putIfAbsent = async (attachmentId, blob) => {
      markStorageStarted()
      await storageGate
      return originalPutIfAbsent(attachmentId, blob)
    }

    const pending = importAttachment(
      new File(['incoming'], 'incoming.bin'), { x: 9, y: 9 }, store, repository,
    )
    await storageStarted
    const existingMetadata = createAttachmentMetadata({
      id,
      fileName: 'existing.bin',
      mimeType: 'application/octet-stream',
      size: 8,
      sha256: 'existing-sha256',
      importedAt: '2026-08-12T03:00:00.000Z',
      writtenAt: '2026-08-12T03:00:01.000Z',
    })
    const existingCard = createSourceCard(`source-${id}`, id, { x: 1, y: 2 })
    store.addImportedAttachment(existingMetadata, existingCard)
    const expectedBoard = store.getBoard()
    releaseStorage()

    await expect(pending).rejects.toThrow('duplicate-attachment-id')
    expect(store.getBoard()).toEqual(expectedBoard)
  })

  it('imports an unknown empty file without treating unavailable preview as failure', async () => {
    const store = new BoardStore(() => new Date('2026-08-12T11:00:00+08:00'))
    const repository = new MemoryAttachmentRepository()
    const result = await importAttachment(
      new File([], 'mystery', { type: '' }),
      { x: 10, y: 20 },
      store,
      repository,
    )

    expect(result.metadata).toMatchObject({
      fileName: 'mystery',
      extension: null,
      size: 0,
      sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    })
    expect(result.card).toMatchObject({
      collapsed: true,
      preview: { status: 'unavailable' },
    })
    expect(await repository.has(result.metadata.id)).toBe(true)
  })

  it('rejects an oversized file before writing binary or board state', async () => {
    const store = new BoardStore()
    const repository = new MemoryAttachmentRepository()
    const putIfAbsent = vi.spyOn(repository, 'putIfAbsent')
    const file = new File([new Uint8Array([0])], 'large.bin')
    Object.defineProperty(file, 'size', { value: MAX_ATTACHMENT_BYTES + 1 })

    await expect(importAttachment(file, { x: 0, y: 0 }, store, repository)).rejects.toThrow(
      'attachment-too-large',
    )
    expect(putIfAbsent).not.toHaveBeenCalled()
    expect(store.getBoard().attachments).toEqual([])
    expect(store.getBoard().sourceCards).toEqual([])
  })

  it('accepts a file whose reported size is exactly the attachment limit', async () => {
    const store = new BoardStore()
    const repository = new MemoryAttachmentRepository()
    const file = new File([new Uint8Array([0])], 'at-limit.bin')
    Object.defineProperty(file, 'size', { value: MAX_ATTACHMENT_BYTES })

    const result = await importAttachment(file, { x: 0, y: 0 }, store, repository)

    expect(result.metadata.size).toBe(MAX_ATTACHMENT_BYTES)
    expect(await repository.has(result.metadata.id)).toBe(true)
  })

  it('does not create metadata when binary storage fails', async () => {
    const store = new BoardStore()
    const repository = new MemoryAttachmentRepository()
    repository.putIfAbsent = async () => {
      throw new Error('quota-exceeded')
    }

    await expect(
      importAttachment(new File(['x'], 'x.txt'), { x: 0, y: 0 }, store, repository),
    ).rejects.toThrow('quota-exceeded')
    expect(store.getBoard().attachments).toEqual([])
    expect(store.getBoard().sourceCards).toEqual([])
  })

  it('rejects a generated ID collision before overwriting existing state or binary', async () => {
    const collisionId = '00000000-0000-4000-8000-000000000001'
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(collisionId)
    const metadata = createAttachmentMetadata({
      id: collisionId,
      fileName: 'existing.bin',
      mimeType: 'application/octet-stream',
      size: 3,
      sha256: 'existing-sha256',
      importedAt: '2026-08-12T03:00:00.000Z',
      writtenAt: '2026-08-12T03:00:01.000Z',
    })
    const card = createSourceCard(`source-${collisionId}`, collisionId, { x: 1, y: 2 })
    const store = new BoardStore()
    store.addImportedAttachment(metadata, card)
    const repository = new MemoryAttachmentRepository()
    const existingBytes = new Uint8Array([1, 2, 3])
    await repository.put(collisionId, new Blob([existingBytes]))
    const putIfAbsent = vi.spyOn(repository, 'putIfAbsent')
    const before = store.getBoard()

    await expect(
      importAttachment(new File(['replacement'], 'replacement.bin'), { x: 9, y: 9 }, store, repository),
    ).rejects.toThrow('duplicate-attachment-id')

    expect(putIfAbsent).not.toHaveBeenCalled()
    expect(store.getBoard()).toEqual(before)
    expect(new Uint8Array(await (await repository.get(collisionId))!.arrayBuffer())).toEqual(
      existingBytes,
    )
  })

  it('removes the binary and board records when metadata persistence fails', async () => {
    const store = new BoardStore()
    const repository = new MemoryAttachmentRepository()
    let writtenId = ''
    const originalPutIfAbsent = repository.putIfAbsent.bind(repository)
    repository.putIfAbsent = async (id, blob) => {
      writtenId = id
      return originalPutIfAbsent(id, blob)
    }

    await expect(
      importAttachment(
        new File(['x'], 'x.txt'),
        { x: 0, y: 0 },
        store,
        repository,
        () => {
          throw new Error('metadata-quota-exceeded')
        },
      ),
    ).rejects.toThrow('metadata-quota-exceeded')
    expect(store.getBoard().attachments).toEqual([])
    expect(store.getBoard().sourceCards).toEqual([])
    expect(store.getBoard().checkpoints).toEqual([])
    expect(await repository.has(writtenId)).toBe(false)
  })

  it('awaits async persistence rejection before rolling back only the current import', async () => {
    const existingMetadata = createAttachmentMetadata({
      id: 'existing', fileName: 'existing.bin', mimeType: '', size: 1, sha256: 'existing',
      importedAt: '2026-08-12T03:00:00.000Z', writtenAt: '2026-08-12T03:00:01.000Z',
    })
    const existingCard = createSourceCard('source-existing', 'existing', { x: 1, y: 1 })
    const store = new BoardStore()
    store.addImportedAttachment(existingMetadata, existingCard)
    const before = store.getBoard()
    const repository = new MemoryAttachmentRepository()
    await repository.put('existing', new Blob(['keep']))
    let writtenId = ''
    const originalPutIfAbsent = repository.putIfAbsent.bind(repository)
    repository.putIfAbsent = async (id, blob) => {
      writtenId = id
      return originalPutIfAbsent(id, blob)
    }
    let rejectPersistence!: (error: Error) => void
    const persistence = new Promise<void>((_resolve, reject) => { rejectPersistence = reject })

    const imported = importAttachment(
      new File(['new'], 'new.bin'), { x: 2, y: 2 }, store, repository, async () => persistence,
    )
    await vi.waitFor(() => expect(store.getBoard().attachments).toHaveLength(2))
    let settled = false
    void imported.finally(() => { settled = true }).catch(() => undefined)
    expect(settled).toBe(false)
    const failure = new Error('durable-commit-failed')
    rejectPersistence(failure)

    await expect(imported).rejects.toBe(failure)
    expect(store.getBoard()).toEqual(before)
    expect(await repository.has(writtenId)).toBe(false)
    expect(await (await repository.get('existing'))!.text()).toBe('keep')
  })

  it('preserves async persistence and cleanup error identities in AggregateError', async () => {
    const store = new BoardStore()
    const repository = new MemoryAttachmentRepository()
    const primary = new Error('durable-commit-failed')
    const cleanup = new Error('binary-cleanup-failed')
    repository.delete = async () => { throw cleanup }

    let thrown: unknown
    try {
      await importAttachment(
        new File(['x'], 'x.bin'), { x: 0, y: 0 }, store, repository,
        async () => { throw primary },
      )
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(AggregateError)
    expect((thrown as AggregateError).errors).toEqual([primary, cleanup])
    expect((thrown as AggregateError).cause).toBe(primary)
    expect(store.getBoard()).toEqual({
      elements: [], attachments: [], sourceCards: [], selections: [], checkpoints: [],
    })
  })

  it('preserves persistence and cleanup errors when compensating delete fails', async () => {
    const store = new BoardStore()
    const repository = new MemoryAttachmentRepository()
    const primary = new Error('metadata-quota-exceeded')
    const cleanup = new Error('delete-failed')
    repository.delete = async () => {
      throw cleanup
    }

    let thrown: unknown
    try {
      await importAttachment(
        new File(['x'], 'x.txt'),
        { x: 0, y: 0 },
        store,
        repository,
        () => {
          throw primary
        },
      )
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(AggregateError)
    const aggregate = thrown as AggregateError
    expect(aggregate.message).toBe('attachment-import-rollback-failed')
    expect(aggregate.errors).toEqual([primary, cleanup])
    expect(aggregate.cause).toBe(primary)
    expect(store.getBoard()).toEqual({
      elements: [],
      attachments: [],
      sourceCards: [],
      selections: [],
      checkpoints: [],
    })
  })

  it('captures import time at receipt and write time only after binary storage succeeds', async () => {
    const store = new BoardStore()
    const repository = new MemoryAttachmentRepository()
    const originalPutIfAbsent = repository.putIfAbsent.bind(repository)
    let markPutStarted!: () => void
    let releasePut!: () => void
    const putStarted = new Promise<void>((resolve) => { markPutStarted = resolve })
    const putGate = new Promise<void>((resolve) => { releasePut = resolve })
    repository.putIfAbsent = async (id, blob) => {
      markPutStarted()
      await putGate
      return originalPutIfAbsent(id, blob)
    }
    const receiptTime = new Date('2026-08-12T03:00:00.000Z')
    const writeTime = new Date('2026-08-12T03:00:05.000Z')
    const times = [receiptTime, writeTime]
    const clock = vi.fn(() => times.shift()!)

    const pending = importAttachment(
      new File(['x'], 'x.txt'),
      { x: 0, y: 0 },
      store,
      repository,
      () => undefined,
      clock,
    )
    await putStarted
    expect(clock).toHaveBeenCalledTimes(1)

    releasePut()
    const result = await pending

    expect(clock).toHaveBeenCalledTimes(2)
    expect(result.metadata.importedAt).toBe(receiptTime.toISOString())
    expect(result.metadata.writtenAt).toBe(writeTime.toISOString())
  })

  it('removes the stored binary when post-put metadata preparation fails', async () => {
    const id = '00000000-0000-4000-8000-000000000002'
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(id)
    const store = new BoardStore()
    const repository = new MemoryAttachmentRepository()
    const primary = new Error('write-clock-failed')
    const clock = vi.fn()
      .mockReturnValueOnce(new Date('2026-08-12T03:00:00.000Z'))
      .mockImplementationOnce(() => { throw primary })

    let thrown: unknown
    try {
      await importAttachment(
        new File(['x'], 'x.txt'),
        { x: 0, y: 0 },
        store,
        repository,
        () => undefined,
        clock,
      )
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBe(primary)
    expect(await repository.has(id)).toBe(false)
    expect(store.getBoard()).toEqual({
      elements: [],
      attachments: [],
      sourceCards: [],
      selections: [],
      checkpoints: [],
    })
  })
})
