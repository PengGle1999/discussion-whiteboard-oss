import { createHash, randomBytes as nodeRandomBytes, timingSafeEqual } from 'node:crypto'

const EIGHT_HOURS = 8 * 60 * 60 * 1_000
const MAX_CHALLENGE_TTL = 60 * 1_000
const MAX_CHALLENGE_ATTEMPTS = 5
const MAX_DISCONNECT_AFTER = 15 * 1_000
const MAX_RECONNECT_WINDOW = 60 * 1_000
const MAX_RESUME_TTL = 60 * 1_000
const MAX_MEETINGS = 64

function denied(reason, extra = {}) {
  return { status: 'denied', reason, ...extra }
}

function deliveryDenied(reason) {
  return { allowed: false, reason }
}

function requireString(value, name) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 128) {
    throw new TypeError(`${name}-invalid`)
  }
}

function requireFiniteDuration(value, name, maximum) {
  if (!Number.isFinite(value) || value <= 0 || value > maximum) {
    throw new TypeError(`${name}-invalid`)
  }
}

function assertExactFields(value, allowed) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('invalid-input')
  }
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !allowed.has(key)) throw new TypeError('unexpected-field')
  }
}

function digest(value) {
  return createHash('sha256').update(value).digest()
}

function equalDigest(first, second) {
  return Buffer.isBuffer(first) && Buffer.isBuffer(second) &&
    first.length === second.length && timingSafeEqual(first, second)
}

