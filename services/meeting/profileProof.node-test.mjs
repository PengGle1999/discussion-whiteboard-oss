import assert from 'node:assert/strict'
import test from 'node:test'
import { webcrypto } from 'node:crypto'
import { createProfileProofRegistry } from './profileProof.mjs'

const encoder = new TextEncoder()
const stableWorkspaceId = 'workspace-a'
const pageInstanceId = 'page-a'
const generationId = 'generation-a'
const locatorId = 'locator-a'

async function profileKey() {
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
  return { privateKey: pair.privateKey, publicKeyJwk: await webcrypto.subtle.exportKey('jwk', pair.publicKey) }
}

async function signature(privateKey, signingPayload) {
  const bytes = await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, encoder.encode(signingPayload))
  return Buffer.from(bytes).toString('base64url')
}

async function enroll(registry, key) {
  const challenge = registry.issueEnrollmentChallenge({ locatorId, stableWorkspaceId, pageInstanceId, generationId,
    publicKeyJwk: key.publicKeyJwk })
  assert.equal(challenge.status, 'challenge')
  return registry.completeEnrollment({ challengeId: challenge.challengeId,
    profileFingerprint: challenge.profileFingerprint,
    signature: await signature(key.privateKey, challenge.signingPayload),
    consent: { action: 'pair-and-authorize', scope: 'whole-board' } })
}

test('enrolls a real nonextractable P-256 profile and verifies one-use workspace-bound proofs', async () => {
  let current = 1_000
  let token = 0
  const registry = createProfileProofRegistry({ origin: 'http://localhost:4173', actorId: 'actor-a', now: () => current,
    randomBytes: size => Buffer.alloc(size, ++token), maxProfiles: 2, maxChallenges: 8,
    challengeTtlMs: 60_000, challengeAttempts: 5 })
  const key = await profileKey()
  const paired = await enroll(registry, key)
  assert.deepEqual(paired, { status: 'paired', profileId: paired.profileId,
    profileFingerprint: paired.profileFingerprint, stableWorkspaceId, locatorId, actorId: 'actor-a' })

  const challenge = registry.issueProofChallenge({ purpose: 'reattach', profileId: paired.profileId,
    stableWorkspaceId, pageInstanceId, generationId,
    context: { meetingId: 'meeting-a', leaseEpoch: 3 } })
  const profileProof = { profileId: paired.profileId, challengeId: challenge.challengeId,
    signature: await signature(key.privateKey, challenge.signingPayload) }
  assert.deepEqual(await registry.verifyProfileProof({ purpose: 'reattach', profileProof,
    stableWorkspaceId, pageInstanceId, generationId,
    context: { meetingId: 'meeting-a', leaseEpoch: 3 } }), {
    ok: true, profileId: paired.profileId, profileFingerprint: paired.profileFingerprint,
  })
  assert.deepEqual(await registry.verifyProfileProof({ purpose: 'reattach', profileProof,
    stableWorkspaceId, pageInstanceId, generationId,
    context: { meetingId: 'meeting-a', leaseEpoch: 3 } }), { ok: false, reason: 'challenge-consumed' })

  const wrongWorkspace = registry.issueProofChallenge({ purpose: 'resume', profileId: paired.profileId,
    stableWorkspaceId: 'workspace-b', pageInstanceId, generationId, context: { meetingId: 'meeting-a' } })
  assert.deepEqual(wrongWorkspace, { status: 'denied', reason: 'profile-scope' })
  current += 60_000
})

test('does not spend profile capacity when the same key is enrolled again', async () => {
  let token = 0
  const registry = createProfileProofRegistry({ origin: 'http://localhost:4173', actorId: 'actor-a', now: () => 1_000,
    randomBytes: size => Buffer.alloc(size, ++token), maxProfiles: 1, maxChallenges: 8,
    challengeTtlMs: 60_000, challengeAttempts: 5 })
  const key = await profileKey()
  const first = await enroll(registry, key)
  const second = await enroll(registry, key)
  assert.equal(second.status, 'paired')
  assert.equal(second.profileId, first.profileId)
})

