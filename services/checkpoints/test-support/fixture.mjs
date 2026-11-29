import { fixtureRoot } from './projectPaths.mjs'
import { mkdir, mkdtemp, lstat } from 'node:fs/promises'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const PROJECT = '11111111-1111-4111-8111-111111111111'
export const OTHER_PROJECT = '22222222-2222-4222-8222-222222222222'
const ROOT = fixtureRoot('b2-sqlite-gate-tests')

export function deferred() {
  let resolve
  let reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
export async function fixture() {
  const approved = process.env.DISCUSSION_WHITEBOARD_SQLITE_TEST_ROOT
  if (process.platform !== 'win32' || !approved || path.resolve(approved) !== ROOT) {
    throw new Error('explicit-isolated-fixture-root-required')
  }
  let cursor = ROOT
  while (cursor !== path.parse(cursor).root) {
    try {
      const stat = await lstat(cursor)
      if (!stat.isDirectory() || stat.isSymbolicLink()) {
        throw new Error('fixture-root-unsafe')
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    cursor = path.dirname(cursor)
  }
  await mkdir(ROOT, { recursive: true })
  const directory = await mkdtemp(path.join(ROOT, 'run-'))
  return { directory, databasePath: path.join(directory, 'coordinator.sqlite') }
}
export function database(file) {
  return new DatabaseSync(file, {
    timeout: 0, allowExtension: false, defensive: true,
  })
}
export function closeDb(db) {
  if (db?.isOpen) db.close()
}
export function revision(db) {
  return db.prepare('SELECT revision FROM coordinator_meta WHERE id = 1').get().revision
}
