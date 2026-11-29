import type { AttachmentMetadata } from '../attachments/attachmentTypes'
import { classifyContentDetails, type ContentClass } from './contentClassifier'
import {
  assertPreviewLimits,
  DEFAULT_PREVIEW_LIMITS,
  type PreviewAdapter,
  type PreviewLimits,
  type PreviewResult,
} from './previewTypes'

export type RegistryResult =
  | { status: 'ready'; adapterId: string; adapterVersion: string; preview: PreviewResult }
  | { status: 'unavailable' }
  | { status: 'failed'; errorCode: string }

const knownErrors = new Set([
  'preview-timeout',
  'preview-aborted',
  'preview-input-too-large',
  'preview-output-too-large',
  'suspicious-binary-text',
  'unsupported-image-type',
])

function normalizedError(error: unknown): string {
  const message = error instanceof Error ? error.message : 'preview-failed'
  return knownErrors.has(message) ? message : 'preview-failed'
}

const safeImageMimes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

function normalizedMimeType(mimeType: string): string {
  return mimeType.split(';', 1)[0].trim().toLowerCase()
}

function assertResultWithinLimits(
  preview: PreviewResult,
  limits: PreviewLimits,
  contentClass: ContentClass,
  metadata: AttachmentMetadata,
): void {
  if (!preview || typeof preview !== 'object') throw new Error('preview-failed')
  if (preview.kind === 'office') {
    if (contentClass !== 'office' || !['docx','pptx'].includes(preview.format) || !(preview.blob instanceof Blob) || preview.blob.size > limits.maxInputBytes) throw new Error('preview-failed')
    return
  }
  if (preview.kind === 'pdf') {
    if (contentClass !== 'pdf' || !(preview.blob instanceof Blob) || preview.blob.size > limits.maxInputBytes) throw new Error('preview-failed')
    return
  }
  if (preview.kind === 'text') {
    if (
      contentClass !== 'text'
      || typeof preview.text !== 'string'
      || !['plain', 'markdown', 'code'].includes(preview.language)
    ) {
      throw new Error('preview-failed')
    }
    if (preview.text.length > limits.maxOutputChars) {
      throw new Error('preview-output-too-large')
    }
    return
  }
  if (
    preview.kind !== 'image'
    || contentClass !== 'image'
    || typeof preview.objectUrl !== 'string'
    || !preview.objectUrl.startsWith('blob:')
    || preview.objectUrl.length <= 'blob:'.length
    || typeof preview.mimeType !== 'string'
    || !safeImageMimes.has(preview.mimeType)
    || preview.mimeType !== normalizedMimeType(metadata.mimeType)
  ) {
    throw new Error('preview-failed')
  }
}

function disposeSafely(adapter: PreviewAdapter, preview: PreviewResult): void {
  try {
    adapter.dispose(preview)
  } catch {
    // Cleanup failures must not escape or replace the normalized preview result.
  }
}

export class PreviewRegistry {
  private readonly adapters: PreviewAdapter[]
  private readonly limits: PreviewLimits

  constructor(
    adapters: PreviewAdapter[],
    limits: PreviewLimits = DEFAULT_PREVIEW_LIMITS,
  ) {
    assertPreviewLimits(limits)
    this.adapters = [...adapters]
    this.limits = Object.freeze({ ...limits })
  }

  dispose(result: RegistryResult): void {
    if (result.status !== 'ready') return
    const adapter = this.adapters.find((candidate) => candidate.id === result.adapterId)
    if (adapter) disposeSafely(adapter, result.preview)
  }

  async create(metadata: AttachmentMetadata, blob: Blob): Promise<RegistryResult> {
    if (blob.size > this.limits.maxInputBytes) {
      return { status: 'failed', errorCode: 'preview-input-too-large' }
    }

    let leading: Uint8Array
    let contentClass: ContentClass
    let effectiveMetadata = metadata
    try {
      leading = new Uint8Array(await blob.slice(0, 512).arrayBuffer())
      const classification = classifyContentDetails(metadata, leading, blob.size <= 512)
      contentClass = classification.contentClass
      if (classification.canonicalMimeType && normalizedMimeType(metadata.mimeType) === '') {
        effectiveMetadata = { ...metadata, mimeType: classification.canonicalMimeType }
      }
    } catch {
      return { status: 'failed', errorCode: 'preview-failed' }
    }
    if (contentClass === 'suspicious') {
      return { status: 'failed', errorCode: 'suspicious-content' }
    }
    if (contentClass === 'unavailable') return { status: 'unavailable' }

    let adapter: PreviewAdapter | undefined
    try {
      adapter = this.adapters.find((candidate) => candidate.supports(effectiveMetadata, leading))
    } catch {
      return { status: 'failed', errorCode: 'preview-failed' }
    }
    if (!adapter) return { status: 'unavailable' }

    const controller = new AbortController()
    let timedOut = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const adapterPromise = Promise.resolve().then(() => (
      adapter.createPreview(blob, effectiveMetadata, this.limits, controller.signal)
    ))

    // A timed-out adapter may ignore AbortSignal and resolve later. Dispose that
    // transient result so one failed card cannot leak an object URL.
    void adapterPromise.then(
      (preview) => {
        if (timedOut) disposeSafely(adapter, preview)
      },
      () => undefined,
    )

    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true
        controller.abort()
        reject(new Error('preview-timeout'))
      }, this.limits.timeoutMs)
    })

    try {
      const preview = await Promise.race([adapterPromise, timeout])
      try {
        assertResultWithinLimits(preview, this.limits, contentClass, effectiveMetadata)
      } catch (error) {
        disposeSafely(adapter, preview)
        throw error
      }
      return {
        status: 'ready',
        adapterId: adapter.id,
        adapterVersion: adapter.version,
        preview,
      }
    } catch (error) {
      return { status: 'failed', errorCode: normalizedError(error) }
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }
}
