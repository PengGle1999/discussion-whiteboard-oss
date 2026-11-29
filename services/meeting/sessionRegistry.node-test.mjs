import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { createSessionRegistry } from './sessionRegistry.mjs'

const SECOND = 1_000
const HOUR = 60 * 60 * SECOND

function deterministicRandom() {
  let value = 0
  return size => Buffer.alloc(size, ++value)
}

function fixture({ actorId = 'actor-a', maxMeetings = 2, maxStandbysPerMeeting = 2, verifyProof } = {}) {
  let time = 1_000_000
  let throwClock = false
  const registry = createSessionRegistry({
    actorId, maxMeetings,
    now: () => {
      if (throwClock) throw new Error('clock exploded')
      return time
    },
    randomBytes: deterministicRandom(),
    verifyProof: verifyProof ?? (async ({ proof }) => proof === 'signed-by-browser-profile'),
    maxGrantTtlMs: 8 * HOUR,
    heartbeatIntervalMs: 5 * SECOND,
    disconnectAfterMs: 15 * SECOND,
    reconnectWindowMs: 60 * SECOND,
    challengeTtlMs: 60 * SECOND,
    challengeAttempts: 5,
    resumeTtlMs: 60 * SECOND,
    maxStandbysPerMeeting,
    maxInflightPerMeeting: 2,
    maxIdGenerationAttempts: 4,
  })
  return {
    registry, now: () => time,
    advance: milliseconds => { time += milliseconds },
    setTime: value => { time = value },
    throwClock: () => { throwClock = true },
  }
}

function createGrant(context, workspaceId = 'workspace-a') {
  return context.registry.createGrant({ workspaceId, expiresAt: context.now() + 8 * HOUR })
}

async function attach(context, grant, overrides = {}) {
  const pairing = context.registry.issuePairingChallenge({ meetingId: grant.meetingId })
  return context.registry.attachOwner({
    meetingId: grant.meetingId, pageInstanceId: 'page-a', generationId: 'generation-a',
    challenge: pairing.challenge, proof: 'signed-by-browser-profile', ...overrides,
  })
}

