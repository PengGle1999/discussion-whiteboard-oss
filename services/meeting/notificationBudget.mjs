import { createHash } from 'node:crypto'
import { mkdirSync, openSync, closeSync, fstatSync, readFileSync, writeSync, fsyncSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'

// Local persisted launch budget, shared across meetings and broker restarts.
// No automatic reset/retry: a crash-held lock or damaged journal requires local operator inspection.
export function createNotificationBudget({ directory, now = Date.now, limit = 64, windowLimit = 6, windowMs = 60_000, failureLimit = 3 }) {
  const journal = resolve(directory, 'attempts.jsonl'), lock = resolve(directory, 'active.lock')
  if (![limit, windowLimit, windowMs, failureLimit].every(n => Number.isSafeInteger(n) && n > 0) || limit > 64) throw new TypeError('invalid-budget')
  return Object.freeze({ reserve(eventKey) {
    if (typeof eventKey !== 'string' || eventKey.length > 1024) return null
    const key = createHash('sha256').update(eventKey).digest('hex')
    let lockFd, fd
    const release = () => {
      if (fd !== undefined) { closeSync(fd); fd = undefined }
      if (lockFd !== undefined) { closeSync(lockFd); lockFd = undefined; unlinkSync(lock) }
    }
    try {
      mkdirSync(directory, { recursive: true })
      lockFd = openSync(lock, 'wx')
      fd = openSync(journal, 'a+')
      if (fstatSync(fd).size > 64 * 1024) throw new Error('journal-limit')
      const text = readFileSync(fd, 'utf8')
      if (text && !text.endsWith('\n')) throw new Error('partial-journal')
      const starts = [], results = new Map()
      for (const line of text.split('\n').filter(Boolean)) {
        const entry = JSON.parse(line)
        if (!/^[0-9a-f]{64}$/u.test(entry.key ?? '')) throw new Error('bad-key')
        if (entry.kind === 'start' && Number.isSafeInteger(entry.at) && entry.at >= 0 && !starts.some(e => e.key === entry.key)) starts.push(entry)
        else if (entry.kind === 'finish' && typeof entry.accepted === 'boolean' && starts.some(e => e.key === entry.key) && !results.has(entry.key)) results.set(entry.key, entry.accepted)
        else throw new Error('bad-entry')
      }
      const at = now()
      const failures = starts.slice(-failureLimit)
      if (!Number.isSafeInteger(at) || at < 0 || starts.some(e => e.at > at || e.key === key) || starts.length >= limit ||
          starts.filter(e => at - e.at < windowMs).length >= windowLimit ||
          (failures.length === failureLimit && failures.every(e => results.get(e.key) !== true))) { release(); return null }
      const append = value => { const bytes = Buffer.from(JSON.stringify(value) + '\n'); if (writeSync(fd, bytes) !== bytes.length) throw new Error('partial-write'); fsyncSync(fd) }
      append({ kind: 'start', key, at }) // Durable debit BEFORE starting any Codex process.
      let finished = false
      return Object.freeze({ finish(accepted) {
        if (finished) return
        finished = true
        try { append({ kind: 'finish', key, accepted: accepted === true }) }
        finally { release() }
      } })
    } catch {
      try { release() } catch { /* Fail closed; never expose local filesystem details. */ }
      return null
    }
  } })
}
