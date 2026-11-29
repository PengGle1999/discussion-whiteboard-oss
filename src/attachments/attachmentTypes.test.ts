import { describe, expect, it } from 'vitest'
import { createAttachmentMetadata, createSourceCard } from './attachmentTypes'

describe('attachment types', () => {
  it('keeps binary out of metadata and creates an unavailable collapsed card', () => {
    const inputWithBinary = {
      id: 'attachment-1',
      fileName: 'README',
      mimeType: '',
      size: 0,
      sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      importedAt: '2026-08-12T03:00:00.000Z',
      writtenAt: '2026-08-12T03:00:01.000Z',
      blob: new Blob(['binary must stay outside metadata']),
    }
    const metadata = createAttachmentMetadata(inputWithBinary)
    const card = createSourceCard('source-1', metadata.id, { x: 120, y: 80 })

    expect(metadata.extension).toBeNull()
    expect(Object.keys(metadata)).not.toContain('blob')
    expect(metadata.storageRef).toBe('indexeddb:attachments:attachment-1')
    expect(card).toMatchObject({
      attachmentId: 'attachment-1',
      preview: { status: 'unavailable', adapterId: null, adapterVersion: null, errorCode: null },
      collapsed: true,
      position: { x: 120, y: 80 },
    })
  })

  it('normalizes the final valid extension to lowercase', () => {
    const metadata = createAttachmentMetadata({
      id: 'attachment-2',
      fileName: 'archive.snapshot.JSON',
      mimeType: 'application/json',
      size: 2,
      sha256: '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a',
      importedAt: '2026-08-12T03:01:00.000Z',
      writtenAt: '2026-08-12T03:01:01.000Z',
    })

    expect(metadata.extension).toBe('json')
  })
})
