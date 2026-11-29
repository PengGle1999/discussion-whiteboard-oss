export type PreviewStatus = 'unavailable' | 'queued' | 'ready' | 'failed'

export type AttachmentMetadata = {
  id: string
  fileName: string
  mimeType: string
  extension: string | null
  size: number
  sha256: string
  importedAt: string
  writtenAt: string
  storageRef: string
}

export type SourceCard = {
  id: string
  attachmentId: string
  collapsed: boolean
  position: { x: number; y: number }
  annotationIds: string[]
  preview: {
    status: PreviewStatus
    adapterId: string | null
    adapterVersion: string | null
    errorCode: string | null
  }
}

type MetadataInput = Omit<AttachmentMetadata, 'extension' | 'storageRef'>

export function createAttachmentMetadata(input: MetadataInput): AttachmentMetadata {
  const dot = input.fileName.lastIndexOf('.')
  const extension = dot > 0 && dot < input.fileName.length - 1
    ? input.fileName.slice(dot + 1).toLowerCase()
    : null
  return {
    id: input.id,
    fileName: input.fileName,
    mimeType: input.mimeType,
    extension,
    size: input.size,
    sha256: input.sha256,
    importedAt: input.importedAt,
    writtenAt: input.writtenAt,
    storageRef: `indexeddb:attachments:${input.id}`,
  }
}

export function createSourceCard(
  id: string,
  attachmentId: string,
  position: SourceCard['position'],
): SourceCard {
  return {
    id,
    attachmentId,
    collapsed: true,
    position,
    annotationIds: [],
    preview: { status: 'unavailable', adapterId: null, adapterVersion: null, errorCode: null },
  }
}
