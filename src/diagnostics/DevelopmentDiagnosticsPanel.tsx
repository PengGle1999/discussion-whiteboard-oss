import { useEffect, useState } from 'react'
import type { AttachmentRepository } from '../attachments/attachmentRepository'
import { safeDisplayFileName } from '../attachments/safeDisplayFileName'
import type { BoardState } from '../board/boardStore'
import type { WorkspaceRepository } from '../board/workspaceRepository'
import {
  type AttachmentDiagnostic,
  type DiagnosticStorage,
  type DownloadDiagnostic,
  DevelopmentFaultController,
  type PersistenceDiagnostic,
  type MissingAttachmentDiagnostic,
  type WorkspaceDiagnostic,
  inspectAttachment,
  inspectWorkspaceRecovery,
  probeMissingAttachments,
  summarizePersistence,
  verifyAttachmentDownload,
} from './developmentDiagnostics'

type Props = {
  storage: DiagnosticStorage
  repository: AttachmentRepository
  workspaceRepository: WorkspaceRepository
  getBoard: () => BoardState
  faults: DevelopmentFaultController
  simulatedMissingAttachmentIds: ReadonlySet<string>
  onSetMissingBinarySimulation: (attachmentId: string, simulatedMissing: boolean) => void
  onRetryAutomaticCheckpoint?: () => Promise<void>
}

function resultText(value: unknown): string {
  return JSON.stringify(value, null, 2)
}

