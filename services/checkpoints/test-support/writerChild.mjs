import path from 'node:path'
import { createSqliteWriterGate } from '../sqliteWriterGate.mjs'
import { database, closeDb, deferred, PROJECT } from './fixture.mjs'

const root = process.env.DISCUSSION_WHITEBOARD_SQLITE_TEST_ROOT
const file = process.argv[2]
if (!root || !file) throw new Error('fixture-root-required')
const relative = path.relative(path.resolve(root), path.resolve(file))
if (!/^run-[a-zA-Z0-9]+[\\/]coordinator\.sqlite$/.test(relative)) {
  throw new Error('fixture-path-rejected')
}
const db = database(file)
let gate
let held
const release = deferred()
try {
  gate = await createSqliteWriterGate(db, PROJECT)
  process.on('message', message => {
    if (message === 'hold' && !held) {
      held = gate.withWriter(async () => {
        process.send?.('held')
        await release.promise
      })
      held.catch(() => { process.send?.('failed') })
    }
    if (message === 'release') release.resolve()
    if (message === 'close') {
      release.resolve()
      Promise.resolve(held).catch(() => {}).then(() => {
        gate.close()
        process.disconnect()
      })
    }
  })
  process.send?.('ready')
} catch {
  gate?.close()
  closeDb(db)
  process.exitCode = 1
  process.disconnect?.()
}
