import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createCheckpointSessions } from './checkpointSessions.mjs'
import { createCheckpointSidecar } from './checkpointSidecar.mjs'

const ORIGIN = 'http://localhost:4173'
const clientId = '11111111-1111-4111-8111-111111111111'
const checkpointId = '22222222-2222-4222-8222-222222222222'
const draftId = '33333333-3333-4333-8333-333333333333'

function call(port, method, route, { body, headers = {}, host = `127.0.0.1:${port}` } = {}) {
  const bytes = body === undefined ? Buffer.alloc(0)
    : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))
  return new Promise((resolve, reject) => {
    const request = http.request({ hostname: '127.0.0.1', port, method, path: route,
      headers: { Host: host, Origin: ORIGIN, ...(bytes.length ? { 'Content-Length': bytes.length } : {}), ...headers } }, response => {
      const chunks = []
      response.on('data', chunk => chunks.push(chunk))
      response.on('end', () => {
        const responseBytes = Buffer.concat(chunks)
        const type = String(response.headers['content-type'] ?? '')
        resolve({ status: response.statusCode, headers: response.headers, bytes: responseBytes,
          json: type.startsWith('application/json') ? JSON.parse(responseBytes.toString('utf8')) : null })
      })
    })
    request.on('error', reject)
    request.end(bytes)
  })
}

function setup({ now } = {}) {
  const codes = []
  let random = 1
  const sessions = createCheckpointSessions({
    ...(now ? { now } : {}),
    randomBytes: size => Buffer.alloc(size, random++),
    randomUUID: () => `${String(random++).padStart(8, '0')}-1111-4111-8111-111111111111`,
    onPairingCode: value => codes.push(value),
  })
  const calls = []
  const drafts = {
    async begin(input) { calls.push(['begin', input.requestId]); return { status: 'ready' } },
    async putAttachment(requestId, attachmentId, bytes, mimeType) {
      calls.push(['upload', requestId, attachmentId, bytes.toString(), mimeType]); return { status: 'stored' }
    },
    async commit(requestId) { calls.push(['commit', requestId]); return { status: 'committed', checkpointId, sequence: 1 } },
    close() {},
  }
  const row = { checkpointId, sequence: 1, kind: 'manual', locked: true,
    writtenAt: '2026-08-30T00:00:00.000Z', eventAt: null, summaryAt: null,
    parentIds: [], referenceBytes: 3, unlockedAtMs: null, protectionRevision: 0 }
  const usage = {
    logicalBytes: 5, allocatedLowerBytes: 6, allocatedUpperBytes: 6,
    allocationPrecisionBytesPerFile: 512,
    allocationScope: 'file-allocation-excluding-shared-filesystem-metadata',
    categories: { blobs: 1, nodes: 1, index: 1, coordinator: 1, staging: 1, other: 1 },
    referencedBytes: 3, uniqueReferencedBlobBytes: 2, deduplicatedLogicalBytes: 1,
    reclaimableBytes: null, nodeCount: 1, milestoneCount: 1,
    diskFreeBytes: 1_000, measuredAt: '2026-09-12T00:00:00.000Z',
  }
  const scans = { count: 0 }
  const projectCalls = []
  const cleanupCalls = []
  const projects = {
    async registerCurrent(input) {
      projectCalls.push(['register', input])
      return { revision: 1, projectId: clientId, displayLabel: input.displayLabel }
    },
    async readGlobal() {
      projectCalls.push(['overview'])
      return { revision: 1, projects: [{ projectId: clientId, displayLabel: 'Alpha',
        physicalBytes: 6, checkpointCount: 1, milestoneCount: 1,
        measuredAt: '2026-09-12T00:00:00.000Z', fresh: true, errorCode: null }],
      totals: { knownPhysicalBytes: 6, knownCheckpointCount: 1,
        knownMilestoneCount: 1, incompleteProjectIds: [], complete: true,
        globalMilestoneNotice: false } }
    },
  }
  const cleanups = { async preview(id) {
    cleanupCalls.push(id)
    return { projectId: id, displayLabel: 'Alpha', suggestionDue: true,
      generatedAt: '2026-09-13T00:00:00.000Z',
      snapshotId: null,
      expiresAt: null, policyVersion: 'phase-b1-retention-v1',
      confirmationPhrase: null, complete: true, incompleteReason: null,
      triggers: { projectUsage70: false, projectUsage90: false,
        projectMilestones100: false, globalMilestones500: false },
      automaticCandidates: [{ checkpointId, sequence: 1, kind: 'automatic', locked: false,
        writtenAt: '2026-08-30T00:00:00.000Z', protectionRevision: 0, parentCount: 0,
        logicalReferenceBytes: 0, blocked: false }], milestoneCandidates: [],
      impact: { logicalReferenceBytes: 0, reclaimableLowerBytes: 0, reclaimableUpperBytes: 0 },
      automaticImpact: { logicalReferenceBytes: 0, reclaimableLowerBytes: 0,
        reclaimableUpperBytes: 0, complete: true, incompleteReason: null },
      milestoneImpact: { logicalReferenceBytes: 0, reclaimableLowerBytes: 0,
        reclaimableUpperBytes: 0, complete: true, incompleteReason: null } }
  }, async purgeAutomatic(id) {
    cleanupCalls.push(['automatic', id])
    return { projectId: id, mode: 'automatic', removedNodeCount: 2, removedBlobCount: 1,
      reclaimedLogicalBytes: 12, reclaimedAllocatedLowerBytes: 512,
      reclaimedAllocatedUpperBytes: 1023, completedAt: '2026-09-13T00:00:00.000Z' }
  }, async purgeMilestones(id, snapshotId, confirmation) {
    cleanupCalls.push(['milestone', id, snapshotId, confirmation])
    return { projectId: id, mode: 'milestone', removedNodeCount: 1, removedBlobCount: 1,
      reclaimedLogicalBytes: 6, reclaimedAllocatedLowerBytes: 512,
      reclaimedAllocatedUpperBytes: 1023, completedAt: '2026-09-13T00:00:00.000Z' }
  } }
  const store = {
    async list() { scans.count += 1; return { rows: [row], invalidIds: [], usage } },
    async read() { return { format: 1, checkpointId } },
    async readAttachment() { return { bytes: Buffer.from('raw'), mimeType: '' } },
    close() {},
  }
  return { sessions, drafts, store, projects, cleanups, calls, codes, scans, usage,
    projectCalls, cleanupCalls }
}

