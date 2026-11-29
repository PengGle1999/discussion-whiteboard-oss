import { describe, expect, it } from 'vitest'
import { BoardStore } from './boardStore'
import { MemoryGenerationRepository } from './generationRepository'
import { GenerationWorkspaceRepository } from './generationWorkspaceRepository'
import { encodeWorkspaceSnapshot } from './workspaceCodec'
import type { WorkspaceRepository } from './workspaceRepository'

const current = '11111111-1111-4111-8111-111111111111'
const next = '22222222-2222-4222-8222-222222222222'
const checkpoint = '33333333-3333-4333-8333-333333333333'
const project = '44444444-4444-4444-8444-444444444444'
const stamp = '2026-08-31T00:00:00.000Z'

function snapshot(sequence = 1) {
  return encodeWorkspaceSnapshot({
    boardState: new BoardStore().getBoard(), elements: [], files: {},
    appState: {
      viewBackgroundColor: '#ffffff', gridSize: null, gridStep: 5,
      gridModeEnabled: false, zenModeEnabled: false, viewModeEnabled: false,
      scrollX: 0, scrollY: 0, zoom: { value: 1 }, theme: 'light',
    },
    snapshotId: `snapshot-${sequence}`, parentSnapshotId: null, sequence,
    reason: 'migration', now: new Date(stamp),
  })
}

async function initialized() {
  const repo = new MemoryGenerationRepository(() => new Date(stamp))
  const initial = await snapshot()
  await repo.initializeFromLegacy({ generationId: current, workspace: initial, attachments: [] })
  const adapter: WorkspaceRepository = new GenerationWorkspaceRepository(repo, current)
  return { repo, initial, adapter }
}

describe('GenerationWorkspaceRepository', () => {
  it('reads the bound latest and previous-known-good slots through the existing interface', async () => {
    const { repo, initial, adapter } = await initialized()
    expect(await adapter.readLatest()).toEqual(initial)
    expect(await adapter.readPreviousKnownGood()).toBeNull()
    const absent: WorkspaceRepository = new GenerationWorkspaceRepository(repo, next)
    expect(await absent.readLatest()).toBeNull()
    expect(await absent.readPreviousKnownGood()).toBeNull()
  })

  it('inherits serialized commits, sequence conflict rejection and LKG rotation', async () => {
    const { adapter } = await initialized()
    const second = await snapshot(2)
    const third = await snapshot(3)
    await Promise.all([adapter.commit(second), adapter.commit(third)])
    await expect(adapter.commit(second)).rejects.toThrow('workspace-sequence-conflict')
    expect(await adapter.readLatest()).toEqual(third)
    expect(await adapter.readPreviousKnownGood()).toEqual(second)
  })

  it('inherits invocation-time copies and independent latest and LKG reads', async () => {
    const { adapter, initial } = await initialized()
    const second = await snapshot(2)
    const expected = structuredClone(second)
    const pending = adapter.commit(second)
    ;(second.body.scene.appState.zoom as { value: number }).value = 9
    await pending
    const latest = (await adapter.readLatest())!
    const previous = (await adapter.readPreviousKnownGood())!
    ;(latest.body.scene.appState.zoom as { value: number }).value = 8
    ;(previous.body.scene.appState.zoom as { value: number }).value = 7
    expect(await adapter.readLatest()).toEqual(expected)
    expect(await adapter.readPreviousKnownGood()).toEqual(initial)
  })

  it('keeps old reads bound and rejects stale commits without writing into the newly active generation', async () => {
    const { repo, adapter, initial } = await initialized()
    const second = await snapshot(2)
    await adapter.commit(second)
    const nextInitial = await snapshot(10)
    await repo.stage({ generationId: next, sourceCheckpointId: checkpoint, workspace: nextInitial, attachments: [] })
    await repo.verify(next)
    await repo.activate({ expectedRevision: 1, generationId: next,
      returnTarget: { projectId: project, safetyCheckpointId: checkpoint } })
    const active: WorkspaceRepository = new GenerationWorkspaceRepository(repo, next)
    await expect(adapter.commit(await snapshot(11))).rejects.toThrow('generation-not-active')
    expect(await adapter.readLatest()).toEqual(second)
    expect(await adapter.readPreviousKnownGood()).toEqual(initial)
    expect(await active.readLatest()).toEqual(nextInitial)
    expect(await active.readPreviousKnownGood()).toBeNull()
    const updated = await snapshot(12)
    await active.commit(updated)
    expect(await active.readLatest()).toEqual(updated)
    expect(await active.readPreviousKnownGood()).toEqual(nextInitial)
    expect(await adapter.readLatest()).toEqual(second)
  })
})
