import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, randomUUID } from 'node:crypto'
import { parseCheckpointListRows } from '../../src/checkpoints/checkpointSidecarProtocol.ts'
import { createCheckpointDrafts } from './checkpointDrafts.mjs'
import { createDiskCheckpointStore } from './diskCheckpointStore.mjs'
import { createCheckpointSessions } from './checkpointSessions.mjs'
import { createCheckpointSidecar } from './checkpointSidecar.mjs'
import { createWindowsProbe } from './windowsMetadataProbe.mjs'
import { fixtureDirectory, PROJECT, envelope, source } from './test-support/diskFixture.mjs'

const ORIGIN = 'http://localhost:4173'

async function request(port, path, init = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    ...init,
    headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...init.headers },
  })
  return { response, json: await response.json() }
}

async function pairAndClaim(port, getPairingCode) {
  const challenge = await request(port, '/v1/pair/challenge', { method: 'POST', body: '{}' })
  const paired = await request(port, '/v1/pair', { method: 'POST', body: JSON.stringify({
    challengeId: challenge.json.challengeId,
    pairingCode: getPairingCode(),
    clientId: randomUUID(),
  }) })
  const token = paired.json.token
  const mutationId = randomUUID()
  const claimed = await request(port, '/v1/control/claim', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'X-Request-Id': mutationId },
    body: JSON.stringify({ takeover: false }),
  })
  assert.equal(claimed.response.status, 200)
  return token
}

test('real store rows cross the HTTP sidecar and strict browser parser without internal fields', async () => {
  const projectRoot = await fixtureDirectory()
  const store = await createDiskCheckpointStore(
    { projectRoot, projectId: PROJECT, initialize: true },
    { probeFactory: () => createWindowsProbe({
      powershellExe: process.env.DISCUSSION_WHITEBOARD_POWERSHELL_EXE,
    }) },
  )
  const value = await envelope({ id: randomUUID(), raster: false, format: 2 })
  let sidecar
  try {
    await store.create(JSON.stringify(value), source())
    let pairingCode = ''
    const sessions = createCheckpointSessions({ onPairingCode: value => { pairingCode = value.pairingCode } })
    const drafts = { close() {} }
    sidecar = createCheckpointSidecar({ port: 0, projectId: PROJECT, store, sessions, drafts })
    const { port } = await sidecar.listen()
    const challenge = await request(port, '/v1/pair/challenge', { method: 'POST', body: '{}' })
    assert.equal(challenge.response.status, 200)
    const paired = await request(port, '/v1/pair', { method: 'POST', body: JSON.stringify({
      challengeId: challenge.json.challengeId,
      pairingCode,
      clientId: randomUUID(),
    }) })
    assert.equal(paired.response.status, 200)
    const listed = await request(port, '/v1/checkpoints', {
      headers: { Authorization: `Bearer ${paired.json.token}` },
    })
    assert.equal(listed.response.status, 200)
    assert.deepEqual(parseCheckpointListRows(listed.json.rows), [{
      checkpointId: value.checkpointId,
      sequence: 1,
      kind: 'automatic',
      locked: false,
      writtenAt: value.writtenAt,
      eventAt: value.eventAt,
      summaryAt: null,
      firstAttemptAt: value.firstAttemptAt,
      recoveredAfterOffline: false,
      parentIds: [],
      referenceBytes: value.attachmentRefs[0].size,
    }])
  } finally {
    if (sidecar) await sidecar.close()
    else store.close()
  }
})

