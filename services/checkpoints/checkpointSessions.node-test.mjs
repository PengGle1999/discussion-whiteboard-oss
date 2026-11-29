import test from 'node:test'
import assert from 'node:assert/strict'
import { createCheckpointSessions } from './checkpointSessions.mjs'

const clientId = '11111111-1111-4111-8111-111111111111'
const otherClientId = '22222222-2222-4222-8222-222222222222'
const requestId = '33333333-3333-4333-8333-333333333333'

function setup() {
  let now = 1_000
  const codes = []
  let randomCounter = 1
  const sessions = createCheckpointSessions({
    now: () => now,
    randomBytes: size => Buffer.alloc(size, randomCounter++),
    randomUUID: () => `${String(randomCounter++).padStart(8, '0')}-1111-4111-8111-111111111111`,
    onPairingCode: value => codes.push(value),
  })
  return { sessions, codes, advance: value => { now += value } }
}

test('challenge hides the six-digit code and pairing is one-time', () => {
  const { sessions, codes } = setup()
  const challenge = sessions.createChallenge()
  assert.deepEqual(Object.keys(challenge).sort(), ['challengeId', 'expiresAt'])
  assert.match(codes[0].pairingCode, /^\d{6}$/)
  assert.throws(() => sessions.pair({ challengeId: challenge.challengeId, pairingCode: '000000', clientId }), /pairing-required/)
  const paired = sessions.pair({ challengeId: challenge.challengeId, pairingCode: codes[0].pairingCode, clientId })
  assert.equal(sessions.authorizeRead(paired.token).clientId, clientId)
  assert.throws(() => sessions.pair({ challengeId: challenge.challengeId, pairingCode: codes[0].pairingCode, clientId }), /pairing-required/)
})

test('challenge, idle session and absolute session expiry fail closed', () => {
  const expiredChallenge = setup()
  const challenge = expiredChallenge.sessions.createChallenge()
  expiredChallenge.advance(120_001)
  assert.throws(() => expiredChallenge.sessions.pair({ challengeId: challenge.challengeId, pairingCode: expiredChallenge.codes[0].pairingCode, clientId }), /pairing-required/)

  const idle = setup()
  const idleChallenge = idle.sessions.createChallenge()
  const idlePair = idle.sessions.pair({ challengeId: idleChallenge.challengeId, pairingCode: idle.codes[0].pairingCode, clientId })
  idle.advance(30 * 60 * 1_000 + 1)
  assert.throws(() => idle.sessions.authorizeRead(idlePair.token), /session-expired/)

  const absolute = setup()
  const absoluteChallenge = absolute.sessions.createChallenge()
  const absolutePair = absolute.sessions.pair({ challengeId: absoluteChallenge.challengeId, pairingCode: absolute.codes[0].pairingCode, clientId })
  for (let index = 0; index < 16; index += 1) {
    absolute.advance(29 * 60 * 1_000)
    absolute.sessions.authorizeRead(absolutePair.token)
  }
  absolute.advance(17 * 60 * 1_000)
  assert.throws(() => absolute.sessions.authorizeRead(absolutePair.token), /session-expired/)
})

test('only one controller mutates unless takeover is explicit', () => {
  const { sessions, codes } = setup()
  const first = sessions.createChallenge()
  const firstSession = sessions.pair({ challengeId: first.challengeId, pairingCode: codes[0].pairingCode, clientId })
  const second = sessions.createChallenge()
  const secondSession = sessions.pair({ challengeId: second.challengeId, pairingCode: codes[1].pairingCode, clientId: otherClientId })
  assert.equal(sessions.claimController(firstSession.token, false).clientId, clientId)
  assert.throws(() => sessions.claimController(secondSession.token, false), /controller-claimed/)
  assert.equal(sessions.claimController(secondSession.token, true).clientId, otherClientId)
  assert.throws(() => sessions.authorizeMutation(firstSession.token, requestId, 'draft:create', 'a'), /controller-required/)
})

