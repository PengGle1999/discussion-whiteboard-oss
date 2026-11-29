import type { AutomaticCheckpointPendingStore } from './automaticCheckpointScheduler'

const PREFIX = 'discussion-whiteboard.automatic-checkpoint-pending.v1.'
type StringStorage = Pick<Storage, 'getItem' | 'setItem'> | Map<string, string>

function value(storage: StringStorage, key: string): string | null {
  if (storage instanceof Map) return storage.get(key) ?? null
  return storage.getItem(key)
}

function write(storage: StringStorage, key: string, next: string): void {
  if (storage instanceof Map) storage.set(key, next)
  else storage.setItem(key, next)
}

function instant(input: unknown): input is string {
  if (typeof input !== 'string') return false
  const milliseconds = Date.parse(input)
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === input
}

export function createAutomaticCheckpointPendingStore(
  storage: StringStorage,
  projectId: () => string,
): AutomaticCheckpointPendingStore {
  const key = () => `${PREFIX}${projectId()}`
  return Object.freeze({
    read() {
      let raw: string | null
      try { raw = value(storage, key()) } catch { return null }
      if (!raw) return null
      try {
        const parsed = JSON.parse(raw) as unknown
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
        const record = parsed as Record<string, unknown>
        if (Object.keys(record).length !== 1 || !instant(record.firstAttemptTime)) return null
        return { firstAttemptTime: record.firstAttemptTime }
      } catch { return null }
    },
    write(next: { readonly firstAttemptTime: string }) {
      if (!instant(next.firstAttemptTime)) return
      write(storage, key(), JSON.stringify({ firstAttemptTime: next.firstAttemptTime }))
    },
    clear() {
      try { write(storage, key(), '') } catch { /* best-effort metadata cleanup */ }
    },
  })
}
