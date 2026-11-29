import { assertPreviewLimits, type PreviewAdapter } from './previewTypes'

const safeImageMimes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

export const imagePreviewAdapter: PreviewAdapter = {
  id: 'native-image',
  version: '1',
  supports(metadata) {
    return safeImageMimes.has(metadata.mimeType)
  },
  async createPreview(blob, metadata, limits, signal) {
    assertPreviewLimits(limits)
    if (signal.aborted) throw new Error('preview-aborted')
    if (!safeImageMimes.has(metadata.mimeType)) throw new Error('unsupported-image-type')
    if (blob.size > limits.maxInputBytes) throw new Error('preview-input-too-large')

    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(blob)
      bitmap.close()
      if (signal.aborted) throw new Error('preview-aborted')
    }

    return {
      kind: 'image',
      objectUrl: URL.createObjectURL(blob),
      mimeType: metadata.mimeType,
    }
  },
  dispose(preview) {
    if (preview.kind === 'image') URL.revokeObjectURL(preview.objectUrl)
  },
}
