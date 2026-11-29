import { afterEach, describe, expect, it, vi } from 'vitest'
import { IndexedDbGenerationRepository } from './indexedDbGenerationRepository'
import { BoardStore } from './boardStore'
import { encodeWorkspaceSnapshot } from './workspaceCodec'
import type { LegacyGenerationInput, StagedGenerationInput } from './generationTypes'

const current = '11111111-1111-4111-8111-111111111111'
const next = '22222222-2222-4222-8222-222222222222'
const third = '33333333-3333-4333-8333-333333333333'
const target = { projectId: current, safetyCheckpointId: third }
const now = () => new Date('2026-08-31T00:00:00.000Z')
const raw = () => new Blob(['raw'], { type: 'application/octet-stream' })
async function fixture(generationId = current, sequence = 1): Promise<LegacyGenerationInput> {
  const board = new BoardStore().getBoard()
  board.attachments.push({ id: 'a', fileName: 'a.bin', extension: 'bin', size: 3,
    mimeType: 'application/octet-stream', sha256: 'd7439bee24773bcbfa2d0a97947ee36227b10d1022b1a55847e928965bb6bfde',
    importedAt: now().toISOString(), writtenAt: now().toISOString(), storageRef: 'indexeddb:attachments:a' })
  const workspace = await encodeWorkspaceSnapshot({ boardState: board, elements: [], files: {}, appState: {
    viewBackgroundColor: '#ffffff', gridSize: null, gridStep: 5, gridModeEnabled: false,
    zenModeEnabled: false, viewModeEnabled: false, scrollX: 0, scrollY: 0, zoom: { value: 1 }, theme: 'light',
  }, snapshotId: `s-${sequence}`, parentSnapshotId: null, sequence, reason: 'migration', now: now() })
  return { generationId, workspace, attachments: [{ attachmentId: 'a', blob: raw() }] }
}
async function staged(generationId = next): Promise<StagedGenerationInput> {
  return { ...await fixture(generationId), sourceCheckpointId: third }
}

