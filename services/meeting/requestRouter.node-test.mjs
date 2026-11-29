import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { createRequestRouter } from './requestRouter.mjs'
import { createSessionRegistry } from './sessionRegistry.mjs'

function fixture(overrides = {}) {
  let time = 1_000
  let dispatchSequence = 0
  const commits = []
  const registry = {
    inspectOwner: () => ({ allowed: true, actorId: 'actor-a', grantEpoch: 2, leaseEpoch: 3, expiresAt: time + 60_000 }),
    inspectRoute: () => ({ allowed: true, actorId: 'actor-a', grantEpoch: 2, leaseEpoch: 3, expiresAt: time + 60_000 }),
    inspectDelivery: () => ({ allowed: true }),
    beginDelivery: ({ requestId }) => ({ allowed: true, ticket: Object.freeze({ requestId }) }),
    commitDelivery: ticket => { commits.push(ticket); return { allowed: true } },
    ...overrides.registry,
  }
  const parsed = []
  const router = createRequestRouter({
    registry,
    meetingId: 'meeting-a',
    workspaceId: 'workspace-a',
    parseToolInput: (tool, input) => {
      parsed.push([tool, input])
      if (tool === 'unknown') throw new Error('invalid-request')
      return Object.freeze({ ...input })
    },
    now: () => time,
    createDispatchId: () => `dispatch-${++dispatchSequence}`,
    limits: {
      maxActive: 2, maxRender: 1, maxQueued: 4,
      queueTimeoutMs: 30_000, readTimeoutMs: 10_000, longTimeoutMs: 30_000,
      maxTombstones: 2, tombstoneTtlMs: 60_000,
      maxWireBytes: 8 * 1_024 * 1_024, maxStructuredBytes: 256 * 1_024,
    },
  })
  return {
    router, registry, parsed, commits,
    now: () => time,
    advance: milliseconds => { time += milliseconds },
  }
}

const owner = Object.freeze({ ownerToken: 'owner-token' })

