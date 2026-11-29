import { decodeWorkspaceSnapshot } from './workspaceCodec'
import type { StoredWorkspaceSnapshot, AttachmentSceneReference } from './workspaceTypes'
import type {
  ActivateGenerationInput, GenerationPointer, GenerationRecord, GenerationRepository,
  GenerationWorkspaceSlot, LegacyGenerationInput, StagedGenerationInput,
} from './generationTypes'

export interface GenerationData {
  record: GenerationRecord
  latest: StoredWorkspaceSnapshot
  previousKnownGood: StoredWorkspaceSnapshot | null
  attachments: Map<string, Blob>
}

function invalid(): never { throw new Error('invalid-generation-input') }

export function exact(value: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) invalid()
  const keys = Reflect.ownKeys(value)
  if (required.some(key => !Object.hasOwn(value, key))) invalid()
  const result: Record<string, unknown> = Object.create(null)
  for (const key of keys) {
    if (typeof key !== 'string' || (!required.includes(key) && !optional.includes(key))) invalid()
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!
    if (!descriptor.enumerable || !('value' in descriptor)) invalid()
    result[key] = descriptor.value
  }
  return result
}

export function uuid(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)) invalid()
  return value
}

export function attachmentId(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 256 || /[\u0000-\u001f\u007f-\u009f]/u.test(value)) invalid()
  return value
}

const nativeBlobSlice = Blob.prototype.slice
const nativeBlobSize = Object.getOwnPropertyDescriptor(Blob.prototype, 'size')!.get!
const nativeBlobType = Object.getOwnPropertyDescriptor(Blob.prototype, 'type')!.get!

export function copyBlob(value: unknown): Blob {
  try {
    // Native accessors brand-check both Blob and File. Never consult an input's
    // overridable properties, methods, or Symbol.toStringTag during capture.
    const size = nativeBlobSize.call(value) as number
    const type = nativeBlobType.call(value) as string
    return nativeBlobSlice.call(value, 0, size, type)
  } catch { invalid() }
}

export function copySnapshot(value: unknown): StoredWorkspaceSnapshot {
  // Do not let structuredClone normalize accessors, prototypes or symbols before
  // the existing codec's safe-tree validation gets to see the data.
  const ancestors = new Set<object>()
  let nodes = 0
  const visit = (node: unknown, depth: number): void => {
    if (++nodes > 400_000 || depth > 64) invalid()
    if (node === null || typeof node === 'string' || typeof node === 'boolean' || typeof node === 'number') return
    if (typeof node !== 'object' || ancestors.has(node)) invalid()
    const prototype = Object.getPrototypeOf(node)
    if (!Array.isArray(node) && prototype !== Object.prototype && prototype !== null) invalid()
    ancestors.add(node)
    for (const key of Reflect.ownKeys(node)) {
      if (typeof key !== 'string') invalid()
      const descriptor = Object.getOwnPropertyDescriptor(node, key)!
      if (!('value' in descriptor) || (!descriptor.enumerable && !(Array.isArray(node) && key === 'length'))) invalid()
      visit(descriptor.value, depth + 1)
    }
    ancestors.delete(node)
  }
  visit(value, 0)
  try { return structuredClone(value) as StoredWorkspaceSnapshot } catch { invalid() }
}

function captureAttachmentEntries(value: unknown): unknown[] {
  if (!Array.isArray(value)) invalid()
  const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length')!
  const length = lengthDescriptor.value as number
  const keys = Reflect.ownKeys(value)
  if (keys.length !== length + 1 || keys.some(key => typeof key !== 'string')) invalid()
  const entries: unknown[] = []
  for (let index = 0; index < length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
    if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) invalid()
    entries.push(descriptor.value)
  }
  // Exactly length plus the required dense indices leaves no extra own keys.
  return entries
}