// Controlled storage/transaction fake: serializes transactions, rolls back aborted
// writes, and dispatches requests before completion. This is NOT native-IDB evidence.
function fakeIdb() {
  // Node structuredClone cannot clone jsdom Blob internals. Native IndexedDB
  // does clone Blob; reproduce that boundary without weakening product checks.
  const cloneStored = (value: unknown): unknown => value instanceof Blob
    ? Blob.prototype.slice.call(value, 0, value.size, value.type) : structuredClone(value)
  const stores = new Map<string, Map<string, unknown>>()
  const transactions: Array<() => void> = []
  let running = false
  let failStore: string | null = null
  let blocked = false
  let openError = false
  let late: (() => void) | undefined
  const connections: IDBDatabase[] = []
  vi.stubGlobal('IDBKeyRange', { bound: (lower: IDBValidKey[], upper: IDBValidKey[]) => ({ lower, upper }) })
  const pump = () => { if (!running && transactions.length) { running = true; transactions.shift()!() } }
  const open = vi.fn(() => {
    const request = {} as IDBOpenDBRequest
    const db = {
      objectStoreNames: { contains: (name: string) => stores.has(name) },
      createObjectStore: (name: string) => { stores.set(name, new Map()); return {} },
      close: vi.fn(), onversionchange: null,
      transaction: (_names: string[], mode: IDBTransactionMode) => {
        const queued: Array<() => void> = []
        let state: Map<string, Map<string, unknown>>
        let active = false; let aborted = false; let timer: ReturnType<typeof setTimeout>
        const end = () => { running = false; pump() }
        const schedule = () => {
          clearTimeout(timer)
          timer = setTimeout(() => {
            if (aborted) return
            if (mode === 'readwrite') { stores.clear(); for (const [key, map] of state) stores.set(key, map) }
            tx.oncomplete?.(new Event('complete')); end()
          }, 0)
        }
        const abort = () => {
          if (aborted) return
          aborted = true; clearTimeout(timer)
          queueMicrotask(() => { tx.onabort?.(new Event('abort')); end() })
        }
        const requestFor = (work: () => unknown) => {
          const req = {} as IDBRequest
          const run = () => queueMicrotask(() => {
            if (aborted) return
            try { Object.assign(req, { result: work() }); req.onsuccess?.(new Event('success')); schedule() }
            catch { abort() }
          })
          if (active) run(); else queued.push(run)
          return req
        }
        const tx = {
          oncomplete: null, onabort: null, onerror: null, error: null, abort,
          objectStore: (name: string) => {
            const write = (value: unknown, key: IDBValidKey, add: boolean) => requestFor(() => {
              if (failStore === name) { failStore = null; throw new Error('injected-abort') }
              const map = state.get(name)!; const encoded = JSON.stringify(key)
              if (add && map.has(encoded)) throw new Error('constraint')
              map.set(encoded, cloneStored(value)); return key
            })
            const entries = (range: { lower: IDBValidKey[] }) => [...state.get(name)!.entries()]
              .filter(([key]) => Array.isArray(JSON.parse(key)) && JSON.parse(key)[0] === range.lower[0])
              .sort(([a], [b]) => a.localeCompare(b))
            return {
              get: (key: IDBValidKey) => requestFor(() => cloneStored(state.get(name)!.get(JSON.stringify(key)))),
              getAll: (range: { lower: IDBValidKey[] }) => requestFor(() => entries(range).map(([, value]) => cloneStored(value))),
              getAllKeys: (range: { lower: IDBValidKey[] }) => requestFor(() => entries(range).map(([key]) => JSON.parse(key))),
              put: (value: unknown, key: IDBValidKey) => write(value, key, false),
              add: (value: unknown, key: IDBValidKey) => write(value, key, true),
              delete: (key: IDBValidKey) => requestFor(() => state.get(name)!.delete(JSON.stringify(key))),
            }
          },
        } as unknown as IDBTransaction
        transactions.push(() => { state = new Map([...stores].map(([name, map]) => [name, new Map(map)])); active = true; queued.forEach(run => run()); schedule() })
        queueMicrotask(pump)
        return tx
      },
    } as unknown as IDBDatabase
    connections.push(db)
    const success = () => { Object.assign(request, { result: db }); request.onsuccess?.(new Event('success')) }
    queueMicrotask(() => {
      if (openError) { openError = false; request.onerror?.(new Event('error')); return }
      if (blocked) { blocked = false; late = success; request.onblocked?.(new Event('blocked') as IDBVersionChangeEvent); return }
      Object.assign(request, { result: db })
      request.onupgradeneeded?.(new Event('upgradeneeded') as IDBVersionChangeEvent)
      success()
    })
    return request
  })
  return { factory: { open } as unknown as IDBFactory, open, connections, stores,
    fail: (name: string) => { failStore = name }, block: () => { blocked = true },
    failOpen: () => { openError = true }, lateSuccess: () => late?.(),
    read: (name: string, key: IDBValidKey) => stores.get(name)?.get(JSON.stringify(key)),
  }
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('IndexedDbGenerationRepository (controlled IDB fake)', () => {
  it.each([false, true])('rejects malformed compound keys during verify (canonical retained: %s)', async retainCanonical => {
    const db = fakeIdb(); const repo = new IndexedDbGenerationRepository(db.factory, now)
    const before = await repo.initializeFromLegacy(await fixture())
    await repo.stage(await staged())
    const beforeRecord = structuredClone(db.read('generations', next))
    const attachments = db.stores.get('attachments')!
    if (!retainCanonical) attachments.delete(JSON.stringify([next, 'a']))
    attachments.set(JSON.stringify([next, 'a', 'extra']), raw())

    expect(await repo.getAttachment(next, 'a') === null).toBe(!retainCanonical)
    await expect(repo.verify(next)).rejects.toThrow('generation-verification-failed')
    expect(db.read('generations', next)).toEqual(beforeRecord)
    expect(await repo.getActivePointer()).toEqual(before)
  })
  it.each([false, true])('rejects malformed compound keys during activation (canonical retained: %s)', async retainCanonical => {
    const db = fakeIdb(); const repo = new IndexedDbGenerationRepository(db.factory, now)
    const before = await repo.initializeFromLegacy(await fixture())
    await repo.stage(await staged()); await repo.verify(next)
    const beforeRecord = structuredClone(db.read('generations', next))
    const attachments = db.stores.get('attachments')!
    if (!retainCanonical) attachments.delete(JSON.stringify([next, 'a']))
    attachments.set(JSON.stringify([next, 'a', 'extra']), raw())

    await expect(repo.activate({ generationId: next, expectedRevision: 1, returnTarget: target }))
      .rejects.toThrow('generation-verification-failed')
    expect(db.read('generations', next)).toEqual(beforeRecord)
    expect(await repo.getActivePointer()).toEqual(before)
  })
  it('increments content CAS tokens in each mutation transaction and fails closed at overflow', async () => {
    const db = fakeIdb(); const repo = new IndexedDbGenerationRepository(db.factory, now)
    await repo.initializeFromLegacy(await fixture())
    const key = ['content-revision', current]
    expect(db.read('control', key)).toBe(1)
    await repo.putAttachment(current, 'extra', raw()); expect(db.read('control', key)).toBe(2)
    expect(await repo.putAttachmentIfAbsent(current, 'extra', raw())).toBe(false); expect(db.read('control', key)).toBe(2)
    await repo.putAttachmentIfAbsent(current, 'extra-2', raw()); expect(db.read('control', key)).toBe(3)
    await repo.deleteAttachment(current, 'extra'); expect(db.read('control', key)).toBe(4)
    await repo.commitWorkspace(current, (await fixture(current, 2)).workspace); expect(db.read('control', key)).toBe(5)
    db.stores.get('control')!.set(JSON.stringify(key), Number.MAX_SAFE_INTEGER)
    await expect(repo.putAttachment(current, 'overflow', raw())).rejects.toThrow('generation-revision-conflict')
    expect(await repo.getAttachment(current, 'overflow')).toBeNull()
    expect(db.read('control', key)).toBe(Number.MAX_SAFE_INTEGER)
  })
  it('rejects verify when an active generation changes during out-of-transaction hashing', async () => {
    const db = fakeIdb(); const a = new IndexedDbGenerationRepository(db.factory, now)
    const b = new IndexedDbGenerationRepository(db.factory, now)
    await a.initializeFromLegacy(await fixture())
    let release!: () => void; let entered!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const started = new Promise<void>(resolve => { entered = resolve })
    const digest = crypto.subtle.digest.bind(crypto.subtle)
    vi.spyOn(crypto.subtle, 'digest').mockImplementationOnce(async (algorithm, data) => { entered(); await gate; return digest(algorithm, data) })
    const verifying = a.verify(current); const outcome = verifying.catch(error => error)
    await started
    try { await b.putAttachment(current, 'a', raw()) } finally { release() }
    expect(await outcome).toEqual(new Error('generation-revision-conflict'))
    expect((await a.getActivePointer()).revision).toBe(1)
  })
  it('does not activate stale preverified content after another instance activates and mutates it', async () => {
    const db = fakeIdb(); const a = new IndexedDbGenerationRepository(db.factory, now)
    const b = new IndexedDbGenerationRepository(db.factory, now)
    await a.initializeFromLegacy(await fixture()); await a.stage(await staged()); await a.verify(next)
    let release!: () => void; let entered!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const started = new Promise<void>(resolve => { entered = resolve })
    const digest = crypto.subtle.digest.bind(crypto.subtle)
    vi.spyOn(crypto.subtle, 'digest').mockImplementationOnce(async (algorithm, data) => { entered(); await gate; return digest(algorithm, data) })
    const activating = a.activate({ generationId: next, expectedRevision: 1, returnTarget: target }).catch(error => error)
    await started
    try {
      await b.activate({ generationId: next, expectedRevision: 1, returnTarget: target })
      await b.putAttachment(next, 'a', new Blob(['bad']))
    } finally { release() }
    expect(await activating).toEqual(new Error('generation-revision-conflict'))
    expect((await a.getActivePointer()).revision).toBe(2)
  })
  it('captures caller snapshots, native File bytes and activation targets before asynchronous work', async () => {
    const db = fakeIdb(); const repo = new IndexedDbGenerationRepository(db.factory, now)
    const input = await fixture(); const expected = structuredClone(input.workspace)
    input.attachments = [{ attachmentId: 'a', blob: new File(['raw'], 'raw.bin', { type: 'application/octet-stream' }) }]
    const initializing = repo.initializeFromLegacy(input)
    ;(input.workspace.body.scene.appState.zoom as { value: number }).value = 9
    await initializing
    expect(await repo.readWorkspace(current, 'latest')).toEqual(expected)
    await repo.stage(await staged()); await repo.verify(next)
    const relation = { ...target }; const activating = repo.activate({ generationId: next, expectedRevision: 1, returnTarget: relation })
    relation.projectId = third
    expect((await activating).returnTarget).toEqual(target)
    const returned = await repo.getActivePointer()
    ;(returned.returnTarget as { projectId: string }).projectId = third
    expect((await repo.getActivePointer()).returnTarget).toEqual(target)
  })
  it('rejects malformed pointer records and retries transient open failures without treating them as empty', async () => {
    const db = fakeIdb(); const repo = new IndexedDbGenerationRepository(db.factory, now)
    db.failOpen(); await expect(repo.getActivePointer()).rejects.toThrow('indexeddb-open-failed')
    await repo.initializeFromLegacy(await fixture())
    db.stores.get('control')!.set(JSON.stringify('active'), { ...(await repo.getActivePointer()), extra: true })
    await expect(repo.getActivePointer()).rejects.toThrow('invalid-generation-input')
    expect(db.open).toHaveBeenCalledTimes(2)
  })
  it('preserves same-instance commit call order while checksum work is pending', async () => {
    const db = fakeIdb(); const repo = new IndexedDbGenerationRepository(db.factory, now)
    await repo.initializeFromLegacy(await fixture())
    const second = (await fixture(current, 2)).workspace; const thirdSnapshot = (await fixture(current, 3)).workspace
    let release!: () => void; let entered!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const started = new Promise<void>(resolve => { entered = resolve })
    const digest = crypto.subtle.digest.bind(crypto.subtle)
    const hashing = vi.spyOn(crypto.subtle, 'digest').mockImplementationOnce(async (algorithm, data) => {
      entered(); await gate; return digest(algorithm, data)
    })
    const firstCommit = repo.commitWorkspace(current, second); await started
    const secondCommit = repo.commitWorkspace(current, thirdSnapshot)
    // Check entry into the second checksum, not a timing-dependent sleep.
    await Promise.resolve(); await Promise.resolve()
    const startedHashCount = hashing.mock.calls.length
    release()
    expect((await Promise.allSettled([firstCommit, secondCommit])).map(value => value.status)).toEqual(['fulfilled', 'fulfilled'])
    expect(startedHashCount).toBe(1)
    expect((await repo.readWorkspace(current, 'latest'))?.body.sequence).toBe(3)
    expect((await repo.readWorkspace(current, 'previous-known-good'))?.body.sequence).toBe(2)
  })
  it('initializes complete data and pointer atomically, with the fixed stores and revision', async () => {
    const db = fakeIdb(); const repo = new IndexedDbGenerationRepository(db.factory, now)
    const data = await fixture()
    expect(await repo.initializeFromLegacy(data)).toEqual({ format: 1, activeGenerationId: current,
      previousGenerationId: null, revision: 1, returnTarget: null })
    expect(db.open).toHaveBeenCalledWith('discussion-whiteboard-generations', 1)
    expect([...db.stores.keys()]).toEqual(['control', 'generations', 'workspace-snapshots', 'attachments'])
    expect(await repo.readWorkspace(current, 'latest')).toEqual(data.workspace)
    expect(await (await repo.getAttachment(current, 'a'))?.text()).toBe('raw')
  })
  it('does not publish any initialization data after a transaction abort', async () => {
    const db = fakeIdb(); const repo = new IndexedDbGenerationRepository(db.factory, now)
    db.fail('attachments')
    await expect(repo.initializeFromLegacy(await fixture())).rejects.toThrow('indexeddb-transaction-aborted')
    await expect(repo.getActivePointer()).rejects.toThrow('generation-uninitialized')
    expect(await repo.readWorkspace(current, 'latest')).toBeNull()
  })
  it('stages without changing pointer and activates pointer plus return relation only after verification', async () => {
    const db = fakeIdb(); const repo = new IndexedDbGenerationRepository(db.factory, now)
    const before = await repo.initializeFromLegacy(await fixture())
    await repo.stage(await staged())
    expect(await repo.getActivePointer()).toEqual(before)
    await expect(repo.activate({ generationId: next, expectedRevision: 1, returnTarget: target })).rejects.toThrow('generation-not-ready')
    await repo.verify(next)
    db.fail('control')
    await expect(repo.activate({ generationId: next, expectedRevision: 1, returnTarget: target })).rejects.toThrow('indexeddb-transaction-aborted')
    expect(await repo.getActivePointer()).toEqual(before)
    const pointer = await repo.activate({ generationId: next, expectedRevision: 1, returnTarget: target })
    expect(pointer).toEqual({ format: 1, activeGenerationId: next, previousGenerationId: current, revision: 2, returnTarget: target })
    const reload = new IndexedDbGenerationRepository(db.factory, now)
    expect(await reload.getActivePointer()).toEqual(pointer)
    expect(await reload.readWorkspace(current, 'latest')).not.toBeNull()
  })
  it('never marks an interrupted or invalid stage ready', async () => {
    const db = fakeIdb(); const repo = new IndexedDbGenerationRepository(db.factory, now)
    await repo.initializeFromLegacy(await fixture()); db.fail('attachments')
    await expect(repo.stage(await staged())).rejects.toThrow('indexeddb-transaction-aborted')
    await expect(repo.verify(next)).rejects.toThrow('generation-not-found')
    const candidate = await staged(); candidate.attachments = []
    await repo.stage(candidate)
    await expect(repo.verify(next)).rejects.toThrow('generation-verification-failed')
    expect(db.read('generations', next)).toMatchObject({ state: 'staging' })
    expect((await repo.getActivePointer()).activeGenerationId).toBe(current)
  })
  it('same-ID exact retry is a no-op but changed content conflicts, including concurrent instances', async () => {
    const db = fakeIdb(); const a = new IndexedDbGenerationRepository(db.factory, now)
    const b = new IndexedDbGenerationRepository(db.factory, now)
    const candidate = await staged(); await a.stage(candidate); await b.stage(candidate)
    const changed = await staged(); changed.attachments = [{ attachmentId: 'a', blob: new Blob(['bad']) }]
    await expect(b.stage(changed)).rejects.toThrow('generation-id-conflict')
    const [one, two] = await Promise.all([a.initializeFromLegacy(await fixture()), b.initializeFromLegacy(await fixture(third))])
    expect(two).toEqual(one)
  })
  it('CAS rejects a stale activation from a second instance', async () => {
    const db = fakeIdb(); const a = new IndexedDbGenerationRepository(db.factory, now)
    const b = new IndexedDbGenerationRepository(db.factory, now)
    await a.initializeFromLegacy(await fixture()); await a.stage(await staged()); await a.verify(next)
    await a.stage(await staged(third)); await a.verify(third)
    const results = await Promise.allSettled([
      a.activate({ generationId: next, expectedRevision: 1, returnTarget: target }),
      b.activate({ generationId: third, expectedRevision: 1, returnTarget: target }),
    ])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: new Error('generation-revision-conflict') })
  })
  it('makes attachment insert and rollback delete generation-guarded and atomic', async () => {
    const db = fakeIdb(); const a = new IndexedDbGenerationRepository(db.factory, now)
    const b = new IndexedDbGenerationRepository(db.factory, now)
    await a.initializeFromLegacy(await fixture())
    expect((await Promise.all([a.putAttachmentIfAbsent(current, 'new', raw()), b.putAttachmentIfAbsent(current, 'new', raw())])).sort()).toEqual([false, true])
    await a.stage(await staged()); await a.verify(next)
    await a.activate({ generationId: next, expectedRevision: 1, returnTarget: target })
    await expect(a.putAttachment(current, 'a', raw())).rejects.toThrow('generation-not-active')
    await expect(a.putAttachmentIfAbsent(current, 'missing', raw())).rejects.toThrow('generation-not-active')
    await expect(a.deleteAttachment(current, 'new')).rejects.toThrow('generation-not-active')
    await expect(a.commitWorkspace(current, (await fixture(current, 2)).workspace)).rejects.toThrow('generation-not-active')
    expect(await a.getAttachment(current, 'new')).not.toBeNull()
    await a.deleteAttachment(next, 'a'); expect(await a.getAttachment(next, 'a')).toBeNull()
  })
  it('re-verifies formerly active data and refuses corrupt return candidates', async () => {
    const db = fakeIdb(); const repo = new IndexedDbGenerationRepository(db.factory, now)
    await repo.initializeFromLegacy(await fixture()); await repo.putAttachment(current, 'a', new Blob(['bad']))
    await repo.stage(await staged()); await repo.verify(next)
    await repo.activate({ generationId: next, expectedRevision: 1, returnTarget: target })
    await expect(repo.activate({ generationId: current, expectedRevision: 2, returnTarget: target })).rejects.toThrow('generation-verification-failed')
  })
  it('fails blocked open closed, closes late success and retries; versionchange closes and reopens', async () => {
    const db = fakeIdb(); const repo = new IndexedDbGenerationRepository(db.factory, now)
    db.block(); await expect(repo.getActivePointer()).rejects.toThrow('indexeddb-open-blocked')
    db.lateSuccess(); expect(db.connections[0].close).toHaveBeenCalledOnce()
    await repo.initializeFromLegacy(await fixture())
    db.connections[1].onversionchange?.call(db.connections[1], new Event('versionchange') as IDBVersionChangeEvent)
    expect(db.connections[1].close).toHaveBeenCalledOnce()
    expect((await repo.getActivePointer()).activeGenerationId).toBe(current)
    expect(db.open).toHaveBeenCalledTimes(3)
  })
})
