import { describe, expect, it, vi } from 'vitest'
import type { StoredWorkspaceSnapshot } from './workspaceTypes'
import { MemoryWorkspaceRepository } from './workspaceRepository'
import { IndexedDbWorkspaceRepository } from './indexedDbWorkspaceRepository'

function snapshot(sequence: number): StoredWorkspaceSnapshot {
  return {
    body: {
      workspaceSchemaVersion: 1,
      boardStateVersion: 2,
      snapshotId: `snapshot-${sequence}`,
      parentSnapshotId: sequence === 1 ? null : `snapshot-${sequence - 1}`,
      sequence,
      reason: 'autosave',
      createdAt: '2026-08-13T00:00:00.000Z',
      savedAt: '2026-08-13T00:00:01.000Z',
      boardState: { elements: [], attachments: [], sourceCards: [], selections: [], checkpoints: [] },
      scene: {
        elements: [],
        appState: {
          viewBackgroundColor: '#fff', gridSize: null, gridStep: 5,
          gridModeEnabled: false, zenModeEnabled: false, viewModeEnabled: false,
          scrollX: 0, scrollY: 0, zoom: { value: 1 }, theme: 'light',
        },
        files: {},
        attachmentReferences: [],
      },
    },
    integrity: { algorithm: 'SHA-256', sha256: `${sequence}`.repeat(64).slice(0, 64) },
  }
}

describe('MemoryWorkspaceRepository', () => {
  it('keeps deep defensive copies across commit and read boundaries', async () => {
    const repository = new MemoryWorkspaceRepository()
    const original = snapshot(1)

    const commit = repository.commit(original)
    ;(original.body.scene.appState.zoom as { value: number }).value = 9
    await commit
    const firstRead = await repository.readLatest()
    ;(firstRead!.body.scene.appState.zoom as { value: number }).value = 7

    expect((await repository.readLatest())!.body.scene.appState.zoom.value).toBe(1)
  })

  it('keeps only latest on first commit and rotates latest on second commit', async () => {
    const repository = new MemoryWorkspaceRepository()

    await repository.commit(snapshot(1))
    expect((await repository.readLatest())?.body.sequence).toBe(1)
    expect(await repository.readPreviousKnownGood()).toBeNull()

    await repository.commit(snapshot(2))
    expect((await repository.readLatest())?.body.sequence).toBe(2)
    expect((await repository.readPreviousKnownGood())?.body.sequence).toBe(1)
  })

  it('rejects non-increasing sequences without changing either record', async () => {
    const repository = new MemoryWorkspaceRepository()
    await repository.commit(snapshot(1))
    await repository.commit(snapshot(2))

    await expect(repository.commit(snapshot(2))).rejects.toThrow('workspace-sequence-conflict')
    expect((await repository.readLatest())?.body.sequence).toBe(2)
    expect((await repository.readPreviousKnownGood())?.body.sequence).toBe(1)
  })

  it('serializes concurrent commits in increasing sequence order', async () => {
    const repository = new MemoryWorkspaceRepository()
    await repository.commit(snapshot(1))

    await Promise.all([repository.commit(snapshot(2)), repository.commit(snapshot(3))])

    expect((await repository.readLatest())?.body.sequence).toBe(3)
    expect((await repository.readPreviousKnownGood())?.body.sequence).toBe(2)
  })
})

type OpenOutcome = { type: 'error'; error: Error } | { type: 'success'; database: IDBDatabase }

