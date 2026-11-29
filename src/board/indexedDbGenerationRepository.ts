import {
  attachmentId, captureActivation, captureData, capturePointer, copyBlob, copySnapshot, exact,
  sameData, uuid, verifyData, type GenerationData,
} from './generationRepository'
import { decodeWorkspaceSnapshot } from './workspaceCodec'
import {
  GENERATION_DB_NAME, GENERATION_DB_VERSION, GENERATION_STORES,
  type ActivateGenerationInput, type GenerationPointer, type GenerationRecord,
  type GenerationRepository, type GenerationWorkspaceSlot, type LegacyGenerationInput, type StagedGenerationInput,
} from './generationTypes'
import type { StoredWorkspaceSnapshot } from './workspaceTypes'

function fail(code: string): never { throw new Error(code) }
function revision(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1) fail('generation-revision-conflict')
  return value as number
}
function pointer(value: unknown): GenerationPointer | null {
  return value === undefined ? null : capturePointer(value)
}
function record(value: unknown, id: string): GenerationRecord {
  const raw = exact(value, ['format', 'generationId', 'state', 'sourceCheckpointId', 'createdAt', 'verifiedAt'])
  if (raw.format !== 1 || uuid(raw.generationId) !== id || !['staging', 'ready'].includes(raw.state as string)
    || typeof raw.createdAt !== 'string' || !Number.isFinite(Date.parse(raw.createdAt))
    || (raw.state === 'ready' ? typeof raw.verifiedAt !== 'string' || !Number.isFinite(Date.parse(raw.verifiedAt)) : raw.verifiedAt !== null)) {
    fail('generation-verification-failed')
  }
  return { format: 1, generationId: id, state: raw.state as GenerationRecord['state'],
    sourceCheckpointId: raw.sourceCheckpointId === null ? null : uuid(raw.sourceCheckpointId),
    createdAt: raw.createdAt, verifiedAt: raw.verifiedAt as string | null }
}
// Private control-store CAS token, not part of the public pointer/record format.
// Every active content mutation changes it in the same transaction. Thus hashes
// taken outside IDB remain usable only if neither this token nor pointer moved.
const contentKey = (id: string): IDBValidKey => ['content-revision', id]
interface Captured { data: GenerationData | null; contentRevision: number | null; pointer: GenerationPointer | null }
interface TransactionContext {
  store(name: typeof GENERATION_STORES[number]): IDBObjectStore
  read(requests: IDBRequest[], done: (values: unknown[]) => void): void
}

export class IndexedDbGenerationRepository implements GenerationRepository {
  private connection: Promise<IDBDatabase> | null = null
  private commitQueue: Promise<void> = Promise.resolve()
  constructor(private readonly factory: IDBFactory = indexedDB, private readonly now: () => Date = () => new Date()) {}

