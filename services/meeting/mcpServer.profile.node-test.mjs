import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, webcrypto } from 'node:crypto'
import { createMeetingMcpRuntime } from '../../.runtime/meeting-build/mcpServer.bundle.mjs'

const ORIGIN = 'http://localhost:4173'
const encoder = new TextEncoder()

async function post(runtime, path, body, credential) {
  const response = await fetch(`${runtime.address.origin}${path}`, {
    method: 'POST', headers: { host: `127.0.0.1:${runtime.address.port}`, origin: ORIGIN,
      'content-type': 'application/json', ...(credential ? { authorization: `Meeting ${credential}` } : {}) },
    body: JSON.stringify(body),
  })
  return response.json()
}

async function keyPair() {
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
  return { privateKey: pair.privateKey, publicKeyJwk: await webcrypto.subtle.exportKey('jwk', pair.publicKey) }
}

async function sign(privateKey, challenge) {
  const bytes = await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey,
    encoder.encode(challenge.signingPayload))
  return { profileId: challenge.profileId, challengeId: challenge.challengeId,
    signature: Buffer.from(bytes).toString('base64url') }
}

async function enroll(runtime, workspaceId, pageInstanceId, generationId, key, metadata) {
  const opened = await runtime.handleToolCall('meeting_open', { workspaceId }, undefined, metadata)
  const locatorId = opened.structuredContent.locatorId
  const challenge = await post(runtime, '/v1/meeting/profile/enroll/challenge', {
    locatorId, stableWorkspaceId: workspaceId, pageInstanceId, generationId, publicKeyJwk: key.publicKeyJwk,
  })
  const paired = await post(runtime, '/v1/meeting/profile/enroll/complete', {
    challengeId: challenge.challengeId, profileFingerprint: challenge.profileFingerprint,
    signature: (await sign(key.privateKey, { ...challenge, profileId: 'unused' })).signature,
    consent: { action: 'pair-and-authorize', scope: 'whole-board' },
  })
  assert.equal(paired.status, 'paired')
  return { locatorId, profileId: paired.profileId }
}

async function proofChallenge(runtime, key, input) {
  const challenge = await post(runtime, '/v1/meeting/profile/challenge', input)
  assert.equal(challenge.status, 'challenge')
  return sign(key.privateKey, { ...challenge, profileId: input.profileId })
}

test('production profile enrollment grants and attaches only the exact workspace-bound profile', async () => {
  const events = []
  const runtime = createMeetingMcpRuntime({ actorId: 'actor-profile', consentSender: event => {
    events.push(event)
    return new Promise(resolve => event.signal.addEventListener('abort', () => resolve({ status: 'cancelled' }), { once: true }))
  } })
  await runtime.start()
  try {
    const key = await keyPair()
    const workspaceId = 'workspace-profile'
    const pageInstanceId = 'page-profile'
    const generationId = 'generation-profile'
    const paired = await enroll(runtime, workspaceId, pageInstanceId, generationId, key,
      { 'openai/threadId': '01a0e8b0-3c6f-7c20-9ca7-8f4ff52a5f18' })
    const profileProof = await proofChallenge(runtime, key, { purpose: 'grant', profileId: paired.profileId,
      stableWorkspaceId: workspaceId, pageInstanceId, generationId, context: { locatorId: paired.locatorId } })
    const grant = await post(runtime, '/v1/meeting/control/grant', {
      locatorId: paired.locatorId, workspaceId, pageInstanceId, generationId, ttlMs: 120_000,
      profileProof, consent: { action: 'pair-and-authorize', scope: 'whole-board' },
      grantRequestId: 'grant-profile', cancelCapability: 'cancel-profile-secret',
    })
    assert.equal(grant.status, 'challenge')
    assert.equal(grant.profileChallenge.purpose, 'attach')
    assert.equal(events.length, 0)
    const attached = await post(runtime, '/v1/meeting/attach', {
      meetingId: grant.meetingId, workspaceId, pageInstanceId, generationId, challenge: grant.challenge,
      profileProof: await sign(key.privateKey, { ...grant.profileChallenge, profileId: paired.profileId }),
    })
    assert.equal(attached.status, 'active')
    assert.equal(attached.permission, 'active')
    assert.equal(attached.actorId, 'actor-profile')
    assert.equal(events.length, 1)
    assert.equal(events[0].signal.aborted, false)

    const unbound = await runtime.handleToolCall('meeting_open', { workspaceId })
    assert.equal(unbound.content[0].text, 'thread-binding-mismatch')
    const existing = await runtime.handleToolCall('meeting_open', { workspaceId }, undefined,
      { 'openai/threadId': '01a0e8b0-3c6f-7c20-9ca7-8f4ff52a5f18' })
    assert.equal(existing.structuredContent.status, 'existing')
    assert.equal(existing.structuredContent.meetingId, grant.meetingId)
    assert.equal(existing.structuredContent.grantExpiresAt, attached.grantExpiresAt)
    const existingUrl = new URL(existing.structuredContent.openUrl)
    assert.equal(existingUrl.origin, ORIGIN)
    assert.equal(existingUrl.searchParams.get('meetingId'), grant.meetingId)
    assert.equal(existingUrl.searchParams.has('meetingLocator'), false)
    assert.equal(existingUrl.searchParams.has('ownerCredential'), false)
    assert.equal(existingUrl.searchParams.has('resumeTicket'), false)

    const wrong = await post(runtime, '/v1/meeting/profile/challenge', { purpose: 'resume',
      profileId: paired.profileId, stableWorkspaceId: 'workspace-other', pageInstanceId, generationId,
      context: { meetingId: grant.meetingId } })
    assert.deepEqual(wrong, { status: 'denied', reason: 'wrong-workspace' })

    await post(runtime, '/v1/meeting/control/cancel-grant', {
      grantRequestId: 'grant-profile', cancelCapability: 'cancel-profile-secret',
      locatorId: paired.locatorId, workspaceId, pageInstanceId, generationId,
    })
    assert.equal(events[0].signal.aborted, true)
    const afterRevoke = await runtime.handleToolCall('meeting_open', { workspaceId })
    assert.equal(afterRevoke.structuredContent.status, 'needs-consent')
    assert.equal(afterRevoke.structuredContent.meetingId, null)
    assert.equal(new URL(afterRevoke.structuredContent.openUrl).searchParams.has('meetingId'), false)
  } finally { await runtime.close() }
})

