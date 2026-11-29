import {PdfPreview} from './PdfPreview'
import type {PdfPageImage} from './pdfLimits'
import { useState, type SyntheticEvent } from 'react'
import type { PreviewResult, TextRange } from './previewTypes'

type Props = {
  preview: PreviewResult
  displayFileName: string
  onSelect: (range: TextRange) => void
  onInsertPdfPage?: (page:PdfPageImage)=>Promise<void>
}

export function PreviewPane({ preview, displayFileName, onSelect, onInsertPdfPage }: Props) {
  const [range, setRange] = useState<TextRange | null>(null)

  if (preview.kind === 'office') return <PdfPreview blob={preview.blob} format={preview.format} fileName={displayFileName} onInsert={onInsertPdfPage}/>

  if (preview.kind === 'pdf') return <PdfPreview blob={preview.blob} fileName={displayFileName} onInsert={onInsertPdfPage}/>

  if (preview.kind === 'image') {
    return (
      <img
        src={preview.objectUrl}
        alt={`附件預覽 ${displayFileName}`}
        className="native-image-preview"
      />
    )
  }

  const capture = (event: SyntheticEvent<HTMLTextAreaElement>) => {
    const { selectionStart: start, selectionEnd: end } = event.currentTarget
    setRange(end > start ? { start, end } : null)
  }

  return (
    <div className="text-preview">
      <textarea
        readOnly
        value={preview.text}
        onSelect={capture}
        aria-label="附件文字預覽"
      />
      <button type="button" disabled={!range} onClick={() => range && onSelect(range)}>
        確認文字選取
      </button>
    </div>
  )
}
