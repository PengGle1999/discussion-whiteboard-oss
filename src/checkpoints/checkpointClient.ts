import { parseCheckpointEnvelope } from './checkpointEnvelope'
import type {
  CheckpointAttachmentRef,
  CheckpointDraftEnvelope,
  CheckpointEnvelope,
} from './checkpointEnvelopeTypes'
import { isCheckpointTransportMime, toCheckpointTransportMime } from './checkpointMime'
import {
  CHECKPOINT_ENVELOPE_MAX_BYTES,
  ATTACHMENT_MAX_BYTES,
  parseCheckpointOverview,
  parseCheckpointListRows,
  parseCommitResult,
  parseRegisterProjectResult,
  parseRegisteredProjectOverview,
  parseCleanupPreview,
  parseCleanupPurgeResult,
  type CheckpointListRow,
  type CheckpointOverview,
  type RegisterProjectResult,
  type RegisteredProjectOverview,
  type CleanupPreview,
  type CleanupPurgeResult,
  type PairRequest,
} from './checkpointSidecarProtocol'

const BASE_URL = 'http://127.0.0.1:38474'
const SESSION_KEY = 'discussion-whiteboard.checkpoint-session.v1'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const SAFE_ERRORS = new Set([
  'sidecar-offline', 'pairing-required', 'session-expired', 'request-replayed',
  'invalid-request', 'request-too-large', 'checkpoint-write-failed',
  'checkpoint-unhealthy', 'attachment-missing', 'integrity-mismatch',
  'storage-full', 'operation-timeout',
  'project-registry-conflict', 'project-registry-collision',
  'project-registry-invalid', 'project-overview-unavailable',
  'cleanup-project-unregistered', 'cleanup-preview-invalid',
  'cleanup-suggestion-state-invalid',
  'cleanup-snapshot-stale', 'cleanup-snapshot-expired',
  'cleanup-confirmation-invalid', 'checkpoint-purge-stale',
  'checkpoint-purge-journal-invalid', 'checkpoint-purge-recovery-required',
  'checkpoint-read-stale',
  'checkpoint-purge-grant-invalid',
])

export interface SessionState {
  readonly token: string
  readonly projectId: string
}
export interface SessionStateStore {
  read(): SessionState | null
  write(value: SessionState): void
  clear(): void
}

export class MemorySessionStateStore implements SessionStateStore {
  private value: SessionState | null
  constructor(value: SessionState | null = null) { this.value = value }
  read() { return this.value ? { ...this.value } : null }
  write(value: SessionState) { this.value = { ...value } }
  clear() { this.value = null }
}

export class BrowserSessionStateStore implements SessionStateStore {
  read(): SessionState | null {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY)
      if (!raw) return null
      const value = JSON.parse(raw) as unknown
      if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
      const record = value as Record<string, unknown>
      if (Object.keys(record).length !== 2 || typeof record.token !== 'string'
        || record.token.length < 1 || record.token.length > 512
        || typeof record.projectId !== 'string' || !UUID.test(record.projectId)) return null
      return { token: record.token, projectId: record.projectId }
    } catch { return null }
  }
  write(value: SessionState) { sessionStorage.setItem(SESSION_KEY, JSON.stringify(value)) }
  clear() { sessionStorage.removeItem(SESSION_KEY) }
}

export interface CheckpointClient {
  getProjectId(): string
  createChallenge(): Promise<{ challengeId: string; expiresAt: string }>
  pair(input: PairRequest): Promise<void>
  claimControl(takeover: boolean): Promise<void>
  beginDraft(requestId: string, envelope: CheckpointDraftEnvelope): Promise<void>
  uploadAttachment(requestId: string, ref: CheckpointAttachmentRef, blob: Blob): Promise<void>
  commitDraft(requestId: string): Promise<{ checkpointId: string; sequence: number }>
  list(): Promise<readonly CheckpointListRow[]>
  overview(): Promise<CheckpointOverview>
  registerCurrentProject(expectedRevision: number, displayLabel: string): Promise<RegisterProjectResult>
  registeredOverview(): Promise<RegisteredProjectOverview>
  cleanupPreview(projectId: string): Promise<CleanupPreview>
  purgeAutomatic(projectId: string, requestId?: string): Promise<CleanupPurgeResult>
  purgeMilestones(projectId: string, snapshotId: string, confirmation: string, requestId?: string): Promise<CleanupPurgeResult>
  read(checkpointId: string): Promise<CheckpointEnvelope>
  readAttachment(checkpointId: string, ref: CheckpointAttachmentRef): Promise<Blob>
}

function exact(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid-response')
  const record = value as Record<string, unknown>
  const own = Object.keys(record)
  if (own.length !== keys.length || own.some(key => !keys.includes(key))) throw new Error('invalid-response')
  return record
}
function instant(value: unknown): string {
  if (typeof value !== 'string') throw new Error('invalid-response')
  const milliseconds = Date.parse(value)
  if (!Number.isFinite(milliseconds) || new Date(milliseconds).toISOString() !== value) throw new Error('invalid-response')
  return value
}

