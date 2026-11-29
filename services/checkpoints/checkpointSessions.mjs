import { randomBytes as nodeRandomBytes, randomUUID as nodeRandomUUID, timingSafeEqual } from 'node:crypto'

const CHALLENGE_TTL_MS = 120_000
const SESSION_IDLE_TTL_MS = 30 * 60_000
const SESSION_ABSOLUTE_TTL_MS = 8 * 60 * 60_000
const REPLAY_LIMIT = 1_024

function stableError(code) { return new Error(code) }

export function createCheckpointSessions({
  now = Date.now,
  randomBytes = nodeRandomBytes,
  randomUUID = nodeRandomUUID,
  onPairingCode = () => {},
} = {}) {
  const challenges = new Map()
  const sessions = new Map()
  const requestResults = new Map()
  const reservations = new WeakMap()
  let activeController = null
  let closed = false

  function instant(milliseconds) { return new Date(milliseconds).toISOString() }
  function pairingCode() {
    const value = randomBytes(4).readUInt32BE(0) % 1_000_000
    return String(value).padStart(6, '0')
  }
  function createChallenge() {
    if (closed) throw stableError('session-expired')
    const challengeId = randomUUID()
    const expiresAtMs = now() + CHALLENGE_TTL_MS
    const code = pairingCode()
    challenges.set(challengeId, { code, expiresAtMs, used: false })
    onPairingCode({ challengeId, pairingCode: code, expiresAt: instant(expiresAtMs) })
    return { challengeId, expiresAt: instant(expiresAtMs) }
  }
  function sameCode(actual, expected) {
    const left = Buffer.from(String(actual))
    const right = Buffer.from(expected)
    return left.length === right.length && timingSafeEqual(left, right)
  }
  function pair({ challengeId, pairingCode: code, clientId }) {
    const challenge = challenges.get(challengeId)
    if (!challenge || challenge.used || now() > challenge.expiresAtMs || !sameCode(code, challenge.code)) {
      throw stableError('pairing-required')
    }
    challenge.used = true
    challenges.delete(challengeId)
    const token = randomBytes(32).toString('hex')
    const createdAtMs = now()
    sessions.set(token, { clientId, createdAtMs, lastSeenAtMs: createdAtMs })
    return { token, idleExpiresAt: instant(createdAtMs + SESSION_IDLE_TTL_MS), absoluteExpiresAt: instant(createdAtMs + SESSION_ABSOLUTE_TTL_MS) }
  }
  function requireSession(token) {
    const session = sessions.get(token)
    const current = now()
    if (closed || !session
      || current - session.lastSeenAtMs > SESSION_IDLE_TTL_MS
      || current - session.createdAtMs > SESSION_ABSOLUTE_TTL_MS) {
      if (session) sessions.delete(token)
      if (activeController === token) activeController = null
      throw stableError('session-expired')
    }
    session.lastSeenAtMs = current
    return session
  }
  function authorizeRead(token) {
    const session = requireSession(token)
    return { clientId: session.clientId }
  }
  function claimController(token, takeover = false) {
    const session = requireSession(token)
    if (activeController && activeController !== token) {
      try { requireSession(activeController) } catch { activeController = null }
    }
    if (activeController && activeController !== token && !takeover) throw stableError('controller-claimed')
    activeController = token
    return { clientId: session.clientId }
  }
  function replayKey(requestId, operation) { return `${operation}:${requestId}` }
  function authorizeMutation(token, requestId, operation, payloadHash) {
    const session = requireSession(token)
    if (activeController !== token) throw stableError('controller-required')
    return authorizeReplay(session, token, requestId, operation, payloadHash)
  }
  function authorizeClaim(token, requestId, payloadHash) {
    const session = requireSession(token)
    return authorizeReplay(session, token, requestId, 'control:claim', payloadHash)
  }
  function authorizeReplay(session, token, requestId, operation, payloadHash) {
    const key = replayKey(requestId, operation)
    const saved = requestResults.get(key)
    if (saved) {
      if (saved.token !== token || saved.payloadHash !== payloadHash) throw stableError('request-replayed')
      if (saved.status === 'pending') throw stableError('request-replayed')
      return { clientId: session.clientId, replayed: true, result: saved.result }
    }
    while (requestResults.size >= REPLAY_LIMIT) {
      const completed = [...requestResults].find(([, item]) => item.status === 'completed')
      if (!completed) throw stableError('request-replayed')
      requestResults.delete(completed[0])
    }
    const reservation = Object.freeze(Object.create(null))
    requestResults.set(key, { token, payloadHash, status: 'pending', result: null, reservation })
    reservations.set(reservation, key)
    return { clientId: session.clientId, replayed: false, reservation }
  }
  function rememberResult(reservation, result) {
    const key = reservations.get(reservation)
    if (!key) throw stableError('request-replayed')
    const existing = requestResults.get(key)
    if (!existing || existing.status !== 'pending' || existing.reservation !== reservation) {
      throw stableError('request-replayed')
    }
    requestResults.set(key, { token: existing.token, payloadHash: existing.payloadHash,
      status: 'completed', result, reservation: null })
    reservations.delete(reservation)
  }
  function close() {
    closed = true
    challenges.clear()
    sessions.clear()
    requestResults.clear()
    activeController = null
  }
  return Object.freeze({
    createChallenge,
    pair,
    authorizeRead,
    authorizeClaim,
    authorizeMutation,
    claimController,
    rememberResult,
    close,
  })
}
