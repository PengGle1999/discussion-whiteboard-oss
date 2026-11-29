import { assertPreviewLimits, type PreviewAdapter, type TextPreview } from './previewTypes'

const codeExtensions = new Set([
  'ts', 'tsx', 'js', 'jsx', 'json', 'css', 'html', 'py', 'ps1', 'sh', 'yaml', 'yml',
])

function languageFor(fileName: string): TextPreview['language'] {
  const extension = fileName.split('.').pop()?.toLowerCase() ?? ''
  if (extension === 'md' || extension === 'markdown') return 'markdown'
  return codeExtensions.has(extension) ? 'code' : 'plain'
}

export const textPreviewAdapter: PreviewAdapter = {
  id: 'native-text',
  version: '1',
  supports(metadata) {
    return metadata.mimeType.startsWith('text/')
      || languageFor(metadata.fileName) !== 'plain'
      || metadata.extension === 'txt'
  },
  async createPreview(blob, metadata, limits, signal) {
    assertPreviewLimits(limits)
    if (signal.aborted) throw new Error('preview-aborted')
    if (blob.size > limits.maxInputBytes) throw new Error('preview-input-too-large')

    const bytes = await blob.arrayBuffer()
    if (signal.aborted) throw new Error('preview-aborted')

    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (text.includes('\0')) throw new Error('suspicious-binary-text')
    if (text.length > limits.maxOutputChars) throw new Error('preview-output-too-large')

    return { kind: 'text', text, language: languageFor(metadata.fileName) }
  },
  dispose() {},
}
