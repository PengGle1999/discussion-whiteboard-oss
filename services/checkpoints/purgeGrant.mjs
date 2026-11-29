import { DatabaseSync } from 'node:sqlite'
import { ROOT } from './diskRecords.mjs'
import { UUID, HASH, exact, count } from './diskPrimitives.mjs'

export const PURGE_COORDINATOR = ROOT + '/purge-coordinator.sqlite'
const APP_ID = 1146569269
const VERSION = 1
const POLICY = 'phase-b1-retention-v1'
const MAX_GRANT_BYTES = 4 * 1024 * 1024
const MAX_DATABASE_BYTES = 8 * 1024 * 1024
const TABLE = 'CREATE TABLE purge_grant (id INTEGER PRIMARY KEY CHECK (id = 1), transaction_id TEXT NOT NULL, project_id TEXT NOT NULL, mode TEXT NOT NULL, policy_version TEXT NOT NULL, candidate_ids TEXT NOT NULL, graph_digest TEXT NOT NULL, snapshot_digest TEXT, clock_now_ms INTEGER NOT NULL, clock_last_observed_ms INTEGER NOT NULL, authorization_id TEXT, removal_plan TEXT NOT NULL, phase TEXT NOT NULL, result_json TEXT) STRICT'
const PHASES = ['authorized', 'retired', 'indexed', 'completed']
function fail() { throw new Error('checkpoint-purge-grant-invalid') }
function parseMetric(value) {
  const metric = exact(value, ['logical', 'allocatedLower', 'allocatedUpper', 'identity', 'mtimeNs'])
  count(metric.logical); count(metric.allocatedLower); count(metric.allocatedUpper)
  if (metric.allocatedLower > metric.allocatedUpper || typeof metric.identity !== 'string'
    || !/^\d+:\d+$/.test(metric.identity) || typeof metric.mtimeNs !== 'string'
    || !/^\d+$/.test(metric.mtimeNs)) fail()
  return Object.freeze({ ...metric })
}
function parsePlan(value, candidateIds) {
  const plan = exact(value, ['blobs', 'nodeFiles'])
  if (!Array.isArray(plan.blobs) || !Array.isArray(plan.nodeFiles)
    || plan.blobs.length + plan.nodeFiles.length > 100_000) fail()
  const candidateSet = new Set(candidateIds)
  const blobs = plan.blobs.map(value => {
    const item = exact(value, ['sha256', 'metric'])
    if (!HASH.test(item.sha256)) fail()
    return Object.freeze({ sha256: item.sha256, metric: parseMetric(item.metric) })
  })
  const nodeFiles = plan.nodeFiles.map(value => {
    const item = exact(value, ['checkpointId', 'suffix', 'metric'])
    if (!candidateSet.has(item.checkpointId) || typeof item.suffix !== 'string'
      || !/^(?:manifest|commit)\.json$|^protection\/[0-9]{4}\.json$/.test(item.suffix)) fail()
    return Object.freeze({ checkpointId: item.checkpointId, suffix: item.suffix,
      metric: parseMetric(item.metric) })
  })
  if (new Set(blobs.map(item => item.sha256)).size !== blobs.length
    || new Set(nodeFiles.map(item => `${item.checkpointId}/${item.suffix}`)).size !== nodeFiles.length
    || candidateIds.some(id => !nodeFiles.some(item => item.checkpointId === id))) fail()
  const result = Object.freeze({ blobs: Object.freeze(blobs), nodeFiles: Object.freeze(nodeFiles) })
  if (Buffer.byteLength(JSON.stringify(result), 'utf8') > MAX_GRANT_BYTES) fail()
  return result
}
function parseInput(value) {
  const item = exact(value, ['transactionId', 'projectId', 'mode', 'policyVersion', 'candidateIds',
    'graphDigest', 'snapshotDigest', 'clockNowMs', 'clockLastObservedMs', 'authorizationId',
    'removalPlan', 'phase', 'result'])
  if (!UUID.test(item.transactionId) || !UUID.test(item.projectId)
    || !['automatic', 'milestone'].includes(item.mode) || item.policyVersion !== POLICY
    || !Array.isArray(item.candidateIds) || item.candidateIds.length < 1 || item.candidateIds.length > 1000
    || item.candidateIds.some(id => !UUID.test(id)) || new Set(item.candidateIds).size !== item.candidateIds.length
    || !HASH.test(item.graphDigest)
    || (item.snapshotDigest !== null && !HASH.test(item.snapshotDigest))
    || (item.mode === 'milestone') !== (item.snapshotDigest !== null)
    || (item.authorizationId !== null && !UUID.test(item.authorizationId))
    || (item.mode === 'milestone') !== (item.authorizationId !== null)
    || !PHASES.includes(item.phase) || (item.phase === 'completed') !== (item.result !== null)) fail()
  count(item.clockNowMs); count(item.clockLastObservedMs)
  const removalPlan = parsePlan(item.removalPlan, item.candidateIds)
  if (item.result !== null) {
    const result = exact(item.result, ['projectId', 'mode', 'removedNodeCount', 'removedBlobCount',
      'reclaimedLogicalBytes', 'reclaimedAllocatedLowerBytes', 'reclaimedAllocatedUpperBytes', 'completedAt'])
    if (result.projectId !== item.projectId || result.mode !== item.mode
      || typeof result.completedAt !== 'string' || new Date(result.completedAt).toISOString() !== result.completedAt) fail()
    for (const key of ['removedNodeCount', 'removedBlobCount', 'reclaimedLogicalBytes',
      'reclaimedAllocatedLowerBytes', 'reclaimedAllocatedUpperBytes']) count(result[key])
    if (result.reclaimedAllocatedLowerBytes > result.reclaimedAllocatedUpperBytes) fail()
  }
  return Object.freeze({ ...item, candidateIds: Object.freeze([...item.candidateIds]), removalPlan })
}
function fromRow(row) {
  let candidateIds
  let removalPlan
  let result
  try {
    candidateIds = JSON.parse(row.candidate_ids)
    removalPlan = JSON.parse(row.removal_plan)
    result = row.result_json === null ? null : JSON.parse(row.result_json)
  }
  catch { fail() }
  return parseInput({ transactionId: row.transaction_id, projectId: row.project_id, mode: row.mode,
    policyVersion: row.policy_version, candidateIds, graphDigest: row.graph_digest,
    snapshotDigest: row.snapshot_digest, clockNowMs: row.clock_now_ms,
    clockLastObservedMs: row.clock_last_observed_ms, authorizationId: row.authorization_id,
    removalPlan, phase: row.phase, result })
}
function configure(db) {
  db.enableLoadExtension(false)
  db.exec('PRAGMA busy_timeout = 0; PRAGMA trusted_schema = OFF; PRAGMA synchronous = FULL')
  if (db.prepare('PRAGMA busy_timeout').get().timeout !== 0
    || db.prepare('PRAGMA trusted_schema').get().trusted_schema !== 0
    || db.prepare('PRAGMA synchronous').get().synchronous !== 2
    || db.prepare('PRAGMA journal_mode').get().journal_mode !== 'delete') fail()
}
function verify(db) {
  if (db.prepare('PRAGMA application_id').get().application_id !== APP_ID
    || db.prepare('PRAGMA user_version').get().user_version !== VERSION
    || db.prepare('PRAGMA quick_check(1)').get().quick_check !== 'ok') fail()
  const schema = db.prepare('SELECT type, name, sql FROM sqlite_schema ORDER BY name').all()
  if (schema.length !== 1 || schema[0].type !== 'table'
    || schema[0].name !== 'purge_grant' || schema[0].sql !== TABLE) fail()
}
async function openGrant(guard, initialize = false) {
  let stat = await guard.checked(PURGE_COORDINATOR, 'file', true)
  let created = false
  if (!stat) {
    if (!initialize) return null
    await guard.write(PURGE_COORDINATOR, Buffer.alloc(0))
    stat = await guard.checked(PURGE_COORDINATOR, 'file')
    created = true
  }
  if (stat.size > BigInt(MAX_DATABASE_BYTES) || (!created && stat.size === 0n)) fail()
  for (const suffix of ['-journal', '-wal', '-shm']) {
    const side = await guard.checked(PURGE_COORDINATOR + suffix, 'file', true)
    if (side && (suffix !== '-journal' || side.size > BigInt(MAX_DATABASE_BYTES))) fail()
  }
  const db = new DatabaseSync(guard.absolute(PURGE_COORDINATOR), {
    timeout: 0, allowExtension: false, defensive: true,
  })
  try {
    configure(db)
    db.exec('BEGIN IMMEDIATE')
    const schema = db.prepare('SELECT name FROM sqlite_schema').all()
    if (schema.length === 0) {
      if (!initialize || !created) fail()
      db.exec(TABLE)
      db.exec(`PRAGMA application_id = ${APP_ID}; PRAGMA user_version = ${VERSION}`)
    }
    verify(db)
    return db
  } catch (error) {
    if (db.isOpen && db.isTransaction) try { db.exec('ROLLBACK') } catch { /* fail closed */ }
    if (db.isOpen) db.close()
    throw error
  }
}

