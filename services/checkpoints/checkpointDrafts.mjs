import { createHash } from 'node:crypto'
import {
  parseCheckpointDraftEnvelope,
  parseCheckpointEnvelope,
} from '../../src/checkpoints/checkpointEnvelope.ts'
import { isCheckpointTransportMime } from '../../src/checkpoints/checkpointMime.ts'

const DRAFT_TTL_MS = 120_000
const DEFAULT_FILE_LIMIT = 25 * 1024 * 1024
const DEFAULT_TOTAL_LIMIT = 100 * 1024 * 1024

function fail(code) { throw new Error(code) }

export function createCheckpointDrafts({
  projectId,
  now = Date.now,
  attachmentMaxBytes = DEFAULT_FILE_LIMIT,
  aggregateMaxBytes = DEFAULT_TOTAL_LIMIT,
} = {}) {
  let draft = null

  function discard() { draft = null }
  function current(requestId) {
    if (!draft || draft.requestId !== requestId) fail('checkpoint-draft-missing')
    if (now() - draft.createdAtMs > DRAFT_TTL_MS) {
      discard()
      fail('checkpoint-draft-expired')
    }
    return draft
  }

  async function begin({ requestId, serializedEnvelope }) {
    if (draft && now() - draft.createdAtMs <= DRAFT_TTL_MS) fail('checkpoint-writer-busy')
    discard()
    const parsed = await parseCheckpointDraftEnvelope(serializedEnvelope, projectId)
    if (parsed.checkpointId !== requestId) fail('invalid-checkpoint-envelope')
    draft = {
      requestId,
      serializedEnvelope,
      parsed,
      createdAtMs: now(),
      totalBytes: 0,
      attachments: new Map(),
    }
    return { status: 'ready', checkpointId: parsed.checkpointId }
  }

  async function putAttachment(requestId, attachmentId, supplied, mimeType) {
    const active = current(requestId)
    try {
      const reference = active.parsed.attachmentRefs.find(item => item.attachmentId === attachmentId)
      if (!reference || !(supplied instanceof Uint8Array)
        || !isCheckpointTransportMime(reference.mimeType, mimeType)) {
        fail('checkpoint-binary-invalid')
      }
      const bytes = Buffer.from(supplied)
      if (bytes.byteLength !== reference.size || bytes.byteLength > attachmentMaxBytes) {
        fail('checkpoint-binary-invalid')
      }
      if (active.totalBytes + bytes.byteLength > aggregateMaxBytes) {
        fail('checkpoint-attachments-too-large')
      }
      if (createHash('sha256').update(bytes).digest('hex') !== reference.sha256
        || active.attachments.has(attachmentId)) {
        fail('checkpoint-binary-invalid')
      }
      active.attachments.set(attachmentId, { bytes, mimeType: reference.mimeType })
      active.totalBytes += bytes.byteLength
      return { status: 'stored', attachmentId }
    } catch (error) {
      discard()
      throw error
    }
  }

  async function commit(requestId, store) {
    const active = current(requestId)
    try {
      if (active.attachments.size !== active.parsed.attachmentRefs.length) fail('attachment-missing')
      let serializedEnvelope = active.serializedEnvelope
      if (active.parsed.format === 2) {
        const storedEnvelope = { ...active.parsed, writtenAt: new Date(now()).toISOString() }
        serializedEnvelope = JSON.stringify(storedEnvelope)
        await parseCheckpointEnvelope(serializedEnvelope, projectId)
      }
      const result = await store.create(serializedEnvelope, async attachmentId => {
        const attachment = active.attachments.get(attachmentId)
        if (!attachment) fail('attachment-missing')
        return attachment
      })
      discard()
      return result
    } catch (error) {
      discard()
      throw error
    }
  }

  return Object.freeze({ begin, putAttachment, commit, close: discard })
}
