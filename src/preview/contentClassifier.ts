import {documentFormat,OFFICE_MIME} from './documentFormat'
type MinimalMetadata = {
  fileName: string
  mimeType: string
}

export type ContentClass = 'image' | 'text' | 'pdf' | 'office' | 'suspicious' | 'unavailable'

type ImageKind = 'png' | 'jpeg' | 'gif' | 'webp'

const imageMimeKinds = new Map<string, ImageKind>([
  ['image/png', 'png'],
  ['image/jpeg', 'jpeg'],
  ['image/gif', 'gif'],
  ['image/webp', 'webp'],
])

const imageExtensionKinds = new Map<string, ImageKind>([
  ['png', 'png'],
  ['jpg', 'jpeg'],
  ['jpeg', 'jpeg'],
  ['gif', 'gif'],
  ['webp', 'webp'],
])

const imageKindMimes: Record<ImageKind, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
}

const textExtensions = new Set([
  'txt', 'md', 'markdown', 'ts', 'tsx', 'js', 'jsx', 'json', 'css', 'html',
  'py', 'ps1', 'sh', 'yaml', 'yml',
])

function normalizedMimeType(mimeType: string): string {
  return mimeType.split(';', 1)[0].trim().toLowerCase()
}

function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.')
  return dot > 0 && dot < fileName.length - 1
    ? fileName.slice(dot + 1).toLowerCase()
    : ''
}

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  return bytes.length >= signature.length
    && signature.every((value, index) => bytes[index] === value)
}

function hasImageSignature(kind: ImageKind, bytes: Uint8Array): boolean {
  switch (kind) {
    case 'png':
      return startsWith(bytes, [137, 80, 78, 71, 13, 10, 26, 10])
    case 'jpeg':
      return startsWith(bytes, [255, 216, 255])
    case 'gif':
      return startsWith(bytes, [71, 73, 70, 56, 55, 97])
        || startsWith(bytes, [71, 73, 70, 56, 57, 97])
    case 'webp':
      return startsWith(bytes, [82, 73, 70, 70])
        && startsWith(bytes.slice(8), [87, 69, 66, 80])
  }
}

function isSvgContent(bytes: Uint8Array, sampleIsComplete: boolean): boolean {
  try {
    const text = new TextDecoder('utf-8', { fatal: true })
      .decode(bytes, { stream: !sampleIsComplete })
    return /^\uFEFF?\s*(?:<\?xml[^>]*>\s*)?<svg(?:\s|>)/i.test(text)
  } catch {
    return false
  }
}

export function classifyContent(
  metadata: MinimalMetadata,
  leadingBytes: Uint8Array,
  sampleIsComplete: boolean,
): ContentClass {
  return classifyContentDetails(metadata, leadingBytes, sampleIsComplete).contentClass
}

export function classifyContentDetails(
  metadata: MinimalMetadata,
  leadingBytes: Uint8Array,
  sampleIsComplete: boolean,
): { contentClass: ContentClass; canonicalMimeType: string | null } {
  const mimeType = normalizedMimeType(metadata.mimeType)
  const extension = extensionOf(metadata.fileName)

  if (
    mimeType === 'image/svg+xml'
    || extension === 'svg'
    || isSvgContent(leadingBytes, sampleIsComplete)
  ) {
    return { contentClass: 'unavailable', canonicalMimeType: null }
  }

  const office=documentFormat(metadata)
  if(office==='docx'||office==='pptx'){
    const compatibleMime=!mimeType||mimeType===OFFICE_MIME[office]||mimeType==='application/octet-stream'
    return startsWith(leadingBytes,[80,75,3,4])&&compatibleMime
      ? {contentClass:'office',canonicalMimeType:OFFICE_MIME[office]}
      : {contentClass:'suspicious',canonicalMimeType:null}
  }

  const pdfHeader = startsWith(leadingBytes, [37, 80, 68, 70, 45])
  if (pdfHeader || mimeType === 'application/pdf' || extension === 'pdf') {
    const compatibleMime = !mimeType || mimeType === 'application/pdf' || mimeType === 'application/octet-stream'
    return pdfHeader && compatibleMime && (extension === 'pdf' || mimeType === 'application/pdf')
      ? { contentClass: 'pdf', canonicalMimeType: 'application/pdf' }
      : { contentClass: 'suspicious', canonicalMimeType: null }
  }

  const mimeImageKind = imageMimeKinds.get(mimeType)
  const extensionImageKind = imageExtensionKinds.get(extension)
  const mimeIsText = mimeType.startsWith('text/')
  const extensionIsText = textExtensions.has(extension)
  if ((mimeImageKind && extensionIsText) || (mimeIsText && extensionImageKind)) {
    return { contentClass: 'suspicious', canonicalMimeType: null }
  }
  if (mimeImageKind && extensionImageKind && mimeImageKind !== extensionImageKind) {
    return { contentClass: 'suspicious', canonicalMimeType: null }
  }

  const imageKind = mimeImageKind ?? extensionImageKind
  if (imageKind) return hasImageSignature(imageKind, leadingBytes)
    ? { contentClass: 'image', canonicalMimeType: imageKindMimes[imageKind] }
    : { contentClass: 'suspicious', canonicalMimeType: null }

  const textCandidate = mimeIsText || extensionIsText
  if (!textCandidate) return { contentClass: 'unavailable', canonicalMimeType: null }
  if (leadingBytes.includes(0)) return { contentClass: 'suspicious', canonicalMimeType: null }

  try {
    new TextDecoder('utf-8', { fatal: true })
      .decode(leadingBytes, { stream: !sampleIsComplete })
    return { contentClass: 'text', canonicalMimeType: null }
  } catch {
    return { contentClass: 'suspicious', canonicalMimeType: null }
  }
}