export async function readPurgeGrantReadOnly(guard) {
  const stat = await guard.checked(PURGE_COORDINATOR, 'file', true)
  if (!stat) return null
  if (stat.size < 1n || stat.size > BigInt(MAX_DATABASE_BYTES)) fail()
  for (const suffix of ['-journal', '-wal', '-shm']) {
    if (await guard.checked(PURGE_COORDINATOR + suffix, 'file', true)) {
      throw new Error('checkpoint-read-stale')
    }
  }
  const db = new DatabaseSync(guard.absolute(PURGE_COORDINATOR), {
    readOnly: true, timeout: 0, allowExtension: false, defensive: true,
  })
  let result
  try {
    db.enableLoadExtension(false)
    db.exec('PRAGMA query_only = ON; PRAGMA trusted_schema = OFF; PRAGMA busy_timeout = 0')
    verify(db)
    const rows = db.prepare('SELECT * FROM purge_grant').all()
    if (rows.length > 1) fail()
    result = rows.length ? fromRow(rows[0]) : null
  } finally { if (db.isOpen) db.close() }
  await guard.checked(PURGE_COORDINATOR, 'file')
  for (const suffix of ['-journal', '-wal', '-shm']) {
    if (await guard.checked(PURGE_COORDINATOR + suffix, 'file', true)) {
      throw new Error('checkpoint-read-stale')
    }
  }
  return result
}
function close(db, commit) {
  try { db.exec(commit ? 'COMMIT' : 'ROLLBACK') }
  finally { if (db.isOpen) db.close() }
}

