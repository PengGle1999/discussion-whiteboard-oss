import type { GenerationRepository } from '../board/generationTypes'

export const SHARED_API = '/api/local-whiteboards'
export const readMethods = ['getActivePointer', 'readWorkspace', 'getAttachment'] as const
export const writeMethods = ['initializeFromLegacy', 'commitWorkspace', 'putAttachment', 'putAttachmentIfAbsent', 'deleteAttachment', 'stage', 'verify', 'activate'] as const
export type RepositoryMethod = keyof GenerationRepository
export const preferenceKeys = [
  'discussion-whiteboard.update-check.v1',
  'discussion-whiteboard.toolbar-layout.v1', 'discussion-whiteboard.toolbar.v2', 'discussion-whiteboard.toolbar.v1',
  'discussion-whiteboard.ribbon-labels.v1', 'discussion-whiteboard.toolbar-dock.v1',
  'discussion-whiteboard.mouse.v1', 'discussion-whiteboard.ribbon-intro.v1',
  'discussion-whiteboard.canvas-language.v1', 'discussion-whiteboard.layout.v1',
] as const
export type Preferences = Record<string, string>
export function validatePreferences(value: unknown): Preferences {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid-preferences')
  const result: Preferences = {}
  for (const [key, text] of Object.entries(value)) {
    if (!(preferenceKeys as readonly string[]).includes(key) || typeof text !== 'string' || text.length > 65536) throw new Error('invalid-preferences')
    result[key] = text
  }
  return result
}
type WireBlob = { data: string; type: string }
async function packBlob(blob: Blob): Promise<WireBlob> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return { data: btoa(binary), type: blob.type }
}
function unpackBlob(value: WireBlob): Blob {
  if (!value || typeof value.data !== 'string' || typeof value.type !== 'string' || value.data.length > 36 * 1024 * 1024 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value.data)) throw new Error('invalid-blob')
  const binary = atob(value.data)
  return new Blob([Uint8Array.from(binary, char => char.charCodeAt(0))], { type: value.type })
}
export async function packArgs(method: RepositoryMethod, args: unknown[]): Promise<unknown[]> {
  if (method === 'initializeFromLegacy' || method === 'stage') {
    const input = args[0] as Parameters<GenerationRepository['initializeFromLegacy']>[0]
    return [{ ...input, attachments: await Promise.all(input.attachments.map(async entry => ({ attachmentId: entry.attachmentId, blob: await packBlob(entry.blob) }))) }]
  }
  if (method === 'putAttachment' || method === 'putAttachmentIfAbsent') return [args[0], args[1], await packBlob(args[2] as Blob)]
  return args
}
export function unpackArgs(method: RepositoryMethod, args: unknown[]): unknown[] {
  if (!Array.isArray(args) || args.length > 3) throw new Error('invalid-arguments')
  if (method === 'initializeFromLegacy' || method === 'stage') {
    const input = args[0] as { attachments: { attachmentId: string; blob: WireBlob }[] }
    if (!Array.isArray(input?.attachments) || input.attachments.length > 512) throw new Error('invalid-attachments')
    return [{ ...input, attachments: input.attachments.map(entry => ({ attachmentId: entry.attachmentId, blob: unpackBlob(entry.blob) })) }]
  }
  if (method === 'putAttachment' || method === 'putAttachmentIfAbsent') return [args[0], args[1], unpackBlob(args[2] as WireBlob)]
  return args
}
export async function packResult(method: string, value: unknown): Promise<unknown> {
  return method === 'getAttachment' && value instanceof Blob ? packBlob(value) : value ?? null
}
export function unpackResult(method: string, value: unknown): unknown {
  return method === 'getAttachment' && value !== null ? unpackBlob(value as WireBlob) : value
}