describe('meeting request router', () => {
  it('keeps a modification alive past read timeout while independent work uses the second slot', () => {
    const context=fixture()
    assert.equal(context.router.enqueue({requestId:'wrong-modify',toolName:'board_modify',input:{meetingId:'other'}}).reason,'wrong-meeting')
    context.router.enqueue({requestId:'modify',toolName:'board_modify',input:{meetingId:'meeting-a'}})
    const pending=context.router.claimNext(owner)
    assert.equal(pending.deadline,context.now()+30_000)
    context.advance(11_000);context.router.sweep()
    assert.equal(context.router.status({requestId:'modify'}).state,'running')
    context.router.enqueue({requestId:'independent',toolName:'board_modify',input:{meetingId:'meeting-a'}})
    assert.equal(context.router.claimNext(owner).requestId,'independent')
  })
  it('requires the canonical parser and enforces bound workspace and meeting context', () => {
    assert.throws(() => createRequestRouter({}), /dependency-invalid/)
    const context = fixture()
    assert.equal(context.router.enqueue({
      requestId: 'open-a', toolName: 'meeting_open', input: { workspaceId: 'workspace-b' },
    }).reason, 'wrong-workspace')
    assert.equal(context.router.enqueue({
      requestId: 'status-a', toolName: 'meeting_status', input: { meetingId: 'meeting-b' },
    }).reason, 'wrong-meeting')
    assert.equal(context.router.enqueue({
      requestId: 'unknown-a', toolName: 'unknown', input: {},
    }).reason, 'invalid-request')
    assert.equal(context.router.enqueue({
      requestId: 'open-local', toolName: 'meeting_open', input: { workspaceId: 'workspace-a' },
    }).reason, 'broker-control-tool')
    assert.equal(context.router.enqueue({
      requestId: 'status-local', toolName: 'meeting_status', input: { meetingId: 'meeting-a' },
    }).reason, 'broker-control-tool')
    const disconnected = fixture({ registry: {
      inspectRoute: () => ({ allowed: false, reason: 'disconnected' }),
    } })
    assert.equal(disconnected.router.enqueue({
      requestId: 'read-disconnected', toolName: 'board_read_objects', input: { snapshotId: 'snap-a' },
    }).reason, 'disconnected')
    assert.deepEqual(context.parsed.map(([tool]) => tool), [
      'meeting_open', 'meeting_status', 'unknown', 'meeting_open', 'meeting_status',
    ])
  })

  it('starts execution deadlines at claim while queue deadlines start at enqueue', () => {
    const context = fixture()
    context.router.enqueue({ requestId: 'read-a', toolName: 'board_overview', input: { meetingId: 'meeting-a' } })
    context.advance(4_000)
    const claimed = context.router.claimNext(owner)
    assert.equal(claimed.status, 'dispatch')
    assert.equal(claimed.deadline, context.now() + 10_000)

    context.router.enqueue({ requestId: 'queued-expiry', toolName: 'board_read_objects', input: { snapshotId: 'snap-a', elementIds: ['a'] } })
    context.advance(30_000)
    context.router.sweep()
    assert.equal(context.router.status({ requestId: 'queued-expiry' }).state, 'queue-timeout')

    const nearExpiry = fixture({ registry: {
      inspectOwner: () => ({
        allowed: true, actorId: 'actor-a', grantEpoch: 2, leaseEpoch: 3,
        expiresAt: 6_000,
      }),
    } })
    nearExpiry.router.enqueue({
      requestId: 'grant-clamped', toolName: 'board_read_objects', input: { snapshotId: 'snap-a' },
    })
    assert.equal(nearExpiry.router.claimNext(owner).deadline, 6_000)
  })

  it('enforces two active reads, one render, and a queue of four', () => {
    const context = fixture()
    for (const [requestId, toolName] of [
      ['render-a', 'board_render_region'], ['render-b', 'board_render_region'],
      ['read-a', 'board_read_objects'], ['read-b', 'board_validate_read'],
    ]) context.router.enqueue({ requestId, toolName, input: { snapshotId: 'snap-a' } })
    assert.equal(context.router.claimNext(owner).requestId, 'render-a')
    assert.equal(context.router.claimNext(owner).requestId, 'read-a')
    assert.equal(context.router.claimNext(owner).reason, 'no-capacity')
    assert.equal(context.router.enqueue({ requestId: 'extra-a', toolName: 'board_locate', input: { snapshotId: 'snap-a' } }).status, 'queued')
    assert.equal(context.router.enqueue({ requestId: 'extra-b', toolName: 'board_release_snapshot', input: { snapshotId: 'snap-a' } }).status, 'queued')
    assert.equal(context.router.enqueue({ requestId: 'extra-c', toolName: 'board_release_snapshot', input: { snapshotId: 'snap-a' } }).reason, 'queue-capacity')
  })

  it('holds cancelled and timed-out slots until the dispatched work actually settles', () => {
    const context = fixture()
    context.router.enqueue({ requestId: 'read-a', toolName: 'board_read_objects', input: { snapshotId: 'snap-a' } })
    context.router.enqueue({ requestId: 'read-b', toolName: 'board_read_objects', input: { snapshotId: 'snap-a' } })
    context.router.enqueue({ requestId: 'read-c', toolName: 'board_read_objects', input: { snapshotId: 'snap-a' } })
    const first = context.router.claimNext(owner)
    const second = context.router.claimNext(owner)
    assert.equal(context.router.ackCancelled({ ...owner, dispatchId: second.dispatchId }).reason, 'not-cancelling')
    context.router.cancel({ requestId: 'read-a' })
    context.advance(10_000)
    context.router.sweep()
    assert.equal(context.router.status({ requestId: 'read-a' }).state, 'cancelling')
    assert.equal(context.router.status({ requestId: 'read-b' }).state, 'timed-out-pending')
    assert.equal(context.router.claimNext(owner).reason, 'no-capacity')

    assert.equal(context.router.ackCancelled({ ...owner, dispatchId: first.dispatchId }).status, 'discarded')
    assert.equal(context.router.claimNext(owner).requestId, 'read-c')
    assert.equal(context.router.settle({
      ...owner, dispatchId: second.dispatchId, outcome: { ok: true }, wireBytes: 20, structuredBytes: 10,
    }).reason, 'execution-timeout')
  })

  it('binds settlement to opaque dispatch identity and protects newer same-id work', () => {
    const context = fixture()
    context.router.enqueue({ requestId: 'same', toolName: 'board_read_asset', input: { snapshotId: 'snap-a' } })
    const oldDispatch = context.router.claimNext(owner)
    const delivered = context.router.settle({
      ...owner, dispatchId: oldDispatch.dispatchId,
      outcome: { structuredContent: { page: 1 } }, wireBytes: 100, structuredBytes: 20,
    })
    assert.equal(delivered.status, 'deliver')
    assert.equal(context.router.enqueue({
      requestId: 'same', toolName: 'board_read_asset', input: { snapshotId: 'snap-b' },
    }).reason, 'duplicate-completed')
    context.advance(60_000)
    assert.equal(context.router.enqueue({
      requestId: 'same', toolName: 'board_read_asset', input: { snapshotId: 'snap-b' },
    }).status, 'queued')
    const replacement = context.router.claimNext(owner)
    assert.equal(context.router.settle({
      ...owner, dispatchId: oldDispatch.dispatchId,
      outcome: { ok: 'late' }, wireBytes: 10, structuredBytes: 10,
    }).reason, 'unknown-dispatch')
    assert.equal(context.router.status({ requestId: 'same' }).dispatchId, replacement.dispatchId)
  })

  it('rejects unauthenticated owners and over-limit results before delivery', () => {
    const context = fixture({ registry: { inspectOwner: () => ({ allowed: false, reason: 'owner-changed' }) } })
    context.router.enqueue({ requestId: 'read-a', toolName: 'board_read_objects', input: { snapshotId: 'snap-a' } })
    assert.equal(context.router.claimNext(owner).reason, 'owner-changed')

    const allowed = fixture()
    allowed.router.enqueue({ requestId: 'read-a', toolName: 'board_read_objects', input: { snapshotId: 'snap-a' } })
    const dispatch = allowed.router.claimNext(owner)
    assert.equal(allowed.router.settle({
      ...owner, dispatchId: dispatch.dispatchId, outcome: {},
      wireBytes: 8 * 1_024 * 1_024 + 1, structuredBytes: 0,
    }).reason, 'wire-limit')
  })

  it('binds result credentials to the dispatched epochs and reconciles revoked work without waiting', () => {
    let ownerState = { allowed: true, actorId: 'actor-a', grantEpoch: 2, leaseEpoch: 3, expiresAt: 61_000 }
    let delivery = { allowed: true }
    const context = fixture({ registry: {
      inspectOwner: () => ownerState,
      inspectDelivery: () => delivery,
    } })
    context.router.enqueue({ requestId: 'read-a', toolName: 'board_read_objects', input: { snapshotId: 'snap-a' } })
    const dispatch = context.router.claimNext({ ownerToken: 'owner-a' })
    ownerState = { allowed: true, actorId: 'actor-a', grantEpoch: 2, leaseEpoch: 4, expiresAt: 61_000 }
    assert.equal(context.router.settle({
      ownerToken: 'owner-b', dispatchId: dispatch.dispatchId,
      outcome: { ok: true }, wireBytes: 10, structuredBytes: 10,
    }).reason, 'owner-changed')
    assert.equal(context.router.status({ requestId: 'read-a' }).state, 'running')
    delivery = { allowed: false, reason: 'revoked' }
    ownerState = { allowed: false, reason: 'revoked' }
    assert.equal(context.router.reconcileAuthorization().marked, 1)
    assert.equal(context.router.status({ requestId: 'read-a' }).state, 'authorization-revoked')
    assert.equal(context.router.inspectCleanup({ ownerToken: 'wrong', dispatchId: dispatch.dispatchId }).reason, 'cleanup-denied')
    assert.equal(context.router.inspectCleanup({ ownerToken: 'owner-a', dispatchId: dispatch.dispatchId }).allowed, true)
    assert.equal(context.router.settle({
      ownerToken: 'owner-a', dispatchId: dispatch.dispatchId,
      outcome: { kind: 'success', text: 'late' }, wireBytes: 10, structuredBytes: 0,
    }).reason, 'revoked')
    assert.equal(context.router.status({ requestId: 'read-a' }).state, 'revoked')
  })

  it('keeps revoked work in its slot until the original dispatch sends a cleanup acknowledgement', () => {
    let ownerState = { allowed: true, actorId: 'actor-a', grantEpoch: 2, leaseEpoch: 3, expiresAt: 61_000 }
    let grantState = { allowed: true, actorId: 'actor-a', grantEpoch: 2, leaseEpoch: 3, expiresAt: 61_000 }
    let delivery = { allowed: true }
    const context = fixture({ registry: {
      inspectOwner: () => ownerState,
      inspectRoute: () => grantState,
      inspectDelivery: () => delivery,
    } })
    for (const requestId of ['read-a', 'read-b']) {
      context.router.enqueue({ requestId, toolName: 'board_read_objects', input: { snapshotId: 'snap-a' } })
    }
    const first = context.router.claimNext({ ownerToken: 'owner-a' })
    context.router.claimNext({ ownerToken: 'owner-a' })
    delivery = { allowed: false, reason: 'paused' }
    ownerState = { allowed: false, reason: 'paused' }
    grantState = { allowed: false, reason: 'paused', grantEpoch: 3 }
    assert.equal(context.router.reconcileAuthorization().marked, 2)

    ownerState = { allowed: true, actorId: 'actor-a', grantEpoch: 4, leaseEpoch: 3, expiresAt: 61_000 }
    grantState = { allowed: true, actorId: 'actor-a', grantEpoch: 4, leaseEpoch: 3, expiresAt: 61_000 }
    delivery = { allowed: true }
    assert.equal(context.router.enqueue({
      requestId: 'read-c', toolName: 'board_read_objects', input: { snapshotId: 'snap-a' },
    }).status, 'queued')
    assert.equal(context.router.claimNext({ ownerToken: 'owner-a' }).reason, 'no-capacity')
    assert.equal(context.router.ackCancelled({ ownerToken: 'owner-a', dispatchId: first.dispatchId }).reason, 'paused')
    assert.equal(context.router.claimNext({ ownerToken: 'owner-a' }).requestId, 'read-c')
  })

  it('invalidates queued work across pause-resume and owner epoch changes', () => {
    let ownerState = {
      allowed: true, actorId: 'actor-a', grantEpoch: 2, leaseEpoch: 3, expiresAt: 61_000,
    }
    let grantState = { allowed: true, actorId: 'actor-a', grantEpoch: 2, leaseEpoch: 3, expiresAt: 61_000 }
    const context = fixture({ registry: {
      inspectOwner: () => ownerState,
      inspectRoute: () => grantState,
    } })
    context.router.enqueue({
      requestId: 'before-pause', toolName: 'board_read_objects', input: { snapshotId: 'snap-a' },
    })
    grantState = { allowed: false, reason: 'paused', grantEpoch: 3 }
    assert.equal(context.router.reconcileAuthorization().queuedInvalidated, 1)
    grantState = { allowed: true, actorId: 'actor-a', grantEpoch: 4, leaseEpoch: 3, expiresAt: 61_000 }
    ownerState = { allowed: true, actorId: 'actor-a', grantEpoch: 4, leaseEpoch: 3, expiresAt: 61_000 }
    assert.equal(context.router.claimNext({ ownerToken: 'owner-a' }).reason, 'empty-queue')

    context.router.enqueue({
      requestId: 'before-switch', toolName: 'board_read_objects', input: { snapshotId: 'snap-a' },
    })
    ownerState = { allowed: true, actorId: 'actor-a', grantEpoch: 5, leaseEpoch: 4, expiresAt: 61_000 }
    assert.equal(context.router.claimNext({ ownerToken: 'owner-b' }).reason, 'empty-queue')
    assert.equal(context.router.status({ requestId: 'before-switch' }).state, 'authorization-changed')
  })

  it('rejects a 129-character request id before it can head-block a real registry queue', async () => {
    let time = 1_000
    let randomValue = 0
    const registry = createSessionRegistry({
      actorId: 'actor-a', maxMeetings: 1, now: () => time,
      randomBytes: size => Buffer.alloc(size, ++randomValue),
      verifyProof: async () => true,
      maxGrantTtlMs: 28_800_000, heartbeatIntervalMs: 5_000,
      disconnectAfterMs: 15_000, reconnectWindowMs: 60_000,
      challengeTtlMs: 60_000, challengeAttempts: 5, resumeTtlMs: 60_000,
      maxStandbysPerMeeting: 2, maxInflightPerMeeting: 2, maxIdGenerationAttempts: 4,
    })
    const grant = registry.createGrant({ workspaceId: 'workspace-a', expiresAt: time + 60_000 })
    const pairing = registry.issuePairingChallenge({ meetingId: grant.meetingId })
    const activeOwner = await registry.attachOwner({
      meetingId: grant.meetingId, pageInstanceId: 'page-a', generationId: 'generation-a',
      challenge: pairing.challenge, proof: 'verified',
    })
    let dispatchId = 0
    const router = createRequestRouter({
      registry, meetingId: grant.meetingId, workspaceId: 'workspace-a',
      parseToolInput: (_tool, input) => Object.freeze({ ...input }),
      now: () => time, createDispatchId: () => `dispatch-${++dispatchId}`,
      limits: {
        maxActive: 2, maxRender: 1, maxQueued: 4,
        queueTimeoutMs: 30_000, readTimeoutMs: 10_000, longTimeoutMs: 30_000,
        maxTombstones: 4, tombstoneTtlMs: 60_000,
        maxWireBytes: 8 * 1_024 * 1_024, maxStructuredBytes: 256 * 1_024,
      },
    })
    assert.equal(router.enqueue({
      requestId: 'x'.repeat(129), toolName: 'board_read_objects', input: { snapshotId: 'snap-a' },
    }).reason, 'invalid-request')
    assert.equal(router.enqueue({
      requestId: 'valid', toolName: 'board_read_objects', input: { snapshotId: 'snap-a' },
    }).status, 'queued')
    assert.equal(router.claimNext({ ownerToken: activeOwner.ownerToken }).requestId, 'valid')
  })
})