export async function readPurgeGrant(guard) {
  const db = await openGrant(guard, false)
  if (!db) return null
  try {
    const rows = db.prepare('SELECT * FROM purge_grant').all()
    if (rows.length > 1) fail()
    const result = rows.length ? fromRow(rows[0]) : null
    close(db, false)
    await guard.checked(PURGE_COORDINATOR, 'file')
    return result
  } catch (error) { if (db.isOpen) close(db, false); throw error }
}

export async function createPurgeGrant(guard, input) {
  const grant = parseInput({ ...input, phase: 'authorized', result: null })
  const db = await openGrant(guard, true)
  try {
    if (db.prepare('SELECT COUNT(*) AS count FROM purge_grant').get().count !== 0) fail()
    db.prepare('INSERT INTO purge_grant VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)').run(
      grant.transactionId, grant.projectId, grant.mode, grant.policyVersion,
      JSON.stringify(grant.candidateIds), grant.graphDigest, grant.snapshotDigest,
      grant.clockNowMs, grant.clockLastObservedMs, grant.authorizationId,
      JSON.stringify(grant.removalPlan), grant.phase)
    close(db, true)
    await guard.checked(PURGE_COORDINATOR, 'file')
    return grant
  } catch (error) { if (db.isOpen) close(db, false); throw error }
}

export async function updatePurgeGrant(guard, grant, phase, result = null) {
  if (!PHASES.includes(phase) || (phase === 'completed') !== (result !== null)) fail()
  const db = await openGrant(guard, false)
  if (!db) fail()
  try {
    const rows = db.prepare('SELECT * FROM purge_grant').all()
    if (rows.length !== 1 || JSON.stringify(fromRow(rows[0])) !== JSON.stringify(grant)) fail()
    db.prepare('UPDATE purge_grant SET phase = ?, result_json = ? WHERE id = 1')
      .run(phase, result === null ? null : JSON.stringify(result))
    const next = parseInput({ ...grant, phase, result })
    close(db, true)
    await guard.checked(PURGE_COORDINATOR, 'file')
    return next
  } catch (error) { if (db.isOpen) close(db, false); throw error }
}

export async function clearPurgeGrant(guard, grant) {
  const db = await openGrant(guard, false)
  if (!db) fail()
  try {
    const rows = db.prepare('SELECT * FROM purge_grant').all()
    if (rows.length !== 1 || JSON.stringify(fromRow(rows[0])) !== JSON.stringify(grant)) fail()
    db.exec('DELETE FROM purge_grant WHERE id = 1')
    close(db, true)
    await guard.checked(PURGE_COORDINATOR, 'file')
  } catch (error) { if (db.isOpen) close(db, false); throw error }
}
