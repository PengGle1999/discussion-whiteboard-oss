import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import type { CheckpointClient } from './checkpointClient'
import type { CheckpointCoordinator } from './checkpointCoordinator'
import type { CheckpointListRow, SidecarErrorCode } from './checkpointSidecarProtocol'
import { defaultProjectLimitBytes } from './storagePolicy'
import { StorageUsagePanel } from './StorageUsagePanel'
import { ProjectRegistryPanel } from './ProjectRegistryPanel'
import { createStorageUsageViewModel, type StorageUsageViewModel } from './storageUsageViewModel'

type ConnectionState = 'offline' | 'pairing' | 'ready' | 'saving' | 'error'

const stateLabels: Record<ConnectionState, string> = {
  offline: 'Offline', pairing: 'Pairing', ready: 'Ready', saving: 'Saving', error: 'Error',
}

const publicErrors: ReadonlySet<SidecarErrorCode | 'invalid-checkpoint-input'> = new Set([
  'sidecar-offline', 'pairing-required', 'session-expired', 'request-replayed',
  'invalid-request', 'request-too-large', 'checkpoint-write-failed',
  'checkpoint-unhealthy', 'attachment-missing', 'integrity-mismatch',
  'storage-full', 'operation-timeout', 'invalid-checkpoint-input',
  'project-registry-conflict', 'project-registry-collision', 'project-registry-invalid',
  'project-overview-unavailable', 'cleanup-project-unregistered', 'cleanup-preview-invalid',
  'cleanup-suggestion-state-invalid', 'cleanup-snapshot-stale', 'cleanup-snapshot-expired',
  'cleanup-confirmation-invalid', 'checkpoint-purge-stale', 'checkpoint-purge-journal-invalid',
  'checkpoint-purge-recovery-required', 'checkpoint-read-stale',
  'checkpoint-purge-grant-invalid',
])

function publicError(cause: unknown): string {
  return cause instanceof Error && publicErrors.has(cause.message as SidecarErrorCode | 'invalid-checkpoint-input')
    ? cause.message
    : 'checkpoint-action-failed'
}

