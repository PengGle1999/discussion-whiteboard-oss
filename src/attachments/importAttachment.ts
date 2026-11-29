import type { BoardStore } from '../board/boardStore'
import type { AttachmentRepository } from './attachmentRepository'
import { createAttachmentMetadata, createSourceCard, type SourceCard } from './attachmentTypes'

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)]
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')
}

export async function importAttachment(
  file: File,
  position: SourceCard['position'],
  store: BoardStore,
  repository: AttachmentRepository,
  persistBoard: (board: ReturnType<BoardStore['getBoard']>) => void | Promise<void> = () => undefined,
  now: () => Date = () => new Date(),
): Promise<{ metadata: ReturnType<typeof createAttachmentMetadata>; card: SourceCard }> {
  const importedAt = now().toISOString()
  if (file.size > MAX_ATTACHMENT_BYTES) throw new Error('attachment-too-large')

  const id = crypto.randomUUID()
  const sourceCardId = `source-${id}`
  const board = store.getBoard()
  if (board.attachments.some((item) => item.id === id)) throw new Error('duplicate-attachment-id')
  if (board.sourceCards.some((item) => item.id === sourceCardId)) {
    throw new Error('duplicate-source-card-id')
  }
  const bytes = await file.arrayBuffer()
  const digest = hex(await crypto.subtle.digest('SHA-256', bytes))
  if (!await repository.putIfAbsent(id, file)) throw new Error('duplicate-attachment-id')
  let boardMutationApplied = false
  try {
    const writtenAt = now().toISOString()
    const metadata = createAttachmentMetadata({
      id,
      fileName: file.name,
      mimeType: file.type,
      size: file.size,
      sha256: digest,
      importedAt,
      writtenAt,
    })
    const card = createSourceCard(sourceCardId, id, position)
    store.addImportedAttachment(metadata, card)
    boardMutationApplied = true
    await persistBoard(store.getBoard())
    return { metadata, card }
  } catch (error) {
    if (boardMutationApplied) store.rollbackImportedAttachment(id, sourceCardId)
    try {
      await repository.delete(id)
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        'attachment-import-rollback-failed',
        { cause: error },
      )
    }
    throw error
  }
}
