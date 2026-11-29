import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { createSqliteWriterGate } from './sqliteWriterGate.mjs'
import { fixture, database, closeDb, revision, deferred, PROJECT, OTHER_PROJECT } from './test-support/fixture.mjs'

const errorCode = code => error => error?.code === code

test('explicit initialization, transaction commit, close and reopen', async () => {
  const { databasePath } = await fixture()
  const db = database(databasePath)
  let gate
  try {
    await assert.rejects(createSqliteWriterGate(db, PROJECT),
      errorCode('checkpoint-coordinator-invalid'))
    gate = await createSqliteWriterGate(db, PROJECT, { initialize: true })
    assert.equal(await gate.withWriter(async () => 'saved'), 'saved')
    assert.equal(revision(db), 1)
    gate.close()
    const next = database(databasePath)
    try {
      const reopened = await createSqliteWriterGate(next, PROJECT)
      try {
        assert.equal(await reopened.withWriter(async () => 7), 7)
        assert.equal(revision(next), 2)
      } finally { reopened.close() }
    } finally { closeDb(next) }
    await assert.rejects(gate.withWriter(async () => 1),
      errorCode('checkpoint-writer-closed'))
  } finally { gate?.close(); closeDb(db) }
})

test('callback failure rolls back only coordinator revision and releases writer', async () => {
  const { databasePath } = await fixture()
  const db = database(databasePath)
  let gate
  try {
    gate = await createSqliteWriterGate(db, PROJECT, { initialize: true })
    const failure = new Error('fixture-work-failure')
    await assert.rejects(gate.withWriter(async () => { throw failure }),
      error => error === failure)
    assert.equal(revision(db), 0)
    assert.equal(await gate.withWriter(async () => 'retry'), 'retry')
    assert.equal(revision(db), 1)
  } finally { gate?.close(); closeDb(db) }
})

test('competing connection times out without executing work; long work retains ownership', async () => {
  const { databasePath } = await fixture()
  const dbA = database(databasePath)
  const dbB = database(databasePath)
  const entered = deferred()
  const release = deferred()
  let a, b, pending
  try {
    a = await createSqliteWriterGate(dbA, PROJECT, { initialize: true })
    b = await createSqliteWriterGate(dbB, PROJECT)
    pending = a.withWriter(async () => {
      entered.resolve()
      await release.promise
      return 'held'
    }, { waitMs: 0 })
    await entered.promise
    let ran = false
    const start = performance.now()
    await assert.rejects(b.withWriter(async () => { ran = true }, { waitMs: 50 }),
      errorCode('checkpoint-writer-busy'))
    assert.equal(ran, false)
    assert.ok(performance.now() - start < 1000)
    assert.throws(() => a.close(), errorCode('checkpoint-writer-busy'))
    await assert.rejects(a.withWriter(async () => 'nested'),
      errorCode('checkpoint-writer-busy'))
    release.resolve()
    assert.equal(await pending, 'held')
    assert.equal(await b.withWriter(async () => 'after'), 'after')
  } finally {
    release.resolve()
    if (pending) await pending.catch(() => {})
    b?.close(); a?.close(); closeDb(dbB); closeDb(dbA)
  }
})

test('waiting writer can acquire after the previous callback actually settles', async () => {
  const { databasePath } = await fixture()
  const dbA = database(databasePath)
  const dbB = database(databasePath)
  const entered = deferred()
  const release = deferred()
  let a, b, held, waiting
  try {
    a = await createSqliteWriterGate(dbA, PROJECT, { initialize: true })
    b = await createSqliteWriterGate(dbB, PROJECT)
    held = a.withWriter(async () => { entered.resolve(); await release.promise })
    await entered.promise
    let acquired = false
    waiting = b.withWriter(async () => { acquired = true; return 'next' }, { waitMs: 1000 })
    await delay(30)
    assert.equal(acquired, false)
    release.resolve()
    await held
    assert.equal(await waiting, 'next')
  } finally {
    release.resolve()
    await Promise.allSettled([held, waiting].filter(Boolean))
    b?.close(); a?.close(); closeDb(dbB); closeDb(dbA)
  }
})