export function CheckpointConnectionPanel({
  client,
  coordinator,
  refreshRevision = 0,
  onRefreshComplete,
}: {
  readonly client: CheckpointClient
  readonly coordinator: Pick<CheckpointCoordinator, 'createManual'>
  readonly refreshRevision?: number
  readonly onRefreshComplete?: () => void
}) {
  const [state, setState] = useState<ConnectionState>(() => {
    try { client.getProjectId(); return 'ready' } catch { return 'offline' }
  })
  const [rows, setRows] = useState<readonly CheckpointListRow[]>([])
  const [storageUsage, setStorageUsage] = useState<StorageUsageViewModel | null>(null)
  const [challengeId, setChallengeId] = useState<string | null>(null)
  const [pairingCode, setPairingCode] = useState('')
  const [title, setTitle] = useState('')
  const [note, setNote] = useState('')
  const [tags, setTags] = useState('')
  const [error, setError] = useState<string | null>(null)
  const refreshOnMount = useRef(state === 'ready')
  const lastRefreshRevision = useRef(refreshRevision)
  const refreshRequest = useRef(0)

  const refresh = useCallback(async () => {
    const request = ++refreshRequest.current
    try {
      const overview = await client.overview()
      const nextUsage = createStorageUsageViewModel(overview.usage, defaultProjectLimitBytes())
      if (request === refreshRequest.current) {
        setRows(overview.rows)
        setStorageUsage(nextUsage)
      }
    } catch (cause) {
      if (request === refreshRequest.current) throw cause
    }
  }, [client])

  useEffect(() => {
    if (!refreshOnMount.current) return
    let active = true
    void refresh().then(() => {
      if (active) {
        refreshOnMount.current = false
        onRefreshComplete?.()
      }
    }).catch((cause) => {
      if (!active) return
      refreshOnMount.current = false
      setStorageUsage(null)
      setError(publicError(cause))
      setState(cause instanceof Error && cause.message === 'sidecar-offline' ? 'offline' : 'error')
    })
    return () => { active = false }
  }, [onRefreshComplete, refresh])

  useEffect(() => {
    if (lastRefreshRevision.current === refreshRevision || state !== 'ready') return
    lastRefreshRevision.current = refreshRevision
    let active = true
    void refresh().then(() => {
      if (active) onRefreshComplete?.()
    }).catch((cause) => {
      if (!active) return
      setStorageUsage(null)
      setError(publicError(cause))
      setState(cause instanceof Error && cause.message === 'sidecar-offline' ? 'offline' : 'error')
    })
    return () => { active = false }
  }, [onRefreshComplete, refresh, refreshRevision, state])

  const beginPairing = async () => {
    setError(null)
    try {
      const challenge = await client.createChallenge()
      setChallengeId(challenge.challengeId)
      setPairingCode('')
      setState('pairing')
    } catch (cause) {
      setStorageUsage(null)
      setError(publicError(cause))
      setState('error')
    }
  }

  const completePairing = async (event: FormEvent) => {
    event.preventDefault()
    if (!challengeId || !/^\d{6}$/.test(pairingCode)) return
    setError(null)
    try {
      await client.pair({ challengeId, pairingCode, clientId: crypto.randomUUID() })
      await client.claimControl(false)
      await refresh()
      onRefreshComplete?.()
      setChallengeId(null)
      setPairingCode('')
      setState('ready')
    } catch (cause) {
      setStorageUsage(null)
      setError(publicError(cause))
      setState('error')
    }
  }

  const createManual = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setState('saving')
    try {
      await coordinator.createManual({
        title,
        note,
        tags: tags.split(',').map(tag => tag.trim()).filter(Boolean),
      })
      await refresh()
      onRefreshComplete?.()
      setTitle('')
      setNote('')
      setTags('')
      setState('ready')
    } catch (cause) {
      setStorageUsage(null)
      setError(publicError(cause))
      setState('error')
    }
  }

  return (
    <section className="checkpoint-panel" aria-labelledby="checkpoint-heading">
      <div className="checkpoint-heading-row">
        <div>
          <p className="eyebrow">PROJECT CHECKPOINTS</p>
          <h3 id="checkpoint-heading">專案節點</h3>
        </div>
        <span className={`checkpoint-state checkpoint-state-${state}`} aria-live="polite">
          {stateLabels[state]}
        </span>
      </div>

      {(state === 'offline' || state === 'error') && (
        <button type="button" onClick={() => { void beginPairing() }}>連接本機節點服務</button>
      )}

      {state === 'pairing' && (
        <form className="checkpoint-form" onSubmit={(event) => { void completePairing(event) }}>
          <p>請輸入本機服務顯示的六位數配對碼。</p>
          <label>六位數配對碼
            <input
              aria-label="六位數配對碼"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              pattern="[0-9]{6}"
              value={pairingCode}
              onChange={(event) => setPairingCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
            />
          </label>
          <button type="submit" disabled={!/^\d{6}$/.test(pairingCode)}>完成配對</button>
        </form>
      )}

      {(state === 'ready' || state === 'saving') && (
        <form className="checkpoint-form" onSubmit={(event) => { void createManual(event) }}>
          <label>節點名稱
            <input aria-label="節點名稱" maxLength={200} value={title}
              onChange={(event) => setTitle(event.target.value)} />
          </label>
          <label>節點註解
            <textarea aria-label="節點註解" maxLength={8000} value={note}
              onChange={(event) => setNote(event.target.value)} />
          </label>
          <label>節點標籤
            <input aria-label="節點標籤" placeholder="用逗號分隔" value={tags}
              onChange={(event) => setTags(event.target.value)} />
          </label>
          <button type="submit" disabled={state === 'saving' || title.length > 200}>
            建立手動節點
          </button>
        </form>
      )}

      {error && <p role="alert">{error}</p>}
      <p className="checkpoint-count">已保存節點：{rows.length}</p>
      {storageUsage && <StorageUsagePanel projectLabel="目前白板專案" model={storageUsage} />}
      {storageUsage && (state === 'ready' || state === 'saving') && <ProjectRegistryPanel client={client}
        onCleanupComplete={refresh} onCleanupRefreshed={onRefreshComplete} />}
      {rows.length > 0 && (
        <ol className="checkpoint-list" aria-label="已保存節點">
          {rows.map(row => (
            <li key={row.checkpointId}>
              <span>{`#${row.sequence} · ${row.kind}`}</span>
              <time dateTime={row.writtenAt}>{row.writtenAt}</time>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