test('production profile HTTP resumes into standby, activates only explicitly, and reopens paused without extending the grant', async () => {
  let current = 1_000
  const runtime = createMeetingMcpRuntime({ actorId: 'actor-profile', now: () => current })
  await runtime.start()
  try {
    const key = await keyPair()
    const workspaceId = 'workspace-resume-http'
    const pageInstanceId = 'page-owner'
    const generationId = 'generation-owner'
    const paired = await enroll(runtime, workspaceId, pageInstanceId, generationId, key)
    const grantProof = await proofChallenge(runtime, key, { purpose: 'grant', profileId: paired.profileId,
      stableWorkspaceId: workspaceId, pageInstanceId, generationId, context: { locatorId: paired.locatorId } })
    const grant = await post(runtime, '/v1/meeting/control/grant', {
      locatorId: paired.locatorId, workspaceId, pageInstanceId, generationId, ttlMs: 120_000,
      profileProof: grantProof, consent: { action: 'pair-and-authorize', scope: 'whole-board' },
      grantRequestId: 'grant-resume-http', cancelCapability: 'cancel-resume-http',
    })
    const attached = await post(runtime, '/v1/meeting/attach', {
      meetingId: grant.meetingId, workspaceId, pageInstanceId, generationId, challenge: grant.challenge,
      profileProof: await sign(key.privateKey, { ...grant.profileChallenge, profileId: paired.profileId }),
    })
    assert.equal(attached.status, 'active')
    const originalExpiry = attached.grantExpiresAt

    const clonePage = 'page-clone'
    const cloneGeneration = 'generation-clone'
    const resumeProof = await proofChallenge(runtime, key, { purpose: 'resume', profileId: paired.profileId,
      stableWorkspaceId: workspaceId, pageInstanceId: clonePage, generationId: cloneGeneration,
      context: { meetingId: grant.meetingId } })
    const standby = await post(runtime, '/v1/meeting/resume', { meetingId: grant.meetingId, workspaceId,
      pageInstanceId: clonePage, generationId: cloneGeneration, resumeTicket: attached.resumeTicket,
      profileProof: resumeProof })
    assert.equal(standby.status, 'standby')
    assert.equal(typeof standby.standbyActivationTicket, 'string')
    assert.equal((await runtime.handleToolCall('meeting_status', { meetingId: grant.meetingId })).structuredContent.status, 'active')

    const activationProof = await proofChallenge(runtime, key, { purpose: 'activate-standby', profileId: paired.profileId,
      stableWorkspaceId: workspaceId, pageInstanceId: clonePage, generationId: cloneGeneration,
      context: { meetingId: grant.meetingId, standbyId: standby.standbyId } })
    const activated = await post(runtime, '/v1/meeting/control/activate-standby', { meetingId: grant.meetingId,
      standbyId: standby.standbyId, standbyActivationTicket: standby.standbyActivationTicket,
      profileProof: activationProof })
    assert.equal(activated.status, 'active')
    assert.equal(activated.grantExpiresAt, originalExpiry)
    assert.equal((await post(runtime, '/v1/meeting/control/pause', { meetingId: grant.meetingId,
      hostControlCapability: activated.hostControlCapability })).status, 'paused')

    current += 15_000
    const reopenPage = 'page-reopen'
    const reopenGeneration = 'generation-reopen'
    const reopenProof = await proofChallenge(runtime, key, { purpose: 'reopen', profileId: paired.profileId,
      stableWorkspaceId: workspaceId, pageInstanceId: reopenPage, generationId: reopenGeneration,
      context: { meetingId: grant.meetingId } })
    const reopened = await post(runtime, '/v1/meeting/reopen', { meetingId: grant.meetingId, workspaceId,
      pageInstanceId: reopenPage, generationId: reopenGeneration, profileProof: reopenProof })
    assert.equal(reopened.status, 'attached')
    assert.equal(reopened.permission, 'paused')
    assert.equal(reopened.grantExpiresAt, originalExpiry)
  } finally { await runtime.close() }
})