export function DevelopmentDiagnosticsPanel({
  storage,
  repository,
  workspaceRepository,
  getBoard,
  faults,
  simulatedMissingAttachmentIds,
  onSetMissingBinarySimulation,
  onRetryAutomaticCheckpoint = async () => undefined,
}: Props) {
  const [attachmentResult, setAttachmentResult] = useState<AttachmentDiagnostic | { error: string }>()
  const [persistenceResult, setPersistenceResult] = useState<PersistenceDiagnostic | { error: string }>()
  const [downloadResult, setDownloadResult] = useState<DownloadDiagnostic | { error: string }>()
  const [faultState, setFaultState] = useState(faults.snapshot())
  const [workspaceFaultState, setWorkspaceFaultState] = useState(faults.workspaceSnapshot())
  const [automaticCheckpointFaultState, setAutomaticCheckpointFaultState]
    = useState(faults.automaticCheckpointSnapshot())
  const [workspaceResult, setWorkspaceResult] = useState<WorkspaceDiagnostic | { error: string }>()
  const [missingResult, setMissingResult] = useState<MissingAttachmentDiagnostic>()
  const [cleanupResult, setCleanupResult] = useState<{
    targetAttachmentId: string | null
    boardLinked: boolean
    repositoryPresent: boolean
    cleanupPass: boolean
  } | { error: string }>()
  const board = getBoard()

  useEffect(() => faults.subscribe((snapshot) => {
    setFaultState(snapshot)
    setWorkspaceFaultState(faults.workspaceSnapshot())
    setAutomaticCheckpointFaultState(faults.automaticCheckpointSnapshot())
  }), [faults])

  const inspect = async (attachmentId: string) => {
    try {
      setAttachmentResult(await inspectAttachment(getBoard(), repository, attachmentId))
    } catch {
      setAttachmentResult({ error: 'attachment-inspection-failed' })
    }
  }

  const verifyDownload = async (cardId: string) => {
    try {
      setDownloadResult(await verifyAttachmentDownload(getBoard(), repository, cardId))
    } catch {
      setDownloadResult({ error: 'download-verification-failed' })
    }
  }

  const inspectCleanup = async () => {
    try {
      const { targetAttachmentId } = faults.snapshot()
      const currentBoard = getBoard()
      const boardLinked = targetAttachmentId !== null && (
        currentBoard.attachments.some((item) => item.id === targetAttachmentId)
        || currentBoard.sourceCards.some((item) => item.attachmentId === targetAttachmentId)
      )
      const repositoryPresent = targetAttachmentId === null
        ? false
        : await repository.has(targetAttachmentId)
      setCleanupResult({
        targetAttachmentId,
        boardLinked,
        repositoryPresent,
        cleanupPass: targetAttachmentId !== null && !boardLinked && !repositoryPresent,
      })
    } catch {
      setCleanupResult({ error: 'cleanup-inspection-failed' })
    }
  }

  const inspectCorruptLatest = async () => {
    faults.armCorruptLatest()
    try {
      setWorkspaceResult(await inspectWorkspaceRecovery(workspaceRepository, faults))
    } catch {
      setWorkspaceResult({ error: 'workspace-recovery-probe-failed' })
    }
  }

  const inspectMissing = async () => {
    setMissingResult(await probeMissingAttachments(getBoard(), repository))
  }

  const inspectPersistence = () => {
    try {
      setPersistenceResult(summarizePersistence(storage))
    } catch {
      setPersistenceResult({ error: 'persistence-inspection-failed' })
    }
  }

  return (
    <section className="development-diagnostics" aria-label="Foundation 開發診斷">
      <h2>Foundation 開發診斷</h2>
      <p>只顯示完整性摘要；不顯示附件內容或本機路徑。</p>

      <button type="button" onClick={inspectPersistence}>
        檢查 persistence 摘要
      </button>
      {persistenceResult && (
        <pre aria-label="Persistence 診斷結果">{resultText(persistenceResult)}</pre>
      )}

      <div className="diagnostic-actions">
        <button
          type="button"
          onClick={() => { faults.arm(); setFaultState(faults.snapshot()) }}
        >
          下一次附件保存失敗
        </button>
        <button
          type="button"
          onClick={() => { faults.cancel(); setFaultState(faults.snapshot()) }}
        >
          取消故障注入
        </button>
        <button type="button" onClick={() => void inspectCleanup()}>檢查故障清理</button>
      </div>
      <pre aria-label="故障注入狀態">{resultText(faultState)}</pre>
      <div className="diagnostic-actions">
        <button type="button" onClick={() => faults.armWorkspaceQuotaFailure()}>
          Arm workspace quota failure
        </button>
        <button type="button" onClick={() => void inspectCorruptLatest()}>
          Probe reversible corrupt latest
        </button>
        <button type="button" onClick={() => faults.cancelWorkspaceFaults()}>
          Cancel workspace faults
        </button>
      </div>
      <pre aria-label="Workspace fault state">{resultText(workspaceFaultState)}</pre>
      <div className="diagnostic-actions">
        <button type="button" onClick={() => faults.armAutomaticCheckpointFailure('operation-timeout')}>
          模擬節點逾時
        </button>
        <button type="button" onClick={() => faults.armAutomaticCheckpointFailure('storage-full')}>
          模擬節點儲存空間不足
        </button>
        <button type="button" onClick={() => faults.advanceAutomaticCheckpointWarningWindow()}>
          快轉至十五分鐘警告
        </button>
        <button type="button" onClick={() => { void onRetryAutomaticCheckpoint() }}>
          立即重試自動節點
        </button>
        <button type="button" onClick={() => faults.cancelAutomaticCheckpointFailure()}>
          取消自動節點故障
        </button>
      </div>
      <pre aria-label="自動節點故障狀態">{resultText(automaticCheckpointFaultState)}</pre>
      {workspaceResult && <pre aria-label="Workspace recovery probe">{resultText(workspaceResult)}</pre>}
      <button type="button" onClick={() => void inspectMissing()}>
        Probe missing attachments
      </button>
      {missingResult && <pre aria-label="Missing attachment probe">{resultText(missingResult)}</pre>}
      {cleanupResult && <pre aria-label="故障清理結果">{resultText(cleanupResult)}</pre>}

      <ul className="diagnostic-attachment-list">
        {board.attachments.map((metadata) => {
          const displayName = safeDisplayFileName(metadata.fileName)
          const card = board.sourceCards.find((item) => item.attachmentId === metadata.id)
          const simulatedMissing = simulatedMissingAttachmentIds.has(metadata.id)
          return (
            <li key={metadata.id}>
              <bdi dir="auto">{displayName}</bdi>
              <span>{`simulatedMissing=${simulatedMissing}`}</span>
              <button
                type="button"
                aria-pressed={simulatedMissing}
                onClick={() => onSetMissingBinarySimulation(metadata.id, !simulatedMissing)}
              >
                {simulatedMissing ? '取消附件遺失模擬 ' : '模擬附件遺失 '}
                <bdi dir="auto">{displayName}</bdi>
              </button>
              <button type="button" onClick={() => void inspect(metadata.id)}>
                檢查附件 {displayName}
              </button>
              {card && (
                <button type="button" onClick={() => void verifyDownload(card.id)}>
                  驗證下載 {displayName}
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {attachmentResult && <pre aria-label="附件診斷結果">{resultText(attachmentResult)}</pre>}
      {downloadResult && <pre aria-label="下載診斷結果">{resultText(downloadResult)}</pre>}
    </section>
  )
}
