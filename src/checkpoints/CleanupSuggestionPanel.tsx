import { useState } from 'react'
import type { CheckpointClient } from './checkpointClient'
import type { CleanupPreview } from './checkpointSidecarProtocol'
import type { CleanupPurgeResult } from './checkpointSidecarProtocol'

type CleanupClient = Pick<CheckpointClient, 'cleanupPreview' | 'purgeAutomatic' | 'purgeMilestones'>
function bytes(value: number) { return `${value.toLocaleString('en-US')} B` }

export function CleanupSuggestionPanel({ client, projectId, onCompleted, onRefreshed }: {
  readonly client: CleanupClient
  readonly projectId: string
  readonly onCompleted?: () => Promise<void> | void
  readonly onRefreshed?: () => void
}) {
  const [preview, setPreview] = useState<CleanupPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<CleanupPurgeResult | null>(null)
  const [confirmation, setConfirmation] = useState('')
  const [uncertainRequestId, setUncertainRequestId] = useState<string | null>(null)
  const load = async () => {
    if (busy) return
    setBusy(true); setError(null); setConfirmation(''); setResult(null); setUncertainRequestId(null)
    try { setPreview(await client.cleanupPreview(projectId)) }
    catch { setPreview(null); setError('目前無法建立可信的清理影響預覽。') }
    finally { setBusy(false) }
  }
  const run = async (requestId: string, work: () => Promise<CleanupPurgeResult>) => {
    if (busy) return
    setBusy(true); setError(null); setResult(null); setUncertainRequestId(null)
    try {
      const completed = await work()
      setResult(completed)
      try { await onCompleted?.(); setPreview(await client.cleanupPreview(projectId)); setConfirmation('') }
      catch { setError('清理已完成，但畫面未完整刷新；請重新建立預覽。') }
      finally { onRefreshed?.() }
    } catch {
      setPreview(null); setConfirmation(''); setUncertainRequestId(requestId)
      setError('清理結果尚未確認；請先核對目前紀錄，勿重複清理。')
      try { await onCompleted?.(); await client.cleanupPreview(projectId) }
      catch { /* the result remains explicitly unknown */ }
      finally { onRefreshed?.() }
    }
    finally { setBusy(false) }
  }
  const milestoneCount = preview?.milestoneCandidates.length ?? 0
  const confirmationPhrase = preview?.confirmationPhrase ?? ''
  return (
    <section className="cleanup-suggestion" aria-label="清理建議與影響預覽">
      <button type="button" disabled={busy} onClick={() => { void load() }}>
        {busy ? '正在重算影響…' : '建立清理影響預覽'}
      </button>
      {error && <p role="alert">{error}</p>}
      {preview && <>
        <p>{preview.suggestionDue ? '整理建議已到期' : '整理建議尚未到期'}</p>
        {!preview.complete && <p>影響不完整：{preview.incompleteReason}</p>}
        <p>候選引用總量：{bytes(preview.impact.logicalReferenceBytes)}</p>
        <p>引用總量不是實體可回收量；狀態改變後必須重新建立預覽。</p>
        <h5>自動節點輪替</h5>
        <p>自動輪替可能回收範圍：{bytes(preview.automaticImpact.reclaimableLowerBytes)}–{bytes(preview.automaticImpact.reclaimableUpperBytes)}</p>
        {preview.automaticCandidates.length === 0 ? <p>沒有候選</p> : <ul>
          {preview.automaticCandidates.map(item => <li key={item.checkpointId}>
            #{item.sequence} · {bytes(item.logicalReferenceBytes)}{item.blocked ? ' · 仍被保留節點引用' : ''}
          </li>)}
        </ul>}
        {preview.automaticImpact.complete && preview.automaticCandidates.length > 0
          && <button type="button" disabled={busy || preview.automaticCandidates.some(item => item.blocked)}
            onClick={() => { const requestId = crypto.randomUUID(); void run(requestId,
              () => client.purgeAutomatic(projectId, requestId)) }}>執行自動節點輪替</button>}
        <h5>需確認的里程碑</h5>
        <p>里程碑可能回收範圍：{bytes(preview.milestoneImpact.reclaimableLowerBytes)}–{bytes(preview.milestoneImpact.reclaimableUpperBytes)}</p>
        {preview.milestoneCandidates.length === 0 ? <p>沒有候選</p> : <ul>
          {preview.milestoneCandidates.map(item => <li key={item.checkpointId}>
            #{item.sequence} · {bytes(item.logicalReferenceBytes)}{item.blocked ? ' · 仍被保留節點引用' : ''}
          </li>)}
        </ul>}
        {preview.milestoneImpact.complete && preview.snapshotId && milestoneCount > 0 && <div>
          <p>這會永久移除上列里程碑，無法由 checkpoint store 復原。</p>
          <label>輸入「{confirmationPhrase}」以確認
            <input aria-label="里程碑永久清除確認" value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)} />
          </label>
          <button type="button" disabled={busy || confirmation !== confirmationPhrase
            || preview.milestoneCandidates.some(item => item.blocked)}
            onClick={() => { const requestId = crypto.randomUUID(); void run(requestId,
              () => client.purgeMilestones(projectId, preview.snapshotId!, confirmation, requestId)) }}>
            永久清除已列里程碑
          </button>
        </div>}
      </>}
      {result && <p role="status">已移除 {result.removedNodeCount} 個節點；實際回收 logical {bytes(result.reclaimedLogicalBytes)}，實體配置範圍 {bytes(result.reclaimedAllocatedLowerBytes)}–{bytes(result.reclaimedAllocatedUpperBytes)}</p>}
      {uncertainRequestId && <p>操作編號：{uncertainRequestId}</p>}
    </section>
  )
}