async function paired(port, codes) {
  const challenge = await call(port, 'POST', '/v1/pair/challenge', { body: {} })
  assert.equal(challenge.status, 200)
  assert.equal(Object.hasOwn(challenge.json, 'pairingCode'), false)
  const response = await call(port, 'POST', '/v1/pair', { body: {
    challengeId: challenge.json.challengeId, pairingCode: codes[0].pairingCode, clientId,
  } })
  assert.equal(response.status, 200)
  return response.json.token
}

test('rejects incorrect Host and Origin before routing', async () => {
  const dependencies = setup()
  const sidecar = createCheckpointSidecar({ port: 0, projectId: clientId, ...dependencies })
  const { port } = await sidecar.listen()
  try {
    assert.equal((await call(port, 'POST', '/v1/pair/challenge', { body: {}, host: 'localhost:38474' })).status, 403)
    assert.equal((await call(port, 'POST', '/v1/pair/challenge', { body: {}, headers: { Origin: 'https://evil.invalid' } })).status, 403)
  } finally { await sidecar.close() }
})

test('pairs, claims, drafts, lists, reads and streams bytes through exact routes', async () => {
  const dependencies = setup()
  const sidecar = createCheckpointSidecar({ port: 0, projectId: clientId, ...dependencies })
  const { port } = await sidecar.listen()
  try {
    const token = await paired(port, dependencies.codes)
    const auth = { Authorization: `Bearer ${token}` }
    const claim = await call(port, 'POST', '/v1/control/claim', {
      body: { takeover: false }, headers: { ...auth, 'X-Request-Id': '44444444-4444-4444-8444-444444444444' },
    })
    assert.equal(claim.status, 200)
    assert.equal((await call(port, 'POST', '/v1/drafts', { body: { requestId: draftId, serializedEnvelope: '{}' },
      headers: { ...auth, 'X-Request-Id': '55555555-5555-4555-8555-555555555555' } })).status, 200)
    assert.equal((await call(port, 'PUT', `/v1/drafts/${draftId}/attachments/a1`, { body: Buffer.from('raw'),
      headers: { ...auth, 'X-Request-Id': '66666666-6666-4666-8666-666666666666', 'Content-Type': 'application/octet-stream' } })).status, 200)
    const committed = await call(port, 'POST', `/v1/drafts/${draftId}/commit`, {
      body: {}, headers: { ...auth, 'X-Request-Id': '77777777-7777-4777-8777-777777777777' },
    })
    assert.deepEqual(committed.json, { checkpointId, sequence: 1 })
    const listed = (await call(port, 'GET', '/v1/checkpoints', { headers: auth })).json.rows[0]
    assert.deepEqual(listed, {
      checkpointId, sequence: 1, kind: 'manual', locked: true,
      writtenAt: '2026-08-30T00:00:00.000Z', eventAt: null, summaryAt: null,
      firstAttemptAt: null, recoveredAfterOffline: false,
      parentIds: [], referenceBytes: 3,
    })
    assert.equal((await call(port, 'GET', `/v1/checkpoints/${checkpointId}`, { headers: auth })).json.checkpointId, checkpointId)
    const binary = await call(port, 'GET', `/v1/checkpoints/${checkpointId}/attachments/a1`, { headers: auth })
    assert.equal(binary.bytes.toString(), 'raw')
    assert.equal(binary.headers['content-type'], 'application/octet-stream')
    assert.deepEqual(dependencies.calls.map(call => call[0]), ['begin', 'upload', 'commit'])
  } finally { await sidecar.close() }
})

