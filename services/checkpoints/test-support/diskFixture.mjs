import { fixtureRoot, projectRoot } from './projectPaths.mjs'
import path from 'node:path'
import { mkdir, mkdtemp, lstat } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { encodeWorkspaceSnapshot } from '../../../src/board/workspaceCodec.ts'
import { createWindowsProbe } from '../windowsMetadataProbe.mjs'
import { digest } from '../diskPrimitives.mjs'

export const PROJECT = '11111111-1111-4111-8111-111111111111'
export const OTHER = '22222222-2222-4222-8222-222222222222'
const ROOT = fixtureRoot('b2-disk-chain-tests')
export async function fixtureDirectory() {
  if (process.platform !== 'win32' || process.env.DISCUSSION_WHITEBOARD_DISK_TEST_ROOT !== ROOT) {
    throw new Error('explicit-isolated-fixture-root-required')
  }
  const project = projectRoot
  const probe = createWindowsProbe({ powershellExe: process.env.DISCUSSION_WHITEBOARD_POWERSHELL_EXE })
  try {
    for (const target of [path.dirname(ROOT), ROOT]) {
      const kind = await probe.inspect(project, target)
      if (kind === 'missing') await mkdir(target)
      else if (kind !== 'directory') throw new Error('fixture-root-unsafe')
      if ((await lstat(target)).isSymbolicLink()
        || await probe.inspect(project, target) !== 'directory') throw new Error('fixture-root-unsafe')
    }
    const directory = await mkdtemp(path.join(ROOT, 'run-'))
    if (await probe.inspect(project, directory) !== 'directory') throw new Error('fixture-root-unsafe')
    return directory
  } finally { await probe.close() }
}
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')
export function imageElement() {
  return { id: 'image-1', type: 'image', x: 1, y: 2, width: 20, height: 20,
    strokeColor: '#000000', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 1,
    strokeStyle: 'solid', roundness: null, roughness: 1, opacity: 100, angle: 0,
    seed: 1, version: 1, versionNonce: 1, index: 'a0', isDeleted: false, groupIds: [],
    frameId: null, boundElements: null, updated: 1, link: null, locked: false,
    fileId: 'raster', status: 'saved', scale: [1, 1], crop: null }
}
export async function envelope({ id = randomUUID(), sequence = 1, projectId = PROJECT,
  payload = Buffer.from('原始內容'), parents = [], raster = true, duplicates = false,
  mimeType = 'application/octet-stream', format = 1 } = {}) {
  const stamp = '2026-08-29T00:00:00.000Z'
  const ids = duplicates ? ['attachment-1', 'attachment-2'] : ['attachment-1']
  const boardState = { elements: [], attachments: ids.map(id => ({
    id, fileName: id + '.unknown', extension: 'unknown', mimeType,
    size: payload.length, sha256: digest(payload), importedAt: stamp, writtenAt: stamp,
    storageRef: 'indexeddb:attachments:' + id,
  })), sourceCards: ids.map((id, index) => ({
    id: 'source-' + index, attachmentId: id, collapsed: true, position: { x: 0, y: 0 },
    annotationIds: [], preview: { status: 'unavailable', adapterId: null, adapterVersion: null, errorCode: null },
  })), selections: [], checkpoints: [] }
  const workspace = await encodeWorkspaceSnapshot({
    boardState, elements: raster ? [imageElement()] : [],
    files: raster ? { raster: { id: 'raster', mimeType: 'image/png',
      dataURL: 'data:image/png;base64,' + PNG.toString('base64'), created: 1 } } : {},
    appState: { viewBackgroundColor: '#ffffff', gridSize: null, gridStep: 5,
      gridModeEnabled: false, zenModeEnabled: false, viewModeEnabled: false,
      scrollX: 0, scrollY: 0, zoom: { value: 1 }, theme: 'light' },
    snapshotId: 'workspace', parentSnapshotId: null, sequence: 7, reason: 'autosave', now: new Date(stamp),
  })
  const timeContract = format === 2
    ? { format: 2, kind: 'automatic', locked: false, eventAt: stamp,
      writtenAt: stamp, summaryAt: null, firstAttemptAt: stamp, recoveredAfterOffline: false }
    : { format: 1, kind: 'milestone', locked: true, eventAt: null,
      writtenAt: stamp, summaryAt: null }
  return { ...timeContract, projectId, checkpointId: id, sequence,
    unlockedAtMs: null, lockEvents: [], parentIds: parents,
    resume: { topic: '磁碟驗收', summary: '<script>inert</script>', questions: ['問題'], nextSteps: ['續談'], tags: ['test'] },
    workspace, attachmentRefs: workspace.body.scene.attachmentReferences.map(
      ({ attachmentId, size, mimeType, sha256 }) => ({ attachmentId, size, mimeType, sha256 })),
  }
}
export function source(payload = Buffer.from('原始內容')) {
  return async () => ({ bytes: payload, mimeType: 'application/octet-stream' })
}