test('empty logical MIME round-trips through drafts, disk and HTTP without weakening integrity', async () => {
  const projectRoot = await fixtureDirectory()
  const store = await createDiskCheckpointStore(
    { projectRoot, projectId: PROJECT, initialize: true },
    { probeFactory: () => createWindowsProbe({
      powershellExe: process.env.DISCUSSION_WHITEBOARD_POWERSHELL_EXE,
    }) },
  )
  const originalBytes = Buffer.from('empty MIME round trip')
  const expectedSha256 = createHash('sha256').update(originalBytes).digest('hex')
  const value = await envelope({ id: randomUUID(), payload: originalBytes, raster: false, mimeType: '' })
  let pairingCode = ''
  const sessions = createCheckpointSessions({ onPairingCode: value => { pairingCode = value.pairingCode } })
  const drafts = createCheckpointDrafts({ projectId: PROJECT })
  const sidecar = createCheckpointSidecar({ port: 0, projectId: PROJECT, store, sessions, drafts })
  const { port } = await sidecar.listen()
  try {
    const token = await pairAndClaim(port, () => pairingCode)
    const authorization = { Authorization: `Bearer ${token}`, 'X-Request-Id': value.checkpointId }
    const begun = await request(port, '/v1/drafts', {
      method: 'POST', headers: authorization,
      body: JSON.stringify({ requestId: value.checkpointId, serializedEnvelope: JSON.stringify(value) }),
    })
    assert.equal(begun.response.status, 200)
    const uploaded = await request(port, `/v1/drafts/${value.checkpointId}/attachments/attachment-1`, {
      method: 'PUT', headers: { ...authorization, 'Content-Type': 'application/octet-stream' }, body: originalBytes,
    })
    assert.equal(uploaded.response.status, 200)
    const committed = await request(port, `/v1/drafts/${value.checkpointId}/commit`, {
      method: 'POST', headers: authorization, body: '{}',
    })
    assert.equal(committed.response.status, 200)

    const readEnvelope = await request(port, `/v1/checkpoints/${value.checkpointId}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    assert.equal(readEnvelope.json.attachmentRefs[0].mimeType, '')
    const readResponse = await fetch(
      `http://127.0.0.1:${port}/v1/checkpoints/${value.checkpointId}/attachments/attachment-1`,
      { headers: { Origin: ORIGIN, Authorization: `Bearer ${token}` } },
    )
    const readBinary = Buffer.from(await readResponse.arrayBuffer())
    assert.equal(readResponse.headers.get('content-type'), 'application/octet-stream')
    assert.deepEqual(readBinary, originalBytes)
    assert.equal(createHash('sha256').update(readBinary).digest('hex'), expectedSha256)
  } finally { await sidecar.close() }
})

test('HTTP upload rejects MIME substitutions and byte integrity mismatches before commit', async () => {
  const projectRoot = await fixtureDirectory()
  const store = await createDiskCheckpointStore(
    { projectRoot, projectId: PROJECT, initialize: true },
    { probeFactory: () => createWindowsProbe({
      powershellExe: process.env.DISCUSSION_WHITEBOARD_POWERSHELL_EXE,
    }) },
  )
  let pairingCode = ''
  const sessions = createCheckpointSessions({ onPairingCode: value => { pairingCode = value.pairingCode } })
  const drafts = createCheckpointDrafts({ projectId: PROJECT })
  const sidecar = createCheckpointSidecar({ port: 0, projectId: PROJECT, store, sessions, drafts })
  const { port } = await sidecar.listen()
  try {
    const token = await pairAndClaim(port, () => pairingCode)
    const payload = Buffer.from('expected bytes')
    const cases = [
      { logicalMime: '', transportMime: 'text/plain', bytes: payload },
      { logicalMime: 'image/png', transportMime: 'application/octet-stream', bytes: payload },
      { logicalMime: '', transportMime: 'application/octet-stream', bytes: Buffer.from('wrong') },
    ]
    for (const item of cases) {
      const value = await envelope({ id: randomUUID(), payload, raster: false, mimeType: item.logicalMime })
      const authorization = { Authorization: `Bearer ${token}`, 'X-Request-Id': value.checkpointId }
      const begun = await request(port, '/v1/drafts', {
        method: 'POST', headers: authorization,
        body: JSON.stringify({ requestId: value.checkpointId, serializedEnvelope: JSON.stringify(value) }),
      })
      assert.equal(begun.response.status, 200)
      const uploaded = await request(port, `/v1/drafts/${value.checkpointId}/attachments/attachment-1`, {
        method: 'PUT', headers: { ...authorization, 'Content-Type': item.transportMime }, body: item.bytes,
      })
      assert.equal(uploaded.response.status, 400)
      assert.deepEqual(uploaded.json, { error: { code: 'integrity-mismatch' } })
      const committed = await request(port, `/v1/drafts/${value.checkpointId}/commit`, {
        method: 'POST', headers: authorization, body: '{}',
      })
      assert.notEqual(committed.response.status, 200)
    }
  } finally { await sidecar.close() }
})