test('cancel tombstones outlive sixty seconds and a wrong capability cannot cancel another grant attempt', async () => {
  let current = 1_000
  const runtime = createMeetingMcpRuntime({ actorId: 'actor-profile', now: () => current })
  await runtime.start()
  try {
    const key = await keyPair()
    const workspaceId = 'workspace-cancel'
    const pageInstanceId = 'page-cancel'
    const generationId = 'generation-cancel'
    const paired = await enroll(runtime, workspaceId, pageInstanceId, generationId, key)
    const binding = { grantRequestId: 'grant-cancelled', cancelCapability: 'cancel-secret',
      locatorId: paired.locatorId, workspaceId, pageInstanceId, generationId }
    assert.deepEqual(await post(runtime, '/v1/meeting/control/cancel-grant', binding), { status: 'cancelled' })
    assert.deepEqual(await post(runtime, '/v1/meeting/control/cancel-grant', {
      ...binding, cancelCapability: 'wrong-secret',
    }), { status: 'denied', reason: 'cancel-denied' })
    current += 61_000
    const profileProof = await proofChallenge(runtime, key, { purpose: 'grant', profileId: paired.profileId,
      stableWorkspaceId: workspaceId, pageInstanceId, generationId, context: { locatorId: paired.locatorId } })
    assert.deepEqual(await post(runtime, '/v1/meeting/control/grant', {
      ...binding, ttlMs: 120_000, profileProof,
      consent: { action: 'pair-and-authorize', scope: 'whole-board' },
    }), { status: 'denied', reason: 'grant-cancelled' })

    const secondWorkspace = 'workspace-orphan'
    const second = await enroll(runtime, secondWorkspace, pageInstanceId, generationId, key)
    const secondBinding = { grantRequestId: 'grant-orphan', cancelCapability: 'cancel-orphan-secret',
      locatorId: second.locatorId, workspaceId: secondWorkspace, pageInstanceId, generationId }
    const secondProof = await proofChallenge(runtime, key, { purpose: 'grant', profileId: second.profileId,
      stableWorkspaceId: secondWorkspace, pageInstanceId, generationId, context: { locatorId: second.locatorId } })
    const grant = await post(runtime, '/v1/meeting/control/grant', { ...secondBinding, ttlMs: 120_000,
      profileProof: secondProof, consent: { action: 'pair-and-authorize', scope: 'whole-board' } })
    assert.equal(grant.status, 'challenge')
    current += 61_000
    assert.deepEqual(await post(runtime, '/v1/meeting/control/cancel-grant', {
      ...secondBinding, cancelCapability: 'wrong-orphan-secret',
    }), { status: 'denied', reason: 'cancel-denied' })
    assert.deepEqual(await post(runtime, '/v1/meeting/control/cancel-grant', secondBinding), { status: 'cancelled' })
    const status = await runtime.handleToolCall('meeting_status', { meetingId: grant.meetingId })
    assert.equal(status.structuredContent.status, 'revoked')
  } finally { await runtime.close() }
})

test('cancel capacity fails closed without evicting live tombstones and expires with its locator', async () => {
  let current = 1_000
  const runtime = createMeetingMcpRuntime({ actorId: 'actor-profile', now: () => current })
  await runtime.start()
  try {
    const workspaceId = 'workspace-capacity'
    const opened = await runtime.handleToolCall('meeting_open', { workspaceId })
    const shared = { locatorId: opened.structuredContent.locatorId, workspaceId,
      pageInstanceId: 'page-capacity', generationId: 'generation-capacity' }
    for (let index = 0; index < 128; index += 1) {
      assert.deepEqual(await post(runtime, '/v1/meeting/control/cancel-grant', {
        ...shared, grantRequestId: `request-${index}`, cancelCapability: `cancel-${index}`,
      }), { status: 'cancelled' })
    }
    assert.deepEqual(await post(runtime, '/v1/meeting/control/cancel-grant', {
      ...shared, grantRequestId: 'request-overflow', cancelCapability: 'cancel-overflow',
    }), { status: 'denied', reason: 'cancel-capacity' })
    assert.deepEqual(await post(runtime, '/v1/meeting/control/grant', {
      ...shared, grantRequestId: 'grant-overflow', cancelCapability: 'grant-overflow-secret',
      ttlMs: 60_000, profileProof: { profileId: 'x', challengeId: 'y', signature: 'z' },
      consent: { action: 'pair-and-authorize', scope: 'whole-board' },
    }), { status: 'denied', reason: 'cancel-capacity' })
    current += 10 * 60_000
    assert.deepEqual(await post(runtime, '/v1/meeting/control/cancel-grant', {
      ...shared, grantRequestId: 'request-0', cancelCapability: 'cancel-0',
    }), { status: 'denied', reason: 'cancel-denied' })
  } finally { await runtime.close() }
})

