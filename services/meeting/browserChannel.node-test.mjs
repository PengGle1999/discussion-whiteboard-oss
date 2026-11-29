import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { createBrowserChannelBoundary } from './browserChannel.mjs'

function fixture(overrides = {}) {
  let time = 1_000
  const authenticate = overrides.authenticate ?? (({ credential, meetingId, workspaceId }) =>
    credential === 'owner-secret' && meetingId === 'meeting-a' && workspaceId === 'workspace-a'
      ? { allowed: true, actorId: 'actor-a', grantEpoch: 2, leaseEpoch: 3 }
      : { allowed: false, reason: 'owner-changed' })
  const boundary = createBrowserChannelBoundary({
    port: 43123,
    origin: 'http://localhost:4173',
    now: () => time,
    authenticate,
    authenticateCleanup: overrides.authenticateCleanup ?? (() => ({ allowed: false, reason: 'cleanup-denied' })),
    limits: {
      maxBodyBytes: 8 * 1_024 * 1_024,
      maxStructuredBytes: 256 * 1_024,
      maxImageBytes: 4 * 1_024 * 1_024,
      rateWindowMs: 1_000,
      maxRequestsPerWindow: 2,
      maxPreauthRequestsPerWindow: 10,
      maxRateBuckets: 1,
      ...overrides.limits,
    },
  })
  return { boundary, advance: milliseconds => { time += milliseconds } }
}

function request(envelope, overrides = {}) {
  return {
    remoteAddress: '127.0.0.1',
    host: '127.0.0.1:43123',
    origin: 'http://localhost:4173',
    contentType: 'application/json',
    credential: 'owner-secret',
    body: Buffer.from(JSON.stringify(envelope)),
    ...overrides,
  }
}

