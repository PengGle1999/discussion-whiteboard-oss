import { DatabaseSync } from 'node:sqlite'

const [databasePath, action] = process.argv.slice(2)
if (typeof databasePath !== 'string' || !['commit', 'rollback'].includes(action)) process.exit(2)
const db = new DatabaseSync(databasePath, { timeout: 5_000, allowExtension: false, defensive: true })
try {
  db.enableLoadExtension(false)
  db.exec('PRAGMA trusted_schema = OFF; BEGIN IMMEDIATE')
  db.exec('UPDATE coordinator_meta SET revision = revision + 1 WHERE id = 1')
  db.exec(action === 'commit' ? 'COMMIT' : 'ROLLBACK')
} finally { if (db.isOpen) db.close() }
