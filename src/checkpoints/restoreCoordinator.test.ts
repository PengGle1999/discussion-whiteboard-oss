import { describe, expect, it, vi } from 'vitest'
import { BoardStore } from '../board/boardStore'
import { MemoryGenerationRepository } from '../board/generationRepository'
import { encodeWorkspaceSnapshot } from '../board/workspaceCodec'
import type { CheckpointClient } from './checkpointClient'
import type { CheckpointEnvelope } from './checkpointEnvelopeTypes'
import { createCheckpointCoordinator } from './checkpointCoordinator'
import { createRestoreCoordinator } from './restoreCoordinator'

const project = '11111111-1111-4111-8111-111111111111'
const current = '22222222-2222-4222-8222-222222222222'
const target = '33333333-3333-4333-8333-333333333333'
const safety = '44444444-4444-4444-8444-444444444444'
const next = '55555555-5555-4555-8555-555555555555'
const stamp = '2026-08-31T00:00:00.000Z'
const rawHash = 'd7439bee24773bcbfa2d0a97947ee36227b10d1022b1a55847e928965bb6bfde'
const usage = { logicalBytes: 0, allocatedLowerBytes: 0, allocatedUpperBytes: 0,
  allocationPrecisionBytesPerFile: 512,
  allocationScope: 'file-allocation-excluding-shared-filesystem-metadata',
  categories: { blobs: 0, nodes: 0, index: 0, coordinator: 0, staging: 0, other: 0 },
  referencedBytes: 0, uniqueReferencedBlobBytes: 0, deduplicatedLogicalBytes: 0,
  reclaimableBytes: null, nodeCount: 0, milestoneCount: 0, diskFreeBytes: 1,
  measuredAt: stamp }

function snapshot(sequence: number, withAttachment = false) {
  const board = new BoardStore().getBoard()
  if (withAttachment) board.attachments.push({ id:'raw',fileName:'raw.bin',extension:'bin',
    size:3,mimeType:'application/octet-stream',sha256:rawHash,
    importedAt:stamp,writtenAt:stamp,storageRef:'indexeddb:attachments:raw' })
  return encodeWorkspaceSnapshot({ boardState: board, elements: [], files: {},
    appState: { viewBackgroundColor: '#ffffff', gridSize: null, gridStep: 5,
      gridModeEnabled: false, zenModeEnabled: false, viewModeEnabled: false,
      scrollX: 0, scrollY: 0, zoom: { value: 1 }, theme: 'light' },
    snapshotId: `snapshot-${sequence}`, parentSnapshotId: null, sequence,
    reason: 'autosave', now: new Date(stamp) })
}

