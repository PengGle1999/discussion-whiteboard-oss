import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AttachmentMetadata } from '../attachments/attachmentTypes'
import { imagePreviewAdapter } from './imagePreviewAdapter'
import { textPreviewAdapter } from './textPreviewAdapter'
import { DEFAULT_PREVIEW_LIMITS } from './previewTypes'

const baseMetadata: AttachmentMetadata = {
  id: 'attachment-1',
  fileName: 'note.md',
  mimeType: 'text/markdown',
  extension: 'md',
  size: 7,
  sha256: 'hash',
  importedAt: '2026-08-12T03:00:00.000Z',
  writtenAt: '2026-08-12T03:00:01.000Z',
  storageRef: 'indexeddb:attachments:attachment-1',
}

const imageMetadata = (mimeType = 'image/png'): AttachmentMetadata => ({
  ...baseMetadata,
  fileName: 'image.png',
  mimeType,
  extension: 'png',
})

const invalidLimits = { ...DEFAULT_PREVIEW_LIMITS, maxInputBytes: 0 }

describe('native preview adapters', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  describe('textPreviewAdapter', () => {
    it('validates limits before checking an already-aborted signal', async () => {
      const controller = new AbortController()
      controller.abort()

      await expect(textPreviewAdapter.createPreview(
        new Blob(['text']),
        baseMetadata,
        invalidLimits,
        controller.signal,
      )).rejects.toThrow('invalid-preview-limits')
    })

    it('rejects aborts before and after reading the blob', async () => {
      const alreadyAborted = new AbortController()
      alreadyAborted.abort()
      await expect(textPreviewAdapter.createPreview(
        new Blob(['text']),
        baseMetadata,
        DEFAULT_PREVIEW_LIMITS,
        alreadyAborted.signal,
      )).rejects.toThrow('preview-aborted')

      const duringRead = new AbortController()
      const blob = new Blob(['text'])
      vi.spyOn(blob, 'arrayBuffer').mockImplementation(async () => {
        duringRead.abort()
        return new TextEncoder().encode('text').buffer
      })

      await expect(textPreviewAdapter.createPreview(
        blob,
        baseMetadata,
        DEFAULT_PREVIEW_LIMITS,
        duringRead.signal,
      )).rejects.toThrow('preview-aborted')
    })

    it('rejects input above the actual blob-size limit without changing the original blob', async () => {
      const blob = new Blob(['1234'])

      await expect(textPreviewAdapter.createPreview(
        blob,
        { ...baseMetadata, size: 1 },
        { ...DEFAULT_PREVIEW_LIMITS, maxInputBytes: 3 },
        new AbortController().signal,
      )).rejects.toThrow('preview-input-too-large')
      expect(await blob.text()).toBe('1234')
    })

    it('rejects fatal UTF-8 errors, NUL bytes, and output above the character limit', async () => {
      await expect(textPreviewAdapter.createPreview(
        new Blob([new Uint8Array([0xc3, 0x28])]),
        baseMetadata,
        DEFAULT_PREVIEW_LIMITS,
        new AbortController().signal,
      )).rejects.toThrow()

      await expect(textPreviewAdapter.createPreview(
        new Blob(['a\0b']),
        baseMetadata,
        DEFAULT_PREVIEW_LIMITS,
        new AbortController().signal,
      )).rejects.toThrow('suspicious-binary-text')

      await expect(textPreviewAdapter.createPreview(
        new Blob(['😀a']),
        baseMetadata,
        { ...DEFAULT_PREVIEW_LIMITS, maxOutputChars: 2 },
        new AbortController().signal,
      )).rejects.toThrow('preview-output-too-large')
    })

    it.each([
      ['README', 'text/plain', null, 'plain'],
      ['notes.MARKDOWN', 'application/octet-stream', 'markdown', 'markdown'],
      ['component.TSX', 'application/octet-stream', 'tsx', 'code'],
    ] as const)(
      'preserves text and classifies %s as %s',
      async (fileName, mimeType, extension, expectedLanguage) => {
        const metadata = { ...baseMetadata, fileName, mimeType, extension }
        const result = await textPreviewAdapter.createPreview(
          new Blob(['# a\n  b']),
          metadata,
          DEFAULT_PREVIEW_LIMITS,
          new AbortController().signal,
        )

        expect(result).toEqual({ kind: 'text', text: '# a\n  b', language: expectedLanguage })
      },
    )

    it('supports text MIME, Markdown, code, and txt extension candidates only', () => {
      expect(textPreviewAdapter.supports(baseMetadata, new Uint8Array())).toBe(true)
      expect(textPreviewAdapter.supports(
        { ...baseMetadata, fileName: 'README.txt', mimeType: '', extension: 'txt' },
        new Uint8Array(),
      )).toBe(true)
      expect(textPreviewAdapter.supports(
        { ...baseMetadata, fileName: 'app.ts', mimeType: '', extension: 'ts' },
        new Uint8Array(),
      )).toBe(true)
      expect(textPreviewAdapter.supports(
        { ...baseMetadata, fileName: 'archive.bin', mimeType: 'application/octet-stream', extension: 'bin' },
        new Uint8Array(),
      )).toBe(false)
    })
  })

  describe('imagePreviewAdapter', () => {
    it('validates limits before MIME and abort checks', async () => {
      const controller = new AbortController()
      controller.abort()

      await expect(imagePreviewAdapter.createPreview(
        new Blob(['image']),
        imageMetadata('image/svg+xml'),
        invalidLimits,
        controller.signal,
      )).rejects.toThrow('invalid-preview-limits')
    })

    it.each(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])(
      'supports only the safe raster MIME %s',
      (mimeType) => {
        expect(imagePreviewAdapter.supports(imageMetadata(mimeType), new Uint8Array())).toBe(true)
      },
    )

    it.each(['image/svg+xml', 'IMAGE/PNG', 'image/png; charset=binary', 'text/plain'])(
      'rejects unsupported MIME %s without decoding or creating an object URL',
      async (mimeType) => {
        const decode = vi.fn()
        const create = vi.fn()
        vi.stubGlobal('createImageBitmap', decode)
        vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: vi.fn() })

        await expect(imagePreviewAdapter.createPreview(
          new Blob(['not-magic-validation']),
          imageMetadata(mimeType),
          DEFAULT_PREVIEW_LIMITS,
          new AbortController().signal,
        )).rejects.toThrow('unsupported-image-type')
        expect(decode).not.toHaveBeenCalled()
        expect(create).not.toHaveBeenCalled()
      },
    )

    it('rejects abort and oversize before decode or object URL creation', async () => {
      const decode = vi.fn()
      const create = vi.fn()
      vi.stubGlobal('createImageBitmap', decode)
      vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: vi.fn() })

      const controller = new AbortController()
      controller.abort()
      await expect(imagePreviewAdapter.createPreview(
        new Blob(['image']),
        imageMetadata(),
        DEFAULT_PREVIEW_LIMITS,
        controller.signal,
      )).rejects.toThrow('preview-aborted')

      await expect(imagePreviewAdapter.createPreview(
        new Blob(['1234']),
        imageMetadata(),
        { ...DEFAULT_PREVIEW_LIMITS, maxInputBytes: 3 },
        new AbortController().signal,
      )).rejects.toThrow('preview-input-too-large')
      expect(decode).not.toHaveBeenCalled()
      expect(create).not.toHaveBeenCalled()
    })

    it('decodes and closes when available, then creates and exactly revokes one object URL', async () => {
      const close = vi.fn()
      const decode = vi.fn(async () => ({ close }))
      const create = vi.fn(() => 'blob:safe-preview')
      const revoke = vi.fn()
      vi.stubGlobal('createImageBitmap', decode)
      vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: revoke })
      const blob = new Blob(['classifier-already-validated'], { type: 'image/png' })

      const preview = await imagePreviewAdapter.createPreview(
        blob,
        imageMetadata(),
        DEFAULT_PREVIEW_LIMITS,
        new AbortController().signal,
      )
      imagePreviewAdapter.dispose(preview)

      expect(decode).toHaveBeenCalledOnce()
      expect(decode).toHaveBeenCalledWith(blob)
      expect(close).toHaveBeenCalledOnce()
      expect(create).toHaveBeenCalledOnce()
      expect(create).toHaveBeenCalledWith(blob)
      expect(revoke).toHaveBeenCalledOnce()
      expect(revoke).toHaveBeenCalledWith('blob:safe-preview')
    })

    it('bubbles decode errors without creating an object URL', async () => {
      const decodeError = new Error('decode-failed')
      const create = vi.fn()
      vi.stubGlobal('createImageBitmap', vi.fn(async () => { throw decodeError }))
      vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: vi.fn() })

      await expect(imagePreviewAdapter.createPreview(
        new Blob(['bad-image']),
        imageMetadata(),
        DEFAULT_PREVIEW_LIMITS,
        new AbortController().signal,
      )).rejects.toBe(decodeError)
      expect(create).not.toHaveBeenCalled()
    })

    it('closes decoded resources and rejects an abort after decode without creating a URL', async () => {
      const controller = new AbortController()
      const close = vi.fn()
      const create = vi.fn()
      vi.stubGlobal('createImageBitmap', vi.fn(async () => {
        controller.abort()
        return { close }
      }))
      vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: vi.fn() })

      await expect(imagePreviewAdapter.createPreview(
        new Blob(['image']),
        imageMetadata(),
        DEFAULT_PREVIEW_LIMITS,
        controller.signal,
      )).rejects.toThrow('preview-aborted')
      expect(close).toHaveBeenCalledOnce()
      expect(create).not.toHaveBeenCalled()
    })

    it('skips decoding when createImageBitmap is unavailable and ignores text previews on dispose', async () => {
      const create = vi.fn(() => 'blob:no-decoder')
      const revoke = vi.fn()
      vi.stubGlobal('createImageBitmap', undefined)
      vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: revoke })

      const preview = await imagePreviewAdapter.createPreview(
        new Blob(['classifier-validated']),
        imageMetadata(),
        DEFAULT_PREVIEW_LIMITS,
        new AbortController().signal,
      )
      imagePreviewAdapter.dispose({ kind: 'text', text: 'safe', language: 'plain' })

      expect(preview).toEqual({ kind: 'image', objectUrl: 'blob:no-decoder', mimeType: 'image/png' })
      expect(create).toHaveBeenCalledOnce()
      expect(revoke).not.toHaveBeenCalled()
    })
  })
})
