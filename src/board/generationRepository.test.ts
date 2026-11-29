import { describe, expect, it } from 'vitest'
import { BoardStore } from './boardStore'
import { encodeWorkspaceSnapshot } from './workspaceCodec'
import { MemoryGenerationRepository } from './generationRepository'
import type { LegacyGenerationInput, StagedGenerationInput } from './generationTypes'

const current = '11111111-1111-4111-8111-111111111111'
const next = '22222222-2222-4222-8222-222222222222'
const third = '33333333-3333-4333-8333-333333333333'
const checkpoint = '44444444-4444-4444-8444-444444444444'
const project = '55555555-5555-4555-8555-555555555555'
const stamp = '2026-08-31T00:00:00.000Z'
const returnTarget = () => ({ projectId: project, safetyCheckpointId: checkpoint })
const blob = (text = 'raw', type = 'application/octet-stream') => new Blob([text], { type })

async function fixture(generationId = current, sequence = 1, withAttachment = true): Promise<LegacyGenerationInput> {
  const board = new BoardStore().getBoard()
  if (withAttachment) board.attachments.push({
    id: 'attachment-1', fileName: 'raw.bin', extension: 'bin', size: 3,
    mimeType: 'application/octet-stream',
    sha256: 'd7439bee24773bcbfa2d0a97947ee36227b10d1022b1a55847e928965bb6bfde',
    importedAt: stamp, writtenAt: stamp, storageRef: 'indexeddb:attachments:attachment-1',
  })
  const workspace = await encodeWorkspaceSnapshot({
    boardState: board, elements: [], files: {}, appState: {
      viewBackgroundColor: '#ffffff', gridSize: null, gridStep: 5,
      gridModeEnabled: false, zenModeEnabled: false, viewModeEnabled: false,
      scrollX: 0, scrollY: 0, zoom: { value: 1 }, theme: 'light',
    },
    snapshotId: `snapshot-${sequence}`, parentSnapshotId: null, sequence,
    reason: 'migration', now: new Date(stamp),
  })
  return { generationId, workspace, attachments: withAttachment ? [{ attachmentId: 'attachment-1', blob: blob() }] : [] }
}

async function staged(generationId = next): Promise<StagedGenerationInput> {
  const { workspace, attachments } = await fixture(generationId)
  return { generationId, sourceCheckpointId: checkpoint, workspace, attachments }
}

async function initialized() {
  const repository = new MemoryGenerationRepository(() => new Date(stamp))
  await repository.initializeFromLegacy(await fixture())
  return repository
}

