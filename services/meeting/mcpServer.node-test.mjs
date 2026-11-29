import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { ListToolsResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { createMeetingMcpRuntime, MEETING_READ_TOOL_DEFINITIONS } from '../../.runtime/meeting-build/mcpServer.bundle.mjs'

async function post(runtime, path, body, credential) {
  const response = await fetch(`${runtime.address.origin}${path}`, {
    method: 'POST', headers: {
      host: `127.0.0.1:${runtime.address.port}`, origin: 'http://localhost:4173',
      'content-type': 'application/json', ...(credential ? { authorization: `Meeting ${credential}` } : {}),
    }, body: JSON.stringify(body),
  })
  return { status: response.status, body: await response.json() }
}

async function openGrantAttach(runtime, workspaceId, { ttlMs = 60_000, pageInstanceId = `page-${workspaceId}`, generationId = `generation-${workspaceId}`, metadata, client } = {}) {
  const opened = client ? await client.callTool({ name: 'meeting_open', arguments: { workspaceId }, _meta: metadata })
    : await runtime.handleToolCall('meeting_open', { workspaceId }, undefined, metadata)
  const locatorId = opened.structuredContent.locatorId
  const grant = (await post(runtime, '/v1/meeting/control/grant', {
    locatorId, workspaceId, pageInstanceId, generationId,
    ttlMs, proof: 'fixture-proof', consent: { scope: 'whole-board' },
  })).body
  assert.equal(grant.status, 'challenge')
  const attached = (await post(runtime, '/v1/meeting/attach', {
    meetingId: grant.meetingId, workspaceId, pageInstanceId,
    generationId, challenge: grant.challenge, proof: 'fixture-proof',
  })).body
  assert.equal(attached.status, 'active')
  assert.equal(attached.actorId, 'actor-test')
  assert.equal(attached.grantExpiresAt, grant.grantExpiresAt)
  return { ...grant, ...attached }
}

test('consent relay uses executor-bound original thread after attach, never browser target', async () => {
  const sent = []
  const runtime = createMeetingMcpRuntime({ actorId: 'actor-test', verifyProof: async () => true,
    consentSender: async event => { sent.push(event); return { status: 'accepted' } } })
  await runtime.start()
  const [ct, st] = InMemoryTransport.createLinkedPair()
  const sdk = runtime.createSdkServer()
  await sdk.connect(runtime.wrapTransport(st))
  const client = new Client({ name: 'relay-test-client', version: '1' })
  await client.connect(ct)
  try {
    const threadId = '01a0e8b0-3c6f-7c20-9ca7-8f4ff52a5f18'
    const attached = await openGrantAttach(runtime, 'relay-workspace', { client, metadata: { 'openai/threadId': threadId } })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(sent.length, 1)
    assert.equal(sent[0].threadId, threadId)
    assert.equal(sent[0].meetingId, attached.meetingId)
    const status = await runtime.handleToolCall('meeting_status', { meetingId: attached.meetingId })
    assert.equal(status.structuredContent.continuationStatus, 'accepted')
    assert.equal(status.structuredContent.notificationBinding, 'unavailable')
    const own = await runtime.handleToolCall('meeting_status', { meetingId: attached.meetingId }, undefined, { threadId })
    assert.equal(own.structuredContent.notificationBinding, 'matched')
    const other = '01a18372-0a82-7dd1-a1c9-f8d2be609c6b'
    const wrong = await runtime.handleToolCall('meeting_status', { meetingId: attached.meetingId }, undefined, { threadId: other })
    assert.equal(wrong.structuredContent.notificationBinding, 'mismatch')
    const rejected = await runtime.handleToolCall('board_overview', { meetingId: attached.meetingId }, undefined, { threadId: other })
    assert.equal(rejected.isError, true)
    assert.equal(rejected.content[0].text, 'thread-binding-mismatch')
    const reopen = await runtime.handleToolCall('meeting_open', { workspaceId: 'relay-workspace' }, undefined, { threadId: other })
    assert.equal(reopen.content[0].text, 'thread-binding-mismatch')
    assert.equal(JSON.stringify(attached).includes(threadId), false)
    await openGrantAttach(runtime, 'no-executor-metadata')
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(sent.length, 1)
    const bad = await post(runtime, '/v1/meeting/attach', { meetingId: attached.meetingId, threadId })
    assert.equal(bad.body.status, 'denied')
  } finally { await client.close(); await sdk.close(); await runtime.close() }
})

async function dispatch(runtime, session, call, outcome) {
  await new Promise(resolve => setImmediate(resolve))
  const polled = (await post(runtime, '/v1/meeting/channel', {
    type: 'poll', meetingId: session.meetingId, workspaceId: session.workspaceId,
  }, session.ownerCredential)).body
  assert.equal(polled.type, 'dispatch')
  const ack = (await post(runtime, '/v1/meeting/channel', {
    type: 'result', meetingId: session.meetingId, workspaceId: session.workspaceId,
    dispatchId: polled.dispatch.dispatchId, outcome,
  }, session.ownerCredential)).body
  assert.equal(ack.type, 'result-ack')
  return { result: await call, dispatch: polled.dispatch, ack }
}

test('review request requires active owner, fixed target and unique revision', async () => {
  const sent = []
  const runtime = createMeetingMcpRuntime({ actorId: 'actor-test', verifyProof: async () => true,
    consentSender: async event => { sent.push(event); return { status: 'accepted' } } })
  await runtime.start()
  try {
    const threadId = '01a0e8b0-3c6f-7c20-9ca7-8f4ff52a5f18'
    const session = await openGrantAttach(runtime, 'review-workspace', { metadata: { threadId } })
    const body = { meetingId: session.meetingId, hostControlCapability: session.hostControlCapability, revision: 1 }
    const request = input => post(runtime, '/v1/meeting/control/request-review', input)
    assert.equal((await request({ ...body, hostControlCapability: 'wrong' })).body.status, 'denied')
    assert.equal((await request({ ...body, message: 'injected' })).body.status, 'denied')
    assert.deepEqual((await request(body)).body, { status: 'accepted', continuation: 'queued' })
    assert.equal((await request(body)).body.status, 'duplicate')
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(sent.length, 2)
    assert.equal(sent[1].eventId, `${session.leaseEpoch}:review:1`)
    assert.equal(sent[1].threadId, threadId)
    assert.equal(sent[1].permission, undefined)
    await post(runtime, '/v1/meeting/control/pause', { meetingId: session.meetingId, hostControlCapability: session.hostControlCapability })
    assert.equal((await request({ ...body, revision: 2 })).body.status, 'denied')
    const unbound = await openGrantAttach(runtime, 'unbound-review')
    assert.equal((await request({ meetingId: unbound.meetingId, hostControlCapability: unbound.hostControlCapability, revision: 1 })).body.status, 'denied')
  } finally { await runtime.close() }
})

test('write permission events require current control, deduplicate and never grant board authority', async () => {
  const sent = []
  const runtime = createMeetingMcpRuntime({ actorId: 'actor-test', verifyProof: async () => true,
    consentSender: async event => { sent.push(event); return { status: 'accepted' } } })
  await runtime.start()
  try {
    const session = await openGrantAttach(runtime, 'permission-workspace', {
      metadata: { threadId: '01a0e8b0-3c6f-7c20-9ca7-8f4ff52a5f18' } })
    await new Promise(resolve => setImmediate(resolve))
    const body = { meetingId: session.meetingId, hostControlCapability: session.hostControlCapability,
      permission: 'addition', enabled: true, revision: 1 }
    const notify = input => post(runtime, '/v1/meeting/control/write-consent', input)
    assert.equal((await notify({ ...body, hostControlCapability: 'wrong' })).body.status, 'denied')
    assert.equal((await notify({ ...body, threadId: 'injected' })).body.status, 'denied')
    assert.equal((await notify(body)).body.status, 'accepted')
    assert.equal((await notify(body)).body.status, 'duplicate')
    assert.equal((await notify({ ...body, permission: 'modification' })).body.status, 'accepted')
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(sent.map(e => e.permission), [undefined, 'addition', 'modification'])
    assert.equal((await notify({ ...body, revision: 2, enabled: false })).body.status, 'accepted')
    assert.equal((await notify({ ...body, revision: 3 })).body.status, 'accepted')
    await post(runtime, '/v1/meeting/control/pause', { meetingId: session.meetingId, hostControlCapability: session.hostControlCapability })
    assert.equal((await notify({ ...body, revision: 4 })).body.status, 'denied')
  } finally { await runtime.close() }
})

test('normal runtime lists thirteen tools with explicit write annotations and rejects the legacy opaque proof shape', async () => {
  const runtime = createMeetingMcpRuntime({ actorId: 'actor-test' })
  await runtime.start()
  try {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    const server = runtime.createSdkServer()
    await server.connect(runtime.wrapTransport(serverTransport))
    const client = new Client({ name: 'test-client', version: '1' })
    await client.connect(clientTransport)
    const listed = await client.listTools()
    assert.doesNotThrow(() => ListToolsResultSchema.parse(listed))
    assert.deepEqual(listed.tools.map(tool => tool.name), [...MEETING_READ_TOOL_DEFINITIONS.map(tool => tool.name), 'board_modify', 'board_modify_status', 'board_add', 'board_add_status'])
    assert.equal(listed.tools.length, 13)
    assert.equal(listed.tools.find(tool => tool.name === 'board_add').annotations.readOnlyHint, false)
    assert.equal(listed.tools.find(tool => tool.name === 'board_add_status').annotations.readOnlyHint, true)
    assert.ok(listed.tools.every(tool => tool.inputSchema.type === 'object'))
    const opened = await client.callTool({ name: 'meeting_open', arguments: { workspaceId: 'workspace-a' } })
    const locatorId = opened.structuredContent.locatorId
    const grant = await post(runtime, '/v1/meeting/control/grant', {
      locatorId, workspaceId: 'workspace-a', pageInstanceId: 'page-a', generationId: 'generation-a',
      ttlMs: 60_000, proof: true, consent: { scope: 'whole-board' },
    })
    assert.equal(runtime.proofAvailable, true)
    assert.deepEqual(grant.body, { status: 'denied', reason: 'invalid-request' })
    await client.close()
    await server.close()
  } finally { await runtime.close() }
})

test('synthetic factory binds snapshots to their meeting and refuses cross-meeting collisions and stale epochs', async () => {
  const runtime = createMeetingMcpRuntime({ actorId: 'actor-test', verifyProof: async ({ proof }) => proof === 'fixture-proof' })
  await runtime.start()
  try {
    const first = await openGrantAttach(runtime, 'workspace-a')
    const second = await openGrantAttach(runtime, 'workspace-b')

    const overviewA = runtime.handleToolCall('board_overview', { meetingId: first.meetingId })
    const deliveredA = await dispatch(runtime, first, overviewA, { kind: 'success', structuredContent: {
      status: 'success', snapshotId: 'snapshot-shared', value: { expiresAtMs: Date.now() + 60_000, counts: {} },
    } })
    assert.equal(deliveredA.result.structuredContent.snapshotId, 'snapshot-shared')

    const overviewB = runtime.handleToolCall('board_overview', { meetingId: second.meetingId })
    const collided = await dispatch(runtime, second, overviewB, { kind: 'success', structuredContent: {
      status: 'success', snapshotId: 'snapshot-shared', value: { expiresAtMs: Date.now() + 60_000, counts: {} },
    } })
    assert.equal(collided.result.isError, true)
    assert.match(collided.result.content[0].text, /snapshot-collision/u)

    const readA = runtime.handleToolCall('board_read_objects', { snapshotId: 'snapshot-shared', elementIds: ['object-a'] })
    await new Promise(resolve => setImmediate(resolve))
    const wrongMeeting = (await post(runtime, '/v1/meeting/channel', {
      type: 'poll', meetingId: second.meetingId, workspaceId: second.workspaceId,
    }, second.ownerCredential)).body
    assert.equal(wrongMeeting.type, 'idle')
    const readDelivered = await dispatch(runtime, first, readA, { kind: 'success', structuredContent: { items: [] } })
    assert.equal(readDelivered.dispatch.toolName, 'board_read_objects')

    const paused = (await post(runtime, '/v1/meeting/control/pause', {
      meetingId: first.meetingId, hostControlCapability: first.hostControlCapability,
    })).body
    assert.equal(paused.status, 'paused')
    const stale = await runtime.handleToolCall('board_read_objects', { snapshotId: 'snapshot-shared', elementIds: ['object-a'] })
    assert.equal(stale.isError, true)
    assert.match(stale.content[0].text, /snapshot-unbound/u)
  } finally { await runtime.close() }
})

test('wrapped SDK transport rechecks the original lease immediately before sending a settled result', async () => {
  let runtime
  let session
  let armed = false
  let paused = false
  runtime = createMeetingMcpRuntime({
    actorId: 'actor-test', verifyProof: async ({ proof }) => proof === 'fixture-proof',
    outboundGuardTtlMs: 5,
    beforeProtocolSend: async message => {
      if (!armed || paused || message?.result?.structuredContent?.snapshotId !== 'snapshot-sensitive') return
      await new Promise(resolve => setTimeout(resolve, 15))
      paused = true
      const response = await post(runtime, '/v1/meeting/control/pause', {
        meetingId: session.meetingId, hostControlCapability: session.hostControlCapability,
      })
      assert.equal(response.body.status, 'paused')
    },
  })
  await runtime.start()
  try {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    const server = runtime.createSdkServer()
    await server.connect(runtime.wrapTransport(serverTransport))
    const client = new Client({ name: 'test-client', version: '1' })
    await client.connect(clientTransport)
    session = await openGrantAttach(runtime, 'workspace-guard')
    armed = true
    const call = client.callTool({ name: 'board_overview', arguments: { meetingId: session.meetingId } })
    await new Promise(resolve => setImmediate(resolve))
    const polled = (await post(runtime, '/v1/meeting/channel', {
      type: 'poll', meetingId: session.meetingId, workspaceId: session.workspaceId,
    }, session.ownerCredential)).body
    assert.equal(polled.type, 'dispatch')
    const ack = await post(runtime, '/v1/meeting/channel', {
      type: 'result', meetingId: session.meetingId, workspaceId: session.workspaceId,
      dispatchId: polled.dispatch.dispatchId,
      outcome: { kind: 'success', text: 'sensitive-body', structuredContent: {
        status: 'success', snapshotId: 'snapshot-sensitive', value: { expiresAtMs: Date.now() + 60_000 },
      } },
    }, session.ownerCredential)
    assert.equal(ack.body.type, 'result-ack')
    const result = await call
    assert.equal(paused, true)
    assert.equal(result.isError, true)
    assert.match(result.content[0].text, /authorization-changed-before-send/u)
    assert.doesNotMatch(JSON.stringify(result), /sensitive-body/u)
    await client.close()
    await server.close()
  } finally { await runtime.close() }
})

test('aborting the original SDK call before transport send cannot leak a settled canary', async () => {
  let abortController
  let armed = false
  const sent = []
  const runtime = createMeetingMcpRuntime({
    actorId: 'actor-test', verifyProof: async ({ proof }) => proof === 'fixture-proof',
    beforeProtocolSend: async message => {
      if (!armed || message?.result?.structuredContent?.snapshotId !== 'snapshot-abort') return
      abortController.abort()
      await new Promise(resolve => setTimeout(resolve, 10))
    },
  })
  await runtime.start()
  try {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    const rawSend = serverTransport.send.bind(serverTransport)
    serverTransport.send = async message => { sent.push(message); return rawSend(message) }
    const server = runtime.createSdkServer()
    await server.connect(runtime.wrapTransport(serverTransport))
    const client = new Client({ name: 'test-client', version: '1' })
    await client.connect(clientTransport)
    const session = await openGrantAttach(runtime, 'workspace-abort')
    abortController = new AbortController()
    armed = true
    const call = client.callTool({ name: 'board_overview', arguments: { meetingId: session.meetingId } }, undefined, { signal: abortController.signal })
    const rejectedCall = assert.rejects(call, /abort/i)
    await new Promise(resolve => setImmediate(resolve))
    const polled = (await post(runtime, '/v1/meeting/channel', {
      type: 'poll', meetingId: session.meetingId, workspaceId: session.workspaceId,
    }, session.ownerCredential)).body
    assert.equal(polled.type, 'dispatch')
    await post(runtime, '/v1/meeting/channel', {
      type: 'result', meetingId: session.meetingId, workspaceId: session.workspaceId,
      dispatchId: polled.dispatch.dispatchId,
      outcome: { kind: 'success', text: 'abort-canary', structuredContent: {
        status: 'success', snapshotId: 'snapshot-abort', value: { expiresAtMs: Date.now() + 60_000 },
      } },
    }, session.ownerCredential)
    await rejectedCall
    await new Promise(resolve => setTimeout(resolve, 25))
    assert.doesNotMatch(JSON.stringify(sent), /abort-canary/u)
    await client.close()
    await server.close()
  } finally { await runtime.close() }
})

test('expired snapshot bindings are purged before enforcing the global snapshot cap', async () => {
  let current = 1_000
  const runtime = createMeetingMcpRuntime({
    actorId: 'actor-test', now: () => current, verifyProof: async ({ proof }) => proof === 'fixture-proof',
  })
  await runtime.start()
  try {
    const session = await openGrantAttach(runtime, 'workspace-cap')
    for (let index = 0; index < 128; index += 1) {
      const call = runtime.handleToolCall('board_overview', { meetingId: session.meetingId })
      const delivered = await dispatch(runtime, session, call, { kind: 'success', structuredContent: {
        status: 'success', snapshotId: `snapshot-${index}`, value: { expiresAtMs: current + 10 },
      } })
      assert.equal(delivered.result.isError, undefined)
    }
    current += 11
    const freshCall = runtime.handleToolCall('board_overview', { meetingId: session.meetingId })
    const fresh = await dispatch(runtime, session, freshCall, { kind: 'success', structuredContent: {
      status: 'success', snapshotId: 'snapshot-fresh', value: { expiresAtMs: current + 10 },
    } })
    assert.equal(fresh.result.structuredContent.snapshotId, 'snapshot-fresh')
  } finally { await runtime.close() }
})

test('standby activation rotates page-bound control authority and rejects stale async proof', async () => {
  let delayActivation = false
  let releaseProof
  const proofGate = new Promise(resolve => { releaseProof = resolve })
  const runtime = createMeetingMcpRuntime({
    actorId: 'actor-test', verifyProof: async ({ proof, purpose }) => {
      if (purpose === 'activate-standby' && delayActivation) await proofGate
      return proof === 'fixture-proof'
    },
  })
  await runtime.start()
  try {
    const first = await openGrantAttach(runtime, 'workspace-standby')
    const challenge = (await post(runtime, '/v1/meeting/challenge', {
      meetingId: first.meetingId, hostControlCapability: first.hostControlCapability,
    })).body
    const standby = (await post(runtime, '/v1/meeting/attach', {
      meetingId: first.meetingId, workspaceId: first.workspaceId, pageInstanceId: 'page-new', generationId: 'generation-new',
      challenge: challenge.challenge, proof: 'fixture-proof',
    })).body
    assert.equal(standby.status, 'standby')
    const activated = (await post(runtime, '/v1/meeting/control/activate-standby', {
      meetingId: first.meetingId, standbyId: standby.standbyId,
      hostControlCapability: first.hostControlCapability, proof: 'fixture-proof',
    })).body
    assert.equal(activated.status, 'active')
    assert.equal((await post(runtime, '/v1/meeting/control/pause', {
      meetingId: first.meetingId, hostControlCapability: first.hostControlCapability,
    })).body.reason, 'control-denied')

    const nextChallenge = (await post(runtime, '/v1/meeting/challenge', {
      meetingId: first.meetingId, hostControlCapability: activated.hostControlCapability,
    })).body
    const nextStandby = (await post(runtime, '/v1/meeting/attach', {
      meetingId: first.meetingId, workspaceId: first.workspaceId, pageInstanceId: 'page-third', generationId: 'generation-third',
      challenge: nextChallenge.challenge, proof: 'fixture-proof',
    })).body
    assert.equal(nextStandby.status, 'standby')
    delayActivation = true
    const pendingActivation = post(runtime, '/v1/meeting/control/activate-standby', {
      meetingId: first.meetingId, standbyId: nextStandby.standbyId,
      hostControlCapability: activated.hostControlCapability, proof: 'fixture-proof',
    })
    await new Promise(resolve => setImmediate(resolve))
    const revoked = await post(runtime, '/v1/meeting/control/revoke', {
      meetingId: first.meetingId, hostControlCapability: activated.hostControlCapability,
    })
    assert.equal(revoked.body.status, 'revoked')
    releaseProof()
    assert.equal((await pendingActivation).body.reason, 'control-changed')
  } finally { await runtime.close() }
})

test('paused owners can receive only cleanup commands and release the real router slot', async () => {
  const runtime = createMeetingMcpRuntime({ actorId: 'actor-test', verifyProof: async ({ proof }) => proof === 'fixture-proof' })
  await runtime.start()
  try {
    const session = await openGrantAttach(runtime, 'workspace-cleanup')
    const call = runtime.handleToolCall('board_overview', { meetingId: session.meetingId })
    await new Promise(resolve => setImmediate(resolve))
    const polled = (await post(runtime, '/v1/meeting/channel', {
      type: 'poll', meetingId: session.meetingId, workspaceId: session.workspaceId,
    }, session.ownerCredential)).body
    assert.equal(polled.type, 'dispatch')
    assert.equal((await post(runtime, '/v1/meeting/control/pause', {
      meetingId: session.meetingId, hostControlCapability: session.hostControlCapability,
    })).body.status, 'paused')
    const cleanup = (await post(runtime, '/v1/meeting/channel', {
      type: 'heartbeat', meetingId: session.meetingId, workspaceId: session.workspaceId,
    }, session.ownerCredential)).body
    assert.equal(cleanup.type, 'heartbeat-ack')
    assert.equal(cleanup.status, 'attached')
    assert.equal(cleanup.permission, 'paused')
    assert.deepEqual(cleanup.commands, [{ type: 'cancel', dispatchId: polled.dispatch.dispatchId, reason: 'authorization-revoked' }])
    const acknowledged = (await post(runtime, '/v1/meeting/channel', {
      type: 'cancel-ack', meetingId: session.meetingId, workspaceId: session.workspaceId,
      dispatchId: polled.dispatch.dispatchId,
    }, session.ownerCredential)).body
    assert.equal(acknowledged.type, 'cancel-acknowledged')
    assert.equal(acknowledged.status, 'discarded')
    assert.equal((await call).isError, true)
  } finally { await runtime.close() }
})