test('same mutation replay returns the remembered result while changed payload conflicts', () => {
  const { sessions, codes } = setup()
  const challenge = sessions.createChallenge()
  const paired = sessions.pair({ challengeId: challenge.challengeId, pairingCode: codes[0].pairingCode, clientId })
  sessions.claimController(paired.token, false)
  const authorization = sessions.authorizeMutation(paired.token, requestId, 'draft:create', 'hash-a')
  assert.equal(authorization.replayed, false)
  assert.throws(() => sessions.authorizeMutation(paired.token, requestId, 'draft:create', 'hash-a'), /request-replayed/)
  sessions.rememberResult(authorization.reservation, { status: 'ok' })
  assert.deepEqual(sessions.authorizeMutation(paired.token, requestId, 'draft:create', 'hash-a'), {
    clientId, replayed: true, result: { status: 'ok' },
  })
  assert.throws(() => sessions.authorizeMutation(paired.token, requestId, 'draft:create', 'hash-b'), /request-replayed/)
  assert.equal(sessions.authorizeMutation(paired.token, requestId, 'draft:commit', 'hash-b').replayed, false)
})

test('a failed controller claim keeps its request pending while a successful takeover can replay', () => {
  const { sessions, codes } = setup()
  const firstChallenge = sessions.createChallenge()
  const first = sessions.pair({ challengeId: firstChallenge.challengeId,
    pairingCode: codes[0].pairingCode, clientId })
  const secondChallenge = sessions.createChallenge()
  const second = sessions.pair({ challengeId: secondChallenge.challengeId,
    pairingCode: codes[1].pairingCode, clientId: otherClientId })
  sessions.claimController(first.token, false)
  const blocked = sessions.authorizeClaim(second.token, requestId, 'claim-false')
  assert.throws(() => sessions.claimController(second.token, false), /controller-claimed/)
  assert.throws(() => sessions.authorizeClaim(second.token, requestId, 'claim-false'), /request-replayed/)

  const takeoverId = '55555555-5555-4555-8555-555555555555'
  const allowed = sessions.authorizeClaim(second.token, takeoverId, 'claim-true')
  const result = sessions.claimController(second.token, true)
  sessions.rememberResult(allowed.reservation, result)
  assert.deepEqual(sessions.authorizeClaim(second.token, takeoverId, 'claim-true'), {
    clientId: otherClientId, replayed: true, result: { clientId: otherClientId },
  })
  assert.equal(blocked.replayed, false)
})

test('close invalidates all sessions and replay cache is bounded', () => {
  const { sessions, codes } = setup()
  const challenge = sessions.createChallenge()
  const paired = sessions.pair({ challengeId: challenge.challengeId, pairingCode: codes[0].pairingCode, clientId })
  sessions.claimController(paired.token, false)
  for (let index = 0; index < 1_025; index += 1) {
    const id = `${index.toString(16).padStart(8, '0')}-1111-4111-8111-111111111111`
    const authorization = sessions.authorizeMutation(paired.token, id, 'draft:create', String(index))
    sessions.rememberResult(authorization.reservation, index)
  }
  const oldest = '00000000-1111-4111-8111-111111111111'
  assert.equal(sessions.authorizeMutation(paired.token, oldest, 'draft:create', '0').replayed, false)
  sessions.close()
  assert.throws(() => sessions.authorizeRead(paired.token), /session-expired/)
})

test('replay capacity never evicts a pending authorized operation', () => {
  const { sessions, codes } = setup()
  const challenge = sessions.createChallenge()
  const paired = sessions.pair({ challengeId: challenge.challengeId,
    pairingCode: codes[0].pairingCode, clientId })
  sessions.claimController(paired.token, false)
  let first
  for (let index = 0; index < 1_024; index += 1) {
    const id = `${index.toString(16).padStart(8, '0')}-1111-4111-8111-111111111111`
    const authorization = sessions.authorizeMutation(paired.token, id, 'cleanup', String(index))
    if (index === 0) first = authorization
  }
  const overflow = 'ffffffff-1111-4111-8111-111111111111'
  assert.throws(() => sessions.authorizeMutation(paired.token, overflow, 'cleanup', 'overflow'),
    /request-replayed/)
  assert.throws(() => sessions.authorizeMutation(paired.token,
    '00000001-1111-4111-8111-111111111111', 'cleanup', '1'), /request-replayed/)
  sessions.rememberResult(first.reservation, { status: 'complete' })
  assert.equal(sessions.authorizeMutation(paired.token, overflow, 'cleanup', 'overflow').replayed, false)
})
