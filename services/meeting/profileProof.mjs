import { createHash, randomBytes as nodeRandomBytes, webcrypto } from 'node:crypto'

const PURPOSES = new Set(['grant', 'attach', 'reattach', 'resume', 'activate-standby', 'reopen'])
const MAX_IDENTIFIER_LENGTH = 128

function denied(reason, extra = {}) {
  return Object.freeze({ status: 'denied', reason, ...extra })
}

function dataRecord(value, allowed, required = allowed) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new TypeError('invalid-input')
  let keys
  let descriptors
  try {
    keys = Reflect.ownKeys(value)
    descriptors = Object.getOwnPropertyDescriptors(value)
  } catch { throw new TypeError('invalid-input') }
  if (keys.some(key => typeof key !== 'string' || !allowed.includes(key)) ||
      required.some(key => !Object.hasOwn(descriptors, key))) throw new TypeError('unexpected-field')
  const output = Object.create(null)
  for (const key of keys) {
    const descriptor = descriptors[key]
    if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) throw new TypeError('invalid-input')
    output[key] = descriptor.value
  }
  return output
}

function identifier(value, name) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_IDENTIFIER_LENGTH ||
      value.trim() !== value || /[\u0000-\u001f\u007f-\u009f]/u.test(value)) throw new TypeError(`${name}-invalid`)
  return value
}

function decodeBase64Url(value, bytes, name) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/u.test(value)) throw new TypeError(`${name}-invalid`)
  const decoded = Buffer.from(value, 'base64url')
  if (decoded.byteLength !== bytes || decoded.toString('base64url') !== value) throw new TypeError(`${name}-invalid`)
  return decoded
}

function normalizePublicKey(value) {
  let input
  try { input = dataRecord(value, ['kty', 'crv', 'x', 'y', 'ext', 'key_ops']) }
  catch { throw new TypeError('public-key-invalid') }
  let keyOpsDescriptors
  let keyOpsKeys
  try {
    if (!Array.isArray(input.key_ops)) throw new TypeError('public-key-invalid')
    keyOpsDescriptors = Object.getOwnPropertyDescriptors(input.key_ops)
    keyOpsKeys = Reflect.ownKeys(input.key_ops)
  } catch { throw new TypeError('public-key-invalid') }
  const index = keyOpsDescriptors['0']
  const length = keyOpsDescriptors.length
  if (input.kty !== 'EC' || input.crv !== 'P-256' || input.ext !== true ||
      keyOpsKeys.length !== 2 || keyOpsKeys.some(key => key !== '0' && key !== 'length') ||
      !index || !('value' in index) || !index.enumerable || index.value !== 'verify' ||
      !length || !('value' in length) || length.value !== 1) throw new TypeError('public-key-invalid')
  try {
    decodeBase64Url(input.x, 32, 'public-key')
    decodeBase64Url(input.y, 32, 'public-key')
  } catch { throw new TypeError('public-key-invalid') }
  return Object.freeze({ kty: 'EC', crv: 'P-256', x: input.x, y: input.y, ext: true, key_ops: Object.freeze(['verify']) })
}

function fingerprint(publicKeyJwk) {
  const canonical = JSON.stringify({ crv: publicKeyJwk.crv, kty: publicKeyJwk.kty, x: publicKeyJwk.x, y: publicKeyJwk.y })
  return createHash('sha256').update(canonical).digest('base64url')
}

function scopedProfileId(profileFingerprint, stableWorkspaceId) {
  return `profile-v1-${createHash('sha256').update(profileFingerprint).update('\0').update(stableWorkspaceId).digest('base64url')}`
}

