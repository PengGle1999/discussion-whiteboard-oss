import {isSavedAttachmentFailure,savedAttachmentFailureMessage} from './savedAttachmentFailure'
import {useUiLanguage} from '../i18n/language'
import type {PdfPageImage} from '../preview/pdfLimits'
import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import { PreviewPane } from '../preview/PreviewPane'
import type { PreviewResult, TextRange } from '../preview/previewTypes'
import type { SourceCard } from './attachmentTypes'
import { safeDisplayFileName } from './safeDisplayFileName'

type CardView = {
  card: SourceCard
  fileName: string
  size: number
  preview: PreviewResult | null
  onCanvas?: boolean
  unavailable: boolean
}

type Props = {
  cards: CardView[]
  onImport: (file: File) => Promise<void>
  onDownload: (cardId: string) => Promise<void>
  onExpand: (cardId: string) => Promise<void>
  onCollapse: (cardId: string) => void
  onRemove?: (cardId: string) => Promise<void>
  onInsertPdfPage?: (cardId:string,page:PdfPageImage)=>Promise<void>
  onTextSelect: (cardId: string, text: string, range: TextRange) => void
}

const visibleErrorCodes = new Set([
  'attachment-integrity-mismatch',
  'attachment-missing',
  'attachment-too-large',
  'diagnostic-persistence-failure',
  'duplicate-attachment-id',
  'duplicate-source-card-id',
  'metadata-quota-exceeded',
  'quota-exceeded',
  'source-card-not-found',
  'workspace-quota-like-failure',
])

function visibleErrorCode(cause: unknown, fallback: string): string {
  try {
    if ((typeof cause !== 'object' && typeof cause !== 'function') || cause === null) {
      return fallback
    }
    const descriptor = Object.getOwnPropertyDescriptor(cause, 'message')
    const message = descriptor && 'value' in descriptor ? descriptor.value : undefined
    return typeof message === 'string'
      && message.length <= 64
      && visibleErrorCodes.has(message)
      ? message
      : fallback
  } catch {
    return fallback
  }
}