async function setup() {
  const calls: string[] = []
  const generations = new MemoryGenerationRepository(() => new Date(stamp))
  const original = await snapshot(1)
  const stable = await snapshot(2)
  const old = await snapshot(10)
  await generations.initializeFromLegacy({ generationId: current, workspace: original, attachments: [] })
  const envelope: CheckpointEnvelope = { format: 1, projectId: project, checkpointId: target,
    sequence: 1, kind: 'manual', locked: true, unlockedAtMs: null, lockEvents: [],
    eventAt: stamp, writtenAt: stamp, summaryAt: stamp, parentIds: [],
    resume: { topic: '目標', summary: '', questions: [], nextSteps: [], tags: [] },
    workspace: old, attachmentRefs: [] }
  const saved = new Map([[target, envelope]])
  const client: CheckpointClient = {
    getProjectId: vi.fn(() => project), createChallenge: vi.fn(), pair: vi.fn(), claimControl: vi.fn(),
    list: vi.fn(async () => []),
    overview: vi.fn(async () => ({ rows: [], usage })),
    registerCurrentProject: vi.fn(), registeredOverview: vi.fn(), cleanupPreview: vi.fn(),
    purgeAutomatic: vi.fn(), purgeMilestones: vi.fn(),
    read: vi.fn(async id => { calls.push(id === target ? 'readTarget' : 'readSafety');
      const item = saved.get(id); if (!item) throw new Error('checkpoint-unhealthy'); return structuredClone(item) }),
    readAttachment: vi.fn(),
    beginDraft: vi.fn(async (_id, item) => { calls.push('createSafetyCheckpoint'); saved.set(item.checkpointId, item) }),
    uploadAttachment: vi.fn(),
    commitDraft: vi.fn(async () => ({ checkpointId: safety, sequence: 1 })),
  }
  const commitCurrent = vi.fn(async () => { calls.push('commitCurrent');
    await generations.commitWorkspace(current, stable); return stable })
  const checkpoints = createCheckpointCoordinator({ commitCurrent, client,
    attachments: { get: vi.fn(), has: vi.fn(), put: vi.fn(), putIfAbsent: vi.fn(), delete: vi.fn() },
    now: () => new Date(stamp), randomUUID: () => safety })
  for (const key of ['stage', 'verify', 'activate'] as const) {
    const originalMethod = generations[key].bind(generations)
    vi.spyOn(generations, key).mockImplementation((async (input: never) => {
      calls.push(key); return originalMethod(input)
    }) as never)
  }
  const runtime = { freezeAndDrain: vi.fn(async () => { calls.push('freezeAndDrain') }),
    resume: vi.fn(() => { calls.push('resume') }), quiesce: vi.fn(async () => { calls.push('quiesce') }),
    reload: vi.fn(() => { calls.push('reload') }) }
  const confirm = vi.fn(async () => { calls.push('confirm'); return true })
  const coordinator = createRestoreCoordinator({ client, generations, checkpoints, runtime, confirm, randomUUID: () => next })
  return { calls, generations, client, checkpoints, runtime, confirm, coordinator, saved, envelope, stable, original, commitCurrent }
}

