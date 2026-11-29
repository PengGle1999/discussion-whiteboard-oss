import type { AttachmentMetadata } from '../attachments/attachmentTypes'

export type PreviewLimits = {
  readonly maxInputBytes: number
  readonly maxOutputChars: number
  readonly timeoutMs: number
}

export const DEFAULT_PREVIEW_LIMITS: PreviewLimits = Object.freeze({
  maxInputBytes: 5 * 1024 * 1024,
  maxOutputChars: 200_000,
  timeoutMs: 2_000,
})

export function assertPreviewLimits(limits: PreviewLimits): void {
  const values = [limits.maxInputBytes, limits.maxOutputChars, limits.timeoutMs]
  if (!values.every((value) => Number.isFinite(value) && Number.isInteger(value) && value > 0)) {
    throw new Error('invalid-preview-limits')
  }
}

export type TextPreview = {
  kind: 'text'
  text: string
  language: 'plain' | 'markdown' | 'code'
}

export type ImagePreview = {
  kind: 'image'
  objectUrl: string
  mimeType: string
}

export type PdfPreview = { kind: 'pdf'; blob: Blob }
export type OfficePreview = {kind:'office';blob:Blob;format:'docx'|'pptx'}
export type PreviewResult = TextPreview | ImagePreview | PdfPreview | OfficePreview

/** Offsets are UTF-16 code units, matching DOM selection offsets. */
export type TextRange = {
  start: number
  end: number
}

export interface PreviewAdapter {
  readonly id: string
  readonly version: string
  supports(metadata: AttachmentMetadata, leadingBytes: Uint8Array): boolean
  createPreview(
    blob: Blob,
    metadata: AttachmentMetadata,
    limits: PreviewLimits,
    signal: AbortSignal,
  ): Promise<PreviewResult>
  dispose(preview: PreviewResult): void
}

export function sliceTextSelection(text: string, range: TextRange): string {
  if (
    !Number.isInteger(range.start)
    || !Number.isInteger(range.end)
    || range.start < 0
    || range.end <= range.start
    || range.end > text.length
  ) {
    throw new Error('selection-out-of-range')
  }

  return text.slice(range.start, range.end)
}

export function assertSelectionOutputLimit(text: string): void {
  if (text.length > DEFAULT_PREVIEW_LIMITS.maxOutputChars) {
    throw new Error('selection-output-too-large')
  }
}
