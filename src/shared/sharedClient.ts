import type { GenerationRepository, GenerationPointer, GenerationWorkspaceSlot, LegacyGenerationInput, StagedGenerationInput, ActivateGenerationInput } from '../board/generationTypes'
import type { StoredWorkspaceSnapshot } from '../board/workspaceTypes'
import { packArgs, unpackArgs, unpackResult, SHARED_API, type Preferences, type RepositoryMethod } from './sharedProtocol'

export interface SharedBoardInfo { id: string; name: string; revision: number; preferences: Preferences; createdAt: string; savedAt?: string | null; pinned?: boolean; pinRevision?: number; saved?: boolean; dirty?: boolean; trashed?: boolean }
export async function sharedRequest(path: string, body?: unknown): Promise<any> {
  const response = await fetch(`${SHARED_API}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: {
    'X-Whiteboard-Local': '1', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
  }, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' })
  if (!response.headers.get('content-type')?.startsWith('application/json')) throw new Error('shared-service-unavailable')
  const result = await response.json()
  if (!response.ok) throw new Error(result.error ?? 'shared-service-unavailable')
  return result
}
export class SharedGenerationRepository implements GenerationRepository {
  private revision: number
  private queue: Promise<unknown> = Promise.resolve()
  private failed: Error | null = null
  private pending: { path: string; body: unknown } | null = null
  private draft: StoredWorkspaceSnapshot | null = null
  private currentSnapshot: (() => Promise<StoredWorkspaceSnapshot>) | null = null
  private currentWorkspaceFlusher: (() => Promise<StoredWorkspaceSnapshot>) | null = null
  private committedSnapshot: string | null = null
  private loadedGeneration: string | null = null
  private localBlobs = new Map<string, Blob>()
  private pendingBlobs = new Map<string, Blob>()
  private unsaved = false
  private lifecyclePending: { action: string; body: Record<string, unknown> } | null = null
  private rescuePending: Record<string, unknown> | null = null
  preferences: Preferences
  constructor(readonly info: SharedBoardInfo, private status: (message: string) => void) { this.info = { ...info }; this.revision = info.revision; this.preferences = { ...info.preferences }; this.unsaved = info.dirty === true || info.saved === false }
  hasUnsavedChanges() { return this.unsaved || !!this.pending || !!this.lifecyclePending }
  hasPendingFileOperation() { return !!this.lifecyclePending || !!this.rescuePending }
  async flushDraft() {
    await this.queue
    if (this.failed) throw this.failed
    // Manual saves share the autosave queue; a capture-only write can overtake
    // its older debounce candidate. Capture stays separate for conflict rescue.
    if (this.currentWorkspaceFlusher) await this.currentWorkspaceFlusher()
    else if (this.currentSnapshot && this.loadedGeneration) await this.commitWorkspace(this.loadedGeneration, await this.currentSnapshot())
    await this.queue
    if (this.failed) throw this.failed
  }
  private async lifecycle(action: string, extra: Record<string, unknown> = {}): Promise<any> {
    if (this.lifecyclePending && this.lifecyclePending.action !== action) throw new Error('尚有未確認的存檔操作，請先重試原操作。')
    if (!this.lifecyclePending) {
      if (action === 'discard') { await this.queue; if (this.failed) throw this.failed }
      else await this.flushDraft()
      this.lifecyclePending = { action, body: { expectedRevision: this.revision, operationId: crypto.randomUUID(), ...extra } }
    }
    const result = await sharedRequest(`/${this.info.id}/${action}`, this.lifecyclePending.body)
    this.lifecyclePending = null
    if (result.id === this.info.id) { this.revision = result.revision; Object.assign(this.info, result) }
    this.unsaved = false
    this.status(action === 'discard' ? '已放棄本次修改' : '已儲存正式版本')
    return result
  }
  saveBoard(name?: string) { return this.lifecycle('save', name ? { name } : {}) }
  discardBoard() { return this.lifecycle('discard') }
  async saveBoardAs(name: string, leaveSource = false) {
    if (this.failed && !this.lifecyclePending) {
      // Preserve this window's scene without changing the newer source board.
      if (!this.rescuePending) {
        const input = await this.copyInput()
        this.rescuePending = { id: crypto.randomUUID(), name, input: await packArgs('initializeFromLegacy', [input]), preferences: { ...this.preferences } }
      }
      const result = await sharedRequest('', this.rescuePending)
      this.rescuePending = null
      return result
    }
    return this.lifecycle('save-as', { name, newId: crypto.randomUUID(), leaveSource })
  }
  setCurrentWorkspaceFlusher(flush: () => Promise<StoredWorkspaceSnapshot>) { this.currentWorkspaceFlusher = flush; return () => { if (this.currentWorkspaceFlusher === flush) this.currentWorkspaceFlusher = null } }
  setCurrentSnapshotProvider(provider: () => Promise<StoredWorkspaceSnapshot>) { this.currentSnapshot = provider; return () => { if (this.currentSnapshot === provider) this.currentSnapshot = null } }
  private confirmed(method: string, args: unknown[], result: unknown) {
    if (method === 'commitWorkspace') this.committedSnapshot = JSON.stringify(args[1])
    if (['putAttachment', 'putAttachmentIfAbsent', 'deleteAttachment'].includes(method)) {
      const key = JSON.stringify([args[0], args[1]])
      if (method === 'deleteAttachment') this.localBlobs.delete(key)
      else if (method === 'putAttachment' || result === true) this.localBlobs.set(key, args[2] as Blob)
      this.pendingBlobs.delete(key)
    }
  }
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work)
    this.queue = next.catch(() => undefined)
    return next
  }
  private write(method: string, args: unknown[]): Promise<any> {
    return this.serial(async () => {
      if (this.failed) throw this.failed
      if (this.lifecyclePending) throw new Error('尚有未確認的存檔操作，請先重試原操作。')
      if (method !== 'preferences') this.unsaved = true
      this.status('正在儲存…')
      const body = { method, args: method === 'preferences' ? args : await packArgs(method as RepositoryMethod, args), operationId: crypto.randomUUID(), expectedRevision: this.revision }
      this.pending = { path: `/${this.info.id}/write`, body }
      try {
        const result = await sharedRequest(this.pending.path, body)
        this.revision = result.revision; this.pending = null
        this.confirmed(method, args, result.result)
        this.status(method === 'preferences' ? '設定已儲存' : '復原草稿已暫存；尚未儲存正式版本')
        return unpackResult(method, result.result)
      } catch (error) {
        this.failed = error instanceof Error ? error : new Error('shared-storage-failed')
        this.status(this.failed.message === 'shared-revision-conflict' ? '另一個視窗已修改這份白板。此畫面尚未儲存，請另存副本。' : '無法確認存檔。請保留此視窗，重試儲存或另存副本。')
        throw this.failed
      }
    })
  }
  async retry(): Promise<void> {
    await this.queue
    if (!this.pending) return
    const result = await sharedRequest(this.pending.path, this.pending.body)
    const pending = this.pending.body as { method: string; args: unknown[] }
    this.confirmed(pending.method, pending.method === 'preferences' ? pending.args : unpackArgs(pending.method as RepositoryMethod, pending.args), result.result)
    this.revision = result.revision; this.pending = null; this.failed = null
    // Subsequent edits may have happened while this operation was uncertain.
    if (this.draft) { const pointer = await this.getActivePointer(); await this.commitWorkspace(pointer.activeGenerationId, this.draft) }
    await this.savePreferences(this.preferences)
  }
  private async read(method: RepositoryMethod, args: unknown[]): Promise<any> {
    await this.queue
    const result = await sharedRequest(`/${this.info.id}/read`, { method, args })
    // Reads must never refresh a stale writer's CAS token.
    if (method !== 'getAttachment' && result.revision !== this.revision) throw new Error('shared-revision-conflict')
    return unpackResult(method, result.result)
  }
  savePreferences(value: Preferences) { this.preferences = { ...value }; return this.write('preferences', [value]) }
  initializeFromLegacy(input: LegacyGenerationInput): Promise<GenerationPointer> { return this.write('initializeFromLegacy', [input]) }
  async getActivePointer(): Promise<GenerationPointer> { const pointer = await this.read('getActivePointer', []); this.loadedGeneration = pointer.activeGenerationId; return pointer }
  readWorkspace(id: string, slot: GenerationWorkspaceSlot): Promise<StoredWorkspaceSnapshot | null> { return this.read('readWorkspace', [id, slot]) }
  commitWorkspace(id: string, value: StoredWorkspaceSnapshot): Promise<void> { this.draft = value; return JSON.stringify(value) === this.committedSnapshot ? Promise.resolve() : this.write('commitWorkspace', [id, value]) }
  async getAttachment(id: string, key: string): Promise<Blob | null> {
    const cacheKey = JSON.stringify([id, key]); if (this.localBlobs.has(cacheKey)) return this.localBlobs.get(cacheKey)!
    const blob = await this.read('getAttachment', [id, key]); if (blob) this.localBlobs.set(cacheKey, blob); return blob
  }
  async putAttachment(id: string, key: string, blob: Blob): Promise<void> {
    const cacheKey = JSON.stringify([id, key]); this.pendingBlobs.set(cacheKey, blob)
    await this.write('putAttachment', [id, key, blob]); this.localBlobs.set(cacheKey, blob); this.pendingBlobs.delete(cacheKey)
  }
  async putAttachmentIfAbsent(id: string, key: string, blob: Blob): Promise<boolean> {
    const cacheKey = JSON.stringify([id, key]); this.pendingBlobs.set(cacheKey, blob)
    const inserted = await this.write('putAttachmentIfAbsent', [id, key, blob])
    if (inserted) this.localBlobs.set(cacheKey, blob)
    this.pendingBlobs.delete(cacheKey)
    return inserted
  }
  async deleteAttachment(id: string, key: string): Promise<void> { await this.write('deleteAttachment', [id, key]); const cacheKey = JSON.stringify([id, key]); this.localBlobs.delete(cacheKey); this.pendingBlobs.delete(cacheKey) }
  stage(input: StagedGenerationInput): Promise<void> { return this.write('stage', [input]) }
  verify(id: string): Promise<void> { return this.write('verify', [id]) }
  activate(input: ActivateGenerationInput): Promise<GenerationPointer> { return this.write('activate', [input]) }
  async copyInput(): Promise<LegacyGenerationInput> {
    await this.queue
    const generationId = this.loadedGeneration
    if (!generationId) throw new Error('shared-workspace-not-loaded')
    const workspace = this.currentSnapshot ? await this.currentSnapshot() : this.draft ?? (await sharedRequest(`/${this.info.id}/read`, { method: 'readWorkspace', args: [generationId, 'latest'] })).result
    const attachments = []
    for (const ref of workspace.body.scene.attachmentReferences) {
      const pending = this.pendingBlobs.get(JSON.stringify([generationId, ref.attachmentId]))
      const pendingHash = pending ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await pending.arrayBuffer())), value => value.toString(16).padStart(2, '0')).join('') : null
      const blob = pendingHash === ref.sha256 ? pending! : await this.getAttachment(generationId, ref.attachmentId)
      if (!blob) throw new Error('missing-attachment')
      attachments.push({ attachmentId: ref.attachmentId, blob })
    }
    return { generationId: crypto.randomUUID(), workspace, attachments }
  }
}