export function createCheckpointClient({
  fetcher = fetch,
  sessions = new BrowserSessionStateStore(),
  randomUUID = crypto.randomUUID.bind(crypto),
  timeoutMs = 5_000,
}: {
  fetcher?: typeof fetch
  sessions?: SessionStateStore
  randomUUID?: () => string
  timeoutMs?: number
} = {}): CheckpointClient {
  async function readBounded(response: Response, maximum: number): Promise<Uint8Array<ArrayBuffer>> {
    if (!response.body) return new Uint8Array(new ArrayBuffer(0))
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > maximum) {
          await reader.cancel()
          throw new Error('invalid-response')
        }
        chunks.push(value)
      }
    } finally {
      reader.releaseLock()
    }
    const bytes = new Uint8Array(new ArrayBuffer(total))
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    return bytes
  }
  async function withResponse<T>(
    path: string,
    init: RequestInit,
    maximum: number,
    consume: (response: Response) => Promise<T>,
  ): Promise<T> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetcher(`${BASE_URL}${path}`, { ...init, signal: controller.signal })
      const declared = response.headers.get('Content-Length')
      if (declared && (!/^\d+$/.test(declared) || Number(declared) > maximum)) throw new Error('invalid-response')
      if (!response.ok) {
        let code = 'checkpoint-write-failed'
        try {
          const bytes = await readBounded(response, 64 * 1024)
          const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as {
            error?: { code?: unknown }
          }
          if (typeof payload.error?.code === 'string' && SAFE_ERRORS.has(payload.error.code)) code = payload.error.code
        } catch { /* safe fallback */ }
        if (code === 'session-expired') sessions.clear()
        throw new Error(code)
      }
      return await consume(response)
    } catch (error) {
      if (error instanceof Error && (SAFE_ERRORS.has(error.message) || error.message === 'invalid-response')) throw error
      if (error instanceof DOMException && error.name === 'AbortError') throw new Error('operation-timeout')
      throw new Error('sidecar-offline')
    } finally { clearTimeout(timer) }
  }
  async function jsonRequest(path: string, init: RequestInit = {}, maximum = 64 * 1024): Promise<unknown> {
    return withResponse(path, init, maximum, async (response) => {
      const bytes = await readBounded(response, maximum)
      try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
      catch { throw new Error('invalid-response') }
    })
  }
  function auth(mutationId?: string): Record<string, string> {
    const state = sessions.read()
    if (!state) throw new Error('pairing-required')
    return { Authorization: `Bearer ${state.token}`,
      ...(mutationId ? { 'X-Request-Id': mutationId } : {}) }
  }
  // StrictMode can request this view twice; share only the active read so one registry CAS runs.
  let registeredOverviewFlight: {
    readonly sessionKey: string
    readonly promise: Promise<RegisteredProjectOverview>
  } | null = null
  function invalidateRegisteredOverview() { registeredOverviewFlight = null }
  async function changesRegisteredOverview<T>(work: () => Promise<T>): Promise<T> {
    invalidateRegisteredOverview()
    try { return await work() }
    finally { invalidateRegisteredOverview() }
  }
  async function createChallenge() {
    const payload = exact(await jsonRequest('/v1/pair/challenge', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    }), ['challengeId', 'expiresAt'])
    if (typeof payload.challengeId !== 'string' || !UUID.test(payload.challengeId)) throw new Error('invalid-response')
    return { challengeId: payload.challengeId, expiresAt: instant(payload.expiresAt) }
  }
  async function pair(input: PairRequest) {
    const payload = exact(await jsonRequest('/v1/pair', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    }), ['token', 'projectId', 'idleExpiresAt', 'absoluteExpiresAt'])
    if (typeof payload.token !== 'string' || payload.token.length < 1 || payload.token.length > 512
      || typeof payload.projectId !== 'string' || !UUID.test(payload.projectId)) throw new Error('invalid-response')
    instant(payload.idleExpiresAt)
    instant(payload.absoluteExpiresAt)
    sessions.write({ token: payload.token, projectId: payload.projectId })
    invalidateRegisteredOverview()
  }
  async function claimControl(takeover: boolean) {
    await jsonRequest('/v1/control/claim', { method: 'POST',
      headers: { ...auth(randomUUID()), 'Content-Type': 'application/json' }, body: JSON.stringify({ takeover }) })
  }
  async function beginDraft(requestId: string, envelope: CheckpointDraftEnvelope) {
    await jsonRequest('/v1/drafts', { method: 'POST',
      headers: { ...auth(requestId), 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId, serializedEnvelope: JSON.stringify(envelope) }) }, CHECKPOINT_ENVELOPE_MAX_BYTES + 64 * 1024)
  }
  async function uploadAttachment(requestId: string, ref: CheckpointAttachmentRef, blob: Blob) {
    if (blob.size !== ref.size || blob.type !== ref.mimeType || blob.size > ATTACHMENT_MAX_BYTES) throw new Error('integrity-mismatch')
    await jsonRequest(`/v1/drafts/${requestId}/attachments/${encodeURIComponent(ref.attachmentId)}`, {
      method: 'PUT', headers: { ...auth(requestId), 'Content-Type': toCheckpointTransportMime(ref.mimeType) }, body: blob,
    })
  }
  async function commitDraft(requestId: string) {
    return changesRegisteredOverview(async () => parseCommitResult(await jsonRequest(`/v1/drafts/${requestId}/commit`, {
      method: 'POST', headers: { ...auth(requestId), 'Content-Type': 'application/json' }, body: '{}',
    })))
  }
  async function list() {
    const payload = exact(await jsonRequest('/v1/checkpoints', { headers: auth() }), ['rows'])
    return parseCheckpointListRows(payload.rows)
  }
  async function overview() {
    return parseCheckpointOverview(await jsonRequest('/v1/checkpoints/overview', { headers: auth() }))
  }
  async function registerCurrentProject(expectedRevision: number, displayLabel: string) {
    const id = randomUUID()
    return changesRegisteredOverview(async () => parseRegisterProjectResult(await jsonRequest('/v1/projects/register', {
      method: 'POST', headers: { ...auth(id), 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedRevision, displayLabel }),
    })))
  }
  async function registeredOverview() {
    const state = sessions.read()
    if (!state) throw new Error('pairing-required')
    const sessionKey = JSON.stringify([state.token, state.projectId])
    if (registeredOverviewFlight?.sessionKey === sessionKey) return registeredOverviewFlight.promise
    const promise = jsonRequest('/v1/projects/overview', {
      headers: { Authorization: `Bearer ${state.token}` }, cache: 'no-store',
    }, 256 * 1024).then(parseRegisteredProjectOverview)
    const flight = { sessionKey, promise }
    registeredOverviewFlight = flight
    const clear = () => { if (registeredOverviewFlight === flight) registeredOverviewFlight = null }
    void promise.then(clear, clear)
    return promise
  }
  async function cleanupPreview(projectId: string) {
    if (!UUID.test(projectId)) throw new Error('invalid-request')
    return parseCleanupPreview(await jsonRequest(`/v1/projects/${projectId}/cleanup-preview`, {
      headers: auth(),
    }, 512 * 1024))
  }
  async function purgeAutomatic(projectId: string, requestId = randomUUID()) {
    if (!UUID.test(projectId)) throw new Error('invalid-request')
    if (!UUID.test(requestId)) throw new Error('invalid-request')
    return changesRegisteredOverview(async () => parseCleanupPurgeResult(await jsonRequest(`/v1/projects/${projectId}/cleanup/automatic`, {
      method: 'POST', headers: { ...auth(requestId), 'Content-Type': 'application/json' }, body: '{}',
    })))
  }
  async function purgeMilestones(projectId: string, snapshotId: string, confirmation: string,
    requestId = randomUUID()) {
    if (!UUID.test(projectId) || !UUID.test(snapshotId) || !UUID.test(requestId)
      || typeof confirmation !== 'string') throw new Error('invalid-request')
    return changesRegisteredOverview(async () => parseCleanupPurgeResult(await jsonRequest(`/v1/projects/${projectId}/cleanup/milestones`, {
      method: 'POST', headers: { ...auth(requestId), 'Content-Type': 'application/json' },
      body: JSON.stringify({ snapshotId, confirmation }),
    })))
  }
  async function read(checkpointId: string) {
    const state = sessions.read()
    if (!state) throw new Error('pairing-required')
    const payload = await jsonRequest(`/v1/checkpoints/${checkpointId}`, { headers: auth() }, CHECKPOINT_ENVELOPE_MAX_BYTES)
    return parseCheckpointEnvelope(JSON.stringify(payload), state.projectId)
  }
  async function readAttachment(checkpointId: string, ref: CheckpointAttachmentRef) {
    return withResponse(
      `/v1/checkpoints/${checkpointId}/attachments/${encodeURIComponent(ref.attachmentId)}`,
      { headers: auth() },
      ATTACHMENT_MAX_BYTES,
      async (response) => {
        const transportMime = response.headers.get('Content-Type') ?? ''
        if (transportMime.length > 200 || !isCheckpointTransportMime(ref.mimeType, transportMime)) {
          throw new Error('invalid-response')
        }
        return new Blob([await readBounded(response, ATTACHMENT_MAX_BYTES)], { type: ref.mimeType })
      },
    )
  }
  function getProjectId() {
    const state = sessions.read()
    if (!state) throw new Error('pairing-required')
    return state.projectId
  }
  return Object.freeze({ getProjectId, createChallenge, pair, claimControl, beginDraft,
    uploadAttachment, commitDraft, list, overview, registerCurrentProject,
    registeredOverview, cleanupPreview, purgeAutomatic, purgeMilestones, read, readAttachment })
}
