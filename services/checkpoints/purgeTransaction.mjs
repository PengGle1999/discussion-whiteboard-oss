import { randomUUID } from 'node:crypto'
import { ROOT } from './diskRecords.mjs'
import { UUID, HASH, exact, encode, json } from './diskPrimitives.mjs'

export const JOURNAL = ROOT + '/purge-journal.json'
export const JOURNAL_NEXT = ROOT + '/purge-journal.next.json'
export const PURGE_POLICY_VERSION = 'phase-b1-retention-v1'
const PHASES = ['prepared', 'retired', 'indexed']
function invalid() { throw new Error('checkpoint-purge-journal-invalid') }

export function parsePurgeJournal(value) {
  const item = exact(value, ['format', 'transactionId', 'projectId', 'mode', 'policyVersion',
    'candidateIds', 'graphDigest', 'authorizationId', 'phase', 'startedAtMs'])
  if (item.format !== 2 || !UUID.test(item.transactionId) || !UUID.test(item.projectId)
    || !['automatic', 'milestone'].includes(item.mode) || !Array.isArray(item.candidateIds)
    || item.candidateIds.length < 1 || item.candidateIds.length > 1_000
    || item.candidateIds.some(id => !UUID.test(id))
    || new Set(item.candidateIds).size !== item.candidateIds.length
    || item.policyVersion !== PURGE_POLICY_VERSION || !HASH.test(item.graphDigest)
    || (item.authorizationId !== null && !UUID.test(item.authorizationId))
    || (item.mode === 'milestone') !== (item.authorizationId !== null)
    || !PHASES.includes(item.phase) || !Number.isSafeInteger(item.startedAtMs)
    || item.startedAtMs < 0) invalid()
  return Object.freeze({ ...item, candidateIds: Object.freeze([...item.candidateIds]) })
}

export async function readPurgeJournal(guard) {
  if (!await guard.checked(JOURNAL, 'file', true)) return null
  try { return parsePurgeJournal(json(await guard.read(JOURNAL, 128 * 1024))) }
  catch { invalid() }
}

export async function readPurgeJournalNext(guard) {
  if (!await guard.checked(JOURNAL_NEXT, 'file', true)) return null
  try { return parsePurgeJournal(json(await guard.read(JOURNAL_NEXT, 128 * 1024))) }
  catch { invalid() }
}

export async function createPurgeJournal(guard, input) {
  if (await guard.checked(JOURNAL, 'file', true)) invalid()
  const journal = parsePurgeJournal({ format: 2, ...input, phase: 'prepared' })
  await guard.write(JOURNAL, encode(journal))
  return journal
}

export async function updatePurgeJournal(guard, journal, phase, fault = async () => {}) {
  const next = parsePurgeJournal({ ...journal, phase })
  if (await guard.checked(JOURNAL_NEXT, 'file', true)) await guard.removeFile(JOURNAL_NEXT)
  await guard.write(JOURNAL_NEXT, encode(next))
  await fault(`purge-${phase}-journal-staged`)
  await guard.move(JOURNAL_NEXT, JOURNAL, 'file', true)
  return next
}