  private instant(): string {
    const value = this.now()
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) fail('invalid-generation-input')
    return value.toISOString()
  }

  private open(): Promise<IDBDatabase> {
    if (this.connection) return this.connection
    let opening!: Promise<IDBDatabase>
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = this.factory.open(GENERATION_DB_NAME, GENERATION_DB_VERSION)
      let settled = false
      const rejectOpen = (code: string) => { if (!settled) { settled = true; reject(new Error(code)) } }
      request.onblocked = () => rejectOpen('indexeddb-open-blocked')
      request.onerror = () => rejectOpen('indexeddb-open-failed')
      request.onupgradeneeded = () => {
        if (settled) { request.transaction?.abort(); return }
        try {
          for (const name of GENERATION_STORES) {
            if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name)
          }
        } catch { request.transaction?.abort(); rejectOpen('indexeddb-open-failed') }
      }
      request.onsuccess = () => {
        const db = request.result
        if (settled) { db.close(); return }
        settled = true
        db.onversionchange = () => { db.close(); if (this.connection === opening) this.connection = null }
        resolve(db)
      }
    })
    this.connection = opening
    void opening.catch(() => { if (this.connection === opening) this.connection = null })
    return opening
  }

  // No promise/crypto work is allowed inside this callback. Only IDB requests
  // keep a native transaction alive; all hashing happens before entering it.
  private async transaction<T>(mode: IDBTransactionMode, work: (context: TransactionContext, result: (value: T) => void) => void): Promise<T> {
    const db = await this.open()
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction([...GENERATION_STORES], mode)
      let value: T; let failure: unknown
      const abort = (error: unknown) => {
        failure ??= error
        try { tx.abort() } catch { reject(failure) }
      }
      tx.oncomplete = () => { if (failure) reject(failure); else resolve(value) }
      tx.onabort = () => reject(failure ?? new Error('indexeddb-transaction-aborted'))
      tx.onerror = () => { failure ??= new Error('indexeddb-transaction-aborted') }
      const context: TransactionContext = {
        store: name => tx.objectStore(name),
        read: (requests, done) => {
          const values: unknown[] = new Array(requests.length)
          let remaining = requests.length
          if (!remaining) { try { done(values) } catch (error) { abort(error) }; return }
          requests.forEach((request, index) => {
            request.onsuccess = () => {
              values[index] = request.result
              if (--remaining === 0) { try { done(values) } catch (error) { abort(error) } }
            }
          })
        },
      }
      try { work(context, result => { value = result }) } catch (error) { abort(error) }
    })
  }

  private readData(id: string): Promise<Captured> {
    return this.transaction('readonly', ({ store, read }, result) => {
      // Array-valued upper component sorts after every string attachment ID.
      const range = IDBKeyRange.bound([id], [id, []])
      read([store('control').get('active'), store('control').get(contentKey(id)), store('generations').get(id),
        store('workspace-snapshots').get([id, 'latest']), store('workspace-snapshots').get([id, 'previous-known-good']),
        store('attachments').getAllKeys(range), store('attachments').getAll(range)],
      ([active, version, metadata, latest, previous, keys, blobs]) => {
        if (metadata === undefined) { result({ data: null, contentRevision: null, pointer: pointer(active) }); return }
        const attachments = new Map<string, Blob>()
        const ids = keys as IDBValidKey[]; const values = blobs as unknown[]
        if (ids.length !== values.length) fail('generation-verification-failed')
        ids.forEach((key, index) => {
          // Read-back verification must use exactly the key getAttachment uses;
          // collapsing longer compound keys would hide missing/colliding data.
          if (!Array.isArray(key) || key.length !== 2 || key[0] !== id) fail('generation-verification-failed')
          const idWithinGeneration = attachmentId(key[1])
          if (attachments.has(idWithinGeneration)) fail('generation-verification-failed')
          attachments.set(idWithinGeneration, copyBlob(values[index]))
        })
        result({ pointer: pointer(active), contentRevision: revision(version), data: {
          record: record(metadata, id), latest: copySnapshot(latest),
          previousKnownGood: previous === undefined ? null : copySnapshot(previous), attachments,
        } })
      })
    })
  }

  private publishData(context: TransactionContext, data: GenerationData): void {
    const id = data.record.generationId
    context.store('generations').put(data.record, id)
    context.store('workspace-snapshots').put(data.latest, [id, 'latest'])
    if (data.previousKnownGood) context.store('workspace-snapshots').put(data.previousKnownGood, [id, 'previous-known-good'])
    for (const [key, blob] of data.attachments) context.store('attachments').put(blob, [id, key])
    context.store('control').put(1, contentKey(id))
  }

  async initializeFromLegacy(input: LegacyGenerationInput): Promise<GenerationPointer> {
    const candidate = captureData(input, true, this.instant())
    const id = candidate.record.generationId
    const captured = await this.readData(id)
    if (captured.pointer) return captured.pointer
    if (captured.data && !await sameData(captured.data, candidate)) fail('generation-id-conflict')
    await verifyData(candidate)
    candidate.record = { ...candidate.record, state: 'ready', verifiedAt: this.instant() }
    return this.transaction('readwrite', (context, result) => {
      const { store, read } = context
      read([store('control').get('active'), store('generations').get(id), store('control').get(contentKey(id))], ([active, metadata, version]) => {
        const winner = pointer(active)
        if (winner) { result(winner); return }
        if ((metadata === undefined) !== (captured.data === null) || (metadata !== undefined && version !== captured.contentRevision)) fail('generation-id-conflict')
        this.publishData(context, candidate)
        const initialized: GenerationPointer = { format: 1, activeGenerationId: id, previousGenerationId: null, revision: 1, returnTarget: null }
        store('control').put(initialized, 'active'); result(initialized)
      })
    })
  }

  async getActivePointer(): Promise<GenerationPointer> {
    return this.transaction('readonly', ({ store, read }, result) => {
      read([store('control').get('active')], ([value]) => { result(pointer(value) ?? fail('generation-uninitialized')) })
    })
  }
  async readWorkspace(generationId: string, slot: GenerationWorkspaceSlot): Promise<StoredWorkspaceSnapshot | null> {
    uuid(generationId)
    if (slot !== 'latest' && slot !== 'previous-known-good') fail('invalid-generation-input')
    return this.transaction('readonly', ({ store, read }, result) => {
      read([store('workspace-snapshots').get([generationId, slot])], ([value]) => result(value === undefined ? null : copySnapshot(value)))
    })
  }
  async getAttachment(generationId: string, id: string): Promise<Blob | null> {
    uuid(generationId); attachmentId(id)
    return this.transaction('readonly', ({ store, read }, result) => {
      read([store('attachments').get([generationId, id])], ([value]) => result(value === undefined ? null : copyBlob(value)))
    })
  }

  private mutate<T>(id: string, work: (context: TransactionContext, finish: (value: T, changed?: boolean) => void) => void): Promise<T> {
    uuid(id)
    return this.transaction('readwrite', (context, result) => {
      const { store, read } = context
      read([store('control').get('active'), store('control').get(contentKey(id))], ([active, version]) => {
        if (pointer(active)?.activeGenerationId !== id) fail('generation-not-active')
        const currentRevision = revision(version)
        work(context, (value, changed = true) => {
          if (changed) store('control').put(revision(currentRevision + 1), contentKey(id))
          result(value)
        })
      })
    })
  }
  async commitWorkspace(generationId: string, snapshot: StoredWorkspaceSnapshot): Promise<void> {
    const candidate = copySnapshot(snapshot)
    const operation = this.commitQueue.then(async () => {
      await decodeWorkspaceSnapshot(candidate)
      return this.mutate<void>(generationId, ({ store, read }, finish) => {
        read([store('workspace-snapshots').get([generationId, 'latest'])], ([latest]) => {
          const previous = copySnapshot(latest)
          if (candidate.body.sequence <= previous.body.sequence) fail('workspace-sequence-conflict')
          store('workspace-snapshots').put(previous, [generationId, 'previous-known-good'])
          store('workspace-snapshots').put(candidate, [generationId, 'latest']); finish(undefined)
        })
      })
    })
    this.commitQueue = operation.catch(() => undefined)
    return operation
  }
  async putAttachment(generationId: string, id: string, blob: Blob): Promise<void> {
    attachmentId(id); const candidate = copyBlob(blob)
    return this.mutate(generationId, ({ store }, finish) => { store('attachments').put(candidate, [generationId, id]); finish(undefined) })
  }
  async putAttachmentIfAbsent(generationId: string, id: string, blob: Blob): Promise<boolean> {
    attachmentId(id); const candidate = copyBlob(blob)
    return this.mutate(generationId, ({ store, read }, finish) => {
      read([store('attachments').get([generationId, id])], ([existing]) => {
        if (existing !== undefined) { finish(false, false); return }
        store('attachments').add(candidate, [generationId, id]); finish(true)
      })
    })
  }
  async deleteAttachment(generationId: string, id: string): Promise<void> {
    attachmentId(id)
    return this.mutate(generationId, ({ store }, finish) => { store('attachments').delete([generationId, id]); finish(undefined) })
  }

  async stage(input: StagedGenerationInput): Promise<void> {
    const candidate = captureData(input, false, this.instant())
    const id = candidate.record.generationId
    // Retry only a competing immutable creation; mutations are never overwritten.
    for (;;) {
      const captured = await this.readData(id)
      if (captured.data && !await sameData(captured.data, candidate)) fail('generation-id-conflict')
      const accepted = await this.transaction<boolean>('readwrite', (context, result) => {
        const { store, read } = context
        read([store('generations').get(id), store('control').get(contentKey(id))], ([metadata, version]) => {
          if (metadata !== undefined && captured.data === null) { result(false); return }
          if (captured.data) {
            if (metadata === undefined || version !== captured.contentRevision) fail('generation-id-conflict')
            result(true); return
          }
          this.publishData(context, candidate); result(true)
        })
      })
      if (accepted) return
    }
  }
  async verify(generationId: string): Promise<void> {
    uuid(generationId)
    const captured = await this.readData(generationId)
    if (!captured.data) fail('generation-not-found')
    await verifyData(captured.data)
    const verifiedAt = this.instant()
    return this.transaction('readwrite', ({ store, read }, result) => {
      read([store('generations').get(generationId), store('control').get(contentKey(generationId)), store('control').get('active')], ([metadata, version, active]) => {
        if (version !== captured.contentRevision || pointer(active)?.revision !== captured.pointer?.revision) fail('generation-revision-conflict')
        const latestRecord = record(metadata, generationId)
        store('generations').put({ ...latestRecord, state: 'ready', verifiedAt }, generationId); result(undefined)
      })
    })
  }
  async activate(input: ActivateGenerationInput): Promise<GenerationPointer> {
    const candidate = captureActivation(input)
    const captured = await this.readData(candidate.generationId)
    if (!captured.pointer) fail('generation-uninitialized')
    if (captured.pointer.revision !== candidate.expectedRevision) fail('generation-revision-conflict')
    if (captured.pointer.activeGenerationId === candidate.generationId) fail('generation-already-active')
    if (captured.data?.record.state !== 'ready') fail('generation-not-ready')
    await verifyData(captured.data)
    return this.transaction('readwrite', ({ store, read }, result) => {
      read([store('control').get('active'), store('generations').get(candidate.generationId),
        store('control').get(contentKey(candidate.generationId))], ([active, metadata, version]) => {
        const previous = pointer(active) ?? fail('generation-uninitialized')
        if (previous.revision !== candidate.expectedRevision || version !== captured.contentRevision) fail('generation-revision-conflict')
        if (previous.activeGenerationId === candidate.generationId) fail('generation-already-active')
        if (record(metadata, candidate.generationId).state !== 'ready') fail('generation-not-ready')
        const next: GenerationPointer = { format: 1, activeGenerationId: candidate.generationId,
          previousGenerationId: previous.activeGenerationId, revision: revision(previous.revision + 1), returnTarget: candidate.returnTarget }
        store('control').put(next, 'active'); result(structuredClone(next))
      })
    })
  }
}
