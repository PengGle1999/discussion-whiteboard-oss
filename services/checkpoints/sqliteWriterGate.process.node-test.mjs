import test from 'node:test'
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createSqliteWriterGate } from './sqliteWriterGate.mjs'
import { fixture, database, closeDb, revision, deferred, PROJECT } from './test-support/fixture.mjs'

function timeout(promise, milliseconds = 10000) {
  let timer
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('fixture-child-timeout')), milliseconds)
    }),
  ]).finally(() => clearTimeout(timer))
}
function childAt(databasePath) {
  const ready = deferred(), held = deferred(), exited = deferred()
  for (const event of [ready, held, exited]) event.promise.catch(() => {})
  const child = fork(
    fileURLToPath(new URL('./test-support/writerChild.mjs', import.meta.url)),
    [databasePath],
    { windowsHide: true, execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'] },
  )
  child.on('message', message => {
    if (message === 'ready') ready.resolve()
    if (message === 'held') held.resolve()
    if (message === 'failed') held.reject(new Error('fixture-child-failed'))
  })
  child.once('error', error => {
    ready.reject(error); held.reject(error); exited.reject(error)
  })
  child.once('exit', (code, signal) => {
    exited.resolve({ code, signal })
    ready.reject(new Error('fixture-child-exited'))
    held.reject(new Error('fixture-child-exited'))
  })
  return { child, ready, held, exited }
}
async function stopOwnedChild(owner) {
  if (!owner) return
  if (owner.child.exitCode === null && owner.child.signalCode === null) {
    owner.child.kill('SIGTERM')
  }
  await timeout(owner.exited.promise)
}

for (const mode of ['normal-release', 'terminated-writer']) {
  test('independent process: ' + mode, async () => {
    const { databasePath } = await fixture()
    const initial = database(databasePath)
    try {
      const seed = await createSqliteWriterGate(initial, PROJECT, { initialize: true })
      await seed.withWriter(async () => 'healthy-before')
      seed.close()
    } finally { closeDb(initial) }

    let owner, gate, db
    try {
      owner = childAt(databasePath)
      await timeout(owner.ready.promise)
      db = database(databasePath)
      gate = await createSqliteWriterGate(db, PROJECT)
      owner.child.send('hold')
      await timeout(owner.held.promise)
      let callbackRan = false
      await assert.rejects(gate.withWriter(async () => { callbackRan = true }, { waitMs: 50 }),
        error => error.code === 'checkpoint-writer-busy')
      assert.equal(callbackRan, false)
      if (mode === 'normal-release') {
        owner.child.send('close')
        const exit = await timeout(owner.exited.promise)
        assert.equal(exit.code, 0)
      } else {
        await stopOwnedChild(owner)
      }
      await gate.withWriter(async () => 'healthy-after')
      assert.equal(revision(db), mode === 'normal-release' ? 3 : 2)
      gate.close()
      gate = undefined
      closeDb(db)
      db = database(databasePath)
      gate = await createSqliteWriterGate(db, PROJECT)
      assert.equal(revision(db), mode === 'normal-release' ? 3 : 2)
    } finally {
      // Kill and await only this test's child before any connection teardown.
      try { await stopOwnedChild(owner) }
      finally { gate?.close(); closeDb(db) }
    }
  })
}
