import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createCheckpointDrafts } from './checkpointDrafts.mjs'
import { envelope, PROJECT } from './test-support/diskFixture.mjs'
import { parseCheckpointEnvelope } from '../../src/checkpoints/checkpointEnvelope.ts'

async function serializedFixture(payload = Buffer.from('draft payload')) {
  const value = await envelope({ id: randomUUID(), sequence: 1, payload })
  return { serialized: JSON.stringify(value), value, payload }
}

async function automaticDraft(id = randomUUID()) {
  return {
    ...await envelope({ id, sequence: 1 }),
    format: 2,
    kind: 'automatic',
    locked: false,
    eventAt: '2026-09-09T00:00:00.000Z',
    writtenAt: null,
    summaryAt: null,
    firstAttemptAt: '2026-09-09T00:01:00.000Z',
    recoveredAfterOffline: true,
  }
}

test('stamps an automatic draft with the sidecar commit time before storage', async () => {
  const stamp = '2026-09-09T00:02:00.000Z'
  const value = await automaticDraft()
  const payload = Buffer.from('原始內容')
  const drafts = createCheckpointDrafts({ projectId: PROJECT, now: () => Date.parse(stamp) })
  await drafts.begin({ requestId: value.checkpointId, serializedEnvelope: JSON.stringify(value) })
  await drafts.putAttachment(value.checkpointId, 'attachment-1', payload, 'application/octet-stream')
  let stored
  await drafts.commit(value.checkpointId, {
    async create(serialized) {
      stored = await parseCheckpointEnvelope(serialized, PROJECT)
      return { checkpointId: value.checkpointId, sequence: 1 }
    },
  })
  assert.equal(stored.writtenAt, stamp)
  assert.equal(stored.firstAttemptAt, value.firstAttemptAt)
  assert.equal(stored.recoveredAfterOffline, true)
})

test('a failed automatic commit is discarded and a new draft receives a fresh write time', async () => {
  let clock = Date.parse('2026-09-09T00:02:00.000Z')
  const payload = Buffer.from('原始內容')
  const first = await automaticDraft()
  const drafts = createCheckpointDrafts({ projectId: PROJECT, now: () => clock })
  await drafts.begin({ requestId: first.checkpointId, serializedEnvelope: JSON.stringify(first) })
  await drafts.putAttachment(first.checkpointId, 'attachment-1', payload, 'application/octet-stream')
  await assert.rejects(drafts.commit(first.checkpointId, { create: async () => {
    throw new Error('checkpoint-write-failed')
  } }), /checkpoint-write-failed/)

  clock += 60_000
  const second = await automaticDraft()
  await drafts.begin({ requestId: second.checkpointId, serializedEnvelope: JSON.stringify(second) })
  await drafts.putAttachment(second.checkpointId, 'attachment-1', payload, 'application/octet-stream')
  let stored
  await drafts.commit(second.checkpointId, { create: async serialized => {
    stored = await parseCheckpointEnvelope(serialized, PROJECT)
    return { checkpointId: second.checkpointId, sequence: 1 }
  } })
  assert.equal(stored.writtenAt, '2026-09-09T00:03:00.000Z')
})

test('never calls the store when the sidecar cannot create a canonical write time', async () => {
  const payload = Buffer.from('原始內容')
  const value = await automaticDraft()
  const drafts = createCheckpointDrafts({ projectId: PROJECT, now: () => Number.NaN })
  await drafts.begin({ requestId: value.checkpointId, serializedEnvelope: JSON.stringify(value) })
  await drafts.putAttachment(value.checkpointId, 'attachment-1', payload, 'application/octet-stream')
  let called = false
  await assert.rejects(drafts.commit(value.checkpointId, { create: async () => {
    called = true
  } }), /Invalid time value/)
  assert.equal(called, false)
})

test('validates envelope first, accepts exact bytes and commits once', async () => {
  const fixture = await serializedFixture()
  const drafts = createCheckpointDrafts({ projectId: PROJECT })
  await drafts.begin({ requestId: fixture.value.checkpointId, serializedEnvelope: fixture.serialized })
  await drafts.putAttachment(fixture.value.checkpointId, 'attachment-1', fixture.payload, 'application/octet-stream')
  const store = { create: async (serialized, readAttachment) => {
    assert.equal(serialized, fixture.serialized)
    assert.deepEqual(await readAttachment('attachment-1'), {
      bytes: fixture.payload, mimeType: 'application/octet-stream',
    })
    return { status: 'committed', checkpointId: fixture.value.checkpointId, sequence: 1 }
  } }
  assert.deepEqual(await drafts.commit(fixture.value.checkpointId, store), {
    status: 'committed', checkpointId: fixture.value.checkpointId, sequence: 1,
  })
  await assert.rejects(drafts.commit(fixture.value.checkpointId, store), /checkpoint-draft-missing/)
})