test('returns stable safe errors without internal details', async () => {
  const dependencies = setup()
  const sidecar = createCheckpointSidecar({ port: 0, projectId: clientId, ...dependencies })
  const { port } = await sidecar.listen()
  try {
    const response = await call(port, 'GET', '/v1/checkpoints', { headers: { Authorization: 'Bearer wrong' } })
    assert.equal(response.status, 401)
    assert.deepEqual(response.json, { error: { code: 'session-expired' } })
    assert.doesNotMatch(response.bytes.toString(), /E:\\|token|stack/i)
  } finally { await sidecar.close() }
})

test('returns one exact overview from one authenticated store scan', async () => {
  const dependencies = setup()
  const sidecar = createCheckpointSidecar({ port: 0, projectId: clientId, ...dependencies })
  const { port } = await sidecar.listen()
  try {
    const token = await paired(port, dependencies.codes)
    const response = await call(port, 'GET', '/v1/checkpoints/overview', {
      headers: { Authorization: `Bearer ${token}` },
    })
    assert.equal(response.status, 200)
    assert.deepEqual(Object.keys(response.json).sort(), ['rows', 'usage'])
    assert.deepEqual(response.json.usage, dependencies.usage)
    assert.equal(response.json.rows[0].checkpointId, checkpointId)
    assert.equal(dependencies.scans.count, 1)
    assert.doesNotMatch(response.bytes.toString(), /invalidIds|E:\\|token|stack/i)
  } finally { await sidecar.close() }
})

