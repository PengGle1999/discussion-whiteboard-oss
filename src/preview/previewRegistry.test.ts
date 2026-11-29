import { afterEach, describe, expect, it, vi } from 'vitest'
import { imagePreviewAdapter } from './imagePreviewAdapter'
import { PreviewRegistry } from './previewRegistry'
import { textPreviewAdapter } from './textPreviewAdapter'
import type { PreviewAdapter, PreviewResult } from './previewTypes'

const metadata = {
  id: 'attachment-1', fileName: 'note.txt', mimeType: 'text/plain', extension: 'txt', size: 2,
  sha256: 'hash', importedAt: '2026-08-12T03:00:00.000Z', writtenAt: '2026-08-12T03:00:01.000Z',
  storageRef: 'indexeddb:attachments:attachment-1',
}

function adapter(overrides: Partial<PreviewAdapter> = {}): PreviewAdapter {
  return {
    id: 'test-adapter',
    version: '1',
    supports: () => true,
    createPreview: async () => ({ kind: 'text', text: 'ok', language: 'plain' }),
    dispose: () => undefined,
    ...overrides,
  }
}

describe('PreviewRegistry', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it.each([
    ['photo.png', new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), 'image/png'],
    ['photo.jpg', new Uint8Array([255, 216, 255, 224]), 'image/jpeg'],
    ['photo.gif', new TextEncoder().encode('GIF89a'), 'image/gif'],
    ['photo.webp', new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4, 87, 69, 66, 80]), 'image/webp'],
  ] as const)('uses signature-derived safe MIME for an empty-MIME %s', async (fileName, bytes, mimeType) => {
    vi.stubGlobal('createImageBitmap', undefined)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue(`blob:${fileName}`)
    const registry = new PreviewRegistry([imagePreviewAdapter])

    const result = await registry.create(
      { ...metadata, fileName, mimeType: '', extension: fileName.split('.').pop()!, size: bytes.length },
      new Blob([bytes]),
    )

    expect(result).toMatchObject({
      status: 'ready', adapterId: 'native-image', preview: { kind: 'image', mimeType },
    })
  })

  it('keeps empty-MIME extension/signature mismatch fail-closed', async () => {
    const registry = new PreviewRegistry([imagePreviewAdapter])
    const jpeg = new Uint8Array([255, 216, 255, 224])

    await expect(registry.create(
      { ...metadata, fileName: 'photo.png', mimeType: '', extension: 'png', size: jpeg.length },
      new Blob([jpeg]),
    )).resolves.toEqual({ status: 'failed', errorCode: 'suspicious-content' })
  })

  it('returns failed for suspicious MIME/bytes without calling an adapter', async () => {
    const createPreview = vi.fn<PreviewAdapter['createPreview']>()
    const registry = new PreviewRegistry([adapter({ createPreview })])

    const result = await registry.create(metadata, new Blob([new Uint8Array([65, 0])]))

    expect(result).toEqual({ status: 'failed', errorCode: 'suspicious-content' })
    expect(createPreview).not.toHaveBeenCalled()
  })

  it('disposes only a ready result through its owning adapter', () => {
    const dispose = vi.fn()
    const registry = new PreviewRegistry([adapter({ dispose })])
    const preview: PreviewResult = { kind: 'text', text: 'ok', language: 'plain' }

    registry.dispose({
      status: 'ready', adapterId: 'test-adapter', adapterVersion: '1', preview,
    })
    registry.dispose({ status: 'failed', errorCode: 'preview-failed' })
    registry.dispose({ status: 'unavailable' })

    expect(dispose).toHaveBeenCalledOnce()
    expect(dispose).toHaveBeenCalledWith(preview)
  })

  it('marks a 512-byte sample incomplete when the Blob has more bytes', async () => {
    const bytes = new Uint8Array(513).fill(65)
    bytes[511] = 0xc3
    bytes[512] = 0xa9
    const registry = new PreviewRegistry([textPreviewAdapter])

    await expect(registry.create(
      { ...metadata, size: bytes.length },
      new Blob([bytes], { type: 'text/plain' }),
    )).resolves.toMatchObject({ status: 'ready', adapterId: 'native-text' })
  })

  it('rejects invalid limits at the orchestration boundary', () => {
    expect(() => new PreviewRegistry([], {
      maxInputBytes: 0,
      maxOutputChars: 100,
      timeoutMs: 5,
    })).toThrow('invalid-preview-limits')
  })

  it('rejects an oversized Blob without calling an adapter', async () => {
    const createPreview = vi.fn<PreviewAdapter['createPreview']>()
    const registry = new PreviewRegistry([adapter({ createPreview })], {
      maxInputBytes: 1,
      maxOutputChars: 100,
      timeoutMs: 5,
    })

    await expect(registry.create(metadata, new Blob(['ok']))).resolves.toEqual({
      status: 'failed',
      errorCode: 'preview-input-too-large',
    })
    expect(createPreview).not.toHaveBeenCalled()
  })

  it('times out and aborts one adapter without poisoning a later preview request', async () => {
    vi.useFakeTimers()
    let resolveLate!: (preview: PreviewResult) => void
    let capturedSignal: AbortSignal | undefined
    const dispose = vi.fn()
    const hanging = adapter({
      id: 'hang',
      supports: (candidate) => candidate.fileName === 'hang.txt',
      createPreview: (_blob, _metadata, _limits, signal) => {
        capturedSignal = signal
        return new Promise((resolve) => { resolveLate = resolve })
      },
      dispose,
    })
    const registry = new PreviewRegistry([hanging, textPreviewAdapter], {
      maxInputBytes: 100,
      maxOutputChars: 100,
      timeoutMs: 5,
    })

    const timedOut = registry.create(
      { ...metadata, fileName: 'hang.txt' },
      new Blob(['ok'], { type: 'text/plain' }),
    )
    await vi.advanceTimersByTimeAsync(5)
    await expect(timedOut).resolves.toEqual({ status: 'failed', errorCode: 'preview-timeout' })
    expect(capturedSignal?.aborted).toBe(true)

    await expect(registry.create(metadata, new Blob(['ok'], { type: 'text/plain' })))
      .resolves.toMatchObject({ status: 'ready', adapterId: 'native-text' })

    const latePreview: PreviewResult = { kind: 'text', text: 'late', language: 'plain' }
    resolveLate(latePreview)
    await Promise.resolve()
    await Promise.resolve()
    expect(dispose).toHaveBeenCalledWith(latePreview)
  })

  it('contains a late adapter rejection after timeout', async () => {
    vi.useFakeTimers()
    let rejectLate!: (error: Error) => void
    const hanging = adapter({
      supports: (candidate) => candidate.fileName === 'hang.txt',
      createPreview: () => new Promise((_resolve, reject) => { rejectLate = reject }),
    })
    const registry = new PreviewRegistry([hanging, textPreviewAdapter], {
      maxInputBytes: 100,
      maxOutputChars: 100,
      timeoutMs: 5,
    })

    const timedOut = registry.create(
      { ...metadata, fileName: 'hang.txt' },
      new Blob(['ok'], { type: 'text/plain' }),
    )
    await vi.advanceTimersByTimeAsync(5)
    await expect(timedOut).resolves.toEqual({ status: 'failed', errorCode: 'preview-timeout' })

    rejectLate(new Error('late-private-detail'))
    await Promise.resolve()
    await expect(registry.create(metadata, new Blob(['ok'], { type: 'text/plain' })))
      .resolves.toMatchObject({ status: 'ready', adapterId: 'native-text' })
  })

  it('normalizes a browser image decode failure', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('decoder-internal-detail')))
    const pngMetadata = { ...metadata, fileName: 'broken.png', mimeType: 'image/png', extension: 'png' }
    const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0])
    const registry = new PreviewRegistry([imagePreviewAdapter])

    await expect(registry.create(pngMetadata, new Blob([bytes], { type: 'image/png' })))
      .resolves.toEqual({ status: 'failed', errorCode: 'preview-failed' })
  })

  it('normalizes a Blob read failure instead of rejecting the request', async () => {
    const unreadable = {
      size: 2,
      slice: () => ({
        arrayBuffer: async () => { throw new Error('private-read-detail') },
      }),
    } as unknown as Blob
    const registry = new PreviewRegistry([textPreviewAdapter])

    await expect(registry.create(metadata, unreadable)).resolves.toEqual({
      status: 'failed',
      errorCode: 'preview-failed',
    })
  })

  it('enforces output bounds even when an adapter returns an oversized result', async () => {
    const dispose = vi.fn()
    const oversized: PreviewResult = { kind: 'text', text: 'too long', language: 'plain' }
    const registry = new PreviewRegistry([adapter({
      createPreview: async () => oversized,
      dispose,
    })], {
      maxInputBytes: 100,
      maxOutputChars: 2,
      timeoutMs: 5,
    })

    await expect(registry.create(metadata, new Blob(['ok'], { type: 'text/plain' })))
      .resolves.toEqual({ status: 'failed', errorCode: 'preview-output-too-large' })
    expect(dispose).toHaveBeenCalledWith(oversized)
  })

  it('rejects and disposes a malformed adapter result', async () => {
    const dispose = vi.fn()
    const malformed = { kind: 'text', text: 7, language: 'plain' } as unknown as PreviewResult
    const registry = new PreviewRegistry([adapter({
      createPreview: async () => malformed,
      dispose,
    })])

    await expect(registry.create(metadata, new Blob(['ok'], { type: 'text/plain' })))
      .resolves.toEqual({ status: 'failed', errorCode: 'preview-failed' })
    expect(dispose).toHaveBeenCalledWith(malformed)
  })

  it.each([
    'https://example.invalid/private.png',
    'data:image/png;base64,iVBORw0KGgo=',
  ])('rejects and disposes a non-blob image URL: %s', async (objectUrl) => {
    const dispose = vi.fn()
    const unsafe: PreviewResult = { kind: 'image', objectUrl, mimeType: 'image/png' }
    const registry = new PreviewRegistry([adapter({
      createPreview: async () => unsafe,
      dispose,
    })])
    const pngMetadata = { ...metadata, fileName: 'safe.png', mimeType: 'image/png', extension: 'png' }
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])

    await expect(registry.create(pngMetadata, new Blob([pngBytes], { type: 'image/png' })))
      .resolves.toEqual({ status: 'failed', errorCode: 'preview-failed' })
    expect(dispose).toHaveBeenCalledWith(unsafe)
  })

  it('rejects and disposes an unsafe image MIME returned by an adapter', async () => {
    const dispose = vi.fn()
    const unsafe = {
      kind: 'image', objectUrl: 'blob:local-preview', mimeType: 'image/svg+xml',
    } as PreviewResult
    const registry = new PreviewRegistry([adapter({
      createPreview: async () => unsafe,
      dispose,
    })])
    const pngMetadata = { ...metadata, fileName: 'safe.png', mimeType: 'image/png', extension: 'png' }
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])

    await expect(registry.create(pngMetadata, new Blob([pngBytes], { type: 'image/png' })))
      .resolves.toEqual({ status: 'failed', errorCode: 'preview-failed' })
    expect(dispose).toHaveBeenCalledWith(unsafe)
  })

  it('rejects and disposes an image MIME that differs from classified metadata', async () => {
    const dispose = vi.fn()
    const mismatched: PreviewResult = {
      kind: 'image', objectUrl: 'blob:local-preview', mimeType: 'image/jpeg',
    }
    const registry = new PreviewRegistry([adapter({
      createPreview: async () => mismatched,
      dispose,
    })])
    const pngMetadata = { ...metadata, fileName: 'safe.png', mimeType: 'image/png', extension: 'png' }
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])

    await expect(registry.create(pngMetadata, new Blob([pngBytes], { type: 'image/png' })))
      .resolves.toEqual({ status: 'failed', errorCode: 'preview-failed' })
    expect(dispose).toHaveBeenCalledWith(mismatched)
  })

  it('preserves allowlisted adapter errors and hides unknown details', async () => {
    const known = new PreviewRegistry([adapter({
      createPreview: async () => { throw new Error('preview-aborted') },
    })])
    const unknown = new PreviewRegistry([adapter({
      createPreview: async () => { throw new Error('private-decoder-detail') },
    })])

    await expect(known.create(metadata, new Blob(['ok'], { type: 'text/plain' })))
      .resolves.toEqual({ status: 'failed', errorCode: 'preview-aborted' })
    await expect(unknown.create(metadata, new Blob(['ok'], { type: 'text/plain' })))
      .resolves.toEqual({ status: 'failed', errorCode: 'preview-failed' })
  })
})