test('accepts generic binary transport while preserving an empty logical MIME', async () => {
  const fixture = await serializedFixture()
  const value = await envelope({
    id: fixture.value.checkpointId,
    sequence: 1,
    payload: fixture.payload,
    mimeType: '',
  })
  const serialized = JSON.stringify(value)
  const drafts = createCheckpointDrafts({ projectId: PROJECT })
  await drafts.begin({ requestId: value.checkpointId, serializedEnvelope: serialized })
  await drafts.putAttachment(value.checkpointId, 'attachment-1', fixture.payload, 'application/octet-stream')
  await drafts.commit(value.checkpointId, {
    async create(_serialized, readAttachment) {
      assert.deepEqual(await readAttachment('attachment-1'), { bytes: fixture.payload, mimeType: '' })
      return { checkpointId: value.checkpointId, sequence: 1 }
    },
  })

  const rejected = createCheckpointDrafts({ projectId: PROJECT })
  await rejected.begin({ requestId: value.checkpointId, serializedEnvelope: serialized })
  await assert.rejects(
    rejected.putAttachment(value.checkpointId, 'attachment-1', fixture.payload, 'text/plain'),
    /checkpoint-binary-invalid/,
  )
  await assert.rejects(
    rejected.commit(value.checkpointId, { create() {} }),
    /checkpoint-draft-missing/,
  )
})

test('rejects a second draft and expires after 120 seconds', async () => {
  let now = 0
  const first = await serializedFixture()
  const second = await serializedFixture(Buffer.from('other'))
  const drafts = createCheckpointDrafts({ projectId: PROJECT, now: () => now })
  await drafts.begin({ requestId: first.value.checkpointId, serializedEnvelope: first.serialized })
  await assert.rejects(drafts.begin({ requestId: second.value.checkpointId, serializedEnvelope: second.serialized }), /checkpoint-writer-busy/)
  now = 120_001
  await assert.rejects(drafts.putAttachment(first.value.checkpointId, 'attachment-1', first.payload, 'application/octet-stream'), /checkpoint-draft-expired/)
  await drafts.begin({ requestId: second.value.checkpointId, serializedEnvelope: second.serialized })
})

test('binary mismatches discard the entire draft', async () => {
  const fixture = await serializedFixture()
  for (const [attachmentId, bytes, mimeType] of [
    ['missing', fixture.payload, 'application/octet-stream'],
    ['attachment-1', Buffer.from('wrong'), 'application/octet-stream'],
    ['attachment-1', fixture.payload, 'text/plain'],
  ]) {
    const drafts = createCheckpointDrafts({ projectId: PROJECT })
    await drafts.begin({ requestId: fixture.value.checkpointId, serializedEnvelope: fixture.serialized })
    await assert.rejects(drafts.putAttachment(fixture.value.checkpointId, attachmentId, bytes, mimeType), /checkpoint-binary-invalid/)
    await assert.rejects(drafts.commit(fixture.value.checkpointId, { create() {} }), /checkpoint-draft-missing/)
  }
})

test('enforces aggregate bounds before retaining bytes', async () => {
  const fixture = await serializedFixture(Buffer.alloc(1))
  const drafts = createCheckpointDrafts({ projectId: PROJECT, attachmentMaxBytes: 1, aggregateMaxBytes: 0 })
  await drafts.begin({ requestId: fixture.value.checkpointId, serializedEnvelope: fixture.serialized })
  await assert.rejects(drafts.putAttachment(fixture.value.checkpointId, 'attachment-1', fixture.payload, 'application/octet-stream'), /checkpoint-attachments-too-large/)
  await assert.rejects(drafts.commit(fixture.value.checkpointId, { create() {} }), /checkpoint-draft-missing/)
})

test('invalid envelope never opens a draft', async () => {
  const drafts = createCheckpointDrafts({ projectId: PROJECT })
  await assert.rejects(drafts.begin({ requestId: randomUUID(), serializedEnvelope: '{' }), /invalid-checkpoint-envelope/)
})
