import type { BoardStore } from '../board/boardStore'
import { assertSelectionOutputLimit } from '../preview/previewTypes'

const MAX_BRIDGE_IDENTIFIER_LENGTH = 256
const unsafeControlCharacters = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/

function isPathLikeIdentifier(value: string): boolean {
  return value.includes('/')
    || value.includes('\\')
    || value.includes('..')
    || /^[a-zA-Z]:/.test(value)
    || /^file:/i.test(value)
}

function exactIdentifierRequest(value: unknown, key: string, errorCode: string): string {
  try {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(errorCode)
    }
    const ownKeys = Reflect.ownKeys(value)
    if (ownKeys.length !== 1 || ownKeys[0] !== key) throw new Error(errorCode)
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    const identifier = descriptor?.value
    if (
      typeof identifier !== 'string'
      || identifier === ''
      || identifier.length > MAX_BRIDGE_IDENTIFIER_LENGTH
      || identifier.trim() !== identifier
      || unsafeControlCharacters.test(identifier)
      || isPathLikeIdentifier(identifier)
    ) {
      throw new Error(errorCode)
    }
    return identifier
  } catch {
    throw new Error(errorCode)
  }
}

function assertSafeAttachmentFileName(fileName: string): void {
  if (
    fileName === ''
    || fileName.trim() !== fileName
    || unsafeControlCharacters.test(fileName)
    || fileName.includes('/')
    || fileName.includes('\\')
    || /^[a-zA-Z]:/.test(fileName)
    || /^file:/i.test(fileName)
    || fileName === '..'
  ) {
    throw new Error('attachment-metadata-unsafe')
  }
}

export class SourceCardBridge {
  constructor(private readonly store: BoardStore) {}

  getSourceCardMetadata(request: unknown) {
    const sourceCardId = exactIdentifierRequest(
      request,
      'sourceCardId',
      'invalid-metadata-request',
    )
    const card = this.store.getSourceCard(sourceCardId)
    if (!card) throw new Error('source-card-not-found')

    const attachment = this.store.getAttachment(card.attachmentId)
    if (!attachment) throw new Error('attachment-metadata-not-found')
    assertSafeAttachmentFileName(attachment.fileName)

    return {
      sourceCardId: card.id,
      attachmentId: attachment.id,
      fileName: attachment.fileName,
      mimeType: attachment.mimeType,
      extension: attachment.extension,
      size: attachment.size,
      sha256: attachment.sha256,
      previewStatus: card.preview.status,
    }
  }

  readTextSelection(request: unknown) {
    const selectionId = exactIdentifierRequest(
      request,
      'selectionId',
      'invalid-selection-request',
    )
    const selection = this.store.getTextSelection(selectionId)
    if (!selection) throw new Error('selection-not-found')
    assertSelectionOutputLimit(selection.selectedText)
    if (!this.store.getSourceCard(selection.sourceCardId)) {
      throw new Error('selection-source-card-not-found')
    }

    return {
      selectionId: selection.id,
      sourceCardId: selection.sourceCardId,
      text: selection.selectedText,
      start: selection.start,
      end: selection.end,
    }
  }
}