test('reads the registered overview and requires controller authority to register this sidecar', async () => {
  const dependencies = setup()
  const sidecar = createCheckpointSidecar({ port: 0, projectId: clientId, ...dependencies })
  const { port } = await sidecar.listen()
  try {
    const token = await paired(port, dependencies.codes)
    const auth = { Authorization: `Bearer ${token}` }
    const overview = await call(port, 'GET', '/v1/projects/overview', { headers: auth })
    assert.equal(overview.status, 200)
    assert.equal(overview.json.projects[0].displayLabel, 'Alpha')
    assert.doesNotMatch(overview.bytes.toString(), /rootLocator|E:\\|token|stack/i)

    const denied = await call(port, 'POST', '/v1/projects/register', { body: {
      expectedRevision: 0, displayLabel: 'Alpha',
    }, headers: { ...auth, 'X-Request-Id': '88888888-8888-4888-8888-888888888888' } })
    assert.equal(denied.status, 400)
    assert.deepEqual(dependencies.projectCalls, [['overview']])

    await call(port, 'POST', '/v1/control/claim', { body: { takeover: false },
      headers: { ...auth, 'X-Request-Id': '99999999-9999-4999-8999-999999999999' } })
    const registered = await call(port, 'POST', '/v1/projects/register', { body: {
      expectedRevision: 0, displayLabel: '<Alpha>',
    }, headers: { ...auth, 'X-Request-Id': 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' } })
    assert.equal(registered.status, 200)
    assert.deepEqual(registered.json, { revision: 1, projectId: clientId, displayLabel: '<Alpha>' })
    assert.deepEqual(dependencies.projectCalls.at(-1), ['register', {
      expectedRevision: 0, displayLabel: '<Alpha>',
    }])
  } finally { await sidecar.close() }
})

test('returns an authenticated exact cleanup preview without deletion routes or paths', async () => {
  const dependencies = setup()
  const sidecar = createCheckpointSidecar({ port: 0, projectId: clientId, ...dependencies })
  const { port } = await sidecar.listen()
  try {
    const token = await paired(port, dependencies.codes)
    const response = await call(port, 'GET', `/v1/projects/${clientId}/cleanup-preview`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    assert.equal(response.status, 200)
    assert.deepEqual(response.json.automaticCandidates.map(item => item.checkpointId), [checkpointId])
    assert.deepEqual(dependencies.cleanupCalls, [clientId])
    assert.doesNotMatch(response.bytes.toString(), /rootLocator|E:\\|token|stack/i)
    const deletion = await call(port, 'DELETE', `/v1/projects/${clientId}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    assert.equal(deletion.status, 400)
    assert.deepEqual(deletion.json, { error: { code: 'invalid-request' } })
  } finally { await sidecar.close() }
})

test('requires controller mutation authority and exact milestone confirmation for purge', async () => {
  const dependencies = setup()
  const sidecar = createCheckpointSidecar({ port: 0, projectId: clientId, ...dependencies })
  const { port } = await sidecar.listen()
  try {
    const token = await paired(port, dependencies.codes)
    const auth = { Authorization: `Bearer ${token}` }
    const denied = await call(port, 'POST', `/v1/projects/${clientId}/cleanup/automatic`, {
      body: {}, headers: { ...auth, 'X-Request-Id': 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
    })
    assert.equal(denied.status, 400)
    await call(port, 'POST', '/v1/control/claim', { body: { takeover: false },
      headers: { ...auth, 'X-Request-Id': 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' } })
    const automatic = await call(port, 'POST', `/v1/projects/${clientId}/cleanup/automatic`, {
      body: {}, headers: { ...auth, 'X-Request-Id': 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' },
    })
    assert.equal(automatic.json.removedNodeCount, 2)
    const malformed = await call(port, 'POST', `/v1/projects/${clientId}/cleanup/milestones`, {
      body: { snapshotId: '44444444-4444-4444-8444-444444444444', confirmation: 'bad\nphrase' },
      headers: { ...auth, 'X-Request-Id': 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' },
    })
    assert.equal(malformed.status, 400)
    const milestone = await call(port, 'POST', `/v1/projects/${clientId}/cleanup/milestones`, {
      body: { snapshotId: '44444444-4444-4444-8444-444444444444',
        confirmation: '永久清除 1 個里程碑' },
      headers: { ...auth, 'X-Request-Id': 'ffffffff-ffff-4fff-8fff-ffffffffffff' },
    })
    assert.equal(milestone.json.mode, 'milestone')
    assert.deepEqual(dependencies.cleanupCalls.slice(-2).map(item => item[0]), ['automatic', 'milestone'])
  } finally { await sidecar.close() }
})

test('a cleanup that completes after session expiry is remembered and never blindly repeated', async () => {
  let nowMs = Date.parse('2026-09-13T00:00:00.000Z')
  const dependencies = setup({ now: () => nowMs })
  let purgeCount = 0
  dependencies.cleanups.purgeAutomatic = async id => {
    purgeCount += 1
    nowMs += 31 * 60_000
    return { projectId: id, mode: 'automatic', removedNodeCount: 2, removedBlobCount: 1,
      reclaimedLogicalBytes: 12, reclaimedAllocatedLowerBytes: 512,
      reclaimedAllocatedUpperBytes: 1023, completedAt: '2026-09-13T00:00:00.000Z' }
  }
  const sidecar = createCheckpointSidecar({ port: 0, projectId: clientId, ...dependencies })
  const { port } = await sidecar.listen()
  try {
    const token = await paired(port, dependencies.codes)
    const auth = { Authorization: `Bearer ${token}` }
    await call(port, 'POST', '/v1/control/claim', { body: { takeover: false },
      headers: { ...auth, 'X-Request-Id': 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' } })
    const operationId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    const completed = await call(port, 'POST', `/v1/projects/${clientId}/cleanup/automatic`, {
      body: {}, headers: { ...auth, 'X-Request-Id': operationId },
    })
    assert.equal(completed.status, 200)
    assert.equal(completed.json.removedNodeCount, 2)
    assert.equal(purgeCount, 1)
    const expiredReplay = await call(port, 'POST', `/v1/projects/${clientId}/cleanup/automatic`, {
      body: {}, headers: { ...auth, 'X-Request-Id': operationId },
    })
    assert.equal(expiredReplay.status, 401)
    assert.equal(purgeCount, 1)
  } finally { await sidecar.close() }
})

test('rejects unauthenticated or wrong-origin overview requests before scanning', async () => {
  const dependencies = setup()
  const sidecar = createCheckpointSidecar({ port: 0, projectId: clientId, ...dependencies })
  const { port } = await sidecar.listen()
  try {
    const missing = await call(port, 'GET', '/v1/checkpoints/overview')
    assert.equal(missing.status, 401)
    const wrong = await call(port, 'GET', '/v1/checkpoints/overview', {
      headers: { Authorization: 'Bearer wrong' },
    })
    assert.equal(wrong.status, 401)
    const origin = await call(port, 'GET', '/v1/checkpoints/overview', {
      headers: { Authorization: 'Bearer wrong', Origin: 'https://evil.invalid' },
    })
    assert.equal(origin.status, 403)
    assert.equal(dependencies.scans.count, 0)
  } finally { await sidecar.close() }
})

test('returns a bounded stable error when overview scanning fails', async () => {
  const dependencies = setup()
  dependencies.store.list = async () => {
    dependencies.scans.count += 1
    throw new Error('E:\\private\\checkpoint stack token')
  }
  const sidecar = createCheckpointSidecar({ port: 0, projectId: clientId, ...dependencies })
  const { port } = await sidecar.listen()
  try {
    const token = await paired(port, dependencies.codes)
    const response = await call(port, 'GET', '/v1/checkpoints/overview', {
      headers: { Authorization: `Bearer ${token}` },
    })
    assert.equal(response.status, 500)
    assert.deepEqual(response.json, { error: { code: 'checkpoint-write-failed' } })
    assert.equal(dependencies.scans.count, 1)
    assert.doesNotMatch(response.bytes.toString(), /E:\\|private|stack|token/i)
  } finally { await sidecar.close() }
})

test('fails closed before sending a malformed producer row', async () => {
  const dependencies = setup()
  dependencies.store.list = async () => ({ rows: [{
    checkpointId, sequence: 0, kind: 'manual', locked: true,
    writtenAt: '2026-08-30T00:00:00.000Z', eventAt: null, summaryAt: null,
    parentIds: [], referenceBytes: 3, unlockedAtMs: null, protectionRevision: 0,
  }] })
  const sidecar = createCheckpointSidecar({ port: 0, projectId: clientId, ...dependencies })
  const { port } = await sidecar.listen()
  try {
    const token = await paired(port, dependencies.codes)
    const response = await call(port, 'GET', '/v1/checkpoints', {
      headers: { Authorization: `Bearer ${token}` },
    })
    assert.equal(response.status, 500)
    assert.deepEqual(response.json, { error: { code: 'checkpoint-write-failed' } })
  } finally { await sidecar.close() }
})
