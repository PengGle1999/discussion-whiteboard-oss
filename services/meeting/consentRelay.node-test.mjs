import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createConsentRelay, relayThreadFromMetadata } from './consentRelay.mjs'

const thread = '01a0e8b0-3c6f-7c20-9ca7-8f4ff52a5f18'
test('permission events queue behind a running relay, deduplicate and cancel by scope', async () => {
  const sent = []; let finish
  const relay = createConsentRelay({ send: event => {
    sent.push(event)
    return sent.length === 1 ? new Promise(resolve => { finish = resolve }) : Promise.resolve({ status: 'accepted' })
  } })
  relay.fire({ meetingId: 'm', threadId: thread, valid: () => true })
  await new Promise(resolve => setImmediate(resolve))
  const added = { meetingId: 'm', eventId: 'add:1', permission: 'addition', threadId: thread, valid: () => true }
  assert.equal(relay.fire(added), true)
  assert.equal(relay.fire(added), false)
  relay.fire({ ...added, eventId: 'modify:1', permission: 'modification' })
  relay.cancel('m', 'modification')
  finish({ status: 'accepted' })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(sent.map(e => e.permission), [undefined, 'addition'])
  relay.close()
})
test('only unambiguous executor thread metadata binds a relay', () => {
  assert.equal(relayThreadFromMetadata({ 'openai/threadId': thread }), thread)
  assert.equal(relayThreadFromMetadata({ 'openai/threadId': thread, threadId: 'another' }), null)
  assert.equal(relayThreadFromMetadata({ threadId: 'bad\nmessage' }), null)
  assert.equal(relayThreadFromMetadata({}), null)
  assert.equal(relayThreadFromMetadata({ 'x-codex-turn-metadata': JSON.stringify({ thread_id: thread }) }), thread)
})

test('grant expiry aborts a running sender and late completion cannot change the receipt', async () => {
  let finish, signal
  const relay = createConsentRelay({ timeoutMs: 100, send: event => {
    signal = event.signal
    return new Promise(resolve => { finish = resolve })
  } })
  relay.fire({ meetingId: 'short', threadId: thread, valid: () => true, ttlMs: 10 })
  await new Promise(resolve => setTimeout(resolve, 25))
  assert.equal(signal.aborted, true)
  assert.equal(relay.status('short'), 'timeout')
  finish({ status: 'accepted' })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(relay.status('short'), 'timeout')
  relay.close()
})

test('shutdown aborts in-flight work and cancels queued grants', async () => {
  let signal
  const relay = createConsentRelay({ send: event => {
    signal = event.signal
    return new Promise(resolve => event.signal.addEventListener('abort', () => resolve({ status: 'cancelled' }), { once: true }))
  } })
  relay.fire({ meetingId: 'first', threadId: thread, valid: () => true })
  relay.fire({ meetingId: 'second', threadId: thread, valid: () => true })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(relay.status('second'), 'pending')
  relay.close()
  assert.equal(signal.aborted, true)
  assert.equal(relay.status('first'), 'cancelled')
  assert.equal(relay.status('second'), 'cancelled')
})
test('grant event sends once, not on repeated attach, with no browser payload', async () => {
  const sent = []
  const relay = createConsentRelay({ send: async event => { sent.push(event); return { status: 'accepted' } } })
  assert.equal(relay.fire({ meetingId: 'm', threadId: thread, valid: () => true }), true)
  assert.equal(relay.fire({ meetingId: 'm', threadId: thread, valid: () => true }), false)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(sent.length, 1)
  assert.equal(sent[0].threadId, thread)
  assert.equal(relay.status('m'), 'accepted')
  relay.close()
})
test('missing adapter, missing thread and stale consent never dispatch', async () => {
  const unavailable = createConsentRelay()
  assert.equal(unavailable.fire({ meetingId: 'a', threadId: thread, valid: () => true }), false)
  let calls = 0
  const relay = createConsentRelay({ send: async () => { calls++; return { status: 'accepted' } } })
  relay.fire({ meetingId: 'a', threadId: null, valid: () => true })
  relay.fire({ meetingId: 'b', threadId: thread, valid: () => false })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls, 0)
  relay.close()
})
test('revoke before dispatch cancels and never retries the grant', async () => {
  let calls = 0
  const relay = createConsentRelay({ send: async () => { calls++; return { status: 'accepted' } } })
  relay.fire({ meetingId: 'm', threadId: thread, valid: () => true })
  relay.cancel('m')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls, 0)
  assert.equal(relay.status('m'), 'cancelled')
  assert.equal(relay.fire({ meetingId: 'm', threadId: thread, valid: () => true }), false)
  relay.close()
})
test('adapter errors are sanitized and capacity and shutdown are bounded', async () => {
  const relay = createConsentRelay({ capacity: 1, send: async () => { throw new Error('private pipe') } })
  relay.fire({ meetingId: 'm', threadId: thread, valid: () => true })
  assert.equal(relay.fire({ meetingId: 'n', threadId: thread, valid: () => true }), false)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(relay.status('m'), 'failed')
  relay.close()
  assert.equal(relay.fire({ meetingId: 'o', threadId: thread, valid: () => true }), false)
})

test('only bounded failure categories reach meeting status and no failure is retried', async () => {
  for (const status of ['tool-rejected', 'transport-failed', 'receipt-missing', 'private unknown error']) {
    let calls = 0
    const relay = createConsentRelay({ send: async () => { calls++; return { status } } })
    relay.fire({ meetingId: 'm', threadId: thread, valid: () => true })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(relay.status('m'), status === 'private unknown error' ? 'failed' : status)
    assert.equal(relay.fire({ meetingId: 'm', threadId: thread, valid: () => true }), false)
    assert.equal(calls, 1)
    relay.close()
  }
})