describe('meeting broker session registry', () => {
  it('fails closed without a grant and binds actor identity at trusted initialization', () => {
    const context = fixture()
    assert.deepEqual(context.registry.beginDelivery({
      meetingId: 'unknown', ownerToken: 'forged', workspaceId: 'workspace-a',
      requestId: 'request-a', deadline: context.now() + SECOND,
    }), { allowed: false, reason: 'unknown-meeting' })
    assert.throws(() => context.registry.createGrant({
      workspaceId: 'workspace-a', actorId: 'self-reported-admin',
      expiresAt: context.now() + HOUR,
    }), /unexpected-field/)
    assert.equal(createGrant(context).actorId, 'actor-a')
  })

  it('inspects the bound owner without extending heartbeat or grant lifetime', async () => {
    const context = fixture()
    const grant = createGrant(context)
    const owner = await attach(context, grant)
    context.advance(14 * SECOND)
    assert.deepEqual(context.registry.inspectOwner({
      meetingId: grant.meetingId, workspaceId: 'workspace-a', ownerToken: owner.ownerToken,
    }), {
      allowed: true, actorId: 'actor-a', grantEpoch: owner.grantEpoch, leaseEpoch: owner.leaseEpoch,
      expiresAt: grant.expiresAt,
    })
    assert.deepEqual(context.registry.inspectRoute({
      meetingId: grant.meetingId, workspaceId: 'workspace-a',
    }), {
      allowed: true, actorId: 'actor-a', grantEpoch: owner.grantEpoch,
      leaseEpoch: owner.leaseEpoch, expiresAt: grant.expiresAt,
    })
    context.advance(SECOND)
    assert.deepEqual(context.registry.inspectOwner({
      meetingId: grant.meetingId, workspaceId: 'workspace-a', ownerToken: owner.ownerToken,
    }), { allowed: false, reason: 'disconnected' })
    assert.deepEqual(context.registry.inspectRoute({
      meetingId: grant.meetingId, workspaceId: 'workspace-a',
    }), { allowed: false, reason: 'disconnected' })
  })

  it('rejects cross-workspace and cross-actor credentials', async () => {
    const first = fixture({ actorId: 'actor-a' })
    const grant = createGrant(first)
    const owner = await attach(first, grant)
    assert.deepEqual(first.registry.beginDelivery({
      meetingId: grant.meetingId, ownerToken: owner.ownerToken, workspaceId: 'workspace-b',
      requestId: 'request-a', deadline: first.now() + SECOND,
    }), { allowed: false, reason: 'wrong-workspace' })
    const second = fixture({ actorId: 'actor-b' })
    assert.deepEqual(second.registry.beginDelivery({
      meetingId: grant.meetingId, ownerToken: owner.ownerToken, workspaceId: 'workspace-a',
      requestId: 'request-a', deadline: second.now() + SECOND,
    }), { allowed: false, reason: 'unknown-meeting' })
  })

  it('makes pairing challenges short-lived, single-use, and limited to five attempts', async () => {
    const context = fixture()
    const grant = createGrant(context)
    const pairing = context.registry.issuePairingChallenge({ meetingId: grant.meetingId })
    for (let attempts = 4; attempts >= 0; attempts -= 1) {
      assert.deepEqual(await context.registry.attachOwner({
        meetingId: grant.meetingId, pageInstanceId: 'page-a', generationId: 'generation-a',
        challenge: `${pairing.challenge}-wrong`, proof: 'signed-by-browser-profile',
      }), {
        status: 'denied', reason: attempts === 0 ? 'challenge-exhausted' : 'invalid-challenge',
        attemptsRemaining: attempts,
      })
    }
    assert.equal((await context.registry.attachOwner({
      meetingId: grant.meetingId, pageInstanceId: 'page-a', generationId: 'generation-a',
      challenge: pairing.challenge, proof: 'signed-by-browser-profile',
    })).reason, 'challenge-exhausted')

    const expired = context.registry.issuePairingChallenge({ meetingId: grant.meetingId })
    context.advance(60 * SECOND + 1)
    assert.equal((await context.registry.attachOwner({
      meetingId: grant.meetingId, pageInstanceId: 'page-a', generationId: 'generation-a',
      challenge: expired.challenge, proof: 'signed-by-browser-profile',
    })).reason, 'challenge-expired')

    const usable = context.registry.issuePairingChallenge({ meetingId: grant.meetingId })
    const attached = await context.registry.attachOwner({
      meetingId: grant.meetingId, pageInstanceId: 'page-a', generationId: 'generation-a',
      challenge: usable.challenge, proof: 'signed-by-browser-profile',
    })
    assert.equal(attached.status, 'active')
    assert.equal((await context.registry.attachOwner({
      meetingId: grant.meetingId, pageInstanceId: 'page-b', generationId: 'generation-b',
      challenge: usable.challenge, proof: 'signed-by-browser-profile',
    })).reason, 'challenge-consumed')
  })

  it('requires the injected proof verifier and never trusts a caller boolean', async () => {
    const context = fixture()
    const grant = createGrant(context)
    const pairing = context.registry.issuePairingChallenge({ meetingId: grant.meetingId })
    const result = await context.registry.attachOwner({
      meetingId: grant.meetingId, pageInstanceId: 'page-a', generationId: 'generation-a',
      challenge: pairing.challenge, proof: true, verified: true,
    })
    assert.equal(result.reason, 'proof-rejected')
  })

  it('expires grants and invalidates in-flight delivery on pause and revoke', async () => {
    const context = fixture()
    const grant = createGrant(context)
    const owner = await attach(context, grant)
    const delivery = context.registry.beginDelivery({
      meetingId: grant.meetingId, ownerToken: owner.ownerToken, workspaceId: 'workspace-a',
      requestId: 'request-a', deadline: context.now() + 10 * SECOND,
    })
    assert.equal(context.registry.inspectDelivery(delivery.ticket).allowed, true)
    context.registry.pause({ meetingId: grant.meetingId })
    assert.deepEqual(context.registry.inspectDelivery(delivery.ticket), { allowed: false, reason: 'paused' })
    context.registry.resumeGrant({ meetingId: grant.meetingId })
    assert.deepEqual(context.registry.inspectDelivery(delivery.ticket), { allowed: false, reason: 'stale-epoch' })
    const second = context.registry.beginDelivery({
      meetingId: grant.meetingId, ownerToken: owner.ownerToken, workspaceId: 'workspace-a',
      requestId: 'request-b', deadline: context.now() + 10 * SECOND,
    })
    context.registry.revoke({ meetingId: grant.meetingId })
    assert.deepEqual(context.registry.commitDelivery(second.ticket), { allowed: false, reason: 'revoked' })

    const expiring = fixture()
    const shortGrant = expiring.registry.createGrant({ workspaceId: 'workspace-a', expiresAt: expiring.now() + SECOND })
    const shortOwner = await attach(expiring, shortGrant)
    expiring.advance(SECOND + 1)
    assert.equal(expiring.registry.beginDelivery({
      meetingId: shortGrant.meetingId, ownerToken: shortOwner.ownerToken, workspaceId: 'workspace-a',
      requestId: 'late', deadline: expiring.now() + SECOND,
    }).reason, 'expired')
  })

  it('poisons the registry after a backward or throwing deadline clock', async () => {
    const backward = fixture()
    const grant = createGrant(backward)
    const owner = await attach(backward, grant)
    backward.setTime(backward.now() - 1)
    assert.equal(backward.registry.beginDelivery({
      meetingId: grant.meetingId, ownerToken: owner.ownerToken, workspaceId: 'workspace-a',
      requestId: 'request-a', deadline: 2_000_000,
    }).reason, 'clock-invalid')
    backward.setTime(1_500_000)
    assert.equal(backward.registry.status({ meetingId: grant.meetingId }).reason, 'clock-invalid')

    const throwing = fixture()
    const throwingGrant = createGrant(throwing)
    throwing.throwClock()
    assert.equal(throwing.registry.status({ meetingId: throwingGrant.meetingId }).reason, 'clock-invalid')
  })

  it('rechecks grant, epoch, and challenge identity after asynchronous proof verification', async () => {
    let releasePairing
    const context = fixture({
      verifyProof: ({ purpose }) => purpose === 'pair-owner'
        ? new Promise(resolve => { releasePairing = resolve })
        : true,
    })
    const grant = createGrant(context)
    const pairing = context.registry.issuePairingChallenge({ meetingId: grant.meetingId })
    const pending = context.registry.attachOwner({
      meetingId: grant.meetingId, pageInstanceId: 'page-a', generationId: 'generation-a',
      challenge: pairing.challenge, proof: 'deferred-proof',
    })
    context.registry.pause({ meetingId: grant.meetingId })
    releasePairing(true)
    assert.equal((await pending).reason, 'paused')
    context.registry.resumeGrant({ meetingId: grant.meetingId })
    assert.equal(context.registry.status({ meetingId: grant.meetingId }).status, 'waiting-owner')

    let releaseReplacement
    const replaced = fixture({
      verifyProof: () => new Promise(resolve => { releaseReplacement = resolve }),
    })
    const replacedGrant = createGrant(replaced)
    const first = replaced.registry.issuePairingChallenge({ meetingId: replacedGrant.meetingId })
    const superseded = replaced.registry.attachOwner({
      meetingId: replacedGrant.meetingId, pageInstanceId: 'page-a', generationId: 'generation-a',
      challenge: first.challenge, proof: 'deferred-proof',
    })
    replaced.registry.issuePairingChallenge({ meetingId: replacedGrant.meetingId })
    releaseReplacement(true)
    assert.equal((await superseded).reason, 'challenge-superseded')
  })

  it('rechecks resume state after asynchronous proof verification', async () => {
    let releaseResume
    const context = fixture({
      verifyProof: ({ purpose }) => purpose === 'resume-owner'
        ? new Promise(resolve => { releaseResume = resolve })
        : true,
    })
    const grant = createGrant(context)
    const owner = await attach(context, grant)
    context.advance(15 * SECOND)
    const pending = context.registry.resumeOwner({
      meetingId: grant.meetingId, pageInstanceId: 'page-reload', generationId: 'generation-reload',
      resumeTicket: owner.resumeTicket, proof: 'deferred-proof',
    })
    context.registry.revoke({ meetingId: grant.meetingId })
    releaseResume(true)
    assert.equal((await pending).reason, 'revoked')
  })

  it('treats exact grant, challenge, resume, and delivery deadlines as expired', async () => {
    const grantContext = fixture()
    const exactGrant = grantContext.registry.createGrant({
      workspaceId: 'workspace-a', expiresAt: grantContext.now() + SECOND,
    })
    grantContext.advance(SECOND)
    assert.equal(grantContext.registry.status({ meetingId: exactGrant.meetingId }).status, 'expired')

    const challengeContext = fixture()
    const challengeGrant = createGrant(challengeContext)
    const challenge = challengeContext.registry.issuePairingChallenge({ meetingId: challengeGrant.meetingId })
    challengeContext.advance(60 * SECOND)
    assert.equal((await challengeContext.registry.attachOwner({
      meetingId: challengeGrant.meetingId, pageInstanceId: 'page-a', generationId: 'generation-a',
      challenge: challenge.challenge, proof: 'signed-by-browser-profile',
    })).reason, 'challenge-expired')

    const resumeContext = fixture()
    const resumeGrant = createGrant(resumeContext)
    const resumeOwner = await attach(resumeContext, resumeGrant)
    resumeContext.advance(60 * SECOND)
    assert.equal((await resumeContext.registry.resumeOwner({
      meetingId: resumeGrant.meetingId, pageInstanceId: 'page-reload', generationId: 'generation-reload',
      resumeTicket: resumeOwner.resumeTicket, proof: 'signed-by-browser-profile',
    })).reason, 'resume-expired')

    const deliveryContext = fixture()
    const deliveryGrant = createGrant(deliveryContext)
    const owner = await attach(deliveryContext, deliveryGrant)
    const delivery = deliveryContext.registry.beginDelivery({
      meetingId: deliveryGrant.meetingId, ownerToken: owner.ownerToken, workspaceId: 'workspace-a',
      requestId: 'request-a', deadline: deliveryContext.now() + SECOND,
    })
    deliveryContext.advance(SECOND)
    assert.equal(deliveryContext.registry.inspectDelivery(delivery.ticket).reason, 'deadline-expired')
  })

  it('keeps a live owner, puts a clone in standby, and switches only explicitly', async () => {
    const context = fixture()
    const grant = createGrant(context)
    const owner = await attach(context, grant)
    const inFlight = context.registry.beginDelivery({
      meetingId: grant.meetingId, ownerToken: owner.ownerToken, workspaceId: 'workspace-a',
      requestId: 'request-a', deadline: context.now() + 10 * SECOND,
    })
    const clone = await context.registry.resumeOwner({
      meetingId: grant.meetingId, pageInstanceId: 'page-clone', generationId: 'generation-clone',
      resumeTicket: owner.resumeTicket, proof: 'signed-by-browser-profile',
    })
    assert.equal(clone.status, 'standby')
    assert.equal(context.registry.heartbeat({ meetingId: grant.meetingId, ownerToken: owner.ownerToken }).status, 'active')
    const switched = context.registry.activateStandby({ meetingId: grant.meetingId, standbyId: clone.standbyId })
    assert.equal(switched.status, 'active')
    assert.equal(context.registry.heartbeat({ meetingId: grant.meetingId, ownerToken: owner.ownerToken }).reason, 'owner-changed')
    assert.equal(context.registry.inspectDelivery(inFlight.ticket).reason, 'owner-changed')
    assert.equal((await context.registry.resumeOwner({
      meetingId: grant.meetingId, pageInstanceId: 'replay', generationId: 'replay',
      resumeTicket: owner.resumeTicket, proof: 'signed-by-browser-profile',
    })).reason, 'resume-consumed')
  })

  it('reconnects after owner loss, rotates one-time ticket, and invalidates old credentials', async () => {
    const context = fixture()
    const grant = createGrant(context)
    const owner = await attach(context, grant)
    context.advance(15 * SECOND + 1)
    const resumed = await context.registry.resumeOwner({
      meetingId: grant.meetingId, pageInstanceId: 'page-reloaded', generationId: 'generation-reloaded',
      resumeTicket: owner.resumeTicket, proof: 'signed-by-browser-profile',
    })
    assert.equal(resumed.status, 'active')
    assert.notEqual(resumed.resumeTicket, owner.resumeTicket)
    assert.equal(context.registry.heartbeat({ meetingId: grant.meetingId, ownerToken: owner.ownerToken }).reason, 'owner-changed')
    assert.equal((await context.registry.resumeOwner({
      meetingId: grant.meetingId, pageInstanceId: 'page-replay', generationId: 'generation-replay',
      resumeTicket: owner.resumeTicket, proof: 'signed-by-browser-profile',
    })).reason, 'resume-consumed')
  })

  it('reattaches the same profiled page immediately and rotates every owner credential', async () => {
    const context = fixture()
    const grant = context.registry.createGrant({
      workspaceId: 'workspace-a', profileId: 'profile-a', expiresAt: context.now() + HOUR,
    })
    const owner = await attach(context, grant, { profileId: 'profile-a' })
    const reattached = await context.registry.reattachOwner({
      meetingId: grant.meetingId, pageInstanceId: 'page-a', generationId: 'generation-a',
      leaseEpoch: owner.leaseEpoch, ownerToken: owner.ownerToken,
      profileId: 'profile-a', proof: 'signed-by-browser-profile',
    })
    assert.equal(reattached.status, 'active')
    assert.equal(reattached.permission, 'active')
    assert.notEqual(reattached.ownerToken, owner.ownerToken)
    assert.notEqual(reattached.resumeTicket, owner.resumeTicket)
    assert.equal(reattached.grantEpoch, owner.grantEpoch + 1)
    assert.equal(context.registry.heartbeat({
      meetingId: grant.meetingId, ownerToken: owner.ownerToken,
    }).reason, 'owner-changed')
  })

  it('rechecks owner epochs after delayed reattach proof verification', async () => {
    let releaseReattach
    const context = fixture({
      verifyProof: ({ purpose }) => purpose === 'reattach-owner'
        ? new Promise(resolve => { releaseReattach = resolve })
        : true,
    })
    const grant = context.registry.createGrant({
      workspaceId: 'workspace-a', profileId: 'profile-a', expiresAt: context.now() + HOUR,
    })
    const owner = await attach(context, grant, { profileId: 'profile-a', proof: true })
    const pending = context.registry.reattachOwner({
      meetingId: grant.meetingId, pageInstanceId: 'page-a', generationId: 'generation-a',
      leaseEpoch: owner.leaseEpoch, ownerToken: owner.ownerToken,
      profileId: 'profile-a', proof: true,
    })
    context.registry.pause({ meetingId: grant.meetingId })
    releaseReattach(true)
    assert.equal((await pending).reason, 'owner-changed')
  })

  it('leaves the original owner untouched when delayed reattach commit is aborted', async () => {
    let releaseReattach
    let commitAllowed = true
    const context = fixture({ verifyProof: ({ purpose }) => purpose === 'reattach-owner'
      ? new Promise(resolve => { releaseReattach = resolve }) : true })
    const grant = context.registry.createGrant({
      workspaceId: 'workspace-a', profileId: 'profile-a', expiresAt: context.now() + HOUR,
    })
    const owner = await attach(context, grant, { profileId: 'profile-a', proof: true })
    const pending = context.registry.reattachOwner({
      meetingId: grant.meetingId, pageInstanceId: 'page-a', generationId: 'generation-a',
      leaseEpoch: owner.leaseEpoch, ownerToken: owner.ownerToken,
      profileId: 'profile-a', proof: true, commitGuard: () => commitAllowed,
    })
    commitAllowed = false
    releaseReattach(true)
    assert.equal((await pending).reason, 'commit-aborted')
    assert.equal(context.registry.heartbeat({
      meetingId: grant.meetingId, ownerToken: owner.ownerToken,
    }).status, 'active')
  })

  it('reattaches a paused profile without restoring read permission until explicit resume', async () => {
    const context = fixture()
    const grant = context.registry.createGrant({
      workspaceId: 'workspace-a', profileId: 'profile-a', expiresAt: context.now() + HOUR,
    })
    const owner = await attach(context, grant, { profileId: 'profile-a' })
    context.registry.pause({ meetingId: grant.meetingId })
    const pausedOwner = await context.registry.reattachOwner({
      meetingId: grant.meetingId, pageInstanceId: 'page-a', generationId: 'generation-a',
      leaseEpoch: owner.leaseEpoch, ownerToken: owner.ownerToken,
      profileId: 'profile-a', proof: 'signed-by-browser-profile',
    })
    assert.equal(pausedOwner.status, 'attached')
    assert.equal(pausedOwner.permission, 'paused')
    assert.equal(context.registry.inspectOwner({
      meetingId: grant.meetingId, workspaceId: 'workspace-a', ownerToken: pausedOwner.ownerToken,
    }).reason, 'paused')
    context.advance(14 * SECOND)
    assert.deepEqual(context.registry.heartbeat({
      meetingId: grant.meetingId, ownerToken: pausedOwner.ownerToken,
    }), { status: 'attached', permission: 'paused', leaseEpoch: pausedOwner.leaseEpoch,
      nextHeartbeatInMs: 5 * SECOND })
    assert.equal(context.registry.resumeGrant({ meetingId: grant.meetingId }).status, 'active')
    assert.equal(context.registry.inspectOwner({
      meetingId: grant.meetingId, workspaceId: 'workspace-a', ownerToken: pausedOwner.ownerToken,
    }).allowed, true)
  })

  it('requires a single-use profile-bound standby activation ticket', async () => {
    const context = fixture()
    const grant = context.registry.createGrant({
      workspaceId: 'workspace-a', profileId: 'profile-a', expiresAt: context.now() + HOUR,
    })
    const owner = await attach(context, grant, { profileId: 'profile-a' })
    const clone = await context.registry.resumeOwner({
      meetingId: grant.meetingId, pageInstanceId: 'page-clone', generationId: 'generation-clone',
      resumeTicket: owner.resumeTicket, profileId: 'profile-a', proof: 'signed-by-browser-profile',
    })
    assert.equal(clone.status, 'standby')
    assert.equal(typeof clone.standbyActivationTicket, 'string')
    assert.equal(context.registry.activateStandby({
      meetingId: grant.meetingId, standbyId: clone.standbyId,
      standbyActivationTicket: 'wrong', profileId: 'profile-a',
    }).reason, 'standby-ticket-invalid')
    const activated = context.registry.activateStandby({
      meetingId: grant.meetingId, standbyId: clone.standbyId,
      standbyActivationTicket: clone.standbyActivationTicket, profileId: 'profile-a',
    })
    assert.equal(activated.status, 'active')
    assert.equal(context.registry.activateStandby({
      meetingId: grant.meetingId, standbyId: clone.standbyId,
      standbyActivationTicket: clone.standbyActivationTicket, profileId: 'profile-a',
    }).reason, 'standby-invalid')
  })

  it('reopens only a matching live grant profile after the old owner disconnects', async () => {
    const context = fixture()
    const grant = context.registry.createGrant({
      workspaceId: 'workspace-a', profileId: 'profile-a', expiresAt: context.now() + HOUR,
    })
    await attach(context, grant, { profileId: 'profile-a' })
    context.advance(15 * SECOND)
    assert.equal((await context.registry.reopenOwner({
      meetingId: grant.meetingId, pageInstanceId: 'page-new', generationId: 'generation-new',
      profileId: 'profile-other', proof: 'signed-by-browser-profile',
    })).reason, 'profile-mismatch')
    const reopened = await context.registry.reopenOwner({
      meetingId: grant.meetingId, pageInstanceId: 'page-new', generationId: 'generation-new',
      profileId: 'profile-a', proof: 'signed-by-browser-profile',
    })
    assert.equal(reopened.status, 'active')

    context.registry.revoke({ meetingId: grant.meetingId })
    assert.equal((await context.registry.reopenOwner({
      meetingId: grant.meetingId, pageInstanceId: 'page-late', generationId: 'generation-late',
      profileId: 'profile-a', proof: 'signed-by-browser-profile',
    })).reason, 'revoked')
  })

  it('puts a concurrent verified reopen candidate in explicit standby', async () => {
    const releases = new Map()
    const context = fixture({ verifyProof: ({ purpose, pageInstanceId }) => {
      if (purpose !== 'reopen-owner') return true
      return new Promise(resolve => releases.set(pageInstanceId, resolve))
    } })
    const grant = context.registry.createGrant({
      workspaceId: 'workspace-a', profileId: 'profile-a', expiresAt: context.now() + HOUR,
    })
    await attach(context, grant, { profileId: 'profile-a', proof: true })
    context.advance(15 * SECOND)
    const firstPending = context.registry.reopenOwner({ meetingId: grant.meetingId,
      pageInstanceId: 'page-first', generationId: 'generation-first', profileId: 'profile-a', proof: true })
    const secondPending = context.registry.reopenOwner({ meetingId: grant.meetingId,
      pageInstanceId: 'page-second', generationId: 'generation-second', profileId: 'profile-a', proof: true })
    releases.get('page-first')(true)
    assert.equal((await firstPending).status, 'active')
    releases.get('page-second')(true)
    const second = await secondPending
    assert.equal(second.status, 'standby')
    assert.equal(typeof second.standbyActivationTicket, 'string')
  })

  it('leaves a disconnected owner epoch untouched when delayed reopen commit is aborted', async () => {
    let releaseReopen
    let commitAllowed = true
    const context = fixture({ verifyProof: ({ purpose }) => purpose === 'reopen-owner'
      ? new Promise(resolve => { releaseReopen = resolve }) : true })
    const grant = context.registry.createGrant({
      workspaceId: 'workspace-a', profileId: 'profile-a', expiresAt: context.now() + HOUR,
    })
    const owner = await attach(context, grant, { profileId: 'profile-a', proof: true })
    context.advance(15 * SECOND)
    const pending = context.registry.reopenOwner({ meetingId: grant.meetingId,
      pageInstanceId: 'page-new', generationId: 'generation-new', profileId: 'profile-a', proof: true,
      commitGuard: () => commitAllowed })
    commitAllowed = false
    releaseReopen(true)
    assert.equal((await pending).reason, 'commit-aborted')
    assert.equal(context.registry.status({ meetingId: grant.meetingId }).leaseEpoch, owner.leaseEpoch)
  })

  it('does not let a stale heartbeat revive a disconnected lease and preserves resume across a lost heartbeat response', async () => {
    const stale = fixture()
    const staleGrant = createGrant(stale)
    const staleOwner = await attach(stale, staleGrant)
    stale.advance(15 * SECOND)
    assert.equal(stale.registry.heartbeat({
      meetingId: staleGrant.meetingId, ownerToken: staleOwner.ownerToken,
    }).reason, 'disconnected')

    const healthy = fixture()
    const healthyGrant = createGrant(healthy)
    const healthyOwner = await attach(healthy, healthyGrant)
    for (let count = 0; count < 5; count += 1) {
      healthy.advance(14 * SECOND)
      const heartbeat = healthy.registry.heartbeat({
        meetingId: healthyGrant.meetingId, ownerToken: healthyOwner.ownerToken,
      })
      assert.equal(heartbeat.status, 'active')
      assert.equal(Object.hasOwn(heartbeat, 'resumeTicket'), false)
    }
    healthy.advance(15 * SECOND)
    const resumed = await healthy.registry.resumeOwner({
      meetingId: healthyGrant.meetingId, pageInstanceId: 'page-reloaded', generationId: 'generation-reloaded',
      resumeTicket: healthyOwner.resumeTicket, proof: 'signed-by-browser-profile',
    })
    assert.equal(resumed.status, 'active')
  })

  it('never lets an old ticket delete a newer in-flight record with the same request id', async () => {
    const context = fixture()
    const grant = createGrant(context)
    const owner = await attach(context, grant)
    const oldDelivery = context.registry.beginDelivery({
      meetingId: grant.meetingId, ownerToken: owner.ownerToken, workspaceId: 'workspace-a',
      requestId: 'same-request', deadline: context.now() + 10 * SECOND,
    })
    context.registry.pause({ meetingId: grant.meetingId })
    context.registry.resumeGrant({ meetingId: grant.meetingId })
    const replacement = context.registry.beginDelivery({
      meetingId: grant.meetingId, ownerToken: owner.ownerToken, workspaceId: 'workspace-a',
      requestId: 'same-request', deadline: context.now() + 10 * SECOND,
    })
    assert.equal(replacement.allowed, true)
    assert.equal(context.registry.commitDelivery(oldDelivery.ticket).reason, 'stale-epoch')
    assert.equal(context.registry.beginDelivery({
      meetingId: grant.meetingId, ownerToken: owner.ownerToken, workspaceId: 'workspace-a',
      requestId: 'same-request', deadline: context.now() + 10 * SECOND,
    }).reason, 'duplicate-request')
    assert.equal(context.registry.commitDelivery(replacement.ticket).allowed, true)
  })

  it('requires explicit owner selection when the same resume token races after disconnect', async () => {
    const releases = new Map()
    const context = fixture({
      verifyProof: ({ purpose, pageInstanceId }) => {
        if (purpose !== 'resume-owner') return true
        return new Promise(resolve => { releases.set(pageInstanceId, resolve) })
      },
    })
    const grant = createGrant(context)
    const owner = await attach(context, grant)
    const oldDelivery = context.registry.beginDelivery({
      meetingId: grant.meetingId, ownerToken: owner.ownerToken, workspaceId: 'workspace-a',
      requestId: 'old-request', deadline: context.now() + 30 * SECOND,
    })
    context.advance(15 * SECOND)
    const firstPending = context.registry.resumeOwner({
      meetingId: grant.meetingId, pageInstanceId: 'page-first', generationId: 'generation-first',
      resumeTicket: owner.resumeTicket, proof: 'proof-first',
    })
    const secondPending = context.registry.resumeOwner({
      meetingId: grant.meetingId, pageInstanceId: 'page-second', generationId: 'generation-second',
      resumeTicket: owner.resumeTicket, proof: 'proof-second',
    })
    const thirdPending = context.registry.resumeOwner({
      meetingId: grant.meetingId, pageInstanceId: 'page-third', generationId: 'generation-third',
      resumeTicket: owner.resumeTicket, proof: 'proof-third',
    })
    const thirdVerifierStarted = releases.has('page-third')
    releases.get('page-third')?.(false)
    const third = await thirdPending
    assert.equal(thirdVerifierStarted, false)
    assert.equal(third.reason, 'standby-capacity')
    releases.get('page-first')(true)
    releases.get('page-second')?.(true)
    const [first, second] = await Promise.all([firstPending, secondPending])
    assert.equal(first.status, 'standby')
    assert.equal(second.status, 'standby')
    assert.equal(context.registry.status({ meetingId: grant.meetingId }).status, 'disconnected')

    const selected = context.registry.activateStandby({
      meetingId: grant.meetingId, standbyId: second.standbyId,
    })
    assert.equal(selected.status, 'active')
    assert.equal(context.registry.inspectDelivery(oldDelivery.ticket).reason, 'owner-changed')
    assert.equal(context.registry.activateStandby({
      meetingId: grant.meetingId, standbyId: first.standbyId,
    }).reason, 'standby-invalid')
  })

  it('marks a valid same-token race contested even when pending capacity is one', async () => {
    let releaseFirst
    const context = fixture({
      maxStandbysPerMeeting: 1,
      verifyProof: ({ purpose, pageInstanceId }) => {
        if (purpose !== 'resume-owner') return true
        if (pageInstanceId === 'page-first') return new Promise(resolve => { releaseFirst = resolve })
        throw new Error('second proof must not start after capacity refusal')
      },
    })
    const grant = createGrant(context)
    const owner = await attach(context, grant)
    context.advance(15 * SECOND)
    const firstPending = context.registry.resumeOwner({
      meetingId: grant.meetingId, pageInstanceId: 'page-first', generationId: 'generation-first',
      resumeTicket: owner.resumeTicket, proof: 'proof-first',
    })
    const second = await context.registry.resumeOwner({
      meetingId: grant.meetingId, pageInstanceId: 'page-second', generationId: 'generation-second',
      resumeTicket: owner.resumeTicket, proof: 'proof-second',
    })
    assert.equal(second.reason, 'standby-capacity')
    releaseFirst(true)
    const first = await firstPending
    assert.equal(first.status, 'standby')
    assert.equal(context.registry.status({ meetingId: grant.meetingId }).status, 'disconnected')
    assert.equal(context.registry.activateStandby({
      meetingId: grant.meetingId, standbyId: first.standbyId,
    }).status, 'active')
  })

  it('bounds standby and in-flight state, and clears stale request capacity on epoch change', async () => {
    const context = fixture()
    const grant = createGrant(context)
    const owner = await attach(context, grant)
    const firstStandby = await context.registry.resumeOwner({
      meetingId: grant.meetingId, pageInstanceId: 'clone-a', generationId: 'clone-a',
      resumeTicket: owner.resumeTicket, proof: 'signed-by-browser-profile',
    })
    assert.equal(firstStandby.status, 'standby')
    const secondStandby = await context.registry.resumeOwner({
      meetingId: grant.meetingId, pageInstanceId: 'clone-b', generationId: 'clone-b',
      resumeTicket: owner.resumeTicket, proof: 'signed-by-browser-profile',
    })
    assert.equal(secondStandby.status, 'standby')
    assert.equal((await context.registry.resumeOwner({
      meetingId: grant.meetingId, pageInstanceId: 'clone-c', generationId: 'clone-c',
      resumeTicket: owner.resumeTicket, proof: 'signed-by-browser-profile',
    })).reason, 'standby-capacity')

    const first = context.registry.beginDelivery({
      meetingId: grant.meetingId, ownerToken: owner.ownerToken, workspaceId: 'workspace-a',
      requestId: 'request-a', deadline: context.now() + SECOND,
    })
    const second = context.registry.beginDelivery({
      meetingId: grant.meetingId, ownerToken: owner.ownerToken, workspaceId: 'workspace-a',
      requestId: 'request-b', deadline: context.now() + SECOND,
    })
    assert.equal(first.allowed, true)
    assert.equal(second.allowed, true)
    assert.equal(context.registry.beginDelivery({
      meetingId: grant.meetingId, ownerToken: owner.ownerToken, workspaceId: 'workspace-a',
      requestId: 'request-c', deadline: context.now() + SECOND,
    }).reason, 'inflight-capacity')
    context.registry.pause({ meetingId: grant.meetingId })
    context.registry.resumeGrant({ meetingId: grant.meetingId })
    assert.equal(context.registry.beginDelivery({
      meetingId: grant.meetingId, ownerToken: owner.ownerToken, workspaceId: 'workspace-a',
      requestId: 'request-a', deadline: context.now() + SECOND,
    }).allowed, true)
  })

  it('fails closed after bounded meeting-id collisions', () => {
    let time = 1_000_000
    const registry = createSessionRegistry({
      actorId: 'actor-a', maxMeetings: 2, now: () => time,
      randomBytes: size => Buffer.alloc(size, 7), verifyProof: async () => true,
      maxGrantTtlMs: 8 * HOUR, heartbeatIntervalMs: 5 * SECOND,
      disconnectAfterMs: 15 * SECOND, reconnectWindowMs: 60 * SECOND,
      challengeTtlMs: 60 * SECOND, challengeAttempts: 5, resumeTtlMs: 60 * SECOND,
      maxStandbysPerMeeting: 2, maxInflightPerMeeting: 2, maxIdGenerationAttempts: 2,
    })
    registry.createGrant({ workspaceId: 'workspace-a', expiresAt: time + HOUR })
    assert.throws(() => registry.createGrant({
      workspaceId: 'workspace-b', expiresAt: time + HOUR,
    }), /random-collision/)
  })

  it('enforces finite capacity and loses every grant on broker restart', () => {
    const first = fixture({ maxMeetings: 1 })
    const grant = createGrant(first)
    assert.throws(() => first.registry.createGrant({
      workspaceId: 'workspace-b', expiresAt: first.now() + HOUR,
    }), /capacity/)
    const restarted = fixture({ maxMeetings: 1 })
    assert.deepEqual(restarted.registry.status({ meetingId: grant.meetingId }), {
      status: 'denied', reason: 'unknown-meeting',
    })
  })
})
