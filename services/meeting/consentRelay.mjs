const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(value)

// Only call this on executor-supplied MCP metadata, never HTTP/browser input.
export function relayThreadFromMetadata(meta) {
  if (!meta || typeof meta !== 'object') return null
  const values = ['openai/threadId', 'openai/thread_id', 'codexThreadId', 'codex_thread_id', 'threadId', 'thread_id']
    .filter(key => Object.hasOwn(meta, key)).map(key => meta[key])
  let turn = meta['x-codex-turn-metadata']
  if (typeof turn === 'string') { try { turn = JSON.parse(turn) } catch { return null } }
  if (turn?.thread_id !== undefined) values.push(turn.thread_id)
  if (meta.thread?.id !== undefined) values.push(meta.thread.id)
  return values.length && values.every(value => uuid(value) && value === values[0]) ? values[0] : null
}

export function createConsentRelay({ send, capacity = 64, timeoutMs = 120_000 } = {}) {
  if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 64 ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) throw new TypeError('invalid-relay-options')
  const records = new Map()
  let closed = false
  let running = 0
  const queued = []
  const cancel = (meetingId, permission) => {
    for (const record of records.values()) {
      if (record.meetingId === meetingId && (!permission || record.permission === permission) && record.status === 'pending') {
        record.status = 'cancelled'
        record.abort.abort()
      }
    }
  }
  return Object.freeze({
    available: typeof send === 'function',
    status: meetingId => [...records.values()].findLast(record => record.meetingId === meetingId)?.status ?? (typeof send === 'function' ? 'not-sent' : 'unavailable'),
    fire({ meetingId, threadId, valid, ttlMs = timeoutMs, eventId = 'read', permission }) {
      const key = JSON.stringify([meetingId, eventId])
      if (closed || typeof send !== 'function' || !uuid(threadId) || typeof valid !== 'function' ||
          (permission !== undefined && !['addition', 'modification'].includes(permission)) ||
          records.has(key) || records.size >= capacity || !Number.isSafeInteger(ttlMs) || ttlMs < 1) return false
      const record = { meetingId, permission, status: 'pending', abort: new AbortController() }
      records.set(key, record)
      const deadline = Date.now() + ttlMs
      // Retain failures as well as receipts: reconnect must not silently retry.
      const run = async () => {
        if (record.abort.signal.aborted) return
        try { if (closed || Date.now() >= deadline || !valid()) { record.status = 'cancelled'; return } }
        catch { record.status = 'failed'; return }
        if (running >= 1) {
          queued.push(run)
          return
        }
        running++
        let timer
        try {
          const timed = new Promise(resolve => {
            timer = setTimeout(() => {
              if (record.status === 'pending') record.status = 'timeout'
              record.abort.abort()
              resolve({ status: 'timeout' })
            }, Math.min(timeoutMs, deadline - Date.now()))
            timer.unref?.()
          })
          const result = await Promise.race([send({ meetingId, threadId, eventId, permission, signal: record.abort.signal,
            valid: () => !closed && !record.abort.signal.aborted && Date.now() < deadline && valid() }), timed])
          if (record.status === 'pending') record.status = ['accepted', 'timeout', 'tool-rejected', 'transport-failed', 'receipt-missing', 'budget-blocked'].includes(result?.status) ? result.status : 'failed'
        } catch { if (record.status === 'pending') record.status = 'failed' }
        finally {
          clearTimeout(timer); running--
          for (const next of queued.splice(0)) queueMicrotask(next)
        }
      }
      queueMicrotask(run)
      return true
    },
    cancel,
    close() { closed = true; for (const record of records.values()) cancel(record.meetingId); queued.length = 0 },
  })
}