export function captureData(input: LegacyGenerationInput | StagedGenerationInput, legacy: boolean, createdAt: string): GenerationData {
  const raw = exact(input, legacy
    ? ['generationId', 'workspace', 'attachments']
    : ['generationId', 'sourceCheckpointId', 'workspace', 'attachments'], legacy ? ['previousKnownGood'] : [])
  const generationId = uuid(raw.generationId)
  const sourceCheckpointId = legacy || raw.sourceCheckpointId === null ? null : uuid(raw.sourceCheckpointId)
  const attachments = new Map<string, Blob>()
  for (const entry of captureAttachmentEntries(raw.attachments)) {
    const item = exact(entry, ['attachmentId', 'blob'])
    const id = attachmentId(item.attachmentId)
    if (attachments.has(id)) invalid()
    attachments.set(id, copyBlob(item.blob))
  }
  return {
    record: { format: 1, generationId, state: 'staging', sourceCheckpointId, createdAt, verifiedAt: null },
    latest: copySnapshot(raw.workspace),
    previousKnownGood: raw.previousKnownGood == null ? null : copySnapshot(raw.previousKnownGood),
    attachments,
  }
}

export function captureActivation(input: ActivateGenerationInput): ActivateGenerationInput {
  const raw = exact(input, ['expectedRevision', 'generationId', 'returnTarget'])
  if (!Number.isSafeInteger(raw.expectedRevision) || (raw.expectedRevision as number) < 1) invalid()
  const target = exact(raw.returnTarget, ['projectId', 'safetyCheckpointId'])
  return {
    expectedRevision: raw.expectedRevision as number, generationId: uuid(raw.generationId),
    returnTarget: { projectId: uuid(target.projectId), safetyCheckpointId: uuid(target.safetyCheckpointId) },
  }
}

export function capturePointer(value: unknown): GenerationPointer {
  const raw = exact(value, ['format', 'activeGenerationId', 'previousGenerationId', 'revision', 'returnTarget'])
  if (raw.format !== 1 || !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1) invalid()
  let returnTarget = null
  if (raw.returnTarget !== null) {
    const target = exact(raw.returnTarget, ['projectId', 'safetyCheckpointId'])
    returnTarget = { projectId: uuid(target.projectId), safetyCheckpointId: uuid(target.safetyCheckpointId) }
  }
  return { format: 1, activeGenerationId: uuid(raw.activeGenerationId),
    previousGenerationId: raw.previousGenerationId === null ? null : uuid(raw.previousGenerationId),
    revision: raw.revision as number, returnTarget }
}