describe('restore coordinator', () => {
  it('validates before freezing, commits exactly once and atomically retains exact Safety return', async () => {
    const s = await setup()
    await expect(s.coordinator.restore(target)).resolves.toBe(true)
    expect(s.calls).toEqual(['confirm', 'readTarget', 'freezeAndDrain', 'commitCurrent',
      'createSafetyCheckpoint', 'readSafety', 'stage', 'verify', 'quiesce', 'activate', 'reload'])
    expect(s.commitCurrent).toHaveBeenCalledTimes(1)
    expect(await s.generations.getActivePointer()).toMatchObject({ activeGenerationId: next,
      previousGenerationId: current, returnTarget: { projectId: project, safetyCheckpointId: safety } })
    expect((await s.generations.readWorkspace(next, 'latest'))).toEqual(s.envelope.workspace)
    expect(s.saved.get(safety)?.workspace).toEqual(s.stable)
    expect(s.coordinator.getState()).toEqual({ state: 'reloading', error: null })
  })

  it('cancel does not read, freeze, save or activate', async () => {
    const s = await setup(); s.confirm.mockResolvedValue(false)
    await expect(s.coordinator.restore(target)).resolves.toBe(false)
    expect(s.client.read).not.toHaveBeenCalled()
    expect(s.runtime.freezeAndDrain).not.toHaveBeenCalled()
    expect(s.coordinator.getState().state).toBe('idle')
  })

  it.each(['corrupt', 'wrong-id', 'wrong-project'])('rejects %s target before Safety', async fault => {
    const s = await setup()
    const changed = structuredClone(s.envelope)
    if (fault === 'corrupt') (changed.workspace.integrity as {sha256:string}).sha256 = '0'.repeat(64)
    else if (fault === 'wrong-id') (changed as {checkpointId:string}).checkpointId = safety
    else (changed as {projectId:string}).projectId = current
    s.client.read = vi.fn(async () => changed)
    await expect(s.coordinator.restore(target)).rejects.toThrow()
    expect(s.runtime.freezeAndDrain).not.toHaveBeenCalled()
    expect(s.commitCurrent).not.toHaveBeenCalled()
    expect((await s.generations.getActivePointer()).activeGenerationId).toBe(current)
  })

  it.each(['safety', 'stage', 'verify', 'freeze'])('resumes after pre-quiesce %s failure', async fault => {
    const s = await setup()
    if (fault === 'safety') vi.mocked(s.client.beginDraft).mockRejectedValue(new Error('C:\\private\\token'))
    else if (fault === 'freeze') s.runtime.freezeAndDrain.mockRejectedValue(new Error('freeze-failed'))
    else vi.mocked(s.generations[fault as 'stage'|'verify']).mockRejectedValue(new Error('injected'))
    await expect(s.coordinator.restore(target)).rejects.toThrow('restore-failed')
    expect(s.runtime.resume).toHaveBeenCalledOnce()
    expect(s.runtime.reload).not.toHaveBeenCalled()
    expect((await s.generations.getActivePointer()).activeGenerationId).toBe(current)
    expect(s.coordinator.getState()).toEqual({ state: 'failed', error: 'restore-failed' })
  })

  it.each(['quiesce', 'activate'])('reloads actual old pointer after %s failure', async fault => {
    const s = await setup()
    if (fault === 'quiesce') s.runtime.quiesce.mockRejectedValue(new Error('quiesce-failed'))
    else vi.mocked(s.generations.activate).mockRejectedValue(new Error('generation-revision-conflict'))
    await expect(s.coordinator.restore(target)).rejects.toThrow()
    expect(s.runtime.resume).not.toHaveBeenCalled()
    expect(s.runtime.reload).toHaveBeenCalledOnce()
    expect((await s.generations.getActivePointer()).activeGenerationId).toBe(current)
  })

  it('reload failure after activation leaves the complete new pointer and exact Safety recoverable', async () => {
    const s = await setup(); s.runtime.reload.mockImplementation(() => { throw new Error('reload-failed') })
    await expect(s.coordinator.restore(target)).rejects.toThrow('restore-failed')
    expect(s.runtime.reload).toHaveBeenCalledOnce()
    expect(s.runtime.resume).not.toHaveBeenCalled()
    expect((await s.generations.getActivePointer()).returnTarget?.safetyCheckpointId).toBe(safety)
    expect((await s.generations.getActivePointer()).activeGenerationId).toBe(next)
  })

  it('drains existing mutation before committing, rejects reentry, and notifies safe state changes', async () => {
    const s = await setup(); let release!: () => void
    s.runtime.freezeAndDrain.mockImplementation(() => new Promise<void>(resolve => { release = resolve }))
    const notify = vi.fn(); const unsubscribe = s.coordinator.subscribe(notify)
    const pending = s.coordinator.restore(target)
    void pending.catch(() => {})
    await vi.waitFor(() => expect(s.runtime.freezeAndDrain).toHaveBeenCalledOnce())
    expect(s.commitCurrent).not.toHaveBeenCalled()
    await expect(s.coordinator.restore(target)).rejects.toThrow('restore-busy')
    release(); await pending; expect(notify).toHaveBeenCalled(); unsubscribe()
  })

  it('fresh coordinator recovers exact return target; wrong project and non-safety are disabled', async () => {
    const s = await setup(); await s.coordinator.restore(target)
    const fresh = createRestoreCoordinator({ client:s.client, generations:s.generations,
      checkpoints:s.checkpoints, runtime:s.runtime, confirm:s.confirm })
    expect(await fresh.getReturnAvailability()).toEqual({ available:true, error:null })
    vi.mocked(s.client.getProjectId).mockReturnValue(current)
    expect((await fresh.getReturnAvailability()).available).toBe(false)
    vi.mocked(s.client.getProjectId).mockReturnValue(project)
    const unrelated = { ...s.saved.get(safety)!, kind:'manual' as const }
    s.saved.set(safety, unrelated)
    expect((await fresh.getReturnAvailability()).available).toBe(false)
    await expect(fresh.returnToSafety()).rejects.toThrow()
    expect(s.generations.activate).toHaveBeenCalledTimes(1)
  })

  it.each(['missing','size','mime','hash'])('validates target binary %s before freezing or Safety', async fault => {
    const s=await setup(); const workspace=await snapshot(10,true)
    s.saved.set(target,{...s.envelope,workspace,attachmentRefs:workspace.body.scene.attachmentReferences.map(
      ({attachmentId,size,mimeType,sha256})=>({attachmentId,size,mimeType,sha256}))})
    if(fault==='missing') vi.mocked(s.client.readAttachment).mockRejectedValue(new Error('attachment-missing'))
    else vi.mocked(s.client.readAttachment).mockResolvedValue(new Blob([fault==='size'?'longer':fault==='hash'?'bad':'raw'],
      {type:fault==='mime'?'text/plain':'application/octet-stream'}))
    await expect(s.coordinator.restore(target)).rejects.toThrow('restore-failed')
    expect(s.client.readAttachment).toHaveBeenCalledWith(target, {
      attachmentId: 'raw', size: 3, mimeType: 'application/octet-stream', sha256: rawHash,
    })
    expect(s.runtime.freezeAndDrain).not.toHaveBeenCalled()
    expect(s.commitCurrent).not.toHaveBeenCalled()
  })

  it('returns via a new Safety and generation, never by pointer guessing or Undo', async () => {
    const s=await setup(); await s.coordinator.restore(target)
    const secondSafety='66666666-6666-4666-8666-666666666666'
    const secondGeneration='77777777-7777-4777-8777-777777777777'
    const currentSnapshot=await snapshot(11)
    vi.mocked(s.client.commitDraft).mockResolvedValue({checkpointId:secondSafety,sequence:1})
    const checkpoints=createCheckpointCoordinator({client:s.client,
      attachments:{get:vi.fn(),has:vi.fn(),put:vi.fn(),putIfAbsent:vi.fn(),delete:vi.fn()},
      commitCurrent:async()=>{await s.generations.commitWorkspace(next,currentSnapshot);return currentSnapshot},
      randomUUID:()=>secondSafety,now:()=>new Date(stamp)})
    const back=createRestoreCoordinator({client:s.client,generations:s.generations,checkpoints,
      runtime:s.runtime,confirm:s.confirm,randomUUID:()=>secondGeneration})
    await expect(back.returnToSafety()).resolves.toBe(true)
    expect(await s.generations.readWorkspace(secondGeneration,'latest')).toEqual(s.stable)
    expect((await s.generations.getActivePointer()).returnTarget).toEqual({projectId:project,safetyCheckpointId:secondSafety})
    expect(s.saved.get(secondSafety)?.workspace).toEqual(currentSnapshot)
  })

  it.each(['changed','unpaired'])('disables return when pairing is %s during final pointer read', async mode => {
    const s=await setup(); await s.coordinator.restore(target)
    const readPointer=s.generations.getActivePointer.bind(s.generations)
    let reads=0
    vi.spyOn(s.generations,'getActivePointer').mockImplementation(async()=>{
      const pointer=await readPointer()
      if(++reads===2) vi.mocked(s.client.getProjectId).mockImplementation(()=>{
        if(mode==='unpaired') throw new Error('pairing-required')
        return current
      })
      return pointer
    })
    const fresh=createRestoreCoordinator({client:s.client,generations:s.generations,checkpoints:s.checkpoints,
      runtime:s.runtime,confirm:s.confirm})
    expect((await fresh.getReturnAvailability()).available).toBe(false)
  })

  it('stages verified unknown-format bytes intact and forbids reuse after disposal', async () => {
    const s=await setup(); const workspace=await snapshot(10,true)
    s.saved.set(target,{...s.envelope,workspace,attachmentRefs:workspace.body.scene.attachmentReferences.map(
      ({attachmentId,size,mimeType,sha256})=>({attachmentId,size,mimeType,sha256}))})
    vi.mocked(s.client.readAttachment).mockResolvedValue(new Blob(['raw'],{type:'application/octet-stream'}))
    await s.coordinator.restore(target)
    expect(await (await s.generations.getAttachment(next,'raw'))!.text()).toBe('raw')
    await expect(s.coordinator.restore(target)).rejects.toThrow('restore-busy')
    await expect(s.coordinator.returnToSafety()).rejects.toThrow('restore-busy')
    expect(s.runtime.reload).toHaveBeenCalledOnce()
  })
})
