import test from 'node:test'
import assert from 'node:assert/strict'
import { exact, count, sum, json, digest, checkedBinary, exposed } from './diskPrimitives.mjs'

test('primitive validation rejects unsafe shape, overflow, malformed UTF8 and mismatched binary', async () => {
  assert.throws(() => exact({ a: 1, b: 2 }, ['a']))
  assert.throws(() => exact(Object.defineProperty({}, 'a', { get() { throw new Error('not-read') }, enumerable: true }), ['a']))
  assert.throws(() => exact(Object.assign(Object.create({ inherited: true }), { a: 1 }), ['a']))
  assert.throws(() => count(-1))
  assert.throws(() => sum(Number.MAX_SAFE_INTEGER, 1))
  assert.throws(() => json(Buffer.from([0xff])))
  const bytes = Buffer.from('binary')
  assert.deepEqual(checkedBinary(bytes, { size: bytes.length, sha256: digest(bytes) }), bytes)
  assert.throws(() => checkedBinary(bytes, { size: 1, sha256: digest(bytes) }), /binary-invalid/)
  await assert.rejects(exposed(async () => { throw Object.assign(new Error('raw secret path'), { code: 'ENOSPC' }) }),
    { message: 'checkpoint-space-unavailable' })
})

