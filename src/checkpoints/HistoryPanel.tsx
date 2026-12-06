import { useUiLanguage } from '../i18n/language'
import { useEffect, useRef, useState } from 'react'
import type { CheckpointPreview } from './checkpointPreview'
import type { CheckpointListRow } from './checkpointSidecarProtocol'
import type { RestoreView, ReturnAvailability } from './restoreCoordinator'

export interface HistoryRowView {
  readonly checkpointId: string
  readonly sequence: number
  readonly kind: CheckpointListRow['kind']
  readonly locked: boolean
  readonly writtenAt: string
  readonly eventAt: string | null
  readonly firstAttemptAt: string | null
  readonly recoveredAfterOffline: boolean
  readonly note: string
  readonly tags: readonly string[]
  readonly validity: 'valid' | 'invalid'
}

export interface HistoryPreviewView {
  readonly row: HistoryRowView
  readonly preview: CheckpointPreview | null
  readonly error: string | null
}

interface Confirmation {
  readonly kind: 'restore' | 'return'
  readonly checkpointId: string | null
  readonly sequence: number | null
}

export interface HistoryPanelProps {
  readonly rows: readonly HistoryRowView[]
  readonly selected: HistoryPreviewView | null
  readonly restoreState: RestoreView
  readonly returnAvailability: ReturnAvailability
  readonly onSelect: (checkpointId: string) => void
  readonly onRestore: (checkpointId: string) => void | Promise<unknown>
  readonly onReturn: () => void | Promise<unknown>
}

const progressLabels: Partial<Record<RestoreView['state'], string>> = {
  validating: '正在驗證節點',
  'creating-safety': '正在建立 Safety 節點',
  staging: '正在準備新的工作區世代',
  activating: '正在切換工作區世代',
  reloading: '即將重新載入白板',
}

const checkpointKindLabels: Record<CheckpointListRow['kind'], string> = {
  automatic: '自動',
  branch: '分支',
  manual: '手動',
  milestone: '里程碑',
  safety: 'Safety',
}

const publicRestoreErrors = new Set([
  'restore-failed',
  'safety-return-unavailable',
  'restore-busy',
])

const publicPreviewErrors = new Set([
  'checkpoint-preview-failed',
  'checkpoint-unhealthy',
])

function safeRestoreError(error: string | null): string {
  return error && publicRestoreErrors.has(error) ? error : 'restore-failed'
}

function safePreviewError(error: string): string {
  return publicPreviewErrors.has(error) ? error : 'checkpoint-preview-failed'
}

function unavailableMessage(availability: ReturnAvailability): string | null {
  if (availability.available) return null
  return availability.error === 'pairing-required' || availability.error === 'session-expired'
    ? '請重新配對後再使用安全返回。'
    : '目前沒有有效的 Safety 返回目標。'
}