test('an enrollment whose locator expires during async verification cannot register its profile', async () => {
  let current = 1_000
  let releaseVerification
  const runtime = createMeetingMcpRuntime({ actorId: 'actor-profile', now: () => current, locatorTtlMs: 10,
    profileVerifySignature: () => new Promise(resolve => { releaseVerification = resolve }) })
  await runtime.start()
  try {
    const workspaceId = 'workspace-expiring-enrollment'
    const pageInstanceId = 'page-expiring'
    const generationId = 'generation-expiring'
    const key = await keyPair()
    const opened = await runtime.handleToolCall('meeting_open', { workspaceId })
    const locatorId = opened.structuredContent.locatorId
    const challenge = await post(runtime, '/v1/meeting/profile/enroll/challenge', {
      locatorId, stableWorkspaceId: workspaceId, pageInstanceId, generationId, publicKeyJwk: key.publicKeyJwk,
    })
    const pending = post(runtime, '/v1/meeting/profile/enroll/complete', {
      challengeId: challenge.challengeId, profileFingerprint: challenge.profileFingerprint,
      signature: Buffer.alloc(64, 4).toString('base64url'),
      consent: { action: 'pair-and-authorize', scope: 'whole-board' },
    })
    for (let attempt = 0; attempt < 20 && typeof releaseVerification !== 'function'; attempt += 1) {
      await new Promise(resolve => setImmediate(resolve))
    }
    assert.equal(typeof releaseVerification, 'function')
    current += 10
    releaseVerification(true)
    assert.deepEqual(await pending, { status: 'denied', reason: 'enrollment-context-changed' })

    current += 1
    const fresh = await runtime.handleToolCall('meeting_open', { workspaceId })
    const profileId = `profile-v1-${createHash('sha256').update(challenge.profileFingerprint)
      .update('\0').update(workspaceId).digest('base64url')}`
    assert.deepEqual(await post(runtime, '/v1/meeting/profile/challenge', {
      purpose: 'grant', profileId, stableWorkspaceId: workspaceId, pageInstanceId, generationId,
      context: { locatorId: fresh.structuredContent.locatorId },
    }), { status: 'denied', reason: 'profile-unknown' })
  } finally { await runtime.close() }
})

 test('expired locators are explicit for first pairing and saved profiles', async () => {
  let now = 1000
  const runtime = createMeetingMcpRuntime({ now: () => now, locatorTtlMs: 100 })
  await runtime.start()
  try {
    const opened = await runtime.handleToolCall('meeting_open', { workspaceId: 'expiry-board' })
    const locatorId = opened.structuredContent.locatorId
    now += 101
    const key = await keyPair()
    for (const [path, body] of [
      ['/v1/meeting/profile/enroll/challenge', { locatorId, stableWorkspaceId: 'expiry-board', pageInstanceId: 'page', generationId: 'gen', publicKeyJwk: key.publicKeyJwk }],
      ['/v1/meeting/profile/challenge', { purpose: 'grant', profileId: 'profile', stableWorkspaceId: 'expiry-board', pageInstanceId: 'page', generationId: 'gen', context: { locatorId } }],
    ]) assert.equal((await post(runtime, path, body)).reason, 'locator-expired')
  } finally { await runtime.close() }
})

test('missing locators are explicit for enrollment and grant proof', async () => {
  const runtime = createMeetingMcpRuntime()
  await runtime.start()
  try {
    const key = await keyPair()
    const base = { stableWorkspaceId: 'board', pageInstanceId: 'page', generationId: 'gen' }
    assert.equal((await post(runtime, '/v1/meeting/profile/enroll/challenge', { ...base, locatorId: 'missing', publicKeyJwk: key.publicKeyJwk })).reason, 'locator-invalid')
    assert.equal((await post(runtime, '/v1/meeting/profile/challenge', { ...base, purpose: 'grant', profileId: 'profile', context: { locatorId: 'missing' } })).reason, 'locator-invalid')
  } finally { await runtime.close() }
})