function createFactory(outcomes: OpenOutcome[]) {
  const open = vi.fn((_name: string, _version: number) => {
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

function createDatabase(initial: Map<string, unknown> = new Map()) {
  const committed = new Map(initial)
  let failNextLatestWrite = false
  let holdNextAbort = false
  let releaseAbort: (() => void) | null = null

  const database = {
    objectStoreNames: { contains: () => true },
    createObjectStore: vi.fn(),
    close: vi.fn(),
    onversionchange: null,
    transaction: vi.fn((_name: string, mode: IDBTransactionMode) => {
      const staged = new Map(committed)
      let timer: ReturnType<typeof setTimeout> | null = null
      let failed = false
      const scheduleComplete = () => {
        if (timer) clearTimeout(timer)
        timer = setTimeout(() => {
          if (failed) return
          if (mode === 'readwrite') {
            committed.clear()
            for (const [key, value] of staged) committed.set(key, structuredClone(value))
          }
          transaction.oncomplete?.(new Event('complete'))
        }, 0)
      }
      const abort = () => {
        failed = true
        transaction.onerror?.(new Event('error'))
        const finish = () => transaction.onabort?.(new Event('abort'))
        if (holdNextAbort) {
          holdNextAbort = false
          releaseAbort = finish
        } else queueMicrotask(finish)
      }
      const store = {
        get: (key: string) => {
          const request = {
            result: committed.has(key) ? structuredClone(committed.get(key)) : undefined,
            error: null,
            onsuccess: null,
            onerror: null,
          } as unknown as IDBRequest
          queueMicrotask(() => {
            request.onsuccess?.(new Event('success'))
            scheduleComplete()
          })
          return request
        },
        put: (value: unknown, key: string) => {
          if (key === 'latest' && failNextLatestWrite) {
            failNextLatestWrite = false
            queueMicrotask(abort)
          } else {
            staged.set(key, structuredClone(value))
            scheduleComplete()
          }
          return {} as IDBRequest
        },
      }
      const transaction = {
        error: null,
        objectStore: () => store,
        oncomplete: null,
        onabort: null,
        onerror: null,
      } as unknown as IDBTransaction
      return transaction
    }),
  } as unknown as IDBDatabase

  return {
    database,
    committed,
    failLatestWrite: (holdAbort = false) => {
      failNextLatestWrite = true
      holdNextAbort = holdAbort
    },
    releaseAbort: () => releaseAbort?.(),
  }
}

function createSynchronousPutFailureDatabase(failingKey: 'latest' | 'previous-known-good') {
  const committed = new Map<string, unknown>([
    ['latest', snapshot(2)],
    ['previous-known-good', snapshot(1)],
  ])
  const staged = new Map(committed)
  const dataCloneError = new DOMException(`cannot-clone-${failingKey}`, 'DataCloneError')
  let transaction!: IDBTransaction
  let releaseAbort!: () => void
  const abort = vi.fn(() => {
    queueMicrotask(() => transaction.onerror?.(new Event('error')))
  })
  const store = {
    get: (_key: string) => {
      const request = {
        result: structuredClone(committed.get('latest')),
        error: null,
        onsuccess: null,
        onerror: null,
      } as unknown as IDBRequest
      queueMicrotask(() => request.onsuccess?.(new Event('success')))
      return request
    },
    put: (value: unknown, key: string) => {
      if (key === failingKey) throw dataCloneError
      staged.set(key, structuredClone(value))
      return {} as IDBRequest
    },
  }
  transaction = {
    error: null,
    objectStore: () => store,
    abort,
    oncomplete: null,
    onabort: null,
    onerror: null,
  } as unknown as IDBTransaction
  releaseAbort = () => transaction.onabort?.(new Event('abort'))
  const database = {
    objectStoreNames: { contains: () => true },
    createObjectStore: vi.fn(),
    close: vi.fn(),
    onversionchange: null,
    transaction: vi.fn(() => transaction),
  } as unknown as IDBDatabase
  return { database, committed, abort, dataCloneError, releaseAbort }
}

describe('IndexedDbWorkspaceRepository', () => {
  it('uses the dedicated versioned workspace database', async () => {
    const fake = createDatabase()
    const { factory, open } = createFactory([{ type: 'success', database: fake.database }])
    const repository = new IndexedDbWorkspaceRepository(factory)

    await expect(repository.readLatest()).resolves.toBeNull()

    expect(open).toHaveBeenCalledWith('discussion-whiteboard-workspace', 1)
  })

  it('commits first and second snapshots using latest and previous-known-good keys', async () => {
    const fake = createDatabase()
    const { factory } = createFactory([{ type: 'success', database: fake.database }])
    const repository = new IndexedDbWorkspaceRepository(factory)

    await repository.commit(snapshot(1))
    expect((await repository.readLatest())?.body.sequence).toBe(1)
    expect(await repository.readPreviousKnownGood()).toBeNull()

    await repository.commit(snapshot(2))
    expect((await repository.readLatest())?.body.sequence).toBe(2)
    expect((await repository.readPreviousKnownGood())?.body.sequence).toBe(1)
  })

  it('waits for transaction abort and preserves both records after a failed commit', async () => {
    const fake = createDatabase(new Map([
      ['latest', snapshot(2)],
      ['previous-known-good', snapshot(1)],
    ]))
    fake.failLatestWrite(true)
    const { factory } = createFactory([{ type: 'success', database: fake.database }])
    const repository = new IndexedDbWorkspaceRepository(factory)

    const result = repository.commit(snapshot(3))
    let settled = false
    void result.finally(() => { settled = true }).catch(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(settled).toBe(false)
    fake.releaseAbort()

    await expect(result).rejects.toThrow('indexeddb-transaction-aborted')
    expect((fake.committed.get('latest') as StoredWorkspaceSnapshot).body.sequence).toBe(2)
    expect((fake.committed.get('previous-known-good') as StoredWorkspaceSnapshot).body.sequence).toBe(1)
  })

  it.each(['latest', 'previous-known-good'] as const)(
    'aborts and consumes the terminal event when the %s put throws synchronously',
    async (failingKey) => {
      const fake = createSynchronousPutFailureDatabase(failingKey)
      const { factory } = createFactory([{ type: 'success', database: fake.database }])
      const repository = new IndexedDbWorkspaceRepository(factory)

      const result = repository.commit(snapshot(3))
      let outcome = 'pending'
      void result.then(
        () => { outcome = 'fulfilled' },
        () => { outcome = 'rejected' },
      )
      for (let attempt = 0; attempt < 20 && fake.abort.mock.calls.length === 0; attempt += 1) {
        await Promise.resolve()
      }
      const outcomeBeforeTerminal = outcome
      const abortObserved = fake.abort.mock.calls.length
      fake.releaseAbort()

      await expect(result).rejects.toBe(fake.dataCloneError)
      expect(outcomeBeforeTerminal).toBe('pending')
      expect(abortObserved).toBe(1)
      expect((fake.committed.get('latest') as StoredWorkspaceSnapshot).body.sequence).toBe(2)
      expect((fake.committed.get('previous-known-good') as StoredWorkspaceSnapshot).body.sequence).toBe(1)
    },
  )

  it('serializes concurrent commits and rejects a non-increasing sequence', async () => {
    const fake = createDatabase(new Map([['latest', snapshot(1)]]))
    const { factory } = createFactory([{ type: 'success', database: fake.database }])
    const repository = new IndexedDbWorkspaceRepository(factory)

    await Promise.all([repository.commit(snapshot(2)), repository.commit(snapshot(3))])
    await expect(repository.commit(snapshot(3))).rejects.toThrow('workspace-sequence-conflict')
    expect((await repository.readLatest())?.body.sequence).toBe(3)
    expect((await repository.readPreviousKnownGood())?.body.sequence).toBe(2)
  })

  it('retries opening after a temporary failure and closes on versionchange', async () => {
    const first = createDatabase()
    const second = createDatabase()
    const { factory, open } = createFactory([
      { type: 'error', error: new Error('temporary-open-failure') },
      { type: 'success', database: first.database },
      { type: 'success', database: second.database },
    ])
    const repository = new IndexedDbWorkspaceRepository(factory)

    await expect(repository.readLatest()).rejects.toThrow('temporary-open-failure')
    await expect(repository.readLatest()).resolves.toBeNull()
    first.database.onversionchange?.call(first.database, new Event('versionchange') as IDBVersionChangeEvent)
    await expect(repository.readLatest()).resolves.toBeNull()

    expect(first.database.close).toHaveBeenCalledOnce()
    expect(open).toHaveBeenCalledTimes(3)
  })

  it('returns malformed stored values unchanged for codec validation', async () => {
    const malformed = { unexpected: { nested: true } }
    const fake = createDatabase(new Map([['latest', malformed]]))
    const { factory } = createFactory([{ type: 'success', database: fake.database }])
    const repository = new IndexedDbWorkspaceRepository(factory)

    await expect(repository.readLatest()).resolves.toEqual(malformed)
  })
})
