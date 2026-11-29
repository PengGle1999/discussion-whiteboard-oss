import { describe, expect, it } from 'vitest'
import { BoardStore } from '../board/boardStore'
import { MemoryGenerationRepository } from '../board/generationRepository'
import { encodeWorkspaceSnapshot } from '../board/workspaceCodec'
import type { AttachmentRepository } from './attachmentRepository'
import { GenerationAttachmentRepository } from './generationAttachmentRepository'
import { importAttachment } from './importAttachment'

const current = '11111111-1111-4111-8111-111111111111'
const next = '22222222-2222-4222-8222-222222222222'
const checkpoint = '33333333-3333-4333-8333-333333333333'
const project = '44444444-4444-4444-8444-444444444444'
const stamp = '2026-08-31T00:00:00.000Z'
const blob = (text: string) => new Blob([text], { type: 'application/octet-stream' })

async function initialized() {
  const repo = new MemoryGenerationRepository(() => new Date(stamp))
  const store = new BoardStore(() => new Date(stamp))
  const workspace = await encodeWorkspaceSnapshot({
    boardState: store.getBoard(), elements: [], files: {},
    appState: {
      viewBackgroundColor: '#ffffff', gridSize: null, gridStep: 5,
      gridModeEnabled: false, zenModeEnabled: false, viewModeEnabled: false,
      scrollX: 0, scrollY: 0, zoom: { value: 1 }, theme: 'light',
    },
    snapshotId: 'initial', parentSnapshotId: null, sequence: 1,
    reason: 'migration', now: new Date(stamp),
  })
  await repo.initializeFromLegacy({ generationId: current, workspace, attachments: [] })
  const adapter: AttachmentRepository = new GenerationAttachmentRepository(repo, current)
  return { repo, store, workspace, adapter }
}

describe('GenerationAttachmentRepository', () => {
  it('forwards put, get, has and delete with inherited defensive Blob copies', async () => {
    const { repo, adapter } = await initialized()
    expect(await adapter.get('file')).toBeNull()
    expect(await adapter.has('file')).toBe(false)
    const original = blob('old')
    await adapter.put('file', original)
    const first = (await adapter.get('file'))!
    const second = (await adapter.get('file'))!
    expect(first).not.toBe(original)
    expect(first).not.toBe(second)
    expect(first.type).toBe(original.type)
    expect(first.size).toBe(original.size)
    expect(await first.text()).toBe('old')
    expect(await adapter.has('file')).toBe(true)
    expect(await (await repo.getAttachment(current, 'file'))!.text()).toBe('old')
    await adapter.put('file', blob('replacement'))
    expect(await (await adapter.get('file'))!.text()).toBe('replacement')
    await adapter.delete('file')
    expect(await adapter.has('file')).toBe(false)
    expect(await repo.getAttachment(current, 'file')).toBeNull()
  })

  it('treats an empty Blob as present', async () => {
    const { adapter } = await initialized()
    await adapter.put('empty', blob(''))
    expect(await adapter.has('empty')).toBe(true)
    expect((await adapter.get('empty'))!.size).toBe(0)
  })

  it('delegates atomic putIfAbsent so concurrent adapters admit exactly one writer', async () => {
    const { repo, adapter } = await initialized()
    const peer: AttachmentRepository = new GenerationAttachmentRepository(repo, current)
    expect(await Promise.all([
      adapter.putIfAbsent('same', blob('first')),
      peer.putIfAbsent('same', blob('second')),
    ])).toEqual([true, false])
    expect(await (await adapter.get('same'))!.text()).toBe('first')
    expect(await peer.putIfAbsent('same', blob('third'))).toBe(false)
    expect(await (await peer.get('same'))!.text()).toBe('first')
  })

  it('rejects every stale mutation while old reads stay available and new writes stay isolated', async () => {
    const { repo, adapter, workspace } = await initialized()
    await adapter.put('shared', blob('old'))
    await repo.stage({ generationId: next, sourceCheckpointId: checkpoint, workspace, attachments: [] })
    await repo.verify(next)
    await repo.activate({ expectedRevision: 1, generationId: next,
      returnTarget: { projectId: project, safetyCheckpointId: checkpoint } })
    const active: AttachmentRepository = new GenerationAttachmentRepository(repo, next)
    await active.put('shared', blob('new'))
    await expect(adapter.put('shared', blob('bad'))).rejects.toThrow('generation-not-active')
    await expect(adapter.putIfAbsent('fresh', blob('bad'))).rejects.toThrow('generation-not-active')
    await expect(adapter.putIfAbsent('shared', blob('bad'))).rejects.toThrow('generation-not-active')
    await expect(adapter.delete('shared')).rejects.toThrow('generation-not-active')
    expect(await adapter.has('shared')).toBe(true)
    expect(await (await adapter.get('shared'))!.text()).toBe('old')
    expect(await (await active.get('shared'))!.text()).toBe('new')
    expect(await adapter.get('fresh')).toBeNull()
    expect(await active.get('fresh')).toBeNull()
    expect(await active.putIfAbsent('fresh', blob('allowed'))).toBe(true)
    expect(await (await active.get('fresh'))!.text()).toBe('allowed')
    await active.delete('shared')
    expect(await active.has('shared')).toBe(false)
    expect(await (await adapter.get('shared'))!.text()).toBe('old')
  })

  it('imports a real File through the existing caller while preserving logical storageRef and binary', async () => {
    const { repo, store, adapter } = await initialized()
    const file = new File([new Uint8Array([0, 1, 254, 255])], 'unknown.bin', { type: 'application/octet-stream' })
    const { metadata, card } = await importAttachment(file, { x: 10, y: 20 }, store, adapter)
    expect(metadata.storageRef).toBe(`indexeddb:attachments:${metadata.id}`)
    expect(store.getBoard().attachments).toEqual([metadata])
    expect(store.getBoard().sourceCards).toEqual([card])
    const stored = (await repo.getAttachment(current, metadata.id))!
    expect(stored).not.toBe(file)
    expect(stored.size).toBe(file.size)
    expect(stored.type).toBe(file.type)
    expect(new Uint8Array(await stored.arrayBuffer())).toEqual(new Uint8Array([0, 1, 254, 255]))
    expect(await repo.getAttachment(next, metadata.id)).toBeNull()
  })

  it('rolls back metadata and only the imported binary when persistence fails in the active generation', async () => {
    const { repo, store, adapter, workspace } = await initialized()
    const existing = await importAttachment(new File(['keep'], 'keep.bin'), { x: 1, y: 2 }, store, adapter)
    const before = store.getBoard()
    const failure = new Error('workspace-persistence-failed')
    let writtenId = ''
    const importing = importAttachment(new File(['remove'], 'remove.bin'), { x: 3, y: 4 }, store, adapter,
      async board => {
        writtenId = board.attachments.find(item => item.id !== existing.metadata.id)!.id
        expect(await adapter.has(writtenId)).toBe(true)
        throw failure
      })
    await expect(importing).rejects.toBe(failure)
    expect(writtenId).not.toBe('')
    expect(store.getBoard()).toEqual(before)
    expect(await adapter.get(writtenId)).toBeNull()
    expect(await repo.getAttachment(current, writtenId)).toBeNull()
    expect(await (await adapter.get(existing.metadata.id))!.text()).toBe('keep')
    expect(await repo.readWorkspace(current, 'latest')).toEqual(workspace)
    expect((await repo.getActivePointer()).activeGenerationId).toBe(current)
  })
})