test('foreign project, unexpected schema and changed version fail closed', async () => {
  for (const variant of ['project', 'schema', 'version']) {
    const { databasePath } = await fixture()
    const db = database(databasePath)
    let gate
    try {
      gate = await createSqliteWriterGate(db, PROJECT, { initialize: true })
      gate.close()
      const modified = database(databasePath)
      try {
        if (variant === 'schema') modified.exec('CREATE TABLE foreign_table(value TEXT)')
        if (variant === 'version') modified.exec('PRAGMA user_version = 9')
        await assert.rejects(createSqliteWriterGate(modified,
          variant === 'project' ? OTHER_PROJECT : PROJECT),
        errorCode(variant === 'project'
          ? 'checkpoint-project-mismatch' : 'checkpoint-coordinator-invalid'))
        assert.equal(revision(modified), 0)
      } finally { closeDb(modified) }
    } finally { gate?.close(); closeDb(db) }
  }
})

test('wait bounds and duplicate ownership are rejected', async () => {
  const { databasePath } = await fixture()
  const db = database(databasePath)
  let gate
  try {
    gate = await createSqliteWriterGate(db, PROJECT, { initialize: true })
    await assert.rejects(createSqliteWriterGate(db, PROJECT),
      errorCode('checkpoint-coordinator-invalid'))
    for (const waitMs of [-1, 2001, Infinity, NaN, 0.5]) {
      await assert.rejects(gate.withWriter(async () => 1, { waitMs }),
        errorCode('checkpoint-coordinator-invalid'))
    }
    assert.equal(revision(db), 0)
  } finally { gate?.close(); closeDb(db) }
})

test('coordinator failure after work poisons gate instead of claiming a successful save', async () => {
  const { databasePath } = await fixture()
  const db = database(databasePath)
  let gate
  try {
    gate = await createSqliteWriterGate(db, PROJECT, { initialize: true })
    await assert.rejects(gate.withWriter(async () => {
      // Fault injection in an isolated fixture only, never a production caller pattern.
      db.close()
      return 'must-not-be-returned'
    }), errorCode('checkpoint-coordinator-unavailable'))
    await assert.rejects(gate.withWriter(async () => 'later'),
      errorCode('checkpoint-coordinator-unavailable'))
  } finally { gate?.close(); closeDb(db) }
})

test('memory database is rejected because it cannot coordinate independent processes', async () => {
  const db = database(':memory:')
  try {
    await assert.rejects(createSqliteWriterGate(db, PROJECT, { initialize: true }),
      errorCode('checkpoint-coordinator-invalid'))
  } finally { closeDb(db) }
})

test('external file survives SQL rollback: no false multi-file atomicity claim', async () => {
  const { writeFile, readFile } = await import('node:fs/promises')
  const { join } = await import('node:path')
  const { directory, databasePath } = await fixture()
  const externalFile = join(directory, 'owned-write.bin')
  const db = database(databasePath)
  let gate
  try {
    gate = await createSqliteWriterGate(db, PROJECT, { initialize: true })
    await assert.rejects(gate.withWriter(async () => {
      await writeFile(externalFile, Uint8Array.of(1, 2, 3), { flag: 'wx' })
      throw new Error('fixture-after-external-write')
    }), /fixture-after-external-write/)
    assert.deepEqual([...await readFile(externalFile)], [1, 2, 3])
    assert.equal(revision(db), 0)
  } finally { gate?.close(); closeDb(db) }
})

test('unexpected trigger is rejected without executing it', async () => {
  const { databasePath } = await fixture()
  const db = database(databasePath)
  let gate
  try {
    gate = await createSqliteWriterGate(db, PROJECT, { initialize: true })
    gate.close()
    const tampered = database(databasePath)
    try {
      tampered.exec("CREATE TRIGGER unexpected AFTER UPDATE ON coordinator_meta BEGIN SELECT RAISE(ABORT, 'foreign-trigger'); END")
      await assert.rejects(createSqliteWriterGate(tampered, PROJECT),
        error => error.code === 'checkpoint-coordinator-invalid')
      assert.equal(revision(tampered), 0)
    } finally { closeDb(tampered) }
  } finally { gate?.close(); closeDb(db) }
})

test('a foreign empty schema with another application id is not initialized', async () => {
  const { databasePath } = await fixture()
  const db = database(databasePath)
  try {
    db.exec('PRAGMA application_id = 7')
    await assert.rejects(createSqliteWriterGate(db, PROJECT, { initialize: true }),
      error => error.code === 'checkpoint-coordinator-invalid')
    assert.equal(db.prepare('PRAGMA application_id').get().application_id, 7)
    assert.equal(db.prepare('SELECT name FROM sqlite_schema').all().length, 0)
  } finally { closeDb(db) }
})