describe('MemoryGenerationRepository', () => {
  it('restores a detached durable state without changing generation timestamps or pending uploads', async () => {
    const repository = await initialized()
    await repository.putAttachment(current, 'pending', blob('pending'))
    const state = await repository.captureState()
    const restored = await MemoryGenerationRepository.restoreState(state)
    expect(await restored.captureState()).toEqual(state)
    await restored.deleteAttachment(current, 'pending')
    expect(await repository.getAttachment(current, 'pending')).not.toBeNull()
  })
  it('refuses a durable state with a missing referenced attachment', async () => {
    const state = await (await initialized()).captureState()
    state.generations[0].attachments.clear()
    await expect(MemoryGenerationRepository.restoreState(state)).rejects.toThrow('generation-verification-failed')
  })
  it('has no active pointer until a fully verified initialization', async () => {
    const repository = new MemoryGenerationRepository()
    await expect(repository.getActivePointer()).rejects.toThrow('generation-uninitialized')
    const input = await fixture()
    await expect(repository.initializeFromLegacy({ ...input, attachments: [] })).rejects.toThrow('generation-verification-failed')
    await expect(repository.getActivePointer()).rejects.toThrow('generation-uninitialized')
    expect(await repository.initializeFromLegacy(input)).toEqual({
      format: 1, activeGenerationId: current, previousGenerationId: null, revision: 1, returnTarget: null,
    })
    expect(await repository.readWorkspace(current, 'latest')).toEqual(input.workspace)
    expect(await repository.readWorkspace(current, 'previous-known-good')).toBeNull()
  })

  it('uses the initialization race winner without overwriting it', async () => {
    const repository = new MemoryGenerationRepository()
    const a = await fixture()
    const b = await fixture(next)
    const [first, second] = await Promise.all([repository.initializeFromLegacy(a), repository.initializeFromLegacy(b)])
    expect(second).toEqual(first)
    expect(first.activeGenerationId).toBe(current)
    expect(await repository.readWorkspace(next, 'latest')).toBeNull()
  })

  it('keeps a supplied healthy LKG and its referenced attachments', async () => {
    const repository = new MemoryGenerationRepository()
    const old = await fixture(current, 1)
    const latest = await fixture(current, 2, false)
    await repository.initializeFromLegacy({ ...latest, previousKnownGood: old.workspace, attachments: old.attachments })
    expect(await repository.readWorkspace(current, 'previous-known-good')).toEqual(old.workspace)
    expect(await (await repository.getAttachment(current, 'attachment-1'))!.text()).toBe('raw')
  })

  it('stages without changing the pointer and activates only after verify', async () => {
    const repository = await initialized()
    const before = await repository.getActivePointer()
    await repository.stage(await staged())
    expect(await repository.getActivePointer()).toEqual(before)
    await expect(repository.activate({ expectedRevision: 1, generationId: next, returnTarget: returnTarget() }))
      .rejects.toThrow('generation-not-ready')
    expect(await repository.getActivePointer()).toEqual(before)
    await repository.verify(next)
    expect(await repository.getActivePointer()).toEqual(before)
    expect(await repository.activate({ expectedRevision: 1, generationId: next, returnTarget: returnTarget() })).toEqual({
      format: 1, activeGenerationId: next, previousGenerationId: current, revision: 2, returnTarget: returnTarget(),
    })
    expect((await repository.readWorkspace(current, 'latest'))?.body.sequence).toBe(1)
  })

  it('rejects stale revisions and current-generation activation without changing pointer or return relation', async () => {
    const repository = await initialized()
    await repository.stage(await staged())
    await repository.verify(next)
    const before = await repository.getActivePointer()
    await expect(repository.activate({ expectedRevision: 0, generationId: next, returnTarget: returnTarget() })).rejects.toThrow()
    await expect(repository.activate({ expectedRevision: 2, generationId: next, returnTarget: returnTarget() })).rejects.toThrow('generation-revision-conflict')
    await expect(repository.activate({ expectedRevision: 1, generationId: current, returnTarget: returnTarget() })).rejects.toThrow('generation-already-active')
    expect(await repository.getActivePointer()).toEqual(before)
  })

  it('allows only one concurrent activation for a revision', async () => {
    const repository = await initialized()
    await repository.stage(await staged())
    await repository.stage(await staged(third))
    await repository.verify(next)
    await repository.verify(third)
    const results = await Promise.allSettled([next, third].map(generationId => repository.activate({ expectedRevision: 1, generationId, returnTarget: returnTarget() })))
    expect(results.map(result => result.status)).toEqual(['fulfilled', 'rejected'])
    expect((await repository.getActivePointer()).activeGenerationId).toBe(next)
  })

  it.each(['put', 'delete'] as const)('revalidates formerly active generations after %s changed their bytes', async mutation => {
    const repository = await initialized()
    if (mutation === 'put') await repository.putAttachment(current, 'attachment-1', blob('bad'))
    else await repository.deleteAttachment(current, 'attachment-1')
    await repository.stage(await staged())
    await repository.verify(next)
    await repository.activate({ expectedRevision: 1, generationId: next, returnTarget: returnTarget() })
    const before = await repository.getActivePointer()
    await expect(repository.activate({ expectedRevision: 2, generationId: current,
      returnTarget: { projectId: project, safetyCheckpointId: third } })).rejects.toThrow('generation-verification-failed')
    expect(await repository.getActivePointer()).toEqual(before)
  })

  it('can revalidate and activate a healthy formerly active generation', async () => {
    const repository = await initialized()
    await repository.stage(await staged())
    await repository.verify(next)
    await repository.activate({ expectedRevision: 1, generationId: next, returnTarget: returnTarget() })
    const target = { projectId: project, safetyCheckpointId: third }
    expect(await repository.activate({ expectedRevision: 2, generationId: current, returnTarget: target })).toEqual({
      format: 1, activeGenerationId: current, previousGenerationId: next, revision: 3, returnTarget: target,
    })
  })

  it.each([null, {}, { ...returnTarget(), extra: true }, { projectId: '../outside', safetyCheckpointId: checkpoint },
    { projectId: project.toUpperCase().replace('5', 'A'), safetyCheckpointId: checkpoint },
    { projectId: project, safetyCheckpointId: 'checkpoint' },
  ])('rejects invalid exact return targets: %j', async target => {
    const repository = await initialized()
    await repository.stage(await staged())
    await repository.verify(next)
    const before = await repository.getActivePointer()
    await expect(repository.activate({ expectedRevision: 1, generationId: next, returnTarget: target } as Parameters<typeof repository.activate>[0])).rejects.toThrow('invalid-generation-input')
    expect(await repository.getActivePointer()).toEqual(before)
  })

  it('defensively snapshots returnTarget at invocation and clones every returned pointer', async () => {
    const repository = await initialized()
    await repository.stage(await staged())
    await repository.verify(next)
    const target = returnTarget()
    const pending = repository.activate({ expectedRevision: 1, generationId: next, returnTarget: target })
    target.safetyCheckpointId = third
    const result = await pending
    ;(result.returnTarget as { safetyCheckpointId: string }).safetyCheckpointId = third
    const read = await repository.getActivePointer()
    ;(read.returnTarget as { projectId: string }).projectId = third
    expect((await repository.getActivePointer()).returnTarget).toEqual(returnTarget())
  })

  it('rejects returnTarget accessor and symbol keys without invoking getters', async () => {
    const repository = await initialized()
    await repository.stage(await staged())
    await repository.verify(next)
    let getterCalls = 0
    const accessor = { ...returnTarget(), get projectId() { getterCalls += 1; return project } }
    const symbol = { ...returnTarget(), [Symbol('extra')]: true }
    const before = await repository.getActivePointer()
    for (const target of [accessor, symbol]) {
      await expect(repository.activate({ expectedRevision: 1, generationId: next, returnTarget: target }))
        .rejects.toThrow('invalid-generation-input')
    }
    expect(getterCalls).toBe(0)
    expect(await repository.getActivePointer()).toEqual(before)
  })

  it('rejects all old-generation mutations while keeping old bytes readable', async () => {
    const repository = await initialized()
    await repository.stage(await staged())
    await repository.verify(next)
    await repository.activate({ expectedRevision: 1, generationId: next, returnTarget: returnTarget() })
    const workspace = (await fixture(current, 2)).workspace
    for (const mutation of [
      () => repository.commitWorkspace(current, workspace),
      () => repository.putAttachment(current, 'attachment-1', blob('new')),
      () => repository.putAttachmentIfAbsent(current, 'extra', blob()),
      () => repository.deleteAttachment(current, 'attachment-1'),
    ]) await expect(mutation()).rejects.toThrow('generation-not-active')
    expect(await (await repository.getAttachment(current, 'attachment-1'))!.text()).toBe('raw')
    expect((await repository.readWorkspace(current, 'latest'))?.body.sequence).toBe(1)
  })

  it('rejects staging mutations through active APIs', async () => {
    const repository = await initialized()
    const input = await staged()
    await repository.stage(input)
    await expect(repository.putAttachment(next, 'attachment-1', blob())).rejects.toThrow('generation-not-active')
    await expect(repository.putAttachmentIfAbsent(next, 'extra', blob())).rejects.toThrow('generation-not-active')
    await expect(repository.deleteAttachment(next, 'attachment-1')).rejects.toThrow('generation-not-active')
    await expect(repository.commitWorkspace(next, input.workspace)).rejects.toThrow('generation-not-active')
  })

  it('atomically inserts once and supports active put and rollback delete', async () => {
    const repository = await initialized()
    expect(await Promise.all([
      repository.putAttachmentIfAbsent(current, 'extra', blob('one')),
      repository.putAttachmentIfAbsent(current, 'extra', blob('two')),
    ])).toEqual([true, false])
    expect(await (await repository.getAttachment(current, 'extra'))!.text()).toBe('one')
    await repository.putAttachment(current, 'extra', blob('three'))
    expect(await (await repository.getAttachment(current, 'extra'))!.text()).toBe('three')
    await repository.deleteAttachment(current, 'extra')
    expect(await repository.getAttachment(current, 'extra')).toBeNull()
  })

  it('accepts File attachments during initialization and active putIfAbsent', async () => {
    const repository = new MemoryGenerationRepository()
    const input = await fixture()
    const file = new File(['raw'], 'raw.bin', { type: 'application/octet-stream' })
    input.attachments = [{ attachmentId: 'attachment-1', blob: file }]
    await repository.initializeFromLegacy(input)
    expect(await (await repository.getAttachment(current, 'attachment-1'))!.text()).toBe('raw')
    expect(await repository.putAttachmentIfAbsent(current, 'file-2', file)).toBe(true)
    const stored = (await repository.getAttachment(current, 'file-2'))!
    expect(await stored.text()).toBe('raw')
    expect(stored).not.toBe(file)
  })

  it('clones a real Blob through native methods without invoking overridden methods or getters', async () => {
    const repository = await initialized()
    const original = blob()
    let overridesCalled = 0
    const override = () => { overridesCalled += 1; throw new Error('input-override-executed') }
    Object.defineProperties(original, {
      slice: { value: override }, size: { get: override }, type: { get: override },
      arrayBuffer: { value: override }, [Symbol.toStringTag]: { get: override },
    })
    expect(await repository.putAttachmentIfAbsent(current, 'native-copy', original)).toBe(true)
    const stored = (await repository.getAttachment(current, 'native-copy'))!
    expect(await stored.text()).toBe('raw')
    expect(stored.type).toBe('application/octet-stream')
    expect(stored.size).toBe(3)
    expect(overridesCalled).toBe(0)
  })

  it('rejects a plain object spoofing the Blob tag without invoking its methods', async () => {
    const repository = await initialized()
    let calls = 0
    const fake = {
      [Symbol.toStringTag]: 'Blob', size: 3, type: 'application/octet-stream',
      slice() { calls += 1; return blob() },
    }
    await expect(repository.putAttachmentIfAbsent(current, 'fake', fake as unknown as Blob))
      .rejects.toThrow('invalid-generation-input')
    expect(calls).toBe(0)
    expect(await repository.getAttachment(current, 'fake')).toBeNull()
  })

  it('serializes commits, rejects non-increasing sequences, and rotates latest to LKG', async () => {
    const repository = await initialized()
    const second = (await fixture(current, 2)).workspace
    const thirdSnapshot = (await fixture(current, 3)).workspace
    await Promise.all([repository.commitWorkspace(current, second), repository.commitWorkspace(current, thirdSnapshot)])
    await expect(repository.commitWorkspace(current, second)).rejects.toThrow('workspace-sequence-conflict')
    expect(await repository.readWorkspace(current, 'latest')).toEqual(thirdSnapshot)
    expect(await repository.readWorkspace(current, 'previous-known-good')).toEqual(second)
  })

  it('snapshots inputs immediately and returns independent snapshot and Blob objects', async () => {
    const repository = new MemoryGenerationRepository()
    const input = await fixture()
    const originalBlob = input.attachments[0].blob
    const pending = repository.initializeFromLegacy(input)
    ;(input.workspace.body.scene.appState.zoom as { value: number }).value = 9
    ;(input.attachments as { attachmentId: string; blob: Blob }[])[0].blob = blob('bad')
    await pending
    const read = (await repository.readWorkspace(current, 'latest'))!
    ;(read.body.scene.appState.zoom as { value: number }).value = 8
    expect((await repository.readWorkspace(current, 'latest'))!.body.scene.appState.zoom.value).toBe(1)
    const first = (await repository.getAttachment(current, 'attachment-1'))!
    const second = (await repository.getAttachment(current, 'attachment-1'))!
    expect(first).not.toBe(originalBlob)
    expect(first).not.toBe(second)
    expect(await first.text()).toBe('raw')
    const update = (await fixture(current, 2)).workspace
    const committing = repository.commitWorkspace(current, update)
    ;(update.body.scene.appState.zoom as { value: number }).value = 7
    await committing
    expect((await repository.readWorkspace(current, 'latest'))!.body.scene.appState.zoom.value).toBe(1)
  })

  it('snapshots stage data before the queue executes', async () => {
    const repository = await initialized()
    const input = await staged()
    const pending = repository.stage(input)
    ;(input.workspace.body.scene.appState.zoom as { value: number }).value = 9
    ;(input.attachments as { attachmentId: string; blob: Blob }[])[0].blob = blob('bad')
    await pending
    await repository.verify(next)
    expect((await repository.readWorkspace(next, 'latest'))!.body.scene.appState.zoom.value).toBe(1)
  })

  it('permits identical stage retries but rejects same ID with different bytes or metadata', async () => {
    const repository = await initialized()
    const input = await staged()
    await repository.stage(input)
    await repository.stage(input)
    await expect(repository.stage({ ...input, attachments: [{ attachmentId: 'attachment-1', blob: blob('bad') }] })).rejects.toThrow('generation-id-conflict')
    await expect(repository.stage({ ...input, sourceCheckpointId: third })).rejects.toThrow('generation-id-conflict')
    await repository.verify(next)
    await repository.stage(input)
    await expect(repository.stage({ ...input, generationId: current })).rejects.toThrow('generation-id-conflict')
  })

  it.each(['missing', 'extra', 'hash', 'mime', 'size', 'workspace'] as const)('never marks invalid %s staged data ready', async defect => {
    const repository = await initialized()
    const input = await staged()
    if (defect === 'missing') input.attachments = []
    if (defect === 'extra') input.attachments = [...input.attachments, { attachmentId: 'extra', blob: blob() }]
    if (defect === 'hash') input.attachments = [{ attachmentId: 'attachment-1', blob: blob('bad') }]
    if (defect === 'mime') input.attachments = [{ attachmentId: 'attachment-1', blob: blob('raw', 'text/plain') }]
    if (defect === 'size') input.attachments = [{ attachmentId: 'attachment-1', blob: blob('longer') }]
    if (defect === 'workspace') (input.workspace.body.scene.appState.zoom as { value: number }).value = 9
    await repository.stage(input)
    await expect(repository.verify(next)).rejects.toThrow()
    await expect(repository.activate({ expectedRevision: 1, generationId: next, returnTarget: returnTarget() })).rejects.toThrow('generation-not-ready')
    expect((await repository.getActivePointer()).activeGenerationId).toBe(current)
  })

  it('validates UUIDs, input schemas, duplicates, missing generations and workspace integrity', async () => {
    const repository = await initialized()
    const input = await staged()
    await expect(repository.stage({ ...input, generationId: '../bad' })).rejects.toThrow('invalid-generation-input')
    await expect(repository.stage({ ...input, sourceCheckpointId: 'bad' })).rejects.toThrow('invalid-generation-input')
    await expect(repository.stage({ ...input, returnTarget: returnTarget() } as StagedGenerationInput)).rejects.toThrow('invalid-generation-input')
    await expect(repository.stage({ ...input, attachments: [...input.attachments, ...input.attachments] })).rejects.toThrow('invalid-generation-input')
    await expect(repository.verify(third)).rejects.toThrow('generation-not-found')
    const bad = (await fixture(current, 2)).workspace
    ;(bad.body.scene.appState.zoom as { value: number }).value = 9
    await expect(repository.commitWorkspace(current, bad)).rejects.toThrow('workspace-integrity-failed')
    expect((await repository.readWorkspace(current, 'latest'))!.body.sequence).toBe(1)
  })

  it.each(['getter', 'iterator', 'extra', 'hole'] as const)(
    'rejects attachment array %s without invoking input code or changing the pointer', async defect => {
      const repository = await initialized()
      const input = await staged()
      const entry = input.attachments[0]
      const attachments = [entry]
      let calls = 0
      if (defect === 'getter') Object.defineProperty(attachments, '0', {
        enumerable: true, get() { calls += 1; return entry },
      })
      if (defect === 'iterator') Object.defineProperty(attachments, Symbol.iterator, {
        value: function* () { calls += 1; yield entry },
      })
      if (defect === 'extra') Object.defineProperty(attachments, 'extra', { value: true, enumerable: true })
      if (defect === 'hole') attachments.length = 2
      const before = await repository.getActivePointer()
      await expect(repository.stage({ ...input, attachments })).rejects.toThrow('invalid-generation-input')
      expect(calls).toBe(0)
      expect(await repository.getActivePointer()).toEqual(before)
      expect(await repository.readWorkspace(next, 'latest')).toBeNull()
    },
  )
})