test('rejects accessor and private-key JWK inputs without invoking getters', () => {
  let reads = 0
  const registry = createProfileProofRegistry({ origin: 'http://localhost:4173', actorId: 'actor-a', now: () => 1_000,
    randomBytes: size => Buffer.alloc(size, 1), maxProfiles: 1, maxChallenges: 8,
    challengeTtlMs: 60_000, challengeAttempts: 5 })
  const accessor = { kty: 'EC', crv: 'P-256', x: 'a'.repeat(43), y: 'b'.repeat(43), ext: true, key_ops: ['verify'] }
  Object.defineProperty(accessor, 'x', { enumerable: true, get() { reads += 1; return 'a'.repeat(43) } })
  assert.throws(() => registry.issueEnrollmentChallenge({ locatorId, stableWorkspaceId, pageInstanceId, generationId,
    publicKeyJwk: accessor }), /public-key-invalid/)
  assert.equal(reads, 0)
  assert.throws(() => registry.issueEnrollmentChallenge({ locatorId, stableWorkspaceId, pageInstanceId, generationId,
    publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'a'.repeat(43), y: 'b'.repeat(43), ext: true,
      key_ops: ['verify'], d: 'private' } }), /public-key-invalid/)
  const keyOps = ['verify']
  Object.defineProperty(keyOps, '0', { enumerable: true, get() { reads += 1; return 'verify' } })
  assert.throws(() => registry.issueEnrollmentChallenge({ locatorId, stableWorkspaceId, pageInstanceId, generationId,
    publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'a'.repeat(43), y: 'b'.repeat(43), ext: true,
      key_ops: keyOps } }), /public-key-invalid/)
  assert.equal(reads, 0)
})

test('never accepts an enrollment challenge after five failed signatures', async () => {
  let token = 0
  const registry = createProfileProofRegistry({ origin: 'http://localhost:4173', actorId: 'actor-a', now: () => 1_000,
    randomBytes: size => Buffer.alloc(size, ++token), maxProfiles: 2, maxChallenges: 8,
    challengeTtlMs: 60_000, challengeAttempts: 5 })
  const key = await profileKey()
  const challenge = registry.issueEnrollmentChallenge({ locatorId, stableWorkspaceId, pageInstanceId, generationId,
    publicKeyJwk: key.publicKeyJwk })
  for (let remaining = 4; remaining >= 0; remaining -= 1) {
    assert.deepEqual(await registry.completeEnrollment({ challengeId: challenge.challengeId,
      profileFingerprint: challenge.profileFingerprint, signature: Buffer.alloc(64, remaining + 1).toString('base64url'),
      consent: { action: 'pair-and-authorize', scope: 'whole-board' } }), {
      status: 'denied', reason: 'proof-rejected', attemptsRemaining: remaining,
    })
  }
  assert.deepEqual(await registry.completeEnrollment({ challengeId: challenge.challengeId,
    profileFingerprint: challenge.profileFingerprint,
    signature: await signature(key.privateKey, challenge.signingPayload),
    consent: { action: 'pair-and-authorize', scope: 'whole-board' } }), {
    status: 'denied', reason: 'challenge-exhausted', attemptsRemaining: 0,
  })
})

test('expires challenges and decrements invalid signature attempts without consuming a valid proof early', async () => {
  let current = 1_000
  let token = 0
  const registry = createProfileProofRegistry({ origin: 'http://localhost:4173', actorId: 'actor-a', now: () => current,
    randomBytes: size => Buffer.alloc(size, ++token), maxProfiles: 2, maxChallenges: 8,
    challengeTtlMs: 60_000, challengeAttempts: 5 })
  const key = await profileKey()
  const paired = await enroll(registry, key)
  const challenge = registry.issueProofChallenge({ purpose: 'resume', profileId: paired.profileId,
    stableWorkspaceId, pageInstanceId, generationId, context: { meetingId: 'meeting-a' } })
  const invalid = { profileId: paired.profileId, challengeId: challenge.challengeId,
    signature: Buffer.alloc(64, 7).toString('base64url') }
  assert.deepEqual(await registry.verifyProfileProof({ purpose: 'resume', profileProof: invalid,
    stableWorkspaceId, pageInstanceId, generationId, context: { meetingId: 'meeting-a' } }), {
    ok: false, reason: 'proof-rejected', attemptsRemaining: 4,
  })
  current = challenge.expiresAt
  const valid = { ...invalid, signature: await signature(key.privateKey, challenge.signingPayload) }
  assert.deepEqual(await registry.verifyProfileProof({ purpose: 'resume', profileProof: valid,
    stableWorkspaceId, pageInstanceId, generationId, context: { meetingId: 'meeting-a' } }), {
    ok: false, reason: 'challenge-expired',
  })
})

