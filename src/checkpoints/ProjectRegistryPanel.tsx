import { useCallback, useEffect, useState, type FormEvent } from 'react'
import type { CheckpointClient } from './checkpointClient'
import type { RegisteredProjectOverview } from './checkpointSidecarProtocol'
import { CleanupSuggestionPanel } from './CleanupSuggestionPanel'

type RegistryClient = Pick<CheckpointClient,
  'getProjectId' | 'registerCurrentProject' | 'registeredOverview' | 'cleanupPreview'
  | 'purgeAutomatic' | 'purgeMilestones'>

function bytes(value: number): string { return `${value.toLocaleString('en-US')} B` }

export function ProjectRegistryPanel({ client, onCleanupComplete, onCleanupRefreshed }: {
  readonly client: RegistryClient
  readonly onCleanupComplete?: () => Promise<void> | void
  readonly onCleanupRefreshed?: () => void
}) {
  const [overview, setOverview] = useState<RegisteredProjectOverview | null>(null)
  const [label, setLabel] = useState('目前白板專案')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const refresh = useCallback(async () => {
    const next = await client.registeredOverview()
    setOverview(next)
  }, [client])

  useEffect(() => {
    let active = true
    void client.registeredOverview().then(value => { if (active) setOverview(value) })
      .catch(() => { if (active) setError('專案總覽目前無法安全顯示。') })
    return () => { active = false }
  }, [client])

  const register = async (event: FormEvent) => {
    event.preventDefault()
    if (!overview || busy) return
    setBusy(true)
    setError(null)
    try {
      await client.registerCurrentProject(overview.revision, label)
      await refresh()
    } catch { setError('專案登錄未完成，請重新整理後再試。') }
    finally { setBusy(false) }
  }
  let currentId: string | null = null
  try { currentId = client.getProjectId() } catch { /* parent owns connection state */ }
  const registered = overview?.projects.some(project => project.projectId === currentId) ?? false
  const validLabel = label.length > 0 && label.length <= 80 && label === label.trim()

  return (
    <section className="checkpoint-registry" aria-labelledby="project-registry-heading">
      <h4 id="project-registry-heading">登錄專案總覽</h4>
      {!registered && overview && (
        <form onSubmit={(event) => { void register(event) }}>
          <p>只保存已驗證專案的位置、顯示名稱與用量統計；不保存白板正文或附件內容。</p>
          <label>專案顯示名稱
            <input aria-label="專案顯示名稱" maxLength={80} value={label}
              onChange={(event) => setLabel(event.target.value)} />
          </label>
          <button type="submit" disabled={busy || !validLabel}>將目前專案加入總覽</button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {overview && overview.projects.length === 0 && <p>尚未登錄專案</p>}
      {overview && overview.projects.length > 0 && (
        <>
          <p>{overview.totals.complete ? '完整合計' : '已知小計'}：{bytes(overview.totals.knownPhysicalBytes)} · {overview.totals.knownCheckpointCount} 個節點</p>
          <ul aria-label="登錄專案">
            {overview.projects.map(project => (
              <li key={project.projectId}>
                <strong>{project.displayLabel}</strong>
                <span>{project.physicalBytes === null ? '用量未知' : `${bytes(project.physicalBytes)} · ${project.checkpointCount ?? 0} 個節點`}</span>
                <span>{project.fresh ? '目前量測' : project.measuredAt === null
                  ? `未知 · ${project.errorCode ?? 'unknown'}`
                  : `過時 · ${project.errorCode ?? 'unknown'}`}</span>
                {project.measuredAt && <time dateTime={project.measuredAt}>{project.measuredAt}</time>}
                {project.fresh && <CleanupSuggestionPanel client={client} projectId={project.projectId}
                  onCompleted={async () => { await onCleanupComplete?.(); await refresh() }}
                  onRefreshed={onCleanupRefreshed} />}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