export function SourceCardPanel({
  cards,
  onImport,
  onDownload,
  onExpand,
  onCollapse,
  onTextSelect,
  onInsertPdfPage,
  onRemove,
}: Props) {
  const {t,language} = useUiLanguage()
  const [error, setError] = useState<string | null>(null)
  const operationToken = useRef(0)
  const restoredPdfRequests = useRef(new Set<string>())
  const [failedPdfRestores,setFailedPdfRestores] = useState(new Set<string>())

  useEffect(() => {
    for (const {card,preview,unavailable} of cards) {
      if (card.collapsed) { restoredPdfRequests.current.delete(card.id); continue }
      // Runtime previews are intentionally not persisted. Reopen saved PDFs
      // automatically instead of asking for another "load preview" click.
      if (unavailable || preview || card.preview.status !== 'ready' || !['local-pdf','local-office'].includes(card.preview.adapterId??'') || restoredPdfRequests.current.has(card.id)) continue
      restoredPdfRequests.current.add(card.id)
      void onExpand(card.id).catch(() => {
        setFailedPdfRestores(current => new Set(current).add(card.id))
        setError('文件預覽未能載入，請重試預覽。')
      })
    }
  }, [cards,onExpand])

  const beginOperation = () => {
    const token = ++operationToken.current
    setError(null)
    return token
  }

  const capture = async (
    operation: () => Promise<void>,
    fallback: string,
    token: number,
    displayName?: string,
  ) => {
    try {
      await operation()
    } catch (cause) {
      if (operationToken.current === token) {
        const message = isSavedAttachmentFailure(cause) ? savedAttachmentFailureMessage(cause,t) : visibleErrorCode(cause, fallback)
        setError(displayName ? `${displayName}: ${message}` : message)
      }
    }
  }

  const accept = async (files: FileList | File[]) => {
    const token = beginOperation()
    for (const file of Array.from(files)) {
      await capture(
        () => onImport(file),
        'attachment-import-failed',
        token,
        safeDisplayFileName(file.name),
      )
    }
  }

  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    void accept(event.dataTransfer.files)
  }

  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) void accept(event.target.files)
    event.target.value = ''
  }

  return (
    <section className="source-panel" aria-label={t('來源附件')}>
      <label
        className="attachment-drop-zone"
        data-testid="attachment-drop-zone"
        onDragOver={(event) => event.preventDefault()}
        onDrop={onDrop}
      >
        {t('拖放任意檔案，或選擇檔案')}
        <input type="file" multiple onChange={onChange} />
      </label>
      {error && <p role="alert">{error}</p>}
      <ol className="source-card-list">
        {cards.map(({ card, fileName, size, preview, unavailable, onCanvas }) => {
          const displayFileName = safeDisplayFileName(fileName)
          return (
            <li key={card.id} className="source-card" data-source-card-id={card.id}>
              <strong><bdi dir="auto">{displayFileName}</bdi></strong>
              <span>{size} bytes</span>
              {onRemove && <button type="button" aria-label={`移除 ${displayFileName}`} onClick={() => {
                const token = beginOperation()
                void capture(() => onRemove(card.id), '來源移除失敗，請重試。', token)
              }}>移除來源卡</button>}
              <span>{unavailable
                ? 'attachment-missing'
                : onCanvas ? (language==='en'?'Preview on canvas':'已在畫布顯示')
                : card.preview.status === 'unavailable' && /\.(pdf|docx|pptx|xlsx)$/i.test(fileName)
                  ? (language==='en'?'Original retained':'原檔已保留')
                : card.preview.status === 'unavailable' ? '無可用預覽' : card.preview.status}</span>
              {!unavailable && card.preview.errorCode === 'preview-input-too-large' && <small>預覽限 5 MiB；原檔仍保留，可下載使用。</small>}
              {/\.(doc|ppt|docm|pptm)$/i.test(fileName) && <small>此格式暫不支援預覽；請另存為 DOCX／PPTX，原檔仍保留。</small>}
              <button type="button" disabled={unavailable} onClick={() => {
                if (unavailable) return
                const token = beginOperation()
                void capture(
                  () => onDownload(card.id),
                  'attachment-download-failed',
                  token,
                  displayFileName,
                )
              }}>
                下載 <bdi dir="auto">{displayFileName}</bdi>
              </button>
              <button
                type="button"
                disabled={card.collapsed && unavailable}
                aria-expanded={!card.collapsed}
                aria-label={`${card.collapsed ? '展開' : '收合'} ${displayFileName}`}
                onClick={() => {
                  if (card.collapsed) {
                    if (unavailable) return
                    const token = beginOperation()
                    void capture(
                      () => onExpand(card.id),
                      'attachment-preview-failed',
                      token,
                      displayFileName,
                    )
                  } else {
                    onCollapse(card.id)
                  }
                }}
              >
                {card.collapsed ? '展開' : '收合'}
              </button>
              {!unavailable && !card.collapsed && !preview && card.preview.status !== 'queued' && !(card.preview.status === 'ready' && ['local-pdf','local-office'].includes(card.preview.adapterId??'') && !failedPdfRestores.has(card.id)) && (
                <button
                  type="button"
                  aria-label={`載入預覽 ${displayFileName}`}
                  onClick={() => {
                    const token = beginOperation()
                    void capture(
                      () => onExpand(card.id),
                      'attachment-preview-failed',
                      token,
                      displayFileName,
                    )
                  }}
                >
                  {['local-pdf','local-office'].includes(card.preview.adapterId??'') ? '重試預覽' : '載入預覽'}
                </button>
              )}
              {!unavailable && !card.collapsed && preview && (
                <PreviewPane
                  preview={preview}
                  onInsertPdfPage={onInsertPdfPage ? page=>onInsertPdfPage(card.id,page) : undefined}
                  displayFileName={displayFileName}
                  onSelect={(range) => {
                    if (preview.kind === 'text') onTextSelect(card.id, preview.text, range)
                  }}
                />
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