function normalizeContext(purpose, value) {
  const schemas = {
    grant: ['locatorId'],
    attach: ['meetingId', 'challenge'],
    reattach: ['meetingId', 'leaseEpoch'],
    resume: ['meetingId'],
    'activate-standby': ['meetingId', 'standbyId'],
    reopen: ['meetingId'],
  }
  const fields = schemas[purpose]
  const input = dataRecord(value, fields)
  const output = Object.create(null)
  for (const field of fields) {
    if (field === 'leaseEpoch') {
      if (!Number.isSafeInteger(input[field]) || input[field] < 1) throw new TypeError('leaseEpoch-invalid')
      output[field] = input[field]
    } else output[field] = identifier(input[field], field)
  }
  return Object.freeze(output)
}

export function createProfileProofRegistry({
  origin,
  actorId,
  now = Date.now,
  randomBytes = nodeRandomBytes,
  maxProfiles,
  maxChallenges,
  challengeTtlMs,
  challengeAttempts,
  verifySignature,
}) {
  if (origin !== 'http://localhost:4173') throw new TypeError('origin-invalid')
  identifier(actorId, 'actorId')
  if (typeof now !== 'function' || typeof randomBytes !== 'function') throw new TypeError('dependency-invalid')
  for (const [name, value, maximum] of [
    ['maxProfiles', maxProfiles, 64], ['maxChallenges', maxChallenges, 256],
    ['challengeAttempts', challengeAttempts, 5],
  ]) if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new TypeError(`${name}-invalid`)
  if (!Number.isSafeInteger(challengeTtlMs) || challengeTtlMs < 1 || challengeTtlMs > 60_000) {
    throw new TypeError('challengeTtlMs-invalid')
  }

  const profiles = new Map()
  const challenges = new Map()
  let lastNow = -Infinity
  let clockFailed = false

  function readNow() {
    if (clockFailed) return null
    try {
      const current = now()
      if (!Number.isFinite(current) || current < lastNow) { clockFailed = true; return null }
      lastNow = current
      return current
    } catch { clockFailed = true; return null }
  }

  function token(bytes = 16) {
    const value = randomBytes(bytes)
    if (!Buffer.isBuffer(value) || value.byteLength !== bytes) throw new TypeError('random-source-invalid')
    return value.toString('base64url')
  }

  function makeChallenge({ purpose, profileId, profileFingerprint, stableWorkspaceId, pageInstanceId, generationId,
    publicKeyJwk, context = Object.freeze(Object.create(null)) }) {
    const current = readNow()
    if (current === null) return denied('clock-invalid')
    for (const [id, challenge] of challenges) {
      if (challenge.state !== 'available' || current >= challenge.expiresAt) challenges.delete(id)
    }
    if (challenges.size >= maxChallenges) return denied('challenge-capacity')
    let challengeId = null
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const candidate = token()
      if (!challenges.has(candidate)) { challengeId = candidate; break }
    }
    if (challengeId === null) throw new Error('random-collision')
    const nonce = token(32)
    const expiresAt = current + challengeTtlMs
    const signingPayload = JSON.stringify([
      'discussion-whiteboard-profile-proof-v1', purpose, challengeId, nonce, origin, actorId,
      stableWorkspaceId, pageInstanceId, generationId, profileId, expiresAt, context,
    ])
    challenges.set(challengeId, {
      purpose, profileId, profileFingerprint, stableWorkspaceId, pageInstanceId, generationId,
      publicKeyJwk, context, signingPayload, expiresAt, attemptsRemaining: challengeAttempts,
      state: 'available', busy: false,
    })
    return Object.freeze({ status: 'challenge', purpose, challengeId, signingPayload, expiresAt,
      attemptsRemaining: challengeAttempts, profileFingerprint })
  }

  async function verify(publicKeyJwk, signingPayload, signature) {
    let bytes
    try { bytes = decodeBase64Url(signature, 64, 'signature') } catch { return false }
    if (typeof verifySignature === 'function') {
      try { return await verifySignature({ publicKeyJwk, signingPayload, signature: bytes }) === true } catch { return false }
    }
    try {
      const key = await webcrypto.subtle.importKey('jwk', publicKeyJwk,
        { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
      return await webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, bytes,
        new TextEncoder().encode(signingPayload))
    } catch { return false }
  }

  function issueEnrollmentChallenge(input) {
    const value = dataRecord(input, ['locatorId', 'stableWorkspaceId', 'pageInstanceId', 'generationId', 'publicKeyJwk'])
    const locatorId = identifier(value.locatorId, 'locatorId')
    const stableWorkspaceId = identifier(value.stableWorkspaceId, 'stableWorkspaceId')
    const pageInstanceId = identifier(value.pageInstanceId, 'pageInstanceId')
    const generationId = identifier(value.generationId, 'generationId')
    const publicKeyJwk = normalizePublicKey(value.publicKeyJwk)
    const profileFingerprint = fingerprint(publicKeyJwk)
    const profileId = scopedProfileId(profileFingerprint, stableWorkspaceId)
    return makeChallenge({ purpose: 'enroll', profileId, profileFingerprint, stableWorkspaceId,
      pageInstanceId, generationId, publicKeyJwk, context: Object.freeze({ locatorId }) })
  }

  async function completeEnrollment(input, { commitGuard = () => true } = {}) {
    if (typeof commitGuard !== 'function') return denied('invalid-request')
    let value
    try { value = dataRecord(input, ['challengeId', 'profileFingerprint', 'signature', 'consent']) }
    catch { return denied('invalid-request') }
    const challenge = challenges.get(value.challengeId)
    if (!challenge || challenge.purpose !== 'enroll') return denied('challenge-invalid')
    if (challenge.state === 'consumed') return denied('challenge-consumed')
    if (challenge.state === 'exhausted') return denied('challenge-exhausted', { attemptsRemaining: 0 })
    if (challenge.state !== 'available') return denied(`challenge-${challenge.state}`)
    if (challenge.busy) return denied('challenge-in-use')
    const current = readNow()
    if (current === null) return denied('clock-invalid')
    if (current >= challenge.expiresAt) { challenge.state = 'expired'; return denied('challenge-expired') }
    let consent
    try { consent = dataRecord(value.consent, ['action', 'scope']) } catch { return denied('consent-invalid') }
    if (consent.action !== 'pair-and-authorize' || consent.scope !== 'whole-board' ||
        value.profileFingerprint !== challenge.profileFingerprint) return denied('consent-invalid')
    challenge.busy = true
    const verified = await verify(challenge.publicKeyJwk, challenge.signingPayload, value.signature)
    const checkedAt = readNow()
    challenge.busy = false
    if (checkedAt === null) return denied('clock-invalid')
    if (challenges.get(value.challengeId) !== challenge) return denied('challenge-superseded')
    if (checkedAt >= challenge.expiresAt) { challenge.state = 'expired'; return denied('challenge-expired') }
    if (!verified) {
      challenge.attemptsRemaining -= 1
      if (challenge.attemptsRemaining === 0) challenge.state = 'exhausted'
      return denied('proof-rejected', { attemptsRemaining: challenge.attemptsRemaining })
    }
    let canCommit = false
    try { canCommit = commitGuard() === true } catch {}
    if (!canCommit) {
      challenge.state = 'consumed'
      return denied('enrollment-context-changed')
    }
    const existing = profiles.get(challenge.profileId)
    if (existing && (existing.profileFingerprint !== challenge.profileFingerprint ||
        existing.stableWorkspaceId !== challenge.stableWorkspaceId)) return denied('profile-conflict')
    if (!existing && profiles.size >= maxProfiles) return denied('profile-capacity')
    challenge.state = 'consumed'
    if (!existing) profiles.set(challenge.profileId, Object.freeze({
      profileId: challenge.profileId, profileFingerprint: challenge.profileFingerprint,
      stableWorkspaceId: challenge.stableWorkspaceId, publicKeyJwk: challenge.publicKeyJwk,
    }))
    return Object.freeze({ status: 'paired', profileId: challenge.profileId,
      profileFingerprint: challenge.profileFingerprint, stableWorkspaceId: challenge.stableWorkspaceId,
      locatorId: challenge.context.locatorId, actorId })
  }

  function issueProofChallenge(input) {
    let value
    try { value = dataRecord(input,
      ['purpose', 'profileId', 'stableWorkspaceId', 'pageInstanceId', 'generationId', 'context']) }
    catch { return denied('invalid-request') }
    if (!PURPOSES.has(value.purpose)) return denied('purpose-invalid')
    let stableWorkspaceId
    let pageInstanceId
    let generationId
    let context
    try {
      stableWorkspaceId = identifier(value.stableWorkspaceId, 'stableWorkspaceId')
      pageInstanceId = identifier(value.pageInstanceId, 'pageInstanceId')
      generationId = identifier(value.generationId, 'generationId')
      context = normalizeContext(value.purpose, value.context)
    } catch { return denied('invalid-request') }
    const profile = profiles.get(value.profileId)
    if (!profile) return denied('profile-unknown')
    if (profile.stableWorkspaceId !== stableWorkspaceId) return denied('profile-scope')
    return makeChallenge({ purpose: value.purpose, profileId: profile.profileId,
      profileFingerprint: profile.profileFingerprint, stableWorkspaceId, pageInstanceId, generationId,
      publicKeyJwk: profile.publicKeyJwk, context })
  }

  async function verifyProfileProof(input) {
    let value
    let proof
    let context
    try {
      value = dataRecord(input,
        ['purpose', 'profileProof', 'stableWorkspaceId', 'pageInstanceId', 'generationId', 'context'])
      proof = dataRecord(value.profileProof, ['profileId', 'challengeId', 'signature'])
      context = normalizeContext(value.purpose, value.context)
    } catch { return Object.freeze({ ok: false, reason: 'invalid-request' }) }
    const challenge = challenges.get(proof.challengeId)
    if (!challenge || challenge.profileId !== proof.profileId) return Object.freeze({ ok: false, reason: 'challenge-invalid' })
    if (challenge.state === 'consumed') return Object.freeze({ ok: false, reason: 'challenge-consumed' })
    if (challenge.state === 'exhausted') return Object.freeze({ ok: false, reason: 'challenge-exhausted' })
    if (challenge.busy) return Object.freeze({ ok: false, reason: 'challenge-in-use' })
    if (challenge.purpose !== value.purpose || challenge.stableWorkspaceId !== value.stableWorkspaceId ||
        challenge.pageInstanceId !== value.pageInstanceId || challenge.generationId !== value.generationId ||
        JSON.stringify(challenge.context) !== JSON.stringify(context)) return Object.freeze({ ok: false, reason: 'challenge-binding' })
    const current = readNow()
    if (current === null) return Object.freeze({ ok: false, reason: 'clock-invalid' })
    if (current >= challenge.expiresAt) { challenge.state = 'expired'; return Object.freeze({ ok: false, reason: 'challenge-expired' }) }
    challenge.busy = true
    const verified = await verify(challenge.publicKeyJwk, challenge.signingPayload, proof.signature)
    const checkedAt = readNow()
    challenge.busy = false
    if (checkedAt === null) return Object.freeze({ ok: false, reason: 'clock-invalid' })
    if (challenges.get(proof.challengeId) !== challenge) return Object.freeze({ ok: false, reason: 'challenge-superseded' })
    if (checkedAt >= challenge.expiresAt) { challenge.state = 'expired'; return Object.freeze({ ok: false, reason: 'challenge-expired' }) }
    if (!verified) {
      challenge.attemptsRemaining -= 1
      if (challenge.attemptsRemaining === 0) challenge.state = 'exhausted'
      return Object.freeze({ ok: false, reason: 'proof-rejected', attemptsRemaining: challenge.attemptsRemaining })
    }
    challenge.state = 'consumed'
    return Object.freeze({ ok: true, profileId: challenge.profileId,
      profileFingerprint: challenge.profileFingerprint })
  }

  return Object.freeze({ issueEnrollmentChallenge, completeEnrollment, issueProofChallenge, verifyProfileProof })
}
