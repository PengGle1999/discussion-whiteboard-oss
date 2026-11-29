import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'

const owners = new WeakSet()
const APP_ID = 1146569266
const VERSION = 1
const TABLE = 'CREATE TABLE coordinator_meta (id INTEGER PRIMARY KEY CHECK (id = 1), project_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK (revision >= 0)) STRICT'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CODES = new Set([
  'checkpoint-writer-busy', 'checkpoint-writer-closed',
  'checkpoint-coordinator-invalid', 'checkpoint-coordinator-unavailable',
  'checkpoint-project-mismatch',
])

export class WriterGateError extends Error {
  constructor(code) {
    super(CODES.has(code) ? code : 'checkpoint-coordinator-unavailable')
    this.name = 'WriterGateError'
    this.code = this.message
  }
}
function fail(code) { throw new WriterGateError(code) }
function waitBound(value) {
  if (!Number.isInteger(value) || value < 0 || value > 2000) {
    fail('checkpoint-coordinator-invalid')
  }
  return value
}
function sqliteBusy(error) {
  return Number.isInteger(error?.errcode)
    && [5, 6].includes(error.errcode & 255)
}
function scalar(db, sql) {
  const row = db.prepare(sql).get()
  if (!row || Object.keys(row).length !== 1) {
    fail('checkpoint-coordinator-invalid')
  }
  return Object.values(row)[0]
}
async function begin(db, waitMs) {
  const deadline = performance.now() + waitMs
  for (;;) {
    try { db.exec('BEGIN IMMEDIATE'); return }
    catch (error) {
      if (!sqliteBusy(error)) fail('checkpoint-coordinator-unavailable')
      const remaining = deadline - performance.now()
      if (remaining <= 0) fail('checkpoint-writer-busy')
      await delay(Math.min(25, remaining))
    }
  }
}
export function verifySqliteCoordinator(db, projectId) {
  if (scalar(db, 'PRAGMA application_id') !== APP_ID
    || scalar(db, 'PRAGMA user_version') !== VERSION) {
    fail('checkpoint-coordinator-invalid')
  }
  const objects = db.prepare(
    "SELECT type, name, sql FROM sqlite_schema ORDER BY name",
  ).all()
  if (objects.length !== 1 || objects[0].type !== 'table'
    || objects[0].name !== 'coordinator_meta' || objects[0].sql !== TABLE) {
    fail('checkpoint-coordinator-invalid')
  }
  const rows = db.prepare(
    'SELECT id, project_id, revision FROM coordinator_meta',
  ).all()
  if (rows.length !== 1 || rows[0].id !== 1
    || !Number.isSafeInteger(rows[0].revision) || rows[0].revision < 0) {
    fail('checkpoint-coordinator-invalid')
  }
  if (rows[0].project_id !== projectId) fail('checkpoint-project-mismatch')
}
export async function createSqliteWriterGate(
  db, projectId, { initialize = false, waitMs = 1000 } = {},
) {
  waitBound(waitMs)
  if (!(db instanceof DatabaseSync) || !db.isOpen
    || db.isTransaction !== false || owners.has(db)
    || typeof projectId !== 'string' || !UUID.test(projectId)
    || typeof initialize !== 'boolean') {
    fail('checkpoint-coordinator-invalid')
  }
  owners.add(db)
  let active = false
  let closed = false
  let poisoned = false
  function healthy() {
    if (closed) fail('checkpoint-writer-closed')
    if (poisoned || !db.isOpen) fail('checkpoint-coordinator-unavailable')
  }
  function rollbackOrPoison() {
    try {
      if (!db.isOpen || !db.isTransaction) {
        poisoned = true
        return
      }
      db.exec('ROLLBACK')
      if (db.isTransaction) poisoned = true
    } catch { poisoned = true }
  }
  try {
    db.enableLoadExtension(false)
    db.exec('PRAGMA busy_timeout = 0; PRAGMA trusted_schema = OFF; PRAGMA synchronous = FULL')
    if (scalar(db, 'PRAGMA busy_timeout') !== 0
      || scalar(db, 'PRAGMA trusted_schema') !== 0
      || scalar(db, 'PRAGMA synchronous') !== 2
      || scalar(db, 'PRAGMA journal_mode') !== 'delete') {
      fail('checkpoint-coordinator-invalid')
    }
    const databases = db.prepare('PRAGMA database_list').all()
    if (databases.length !== 1 || databases[0].name !== 'main'
      || typeof databases[0].file !== 'string' || !databases[0].file) {
      fail('checkpoint-coordinator-invalid')
    }
    const pages = scalar(db, 'PRAGMA page_count')
    const pageSize = scalar(db, 'PRAGMA page_size')
    if (!Number.isSafeInteger(pages) || !Number.isSafeInteger(pageSize)
      || pages < 0 || pageSize <= 0 || pages * pageSize > 1024 * 1024) {
      fail('checkpoint-coordinator-invalid')
    }
    await begin(db, waitMs)
    const objects = db.prepare('SELECT name FROM sqlite_schema').all()
    if (objects.length === 0) {
      if (!initialize || scalar(db, 'PRAGMA application_id') !== 0
        || scalar(db, 'PRAGMA user_version') !== 0) {
        fail('checkpoint-coordinator-invalid')
      }
      db.exec(TABLE)
      db.prepare('INSERT INTO coordinator_meta VALUES (1, ?, 0)').run(projectId)
      db.exec('PRAGMA application_id = 1146569266; PRAGMA user_version = 1')
    }
    if (scalar(db, 'PRAGMA quick_check(1)') !== 'ok') {
      fail('checkpoint-coordinator-invalid')
    }
    verifySqliteCoordinator(db, projectId)
    db.exec('COMMIT')
  } catch (error) {
    if (db.isOpen && db.isTransaction) rollbackOrPoison()
    owners.delete(db)
    if (error instanceof WriterGateError && !poisoned) throw error
    fail('checkpoint-coordinator-unavailable')
  }

  return Object.freeze({
    async withWriter(work, { waitMs: requestedWait = 1000 } = {}) {
      healthy()
      waitBound(requestedWait)
      if (typeof work !== 'function') fail('checkpoint-coordinator-invalid')
      if (active) fail('checkpoint-writer-busy')
      active = true
      let began = false
      let workFailed = false
      try {
        await begin(db, requestedWait)
        began = true
        verifySqliteCoordinator(db, projectId)
        const revision = scalar(db, 'SELECT revision FROM coordinator_meta WHERE id = 1')
        if (revision >= Number.MAX_SAFE_INTEGER) fail('checkpoint-coordinator-invalid')
        db.exec('UPDATE coordinator_meta SET revision = revision + 1 WHERE id = 1')
        // The trusted caller must await every file-write child operation in work().
        // No Promise.race timeout may release this transaction while work continues.
        let result
        try { result = await work() }
        catch (error) { workFailed = true; throw error }
        try { db.exec('COMMIT') }
        catch {
          poisoned = true
          fail('checkpoint-coordinator-unavailable')
        }
        return result
      } catch (error) {
        if (began) rollbackOrPoison()
        if (poisoned) fail('checkpoint-coordinator-unavailable')
        if (workFailed || error instanceof WriterGateError) throw error
        fail('checkpoint-coordinator-unavailable')
      } finally {
        active = false
      }
    },
    close() {
      if (closed) return
      if (active) fail('checkpoint-writer-busy')
      try { if (db.isOpen) db.close() }
      finally { closed = true; owners.delete(db) }
    },
  })
}