export function createSessionRegistry({
  actorId,
  maxMeetings,
  now = Date.now,
  randomBytes = nodeRandomBytes,
  verifyProof,
  maxGrantTtlMs,
  heartbeatIntervalMs,
  disconnectAfterMs,
  reconnectWindowMs,
  challengeTtlMs,
  challengeAttempts,
  resumeTtlMs,
  maxStandbysPerMeeting,
  maxInflightPerMeeting,
  maxIdGenerationAttempts,
}) {
  requireString(actorId, 'actorId')
  if (!Number.isInteger(maxMeetings) || maxMeetings < 1 || maxMeetings > MAX_MEETINGS) {
    throw new TypeError('maxMeetings-invalid')
  }
  if (typeof now !== 'function' || typeof randomBytes !== 'function' || typeof verifyProof !== 'function') {
    throw new TypeError('dependency-invalid')
  }
  requireFiniteDuration(maxGrantTtlMs, 'maxGrantTtlMs', EIGHT_HOURS)
  requireFiniteDuration(heartbeatIntervalMs, 'heartbeatIntervalMs', 5_000)
  requireFiniteDuration(disconnectAfterMs, 'disconnectAfterMs', MAX_DISCONNECT_AFTER)
  requireFiniteDuration(reconnectWindowMs, 'reconnectWindowMs', MAX_RECONNECT_WINDOW)
  requireFiniteDuration(challengeTtlMs, 'challengeTtlMs', MAX_CHALLENGE_TTL)
  requireFiniteDuration(resumeTtlMs, 'resumeTtlMs', MAX_RESUME_TTL)
  if (!Number.isInteger(challengeAttempts) || challengeAttempts < 1 || challengeAttempts > MAX_CHALLENGE_ATTEMPTS) {
    throw new TypeError('challengeAttempts-invalid')
  }
  for (const [name, value] of [
    ['maxStandbysPerMeeting', maxStandbysPerMeeting],
    ['maxInflightPerMeeting', maxInflightPerMeeting],
    ['maxIdGenerationAttempts', maxIdGenerationAttempts],
  ]) {
    if (!Number.isInteger(value) || value < 1 || value > MAX_MEETINGS) throw new TypeError(`${name}-invalid`)
  }
  if (heartbeatIntervalMs >= disconnectAfterMs || disconnectAfterMs >= reconnectWindowMs || resumeTtlMs > reconnectWindowMs) {
    throw new TypeError('deadline-order-invalid')
  }

  const meetings = new Map()
  const deliveryTickets = new WeakMap()
  let lastNow = -Infinity
  let clockFailed = false

  function readNow() {
    if (clockFailed) return null
    try {
      const value = now()
      if (!Number.isFinite(value) || value < lastNow) {
        clockFailed = true
        return null
      }
      lastNow = value
      return value
    } catch {
      clockFailed = true
      return null
    }
  }

  function randomToken(bytes = 32) {
    const value = randomBytes(bytes)
    if (!Buffer.isBuffer(value) || value.length !== bytes) throw new TypeError('random-source-invalid')
    return value.toString('hex')
  }

  function meetingState(meeting, current) {
    if (meeting.revoked) return 'revoked'
    if (current >= meeting.expiresAt) return 'expired'
    if (meeting.paused) return 'paused'
    return null
  }

  function reconnectState(meeting, current) {
    if (meeting.revoked) return 'revoked'
    if (current >= meeting.expiresAt) return 'expired'
    return null
  }

  function ownerIsLive(meeting, current) {
    return meeting.owner !== null && current - meeting.owner.lastHeartbeatAt < disconnectAfterMs
  }

  function ownerWithinReconnectWindow(meeting, current) {
    return meeting.owner !== null && current - meeting.owner.lastHeartbeatAt < reconnectWindowMs
  }

  function compareToken(token, expectedHash) {
    return typeof token === 'string' && equalDigest(digest(token), expectedHash)
  }

  function grantFor(meetingId) {
    return typeof meetingId === 'string' ? meetings.get(meetingId) : undefined
  }

  function clearInflight(meeting) {
    meeting.inflight.clear()
  }

  function extendResume(meeting, current) {
    if (!meeting.resume) return
    meeting.resume.expiresAt = Math.max(
      meeting.resume.expiresAt,
      Math.min(current + resumeTtlMs, meeting.expiresAt),
    )
  }

  function addStandby(meeting, current, pageInstanceId, generationId, resumeHash = null, profileId = null) {
    for (const [standbyId, standby] of meeting.standbys) {
      if (current >= standby.expiresAt) meeting.standbys.delete(standbyId)
    }
    if (meeting.standbys.size >= maxStandbysPerMeeting) return denied('standby-capacity')
    const standbyId = randomToken(16)
    const activationTicket = profileId ? randomToken() : null
    meeting.standbys.set(standbyId, {
      pageInstanceId,
      generationId,
      resumeHash,
      profileId,
      activationHash: activationTicket ? digest(activationTicket) : null,
      expiresAt: Math.min(current + resumeTtlMs, meeting.expiresAt),
    })
    return { status: 'standby', standbyId,
      ...(activationTicket ? { standbyActivationTicket: activationTicket,
        standbyExpiresAt: Math.min(current + resumeTtlMs, meeting.expiresAt) } : {}) }
  }

  function activate(meeting, current, pageInstanceId, generationId, consumedResumeHash = null, profileId = null,
    responseStatus = 'active') {
    meeting.ownerEpoch += 1
    meeting.grantEpoch += 1
    if (consumedResumeHash) meeting.previousResumeHash = consumedResumeHash
    clearInflight(meeting)

    const ownerToken = randomToken()
    const resumeTicket = randomToken()
    meeting.owner = {
      pageInstanceId,
      generationId,
      profileId,
      tokenHash: digest(ownerToken),
      lastHeartbeatAt: current,
      leaseEpoch: meeting.ownerEpoch,
    }
    meeting.resume = {
      hash: digest(resumeTicket),
      expiresAt: Math.min(current + resumeTtlMs, meeting.expiresAt),
      pending: 0,
      contested: false,
    }
    meeting.standbys.clear()
    return {
      status: responseStatus,
      permission: meeting.paused ? 'paused' : 'active',
      meetingId: meeting.meetingId,
      workspaceId: meeting.workspaceId,
      actorId: meeting.actorId,
      ownerToken,
      resumeTicket,
      leaseEpoch: meeting.ownerEpoch,
      grantEpoch: meeting.grantEpoch,
      heartbeatIntervalMs,
    }
  }

  function createGrant(input) {
    assertExactFields(input, new Set(['workspaceId', 'expiresAt', 'profileId']))
    requireString(input.workspaceId, 'workspaceId')
    if (input.profileId !== undefined) requireString(input.profileId, 'profileId')
    const current = readNow()
    if (current === null) throw new Error('clock-invalid')
    if (!Number.isFinite(input.expiresAt) || input.expiresAt <= current || input.expiresAt - current > maxGrantTtlMs) {
      throw new TypeError('expiresAt-invalid')
    }
    if (meetings.size >= maxMeetings) throw new Error('capacity')

    let meetingId = null
    for (let attempt = 0; attempt < maxIdGenerationAttempts; attempt += 1) {
      const candidate = randomToken(16)
      if (!meetings.has(candidate)) {
        meetingId = candidate
        break
      }
    }
    if (meetingId === null) throw new Error('random-collision')
    const meeting = {
      meetingId,
      workspaceId: input.workspaceId,
      actorId,
      profileId: input.profileId ?? null,
      expiresAt: input.expiresAt,
      grantEpoch: 1,
      ownerEpoch: 0,
      paused: false,
      revoked: false,
      owner: null,
      challenge: null,
      resume: null,
      previousResumeHash: null,
      standbys: new Map(),
      inflight: new Map(),
    }
    meetings.set(meetingId, meeting)
    return Object.freeze({
      meetingId,
      workspaceId: meeting.workspaceId,
      actorId: meeting.actorId,
      grantEpoch: meeting.grantEpoch,
      expiresAt: meeting.expiresAt,
    })
  }

  function issuePairingChallenge({ meetingId }) {
    const current = readNow()
    if (current === null) return denied('clock-invalid')
    const meeting = grantFor(meetingId)
    if (!meeting) return denied('unknown-meeting')
    const state = meetingState(meeting, current)
    if (state) return denied(state)

    const challenge = randomToken()
    meeting.challenge = {
      hash: digest(challenge),
      expiresAt: current + challengeTtlMs,
      attemptsRemaining: challengeAttempts,
      state: 'available',
      busy: false,
    }
    return Object.freeze({ challenge, expiresAt: current + challengeTtlMs, attemptsRemaining: challengeAttempts })
  }

  async function checkProof(payload) {
    try {
      return await verifyProof(payload) === true
    } catch {
      return false
    }
  }

  async function attachOwner({ meetingId, pageInstanceId, generationId, challenge, proof, profileId = null }) {
    requireString(pageInstanceId, 'pageInstanceId')
    requireString(generationId, 'generationId')
    const current = readNow()
    if (current === null) return denied('clock-invalid')
    const meeting = grantFor(meetingId)
    if (!meeting) return denied('unknown-meeting')
    const grantState = meetingState(meeting, current)
    if (grantState) return denied(grantState)
    if (meeting.profileId && profileId !== meeting.profileId) return denied('profile-mismatch')
    const pairing = meeting.challenge
    const expectedGrantEpoch = meeting.grantEpoch
    const expectedOwnerEpoch = meeting.ownerEpoch
    if (!pairing) return denied('challenge-missing')
    if (pairing.state === 'consumed') return denied('challenge-consumed')
    if (pairing.state === 'exhausted') return denied('challenge-exhausted', { attemptsRemaining: 0 })
    if (pairing.busy) return denied('challenge-in-use')
    if (current >= pairing.expiresAt) {
      pairing.state = 'expired'
      return denied('challenge-expired')
    }

    if (!compareToken(challenge, pairing.hash)) {
      pairing.attemptsRemaining -= 1
      if (pairing.attemptsRemaining === 0) pairing.state = 'exhausted'
      return denied(pairing.state === 'exhausted' ? 'challenge-exhausted' : 'invalid-challenge', {
        attemptsRemaining: pairing.attemptsRemaining,
      })
    }

    pairing.busy = true
    const verified = await checkProof({
      purpose: 'pair-owner', proof, challenge, meetingId,
      workspaceId: meeting.workspaceId, actorId: meeting.actorId,
      pageInstanceId, generationId, profileId,
    })
    const checkedAt = readNow()
    pairing.busy = false
    if (checkedAt === null) return denied('clock-invalid')
    if (meeting.challenge !== pairing) return denied('challenge-superseded')
    const checkedGrantState = meetingState(meeting, checkedAt)
    if (checkedGrantState) return denied(checkedGrantState)
    if (meeting.grantEpoch !== expectedGrantEpoch) return denied('stale-epoch')
    if (meeting.ownerEpoch !== expectedOwnerEpoch) return denied('owner-changed')
    if (checkedAt >= pairing.expiresAt) {
      pairing.state = 'expired'
      return denied('challenge-expired')
    }
    if (!verified) {
      pairing.attemptsRemaining -= 1
      if (pairing.attemptsRemaining === 0) pairing.state = 'exhausted'
      return denied('proof-rejected')
    }
    pairing.state = 'consumed'

    if (ownerIsLive(meeting, checkedAt)) {
      return addStandby(meeting, checkedAt, pageInstanceId, generationId, null, profileId)
    }
    return activate(meeting, checkedAt, pageInstanceId, generationId, null, profileId)
  }

  async function resumeOwner({ meetingId, pageInstanceId, generationId, resumeTicket, proof, profileId = null }) {
    requireString(pageInstanceId, 'pageInstanceId')
    requireString(generationId, 'generationId')
    const current = readNow()
    if (current === null) return denied('clock-invalid')
    const meeting = grantFor(meetingId)
    if (!meeting) return denied('unknown-meeting')
    const grantState = reconnectState(meeting, current)
    if (grantState) return denied(grantState)
    if (meeting.profileId && profileId !== meeting.profileId) return denied('profile-mismatch')
    const presentedHash = typeof resumeTicket === 'string' ? digest(resumeTicket) : null
    if (equalDigest(presentedHash, meeting.previousResumeHash)) return denied('resume-consumed')
    const resume = meeting.resume
    const expectedGrantEpoch = meeting.grantEpoch
    const expectedOwnerEpoch = meeting.ownerEpoch
    if (!resume || !equalDigest(presentedHash, resume.hash)) return denied('resume-invalid')
    if (current >= resume.expiresAt || !ownerWithinReconnectWindow(meeting, current)) return denied('resume-expired')
    if (resume.pending > 0) resume.contested = true
    if (resume.pending >= maxStandbysPerMeeting) return denied('standby-capacity')
    resume.pending += 1
    const verified = await checkProof({
      purpose: 'resume-owner', proof, meetingId,
      workspaceId: meeting.workspaceId, actorId: meeting.actorId,
      pageInstanceId, generationId, profileId,
    })
    const checkedAt = readNow()
    resume.pending -= 1
    if (checkedAt === null) return denied('clock-invalid')
    const checkedGrantState = reconnectState(meeting, checkedAt)
    if (checkedGrantState) return denied(checkedGrantState)
    if (meeting.resume !== resume) return denied('resume-consumed')
    if (meeting.grantEpoch !== expectedGrantEpoch) return denied('stale-epoch')
    if (meeting.ownerEpoch !== expectedOwnerEpoch) return denied('owner-changed')
    if (!verified) return denied('proof-rejected')
    if (checkedAt >= resume.expiresAt || !ownerWithinReconnectWindow(meeting, checkedAt)) return denied('resume-expired')

    if (ownerIsLive(meeting, checkedAt) || resume.contested) {
      return addStandby(meeting, checkedAt, pageInstanceId, generationId, resume.hash, profileId)
    }
    return activate(meeting, checkedAt, pageInstanceId, generationId, resume.hash, profileId,
      meeting.paused ? 'attached' : 'active')
  }

  function activateStandby({ meetingId, standbyId, standbyActivationTicket, profileId }) {
    const current = readNow()
    if (current === null) return denied('clock-invalid')
    const meeting = grantFor(meetingId)
    if (!meeting) return denied('unknown-meeting')
    const grantState = reconnectState(meeting, current)
    if (grantState) return denied(grantState)
    const standby = meeting.standbys.get(standbyId)
    if (!standby) return denied('standby-invalid')
    if (current >= standby.expiresAt) {
      meeting.standbys.delete(standbyId)
      return denied('standby-expired')
    }
    if (standby.activationHash && (!compareToken(standbyActivationTicket, standby.activationHash) ||
        profileId !== standby.profileId)) return denied('standby-ticket-invalid')
    meeting.standbys.delete(standbyId)
    return activate(
      meeting,
      current,
      standby.pageInstanceId,
      standby.generationId,
      standby.resumeHash ?? meeting.resume?.hash,
      standby.profileId,
      meeting.paused ? 'attached' : 'active',
    )
  }

  async function reattachOwner({ meetingId, pageInstanceId, generationId, leaseEpoch, ownerToken, proof,
    profileId = null, commitGuard = () => true }) {
    requireString(pageInstanceId, 'pageInstanceId')
    requireString(generationId, 'generationId')
    const current = readNow()
    if (current === null) return denied('clock-invalid')
    const meeting = grantFor(meetingId)
    if (!meeting) return denied('unknown-meeting')
    const grantState = reconnectState(meeting, current)
    if (grantState) return denied(grantState)
    const owner = meeting.owner
    const expectedGrantEpoch = meeting.grantEpoch
    const expectedOwnerEpoch = meeting.ownerEpoch
    if (!owner || !compareToken(ownerToken, owner.tokenHash) || owner.leaseEpoch !== leaseEpoch ||
        owner.pageInstanceId !== pageInstanceId || owner.generationId !== generationId) return denied('owner-changed')
    if (meeting.profileId && profileId !== meeting.profileId) return denied('profile-mismatch')
    const verified = await checkProof({ purpose: 'reattach-owner', proof, meetingId,
      workspaceId: meeting.workspaceId, actorId: meeting.actorId, pageInstanceId, generationId,
      leaseEpoch, profileId })
    const checkedAt = readNow()
    if (checkedAt === null) return denied('clock-invalid')
    const checkedState = reconnectState(meeting, checkedAt)
    if (checkedState) return denied(checkedState)
    if (meeting.owner !== owner || meeting.grantEpoch !== expectedGrantEpoch ||
        meeting.ownerEpoch !== expectedOwnerEpoch || !compareToken(ownerToken, owner.tokenHash)) return denied('owner-changed')
    if (!verified) return denied('proof-rejected')
    let canCommit = false
    try { canCommit = commitGuard() === true } catch {}
    if (!canCommit) return denied('commit-aborted')
    return activate(meeting, checkedAt, pageInstanceId, generationId, meeting.resume?.hash, profileId,
      meeting.paused ? 'attached' : 'active')
  }

  async function reopenOwner({ meetingId, pageInstanceId, generationId, proof, profileId,
    commitGuard = () => true }) {
    requireString(pageInstanceId, 'pageInstanceId')
    requireString(generationId, 'generationId')
    requireString(profileId, 'profileId')
    const current = readNow()
    if (current === null) return denied('clock-invalid')
    const meeting = grantFor(meetingId)
    if (!meeting) return denied('unknown-meeting')
    const grantState = reconnectState(meeting, current)
    if (grantState) return denied(grantState)
    if (meeting.profileId !== profileId) return denied('profile-mismatch')
    const owner = meeting.owner
    const expectedGrantEpoch = meeting.grantEpoch
    const expectedOwnerEpoch = meeting.ownerEpoch
    const verified = await checkProof({ purpose: 'reopen-owner', proof, meetingId,
      workspaceId: meeting.workspaceId, actorId: meeting.actorId, pageInstanceId, generationId, profileId })
    const checkedAt = readNow()
    if (checkedAt === null) return denied('clock-invalid')
    const checkedState = reconnectState(meeting, checkedAt)
    if (checkedState) return denied(checkedState)
    if (!verified) return denied('proof-rejected')
    let canCommit = false
    try { canCommit = commitGuard() === true } catch {}
    if (!canCommit) return denied('commit-aborted')
    if (meeting.owner !== owner || meeting.grantEpoch !== expectedGrantEpoch || meeting.ownerEpoch !== expectedOwnerEpoch ||
        ownerIsLive(meeting, checkedAt)) {
      if (ownerIsLive(meeting, checkedAt)) {
        return addStandby(meeting, checkedAt, pageInstanceId, generationId, null, profileId)
      }
      return denied('owner-changed')
    }
    return activate(meeting, checkedAt, pageInstanceId, generationId, meeting.resume?.hash, profileId,
      meeting.paused ? 'attached' : 'active')
  }

  function heartbeat({ meetingId, ownerToken }) {
    const current = readNow()
    if (current === null) return denied('clock-invalid')
    const meeting = grantFor(meetingId)
    if (!meeting) return denied('unknown-meeting')
    const grantState = reconnectState(meeting, current)
    if (grantState) return denied(grantState)
    if (!meeting.owner || !compareToken(ownerToken, meeting.owner.tokenHash)) return denied('owner-changed')
    if (!ownerIsLive(meeting, current)) return denied('disconnected')
    if (!ownerWithinReconnectWindow(meeting, current)) return denied('reconnect-expired')
    meeting.owner.lastHeartbeatAt = current
    extendResume(meeting, current)
    return {
      status: meeting.paused ? 'attached' : 'active', permission: meeting.paused ? 'paused' : 'active',
      leaseEpoch: meeting.ownerEpoch,
      nextHeartbeatInMs: heartbeatIntervalMs,
    }
  }

  function inspectOwner({ meetingId, workspaceId, ownerToken }) {
    const current = readNow()
    if (current === null) return deliveryDenied('clock-invalid')
    const meeting = grantFor(meetingId)
    if (!meeting) return deliveryDenied('unknown-meeting')
    if (workspaceId !== meeting.workspaceId) return deliveryDenied('wrong-workspace')
    const grantState = meetingState(meeting, current)
    if (grantState) return deliveryDenied(grantState)
    if (!meeting.owner || !compareToken(ownerToken, meeting.owner.tokenHash)) return deliveryDenied('owner-changed')
    if (!ownerIsLive(meeting, current)) return deliveryDenied('disconnected')
    return {
      allowed: true,
      actorId: meeting.actorId,
      grantEpoch: meeting.grantEpoch,
      leaseEpoch: meeting.ownerEpoch,
      expiresAt: meeting.expiresAt,
    }
  }

  function inspectRoute({ meetingId, workspaceId }) {
    const current = readNow()
    if (current === null) return deliveryDenied('clock-invalid')
    const meeting = grantFor(meetingId)
    if (!meeting) return deliveryDenied('unknown-meeting')
    if (workspaceId !== meeting.workspaceId) return deliveryDenied('wrong-workspace')
    const grantState = meetingState(meeting, current)
    if (grantState) return { allowed: false, reason: grantState, grantEpoch: meeting.grantEpoch }
    if (!meeting.owner) return deliveryDenied('owner-missing')
    if (!ownerIsLive(meeting, current)) return deliveryDenied('disconnected')
    return {
      allowed: true,
      actorId: meeting.actorId,
      grantEpoch: meeting.grantEpoch,
      leaseEpoch: meeting.ownerEpoch,
      expiresAt: meeting.expiresAt,
    }
  }

  function beginDelivery({ meetingId, ownerToken, workspaceId, requestId, deadline }) {
    const current = readNow()
    if (current === null) return deliveryDenied('clock-invalid')
    const meeting = grantFor(meetingId)
    if (!meeting) return deliveryDenied('unknown-meeting')
    if (workspaceId !== meeting.workspaceId) return deliveryDenied('wrong-workspace')
    const grantState = meetingState(meeting, current)
    if (grantState) return deliveryDenied(grantState)
    if (!meeting.owner || !compareToken(ownerToken, meeting.owner.tokenHash)) return deliveryDenied('owner-changed')
    if (!ownerIsLive(meeting, current)) return deliveryDenied('disconnected')
    if (typeof requestId !== 'string' || requestId.length === 0 || requestId.length > 128) return deliveryDenied('request-invalid')
    if (!Number.isFinite(deadline) || deadline <= current || deadline > meeting.expiresAt) return deliveryDenied('deadline-invalid')
    for (const [inflightId, record] of meeting.inflight) {
      if (record.consumed || current >= record.deadline ||
          record.grantEpoch !== meeting.grantEpoch || record.ownerEpoch !== meeting.ownerEpoch) {
        meeting.inflight.delete(inflightId)
      }
    }
    if (meeting.inflight.has(requestId)) return deliveryDenied('duplicate-request')
    if (meeting.inflight.size >= maxInflightPerMeeting) return deliveryDenied('inflight-capacity')

    const ticket = Object.freeze(Object.create(null))
    const record = {
      meetingId, requestId, deadline,
      grantEpoch: meeting.grantEpoch,
      ownerEpoch: meeting.ownerEpoch,
      consumed: false,
    }
    deliveryTickets.set(ticket, record)
    meeting.inflight.set(requestId, record)
    return { allowed: true, ticket }
  }

  function inspectDelivery(ticket) {
    const current = readNow()
    if (current === null) return deliveryDenied('clock-invalid')
    const record = deliveryTickets.get(ticket)
    if (!record || record.consumed) return deliveryDenied('invalid-ticket')
    const meeting = grantFor(record.meetingId)
    if (!meeting) return deliveryDenied('unknown-meeting')
    if (meeting.revoked) return deliveryDenied('revoked')
    if (current >= meeting.expiresAt) return deliveryDenied('expired')
    if (meeting.paused) return deliveryDenied('paused')
    if (record.ownerEpoch !== meeting.ownerEpoch) return deliveryDenied('owner-changed')
    if (record.grantEpoch !== meeting.grantEpoch) return deliveryDenied('stale-epoch')
    if (current >= record.deadline) return deliveryDenied('deadline-expired')
    if (!meeting.owner || !ownerIsLive(meeting, current)) return deliveryDenied('disconnected')
    if (meeting.inflight.get(record.requestId) !== record) return deliveryDenied('superseded-ticket')
    return { allowed: true }
  }

  function commitDelivery(ticket) {
    const result = inspectDelivery(ticket)
    const record = deliveryTickets.get(ticket)
    if (record) {
      record.consumed = true
      const meeting = meetings.get(record.meetingId)
      if (meeting?.inflight.get(record.requestId) === record) meeting.inflight.delete(record.requestId)
    }
    return result
  }

  function pause({ meetingId }) {
    const current = readNow()
    if (current === null) return denied('clock-invalid')
    const meeting = grantFor(meetingId)
    if (!meeting) return denied('unknown-meeting')
    if (meeting.revoked) return denied('revoked')
    if (current >= meeting.expiresAt) return denied('expired')
    if (!meeting.paused) {
      meeting.paused = true
      meeting.grantEpoch += 1
      clearInflight(meeting)
    }
    return { status: 'paused', grantEpoch: meeting.grantEpoch }
  }

  function resumeGrant({ meetingId }) {
    const current = readNow()
    if (current === null) return denied('clock-invalid')
    const meeting = grantFor(meetingId)
    if (!meeting) return denied('unknown-meeting')
    if (meeting.revoked) return denied('revoked')
    if (current >= meeting.expiresAt) return denied('expired')
    if (meeting.paused) {
      meeting.paused = false
      meeting.grantEpoch += 1
      clearInflight(meeting)
    }
    return { status: 'active', grantEpoch: meeting.grantEpoch }
  }

  function revoke({ meetingId }) {
    const current = readNow()
    if (current === null) return denied('clock-invalid')
    const meeting = grantFor(meetingId)
    if (!meeting) return denied('unknown-meeting')
    if (!meeting.revoked) {
      meeting.revoked = true
      meeting.grantEpoch += 1
      meeting.ownerEpoch += 1
      meeting.standbys.clear()
      clearInflight(meeting)
    }
    return { status: 'revoked', grantEpoch: meeting.grantEpoch }
  }

  function status({ meetingId }) {
    const current = readNow()
    if (current === null) return denied('clock-invalid')
    const meeting = grantFor(meetingId)
    if (!meeting) return denied('unknown-meeting')
    const grantState = meetingState(meeting, current)
    if (grantState) return { status: grantState }
    if (!meeting.owner) return { status: 'waiting-owner' }
    return {
      status: ownerIsLive(meeting, current) ? 'active' : 'disconnected',
      workspaceId: meeting.workspaceId,
      actorId: meeting.actorId,
      expiresAt: meeting.expiresAt,
      grantEpoch: meeting.grantEpoch,
      leaseEpoch: meeting.ownerEpoch,
    }
  }

  return Object.freeze({
    createGrant,
    issuePairingChallenge,
    attachOwner,
    resumeOwner,
    reattachOwner,
    reopenOwner,
    activateStandby,
    heartbeat,
    inspectOwner,
    inspectRoute,
    beginDelivery,
    inspectDelivery,
    commitDelivery,
    pause,
    resumeGrant,
    revoke,
    status,
  })
}
