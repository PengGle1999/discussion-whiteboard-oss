import { createHash } from 'node:crypto'

export const MAX_ENVELOPE = 129 * 1024 * 1024
export const MAX_BINARY = 25 * 1024 * 1024
export const MAX_SCAN = 100_000
export const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
export const HASH = /^[a-f0-9]{64}$/
export class DiskError extends Error {
  constructor(code) { super(code); this.name = 'DiskError'; this.code = code }
}
export function fail(code = 'checkpoint-store-invalid') { throw new DiskError(code) }
export function exact(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
    || Reflect.ownKeys(value).length !== keys.length
    || Object.values(Object.getOwnPropertyDescriptors(value)).some(item => !Object.hasOwn(item, 'value'))
    || Object.keys(value).length !== keys.length
    || keys.some(key => !Object.hasOwn(value, key))) fail()
  return value
}
export function count(value) {
  if (!Number.isSafeInteger(value) || value < 0) fail()
  return value
}
export function sum(...values) {
  return values.reduce((total, value) => count(total + count(value)), 0)
}
export function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}
export function json(bytes) {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
  catch { fail() }
}
export function encode(value) { return Buffer.from(JSON.stringify(value), 'utf8') }
export function sameIdentity(a, b) {
  return a.dev === b.dev && a.ino === b.ino
}
export function stableFile(a, b) {
  return sameIdentity(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs
}
export function checkedBinary(bytes, ref) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > MAX_BINARY
    || bytes.byteLength !== ref.size || !HASH.test(ref.sha256)
    || digest(bytes) !== ref.sha256) fail('checkpoint-binary-invalid')
  return bytes
}
export async function exposed(work) {
  try { return await work() }
  catch (error) {
    if (error instanceof DiskError) throw error
    const known = new Set([
      'checkpoint-writer-busy', 'checkpoint-writer-closed',
      'checkpoint-coordinator-invalid', 'checkpoint-coordinator-unavailable',
      'checkpoint-project-mismatch', 'invalid-checkpoint-envelope',
      'checkpoint-read-stale',
      'checkpoint-purge-grant-invalid', 'checkpoint-purge-recovery-required',
      'checkpoint-envelope-too-large', 'unsupported-workspace-state',
      'workspace-too-large', 'workspace-integrity-failed',
    ])
    if (known.has(error?.message)) throw new DiskError(error.message)
    fail(error?.code === 'ENOSPC' ? 'checkpoint-space-unavailable' : 'checkpoint-store-unavailable')
  }
}

