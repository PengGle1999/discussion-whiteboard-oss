import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { lstat, open, realpath } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { localRoot } from './guardedFiles.mjs'
import { stableFile } from './diskPrimitives.mjs'

const FILE = 'registry-coordinator.sqlite'
const APP_ID = 1146569268
const VERSION = 1
const TABLE = 'CREATE TABLE registry_meta (id INTEGER PRIMARY KEY CHECK (id = 1), revision INTEGER NOT NULL CHECK (revision >= 0)) STRICT'

function fail(code) { throw new Error(code) }
function same(left, right) {
  return left.dev === right.dev && left.ino === right.ino && left.mode === right.mode
}
async function rootStat(root, code) {
  try {
    const stat = await lstat(root, { bigint: true })
    if (!stat.isDirectory() || stat.isSymbolicLink()
      || path.win32.normalize(await realpath(root)).toLowerCase() !== root.toLowerCase()) fail(code)
    return stat
  } catch (error) { if (error?.message === code) throw error; fail(code) }
}
async function fileStat(file, missing, code) {
  try {
    const stat = await lstat(file, { bigint: true })
    if (!stat.isFile() || stat.isSymbolicLink()
      || path.win32.normalize(await realpath(file)).toLowerCase() !== file.toLowerCase()) fail(code)
    const handle = await open(file, 'r')
    try {
      const held = await handle.stat({ bigint: true })
      if (!stableFile(stat, held) || held.nlink !== 1n) fail(code)
      return held
    } finally { await handle.close() }
  } catch (error) {
    if (missing && error?.code === 'ENOENT') return null
    if (error?.message === code) throw error
    fail(code)
  }
}
async function sqliteFiles(file, code) {
  const database = await fileStat(file, true, code)
  if (database && (database.size < 1n || database.size > 1024n * 1024n)) fail(code)
  for (const suffix of ['-journal', '-wal', '-shm']) {
    const stat = await fileStat(file + suffix, true, code)
    if (stat && (suffix !== '-journal' || stat.size > 2n * 1024n * 1024n)) fail(code)
  }
  return database
}
function scalar(db, sql, code) {
  const row = db.prepare(sql).get()
  if (!row || Object.keys(row).length !== 1) fail(code)
  return Object.values(row)[0]
}
function busy(error) { return Number.isInteger(error?.errcode) && [5, 6].includes(error.errcode & 255) }
async function begin(db, code) {
  const deadline = performance.now() + 2000
  for (;;) {
    try { db.exec('BEGIN IMMEDIATE'); return }
    catch (error) {
      if (!busy(error) || performance.now() >= deadline) fail(code)
      await delay(25)
    }
  }
}

export async function withRegistryLease(registryRoot, work, code = 'project-registry-invalid') {
  let root
  try { root = localRoot(registryRoot) } catch { fail(code) }
  if (typeof work !== 'function') fail(code)
  const beforeRoot = await rootStat(root, code)
  const file = path.join(root, FILE)
  const beforeFile = await sqliteFiles(file, code)
  const db = new DatabaseSync(file, { timeout: 0, allowExtension: false, defensive: true })
  let began = false
  let workFailed = false
  try {
    db.enableLoadExtension(false)
    db.exec('PRAGMA busy_timeout = 0; PRAGMA trusted_schema = OFF; PRAGMA synchronous = FULL')
    if (scalar(db, 'PRAGMA busy_timeout', code) !== 0
      || scalar(db, 'PRAGMA trusted_schema', code) !== 0
      || scalar(db, 'PRAGMA synchronous', code) !== 2
      || scalar(db, 'PRAGMA journal_mode', code) !== 'delete') fail(code)
    const databases = db.prepare('PRAGMA database_list').all()
    if (databases.length !== 1 || databases[0].name !== 'main'
      || path.win32.normalize(databases[0].file).toLowerCase() !== file.toLowerCase()) fail(code)
    await begin(db, code)
    began = true
    const objects = db.prepare('SELECT type, name, sql FROM sqlite_schema ORDER BY name').all()
    if (objects.length === 0) {
      if (beforeFile || scalar(db, 'PRAGMA application_id', code) !== 0
        || scalar(db, 'PRAGMA user_version', code) !== 0) fail(code)
      db.exec(TABLE)
      db.exec('INSERT INTO registry_meta VALUES (1, 0)')
      db.exec(`PRAGMA application_id = ${APP_ID}; PRAGMA user_version = ${VERSION}`)
    }
    if (scalar(db, 'PRAGMA application_id', code) !== APP_ID
      || scalar(db, 'PRAGMA user_version', code) !== VERSION
      || scalar(db, 'PRAGMA quick_check(1)', code) !== 'ok') fail(code)
    const schema = db.prepare('SELECT type, name, sql FROM sqlite_schema ORDER BY name').all()
    if (schema.length !== 1 || schema[0].type !== 'table'
      || schema[0].name !== 'registry_meta' || schema[0].sql !== TABLE) fail(code)
    const rows = db.prepare('SELECT id, revision FROM registry_meta').all()
    if (rows.length !== 1 || rows[0].id !== 1
      || !Number.isSafeInteger(rows[0].revision) || rows[0].revision < 0) fail(code)
    const openedFile = await fileStat(file, false, code)
    if (beforeFile && !same(beforeFile, openedFile)) fail(code)
    if (!same(beforeRoot, await rootStat(root, code))) fail(code)
    let result
    try { result = await work() }
    catch (error) { workFailed = true; throw error }
    if (!same(beforeRoot, await rootStat(root, code))
      || !same(openedFile, await fileStat(file, false, code))) fail(code)
    db.exec('UPDATE registry_meta SET revision = revision + 1 WHERE id = 1')
    db.exec('COMMIT')
    began = false
    if (!same(openedFile, await fileStat(file, false, code))) fail(code)
    await sqliteFiles(file, code)
    return result
  } catch (error) {
    if (began && db.isOpen && db.isTransaction) {
      try { db.exec('ROLLBACK') } catch { /* the caller receives the fixed code below */ }
    }
    if (workFailed || (error instanceof Error && error.message === code)) throw error
    fail(code)
  } finally { if (db.isOpen) db.close() }
}

export const REGISTRY_COORDINATOR_FILE = FILE