describe('browser channel boundary', () => {
  it('requires exact IPv4 loopback host, origin, JSON content type, and header credential', () => {
    const variants = [
      { remoteAddress: '::1' },
      { host: 'localhost:43123' },
      { origin: 'null' },
      { contentType: 'application/json; charset=utf-8' },
      { credential: '' },
    ]
    for (const variant of variants) {
      const context = fixture()
      assert.equal(context.boundary.admit(request({
        type: 'poll', meetingId: 'meeting-a', workspaceId: 'workspace-a',
      }, variant)).allowed, false)
    }
  })

  it('decodes only the exact poll, heartbeat, result, and cancel-ack envelopes', () => {
    for (const envelope of [
      { type: 'poll', meetingId: 'meeting-a', workspaceId: 'workspace-a' },
      { type: 'heartbeat', meetingId: 'meeting-a', workspaceId: 'workspace-a' },
      { type: 'result', meetingId: 'meeting-a', workspaceId: 'workspace-a', dispatchId: 'dispatch-a', outcome: { kind: 'success', text: 'ok' } },
      { type: 'cancel-ack', meetingId: 'meeting-a', workspaceId: 'workspace-a', dispatchId: 'dispatch-a' },
    ]) assert.equal(fixture().boundary.admit(request(envelope)).allowed, true)

    for (const envelope of [
      { type: 'poll', meetingId: 'meeting-a', workspaceId: 'workspace-a', extra: true },
      { type: 'unknown', meetingId: 'meeting-a', workspaceId: 'workspace-a' },
      { type: 'result', meetingId: 'meeting-a', workspaceId: 'workspace-a', dispatchId: 'dispatch-a' },
      { type: 'result', meetingId: 'meeting-a', workspaceId: 'workspace-a', dispatchId: 'dispatch-a', outcome: null },
      { type: 'result', meetingId: 'meeting-a', workspaceId: 'workspace-a', dispatchId: 'dispatch-a', outcome: { kind: 'success', content: 'x' } },
    ]) assert.equal(fixture().boundary.admit(request(envelope)).reason, 'invalid-envelope')

    assert.equal(fixture().boundary.admit(request({}, {
      body: Buffer.from([0x7b, 0x22, 0x78, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]),
    })).reason, 'invalid-json')
  })

  it('enforces total wire and structured JSON limits before accepting a result', () => {
    const context = fixture()
    assert.equal(context.boundary.admit(request({
      type: 'poll', meetingId: 'meeting-a', workspaceId: 'workspace-a',
    }, { body: Buffer.alloc(8 * 1_024 * 1_024 + 1) })).reason, 'body-limit')

    const structuredContent = { text: 'x'.repeat(256 * 1_024) }
    assert.equal(fixture().boundary.admit(request({
      type: 'result', meetingId: 'meeting-a', workspaceId: 'workspace-a',
      dispatchId: 'dispatch-a', outcome: { kind: 'success', structuredContent },
    })).reason, 'structured-limit')

    assert.equal(fixture().boundary.admit(request({
      type: 'result', meetingId: 'meeting-a', workspaceId: 'workspace-a', dispatchId: 'dispatch-a',
      outcome: { kind: 'success', text: 'x'.repeat(256 * 1_024) },
    })).reason, 'structured-limit')
    assert.equal(fixture().boundary.admit(request({
      type: 'result', meetingId: 'meeting-a', workspaceId: 'workspace-a', dispatchId: 'dispatch-a',
      outcome: { kind: 'success', image: { mimeType: 'image/jpeg', base64: 'eA==' } },
    })).reason, 'invalid-envelope')

    const exactTextLength = 256 * 1_024 - Buffer.byteLength(JSON.stringify({ kind: 'success', text: '' }))
    const exact = fixture().boundary.admit(request({
      type: 'result', meetingId: 'meeting-a', workspaceId: 'workspace-a', dispatchId: 'dispatch-a',
      outcome: { kind: 'success', text: 'x'.repeat(exactTextLength) },
    }))
    assert.equal(exact.allowed, true)
    assert.equal(exact.structuredBytes, 256 * 1_024)
    assert.equal(fixture().boundary.admit(request({
      type: 'result', meetingId: 'meeting-a', workspaceId: 'workspace-a', dispatchId: 'dispatch-a',
      outcome: { kind: 'success', text: 'x'.repeat(exactTextLength + 1) },
    })).reason, 'structured-limit')
    const oversizedPngBytes = Buffer.alloc(4 * 1_024 * 1_024 + 1)
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(oversizedPngBytes)
    oversizedPngBytes.writeUInt32BE(13, 8)
    oversizedPngBytes.write('IHDR', 12, 'ascii')
    oversizedPngBytes.writeUInt32BE(2_000, 16)
    oversizedPngBytes.writeUInt32BE(2_000, 20)
    const oversizedPng = oversizedPngBytes.toString('base64')
    assert.equal(fixture().boundary.admit(request({
      type: 'result', meetingId: 'meeting-a', workspaceId: 'workspace-a', dispatchId: 'dispatch-a',
      outcome: { kind: 'success', image: { mimeType: 'image/png', base64: oversizedPng } },
    })).reason, 'image-limit')
    assert.equal(fixture().boundary.admit(request({
      type: 'result', meetingId: 'meeting-a', workspaceId: 'workspace-a', dispatchId: 'dispatch-a',
      outcome: { kind: 'success', image: { mimeType: 'image/png', base64: 'eA==' } },
    })).reason, 'invalid-envelope')
    const invalidDimensions = Buffer.alloc(33)
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(invalidDimensions)
    invalidDimensions.writeUInt32BE(13, 8)
    invalidDimensions.write('IHDR', 12, 'ascii')
    invalidDimensions.writeUInt32BE(2_049, 16)
    invalidDimensions.writeUInt32BE(1, 20)
    assert.equal(fixture().boundary.admit(request({
      type: 'result', meetingId: 'meeting-a', workspaceId: 'workspace-a', dispatchId: 'dispatch-a',
      outcome: { kind: 'success', image: { mimeType: 'image/png', base64: invalidDimensions.toString('base64') } },
    })).reason, 'invalid-envelope')
  })

  it('allows only result cleanup for an invalidated owner and preserves its restricted auth marker', () => {
    const context = fixture({
      authenticate: () => ({ allowed: false, reason: 'paused' }),
      authenticateCleanup: ({ credential, dispatchId }) => credential === 'owner-secret' && dispatchId === 'dispatch-a'
        ? { allowed: true, actorId: 'cleanup-only', grantEpoch: 2, leaseEpoch: 3 }
        : { allowed: false, reason: 'cleanup-denied' },
    })
    const result = context.boundary.admit(request({
      type: 'result', meetingId: 'meeting-a', workspaceId: 'workspace-a', dispatchId: 'dispatch-a',
      outcome: { kind: 'success', text: 'late' },
    }))
    assert.equal(result.allowed, true)
    assert.equal(result.auth.cleanupOnly, true)
    assert.equal(context.boundary.admit(request({
      type: 'poll', meetingId: 'meeting-a', workspaceId: 'workspace-a',
    })).reason, 'paused')
  })

  it('authenticates before allocating a bounded rate bucket', () => {
    let authenticationCalls = 0
    const context = fixture({ authenticate: input => {
      authenticationCalls += 1
      return input.credential === 'owner-secret'
        ? { allowed: true, actorId: 'actor-a', grantEpoch: 2, leaseEpoch: 3 }
        : { allowed: false, reason: 'owner-changed' }
    } })
    const envelope = { type: 'poll', meetingId: 'meeting-a', workspaceId: 'workspace-a' }
    assert.equal(context.boundary.admit(request(envelope, { credential: 'forged-a' })).reason, 'owner-changed')
    assert.equal(context.boundary.admit(request(envelope, { credential: 'forged-b' })).reason, 'owner-changed')
    assert.equal(context.boundary.admit(request(envelope)).allowed, true)
    assert.equal(context.boundary.admit(request(envelope)).allowed, true)
    assert.equal(context.boundary.admit(request(envelope)).reason, 'rate-limit')
    assert.equal(authenticationCalls, 5)
  })

  it('rate-limits unauthenticated requests with one bounded preauth bucket before JSON decode', () => {
    let authenticationCalls = 0
    const context = fixture({
      limits: { maxPreauthRequestsPerWindow: 2 },
      authenticate: () => { authenticationCalls += 1; return { allowed: false, reason: 'owner-changed' } },
    })
    const invalid = request({}, { credential: 'forged', body: Buffer.from('{') })
    assert.equal(context.boundary.admit(invalid).reason, 'invalid-json')
    assert.equal(context.boundary.admit(invalid).reason, 'invalid-json')
    assert.equal(context.boundary.admit(invalid).reason, 'preauth-rate-limit')
    assert.equal(authenticationCalls, 0)
  })

  it('bounds authenticated meeting buckets and expires them by a monotonic window', () => {
    const context = fixture({ authenticate: () => ({ allowed: true, actorId: 'actor-a', grantEpoch: 2, leaseEpoch: 3 }) })
    assert.equal(context.boundary.admit(request({
      type: 'poll', meetingId: 'meeting-a', workspaceId: 'workspace-a',
    })).allowed, true)
    assert.equal(context.boundary.admit(request({
      type: 'poll', meetingId: 'meeting-b', workspaceId: 'workspace-b',
    })).reason, 'rate-bucket-capacity')
    context.advance(1_000)
    assert.equal(context.boundary.admit(request({
      type: 'poll', meetingId: 'meeting-b', workspaceId: 'workspace-b',
    })).allowed, true)
  })
})