export function HistoryPanel({
  rows,
  selected,
  restoreState,
  returnAvailability,
  onSelect,
  onRestore,
  onReturn,
}: HistoryPanelProps) {
  const { t, language } = useUiLanguage()
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const cancelButtonRef = useRef<HTMLButtonElement>(null)
  const confirmButtonRef = useRef<HTMLButtonElement>(null)
  const openerRef = useRef<HTMLButtonElement | null>(null)
  const restoreFocusRef = useRef(false)
  const busy = submitting || (restoreState.state !== 'idle' && restoreState.state !== 'failed')
  const progress = progressLabels[restoreState.state]
  const returnReason = unavailableMessage(returnAvailability)

  useEffect(() => {
    if (confirmation) {
      confirmButtonRef.current?.focus()
    } else if (restoreFocusRef.current) {
      restoreFocusRef.current = false
      openerRef.current?.focus()
    }
  }, [confirmation])

  const closeConfirmation = () => {
    if (submitting) return
    restoreFocusRef.current = true
    setConfirmation(null)
  }

  const openConfirmation = (next: Confirmation, opener: HTMLButtonElement) => {
    if (busy) return
    openerRef.current = opener
    setActionError(null)
    setConfirmation(next)
  }

  const submitConfirmation = async () => {
    if (!confirmation || submitting) return
    setSubmitting(true)
    setActionError(null)
    try {
      if (confirmation.kind === 'restore' && confirmation.checkpointId) {
        await onRestore(confirmation.checkpointId)
      } else if (confirmation.kind === 'return') {
        await onReturn()
      }
      restoreFocusRef.current = true
      setConfirmation(null)
    } catch {
      setActionError('checkpoint-action-failed')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="history-panel" aria-labelledby="history-heading">
      <div className="history-heading-row">
        <div>
          <p className="eyebrow">CHECKPOINT HISTORY</p>
          <h3 id="history-heading">{t("節點歷史")}</h3>
        </div>
        <button
          type="button"
          className="history-return-button"
          disabled={!returnAvailability.available || busy}
          aria-describedby={returnReason ? 'history-return-reason' : undefined}
          onClick={(event) => openConfirmation(
            { kind: 'return', checkpointId: null, sequence: null },
            event.currentTarget,
          )}
        >
          {t("返回 Safety 節點")}
        </button>
      </div>

      {returnReason && <p id="history-return-reason" className="history-helper">{t(returnReason)}</p>}
      {progress && <div aria-live="polite" data-checkpoint-status>{t(progress)}</div>}
      {restoreState.state === 'failed' && (
        <p role="alert" className="history-error">{safeRestoreError(restoreState.error)}</p>
      )}
      {actionError && !confirmation && <p role="alert" className="history-error">{actionError}</p>}

      {rows.length === 0 ? (
        <p className="empty-state">{t("尚無可查看的專案節點。")}</p>
      ) : (
        <ol className="history-list" aria-label={t("節點歷史清單")}>
          {rows.map((row) => {
            const invalid = row.validity === 'invalid'
            const selectedRow = selected?.row.checkpointId === row.checkpointId
            return (
              <li key={row.checkpointId} className={invalid ? 'history-row history-row-invalid' : 'history-row'}>
                <div className="history-row-heading">
                  <strong>{`#${row.sequence} · ${t(checkpointKindLabels[row.kind])}`}</strong>
                  <span>{t(row.locked ? '永久鎖定' : '未鎖定')}</span>
                </div>
                {row.eventAt && <time dateTime={row.eventAt}>{`${t("狀態時間：")}${row.eventAt}`}</time>}
                {row.firstAttemptAt && (
                  <time dateTime={row.firstAttemptAt}>{`${t("首次嘗試：")}${row.firstAttemptAt}`}</time>
                )}
                <time dateTime={row.writtenAt}>{`${t("寫入時間：")}${row.writtenAt}`}</time>
                {row.recoveredAfterOffline && <p>{t("離線後補存")}</p>}
                {row.note && <p>{row.note}</p>}
                {row.tags.length > 0 && (
                  <ul className="history-tags" aria-label={(language === 'en' ? `Checkpoint #${row.sequence} tags` : `節點 #${row.sequence} 標籤`)}>
                    {row.tags.map((tag, index) => <li key={`${index}:${tag}`}>{tag}</li>)}
                  </ul>
                )}
                {invalid && <p className="history-error">{t("此節點驗證失敗，只能查看錯誤資訊。")}</p>}
                <div className="history-row-actions">
                  <button
                    type="button"
                    aria-pressed={selectedRow}
                    onClick={() => onSelect(row.checkpointId)}
                  >
                    {(language === 'en' ? `View checkpoint #${row.sequence}` : `查看節點 #${row.sequence}`)}
                  </button>
                  <button
                    type="button"
                    disabled={invalid || busy}
                    onClick={(event) => openConfirmation({
                      kind: 'restore', checkpointId: row.checkpointId, sequence: row.sequence,
                    }, event.currentTarget)}
                  >
                    {(language === 'en' ? `Restore checkpoint #${row.sequence}` : `還原節點 #${row.sequence}`)}
                  </button>
                </div>
              </li>
            )
          })}
        </ol>
      )}

      {selected && (
        <section className="history-preview" aria-labelledby="history-preview-heading">
          <h4 id="history-preview-heading">{(language === 'en' ? `Checkpoint #${selected.row.sequence} preview` : `節點 #${selected.row.sequence} 預覽`)}</h4>
          {selected.error ? (
            <p role="alert" className="history-error">{safePreviewError(selected.error)}</p>
          ) : selected.preview?.kind === 'image' ? (
            <img src={selected.preview.objectUrl} alt={(language === 'en' ? `Checkpoint #${selected.row.sequence} canvas preview` : `節點 #${selected.row.sequence} 畫布預覽`)} />
          ) : selected.preview?.kind === 'empty' ? (
            <p>{selected.preview.summary}</p>
          ) : (
            <p aria-live="polite">{t("正在建立預覽。")}</p>
          )}
        </section>
      )}

      {confirmation && (
        <div className="history-modal-scrim">
          <div
            className="history-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="history-confirm-heading"
            aria-describedby="history-confirm-copy"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                closeConfirmation()
              } else if (event.key === 'Tab') {
                const first = cancelButtonRef.current
                const last = confirmButtonRef.current
                if (!first || !last) return
                if (event.shiftKey && document.activeElement === first) {
                  event.preventDefault()
                  last.focus()
                } else if (!event.shiftKey && document.activeElement === last) {
                  event.preventDefault()
                  first.focus()
                }
              }
            }}
          >
            <h4 id="history-confirm-heading">
              {t(confirmation.kind === 'restore' ? '確認還原節點' : t('確認返回 Safety 節點'))}
            </h4>
            <p id="history-confirm-copy">
              {confirmation.kind === 'restore'
                ? (language === 'en' ? `A Safety checkpoint will be created before switching to the workspace of checkpoint #${confirmation.sequence}.` : `將建立 Safety 節點後，切換到節點 #${confirmation.sequence} 的工作區。`)
                : t('將建立目前狀態的 Safety 節點，再返回上一個安全工作區。')}
            </p>
            {actionError && <p role="alert" className="history-error">{actionError}</p>}
            <div className="history-modal-actions">
              <button ref={cancelButtonRef} type="button" disabled={submitting} onClick={closeConfirmation}>{t("取消")}</button>
              <button
                ref={confirmButtonRef}
                type="button"
                disabled={submitting}
                onClick={() => { void submitConfirmation() }}
              >
                {submitting
                  ? t('正在送出還原要求')
                  : confirmation.kind === 'restore'
                    ? (language === 'en' ? `Confirm restore checkpoint #${confirmation.sequence}` : `確認還原節點 #${confirmation.sequence}`)
                    : t('確認返回 Safety 節點')}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