async function blobHash(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function verifyData(data: GenerationData, allowUnreferenced = false): Promise<void> {
  const references = new Map<string, AttachmentSceneReference>()
  for (const snapshot of [data.latest, data.previousKnownGood]) {
    if (snapshot === null) continue
    const body = await decodeWorkspaceSnapshot(snapshot)
    for (const reference of body.scene.attachmentReferences) {
      const prior = references.get(reference.attachmentId)
      if (prior && (prior.sha256 !== reference.sha256 || prior.size !== reference.size || prior.mimeType !== reference.mimeType)) {
        throw new Error('generation-verification-failed')
      }
      references.set(reference.attachmentId, reference)
    }
  }
  if (data.previousKnownGood && data.previousKnownGood.body.sequence >= data.latest.body.sequence) {
    throw new Error('workspace-sequence-conflict')
  }
  if (!allowUnreferenced && references.size !== data.attachments.size) throw new Error('generation-verification-failed')
  for (const [id, reference] of references) {
    const blob = data.attachments.get(id)
    if (!blob || blob.size !== reference.size || blob.type !== reference.mimeType || await blobHash(blob) !== reference.sha256) {
      throw new Error('generation-verification-failed')
    }
  }
}

export async function sameData(left: GenerationData, right: GenerationData): Promise<boolean> {
  if (left.record.sourceCheckpointId !== right.record.sourceCheckpointId
    || JSON.stringify(left.latest) !== JSON.stringify(right.latest)
    || JSON.stringify(left.previousKnownGood) !== JSON.stringify(right.previousKnownGood)
    || left.attachments.size !== right.attachments.size) return false
  for (const [id, blob] of left.attachments) {
    const other = right.attachments.get(id)
    if (!other || blob.size !== other.size || blob.type !== other.type || await blobHash(blob) !== await blobHash(other)) return false
  }
  return true
}

export class MemoryGenerationRepository implements GenerationRepository {
  private pointer: GenerationPointer | null = null
  private readonly generations = new Map<string, GenerationData>()
  private queue: Promise<void> = Promise.resolve()
  private readonly now: () => Date

  constructor(now: () => Date = () => new Date()) { this.now = now }

  /** Durable adapters capture a detached state; failed writes must discard their candidate. */
  async captureState(): Promise<{ pointer: GenerationPointer; generations: GenerationData[] }> {
    return this.enqueue(async () => ({ pointer: await this.getActivePointer(), generations: [...this.generations.values()].map(data => ({
      record: structuredClone(data.record), latest: copySnapshot(data.latest),
      previousKnownGood: data.previousKnownGood ? copySnapshot(data.previousKnownGood) : null,
      attachments: new Map([...data.attachments].map(([id, blob]) => [id, copyBlob(blob)])),
    })) }))
  }

  static async restoreState(state: { pointer: GenerationPointer; generations: GenerationData[] }): Promise<MemoryGenerationRepository> {
    const repository = new MemoryGenerationRepository()
    const pointer = capturePointer(state.pointer)
    if (!Array.isArray(state.generations) || state.generations.length > 256) invalid()
    for (const value of state.generations) {
      const record = exact(value.record, ['format', 'generationId', 'state', 'sourceCheckpointId', 'createdAt', 'verifiedAt'])
      const id = uuid(record.generationId)
      if (record.format !== 1 || !['staging', 'ready'].includes(record.state as string)
        || typeof record.createdAt !== 'string' || !Number.isFinite(Date.parse(record.createdAt))
        || (record.verifiedAt !== null && (typeof record.verifiedAt !== 'string' || !Number.isFinite(Date.parse(record.verifiedAt))))) invalid()
      if (record.sourceCheckpointId !== null) uuid(record.sourceCheckpointId)
      if (repository.generations.has(id)) invalid()
      const data: GenerationData = { record: structuredClone(value.record), latest: copySnapshot(value.latest),
        previousKnownGood: value.previousKnownGood ? copySnapshot(value.previousKnownGood) : null,
        attachments: new Map([...value.attachments].map(([key, blob]) => [attachmentId(key), copyBlob(blob)])) }
      await verifyData(data, true)
      repository.generations.set(id, data)
    }
    if (repository.generations.get(pointer.activeGenerationId)?.record.state !== 'ready'
      || (pointer.previousGenerationId && !repository.generations.has(pointer.previousGenerationId))) invalid()
    repository.pointer = pointer
    return repository
  }

  private instant(): string {
    const now = this.now()
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) invalid()
    return now.toISOString()
  }

  private enqueue<T>(work: () => T | Promise<T>): Promise<T> {
    const operation = this.queue.then(work)
    this.queue = operation.then(() => undefined, () => undefined)
    return operation
  }

  private active(generationId: string): GenerationData {
    uuid(generationId)
    if (this.pointer?.activeGenerationId !== generationId) throw new Error('generation-not-active')
    return this.generations.get(generationId)!
  }

  async initializeFromLegacy(input: LegacyGenerationInput): Promise<GenerationPointer> {
    const candidate = captureData(input, true, this.instant())
    return this.enqueue(async () => {
      if (this.pointer) return structuredClone(this.pointer)
      const existing = this.generations.get(candidate.record.generationId)
      if (existing && !await sameData(existing, candidate)) throw new Error('generation-id-conflict')
      await verifyData(candidate)
      candidate.record = { ...candidate.record, state: 'ready', verifiedAt: this.instant() }
      // Publish data and pointer together only after every validation succeeds.
      this.generations.set(candidate.record.generationId, candidate)
      this.pointer = { format: 1, activeGenerationId: candidate.record.generationId,
        previousGenerationId: null, revision: 1, returnTarget: null }
      return structuredClone(this.pointer)
    })
  }

  async getActivePointer(): Promise<GenerationPointer> {
    if (!this.pointer) throw new Error('generation-uninitialized')
    return structuredClone(this.pointer)
  }

  async readWorkspace(generationId: string, slot: GenerationWorkspaceSlot): Promise<StoredWorkspaceSnapshot | null> {
    uuid(generationId)
    if (slot !== 'latest' && slot !== 'previous-known-good') invalid()
    const data = this.generations.get(generationId)
    const snapshot = slot === 'latest' ? data?.latest : data?.previousKnownGood
    return snapshot == null ? null : copySnapshot(snapshot)
  }

  async commitWorkspace(generationId: string, snapshot: StoredWorkspaceSnapshot): Promise<void> {
    const candidate = copySnapshot(snapshot)
    return this.enqueue(async () => {
      const data = this.active(generationId)
      if (candidate.body.sequence <= data.latest.body.sequence) throw new Error('workspace-sequence-conflict')
      await decodeWorkspaceSnapshot(candidate)
      data.previousKnownGood = data.latest
      data.latest = candidate
    })
  }

  async getAttachment(generationId: string, id: string): Promise<Blob | null> {
    uuid(generationId)
    attachmentId(id)
    const blob = this.generations.get(generationId)?.attachments.get(id)
    return blob ? copyBlob(blob) : null
  }

  async putAttachment(generationId: string, id: string, blob: Blob): Promise<void> {
    attachmentId(id)
    const candidate = copyBlob(blob)
    return this.enqueue(() => { this.active(generationId).attachments.set(id, candidate) })
  }

  async putAttachmentIfAbsent(generationId: string, id: string, blob: Blob): Promise<boolean> {
    attachmentId(id)
    const candidate = copyBlob(blob)
    return this.enqueue(() => {
      const attachments = this.active(generationId).attachments
      if (attachments.has(id)) return false
      attachments.set(id, candidate)
      return true
    })
  }

  async deleteAttachment(generationId: string, id: string): Promise<void> {
    attachmentId(id)
    return this.enqueue(() => { this.active(generationId).attachments.delete(id) })
  }

  async stage(input: StagedGenerationInput): Promise<void> {
    const candidate = captureData(input, false, this.instant())
    return this.enqueue(async () => {
      const existing = this.generations.get(candidate.record.generationId)
      if (existing) {
        if (!await sameData(existing, candidate)) throw new Error('generation-id-conflict')
        return
      }
      this.generations.set(candidate.record.generationId, candidate)
    })
  }

  async verify(generationId: string): Promise<void> {
    uuid(generationId)
    return this.enqueue(async () => {
      const data = this.generations.get(generationId)
      if (!data) throw new Error('generation-not-found')
      await verifyData(data)
      data.record = { ...data.record, state: 'ready', verifiedAt: this.instant() }
    })
  }

  async activate(input: ActivateGenerationInput): Promise<GenerationPointer> {
    const candidate = captureActivation(input)
    return this.enqueue(async () => {
      if (!this.pointer) throw new Error('generation-uninitialized')
      if (this.pointer.revision !== candidate.expectedRevision) throw new Error('generation-revision-conflict')
      if (this.pointer.activeGenerationId === candidate.generationId) throw new Error('generation-already-active')
      const data = this.generations.get(candidate.generationId)
      if (data?.record.state !== 'ready') throw new Error('generation-not-ready')
      if (!Number.isSafeInteger(this.pointer.revision + 1)) throw new Error('generation-revision-conflict')
      // A formerly active generation may have changed since its initial verify.
      // The queue keeps this fresh verification and pointer publication atomic.
      await verifyData(data)
      this.pointer = { format: 1, activeGenerationId: candidate.generationId,
        previousGenerationId: this.pointer.activeGenerationId, revision: this.pointer.revision + 1,
        returnTarget: candidate.returnTarget }
      return structuredClone(this.pointer)
    })
  }
}