test('rejects a concurrent enrollment use and rechecks expiry after delayed verification', async () => {
  let current = 1_000
  let release
  const registry = createProfileProofRegistry({ origin: 'http://localhost:4173', actorId: 'actor-a', now: () => current,
    randomBytes: size => Buffer.alloc(size, 9), maxProfiles: 2, maxChallenges: 8,
    challengeTtlMs: 60_000, challengeAttempts: 5,
    verifySignature: () => new Promise(resolve => { release = resolve }) })
  const key = await profileKey()
  const challenge = registry.issueEnrollmentChallenge({ locatorId, stableWorkspaceId, pageInstanceId, generationId,
    publicKeyJwk: key.publicKeyJwk })
  const request = { challengeId: challenge.challengeId, profileFingerprint: challenge.profileFingerprint,
    signature: Buffer.alloc(64, 1).toString('base64url'),
    consent: { action: 'pair-and-authorize', scope: 'whole-board' } }
  const pending = registry.completeEnrollment(request)
  assert.deepEqual(await registry.completeEnrollment(request), { status: 'denied', reason: 'challenge-in-use' })
  current = challenge.expiresAt
  release(true)
  assert.deepEqual(await pending, { status: 'denied', reason: 'challenge-expired' })
})

test('rejects a proof binding mismatch before invoking the signature verifier', async () => {
  let verifierCalls = 0
  let token = 0
  const registry = createProfileProofRegistry({ origin: 'http://localhost:4173', actorId: 'actor-a', now: () => 1_000,
    randomBytes: size => Buffer.alloc(size, ++token), maxProfiles: 2, maxChallenges: 8,
    challengeTtlMs: 60_000, challengeAttempts: 5,
    verifySignature: () => { verifierCalls += 1; return true } })
  const key = await profileKey()
  const paired = await enroll(registry, key)
  verifierCalls = 0
  const challenge = registry.issueProofChallenge({ purpose: 'resume', profileId: paired.profileId,
    stableWorkspaceId, pageInstanceId, generationId, context: { meetingId: 'meeting-a' } })
  const result = await registry.verifyProfileProof({ purpose: 'resume',
    profileProof: { profileId: paired.profileId, challengeId: challenge.challengeId,
      signature: Buffer.alloc(64, 2).toString('base64url') },
    stableWorkspaceId, pageInstanceId: 'wrong-page', generationId, context: { meetingId: 'meeting-a' } })
  assert.deepEqual(result, { ok: false, reason: 'challenge-binding' })
  assert.equal(verifierCalls, 0)
})

test('does not register a profile when its synchronous enrollment commit guard expires during verification', async () => {
  let release
  let commitAllowed = true
  let token = 0
  const registry = createProfileProofRegistry({ origin: 'http://localhost:4173', actorId: 'actor-a', now: () => 1_000,
    randomBytes: size => Buffer.alloc(size, ++token), maxProfiles: 1, maxChallenges: 8,
    challengeTtlMs: 60_000, challengeAttempts: 5,
    verifySignature: () => new Promise(resolve => { release = resolve }) })
  const key = await profileKey()
  const challenge = registry.issueEnrollmentChallenge({ locatorId, stableWorkspaceId, pageInstanceId, generationId,
    publicKeyJwk: key.publicKeyJwk })
  const pending = registry.completeEnrollment({ challengeId: challenge.challengeId,
    profileFingerprint: challenge.profileFingerprint, signature: Buffer.alloc(64, 3).toString('base64url'),
    consent: { action: 'pair-and-authorize', scope: 'whole-board' } }, { commitGuard: () => commitAllowed })
  commitAllowed = false
  release(true)
  assert.deepEqual(await pending, { status: 'denied', reason: 'enrollment-context-changed' })
  assert.deepEqual(await registry.completeEnrollment({ challengeId: challenge.challengeId,
    profileFingerprint: challenge.profileFingerprint, signature: Buffer.alloc(64, 3).toString('base64url'),
    consent: { action: 'pair-and-authorize', scope: 'whole-board' } }), {
    status: 'denied', reason: 'challenge-consumed',
  })
})
