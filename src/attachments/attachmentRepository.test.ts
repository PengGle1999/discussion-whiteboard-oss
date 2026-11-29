import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryAttachmentRepository } from './attachmentRepository'
import { IndexedDbAttachmentRepository } from './indexedDbAttachmentRepository'

type OpenOutcome =
  | { type: 'error'; error: Error }
  | { type: 'success'; database: IDBDatabase }

function successfulRequest<T>(result: T): IDBRequest<T> {
  const request = { result, error: null, onsuccess: null, onerror: null } as unknown as IDBRequest<T>
  queueMicrotask(() => request.onsuccess?.(new Event('success')))
  return request
}

function createDatabase() {
  const database = {
    objectStoreNames: { contains: () => true },
    close: vi.fn(),
    onversionchange: null,
    transaction: vi.fn(() => ({
      objectStore: () => ({ count: () => successfulRequest(0) }),
    })),
  } as unknown as IDBDatabase
  return database
}

function createFactory(outcomes: OpenOutcome[]) {
  const open = vi.fn(() => {
    const outcome = outcomes.shift()
    if (!outcome) throw new Error('unexpected-indexeddb-open')
    const request = {
      result: outcome.type === 'success' ? outcome.database : undefined,
      error: outcome.type === 'error' ? outcome.error : null,
      onsuccess: null,
      onerror: null,
      onupgradeneeded: null,
    } as unknown as IDBOpenDBRequest
    queueMicrotask(() => {
      if (outcome.type === 'success') request.onsuccess?.(new Event('success'))
      else request.onerror?.(new Event('error'))
    })
    return request
  })
  return { factory: { open } as unknown as IDBFactory, open }
}

afterEach(() => vi.unstubAllGlobals())

describe('AttachmentRepository', () => {
  it('round-trips the exact original bytes by attachment ID', async () => {
    const repository = new MemoryAttachmentRepository()
    const original = new Blob([new Uint8Array([0, 255, 7])], { type: 'application/octet-stream' })

    await repository.put('attachment-1', original)

    expect(new Uint8Array(await (await repository.get('attachment-1'))!.arrayBuffer())).toEqual(
      new Uint8Array([0, 255, 7]),
    )
    expect(await repository.has('attachment-1')).toBe(true)
    await repository.delete('attachment-1')
    expect(await repository.get('attachment-1')).toBeNull()
  })

  it('atomically refuses to overwrite an existing attachment', async () => {
    const repository = new MemoryAttachmentRepository()
    const original = new Blob([new Uint8Array([1, 2, 3])])

    await expect(repository.putIfAbsent('attachment-1', original)).resolves.toBe(true)
    await expect(repository.putIfAbsent(
      'attachment-1',
      new Blob([new Uint8Array([9, 9, 9])]),
    )).resolves.toBe(false)

    expect(new Uint8Array(await (await repository.get('attachment-1'))!.arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3]),
    )
  })

  it('uses IndexedDB add and translates a duplicate-key constraint into false', async () => {
    const constraint = new DOMException('duplicate', 'ConstraintError')
    let transaction!: IDBTransaction
    let abortTransaction!: () => void
    const mayAbort = new Promise<void>((resolve) => { abortTransaction = resolve })
    const add = vi.fn(() => {
      const request = { error: constraint, onsuccess: null, onerror: null } as unknown as IDBRequest
      void (async () => {
        await Promise.resolve()
        request.onerror?.(new Event('error'))
        transaction.onerror?.(new Event('error'))
        await mayAbort
        transaction.onabort?.(new Event('abort'))
      })()
      return request
    })
    transaction = {
      error: constraint,
      objectStore: () => ({ add }),
      oncomplete: null,
      onabort: null,
      onerror: null,
    } as unknown as IDBTransaction
    const database = {
      objectStoreNames: { contains: () => true },
      close: vi.fn(),
      onversionchange: null,
      transaction: vi.fn(() => transaction),
    } as unknown as IDBDatabase
    const { factory } = createFactory([{ type: 'success', database }])
    const repository = new IndexedDbAttachmentRepository(factory)

    const result = repository.putIfAbsent('attachment-1', new Blob(['replacement']))
    let settled = false
    void result.finally(() => { settled = true })
    await Promise.resolve()
    await Promise.resolve()
    const settledBeforeAbort = settled
    abortTransaction()

    await expect(result).resolves.toBe(false)
    expect(settledBeforeAbort).toBe(false)
    expect(add).toHaveBeenCalledOnce()
    expect(add).toHaveBeenCalledWith(expect.any(Blob), 'attachment-1')
  })

  it('retries opening IndexedDB after a temporary open failure', async () => {
    const database = createDatabase()
    const { factory, open } = createFactory([
      { type: 'error', error: new Error('temporary-open-failure') },
      { type: 'success', database },
    ])
    vi.stubGlobal('indexedDB', factory)
    const repository = new IndexedDbAttachmentRepository(factory)

    await expect(repository.has('attachment-1')).rejects.toThrow('temporary-open-failure')
    await expect(repository.has('attachment-1')).resolves.toBe(false)

    expect(open).toHaveBeenCalledTimes(2)
  })

  it('closes and reopens the cached database after a version change', async () => {
    const firstDatabase = createDatabase()
    const secondDatabase = createDatabase()
    const { factory, open } = createFactory([
      { type: 'success', database: firstDatabase },
      { type: 'success', database: secondDatabase },
    ])
    const repository = new IndexedDbAttachmentRepository(factory)

    await expect(repository.has('attachment-1')).resolves.toBe(false)
    firstDatabase.onversionchange?.call(
      firstDatabase,
      new Event('versionchange') as IDBVersionChangeEvent,
    )
    await expect(repository.has('attachment-1')).resolves.toBe(false)

    expect(firstDatabase.close).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledTimes(2)
  })
})
