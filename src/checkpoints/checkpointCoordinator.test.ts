import { describe, expect, it, vi } from 'vitest'
import { MemoryAttachmentRepository } from '../attachments/attachmentRepository'
import type { StoredWorkspaceSnapshot } from '../board/workspaceTypes'
import type { CheckpointClient } from './checkpointClient'
import type { CheckpointEnvelope } from './checkpointEnvelopeTypes'
import { createCheckpointCoordinator } from './checkpointCoordinator'
import { BoardStore } from '../board/boardStore'
import { encodeWorkspaceSnapshot } from '../board/workspaceCodec'

const projectId = '11111111-1111-4111-8111-111111111111'
const checkpointId = '22222222-2222-4222-8222-222222222222'
const parentId = '33333333-3333-4333-8333-333333333333'
const stamp = '2026-08-30T00:00:00.000Z'
const rawHash = 'd7439bee24773bcbfa2d0a97947ee36227b10d1022b1a55847e928965bb6bfde'
const usage = { logicalBytes: 0, allocatedLowerBytes: 0, allocatedUpperBytes: 0,
  allocationPrecisionBytesPerFile: 512,
  allocationScope: 'file-allocation-excluding-shared-filesystem-metadata',
  categories: { blobs: 0, nodes: 0, index: 0, coordinator: 0, staging: 0, other: 0 },
  referencedBytes: 0, uniqueReferencedBlobBytes: 0, deduplicatedLogicalBytes: 0,
  reclaimableBytes: null, nodeCount: 0, milestoneCount: 0, diskFreeBytes: 1,
  measuredAt: stamp }

function snapshot(): StoredWorkspaceSnapshot {
  return {
    body: {
      workspaceSchemaVersion: 1, boardStateVersion: 2, snapshotId: 'snapshot',
      parentSnapshotId: null, sequence: 7, reason: 'autosave', createdAt: stamp, savedAt: stamp,
      boardState: { elements: [], attachments: [], sourceCards: [], selections: [], checkpoints: [] },
      scene: { elements: [], files: {}, appState: { viewBackgroundColor: '#fff', gridSize: null,
        gridStep: 5, gridModeEnabled: false, zenModeEnabled: false, viewModeEnabled: false,
        scrollX: 0, scrollY: 0, zoom: { value: 1 }, theme: 'light' },
        attachmentReferences: [{ attachmentId: 'a1', storageRef: 'indexeddb:attachments:a1',
          size: 3, mimeType: 'application/octet-stream', sha256: rawHash }] },
    },
    integrity: { algorithm: 'SHA-256', sha256: 'a'.repeat(64) },
  }
}

function client(calls: string[], captured: { requestId?: string; envelope?: CheckpointEnvelope }): CheckpointClient {
  const rows = [{ checkpointId: parentId, sequence: 2,
    kind: 'manual' as const, locked: true, writtenAt: stamp, eventAt: null, summaryAt: null,
    firstAttemptAt: null, recoveredAfterOffline: false,
    parentIds: [], referenceBytes: 3 }]
  return {
    getProjectId: () => projectId,
    createChallenge: vi.fn(), pair: vi.fn(), claimControl: vi.fn(),
    list: vi.fn(async () => { calls.push('list'); return rows }),
    overview: vi.fn(async () => ({ rows, usage })),
    registerCurrentProject: vi.fn(), registeredOverview: vi.fn(), cleanupPreview: vi.fn(),
    purgeAutomatic: vi.fn(), purgeMilestones: vi.fn(),
    beginDraft: vi.fn(async (id, envelope) => {
      calls.push('beginDraft')
      captured.requestId = id
      captured.envelope = envelope
    }),
    uploadAttachment: vi.fn(async () => { calls.push('upload:a1') }),
    commitDraft: vi.fn(async () => { calls.push('commitDraft'); return { checkpointId, sequence: 3 } }),
    read: vi.fn(), readAttachment: vi.fn(),
  }
}

describe('manual checkpoint coordinator', () => {
  it('commits Phase A first and uploads verified attachment bytes', async () => {
    const calls: string[] = []
    const captured: { envelope?: CheckpointEnvelope } = {}
    const attachments = new MemoryAttachmentRepository()
    await attachments.put('a1', new Blob(['raw'], { type: 'application/octet-stream' }))
    const coordinator = createCheckpointCoordinator({
      commitCurrent: async () => { calls.push('commitNow'); return snapshot() },
      attachments, client: client(calls, captured), now: () => new Date(stamp),
      randomUUID: () => checkpointId,
    })
    await expect(coordinator.createManual({ title: '討論節點', note: '方案 A', tags: ['決策'] }))
      .resolves.toEqual({ checkpointId, sequence: 3, kind: 'manual', locked: true })
    expect(calls).toEqual(['commitNow', 'list', 'beginDraft', 'upload:a1', 'commitDraft'])
    expect(captured.envelope).toMatchObject({ projectId, checkpointId, sequence: 3,
      kind: 'manual', locked: true, parentIds: [parentId],
      resume: { topic: '討論節點', summary: '方案 A', tags: ['決策'] } })
  })

  it('uses the checkpoint id as the draft request id when UUID generation advances', async () => {
    const calls: string[] = []
    const captured: { requestId?: string; envelope?: CheckpointEnvelope } = {}
    const attachments = new MemoryAttachmentRepository()
    await attachments.put('a1', new Blob(['raw'], { type: 'application/octet-stream' }))
    const generated = [checkpointId, '44444444-4444-4444-8444-444444444444']
    const coordinator = createCheckpointCoordinator({
      commitCurrent: async () => snapshot(), attachments, client: client(calls, captured),
      now: () => new Date(stamp), randomUUID: () => generated.shift()!,
    })

    await coordinator.createManual({ title: '節點', note: '', tags: [] })

    expect(captured.requestId).toBe(checkpointId)
    expect(captured.requestId).toBe(captured.envelope?.checkpointId)
  })

  it('fails closed on a missing attachment without touching Phase A state', async () => {
    const calls: string[] = []
    const captured = {}
    const checkpointClient = client(calls, captured)
    const coordinator = createCheckpointCoordinator({
      commitCurrent: async () => { calls.push('commitNow'); return snapshot() },
      attachments: new MemoryAttachmentRepository(), client: checkpointClient,
      now: () => new Date(stamp), randomUUID: () => checkpointId,
    })
    await expect(coordinator.createManual({ title: '節點', note: '', tags: [] }))
      .rejects.toThrow('attachment-missing')
    expect(calls).toEqual(['commitNow', 'list', 'beginDraft'])
    expect(checkpointClient.commitDraft).not.toHaveBeenCalled()
  })

  it('does not roll back Phase A when the sidecar is offline', async () => {
    const calls: string[] = []
    const captured = {}
    const checkpointClient = client(calls, captured)
    vi.mocked(checkpointClient.beginDraft).mockRejectedValue(new Error('sidecar-offline'))
    const coordinator = createCheckpointCoordinator({
      commitCurrent: async () => { calls.push('commitNow'); return snapshot() },
      attachments: new MemoryAttachmentRepository(), client: checkpointClient,
      now: () => new Date(stamp), randomUUID: () => checkpointId,
    })
    await expect(coordinator.createManual({ title: '節點', note: '', tags: [] }))
      .rejects.toThrow('sidecar-offline')
    expect(calls).toEqual(['commitNow', 'list'])
  })
})

async function safetyFixture(mimeType = 'application/octet-stream') {
  const calls: string[] = []
  const captured: { requestId?: string; envelope?: CheckpointEnvelope } = {}
  const board = new BoardStore().getBoard()
  board.attachments.push({ id:'a1', fileName:'raw.bin', extension:'bin', size:3,
    mimeType, sha256:rawHash, importedAt:stamp, writtenAt:stamp,
    storageRef:'indexeddb:attachments:a1' })
  const workspace = await encodeWorkspaceSnapshot({ boardState:board, elements:[], files:{},
    appState:snapshot().body.scene.appState, snapshotId:'healthy', parentSnapshotId:null,
    sequence:7, reason:'autosave', now:new Date(stamp) })
  const attachments = new MemoryAttachmentRepository()
  const blob = new Blob(['raw'], {type:mimeType})
  await attachments.put('a1', blob)
  const checkpointClient = client(calls, captured)
  vi.mocked(checkpointClient.read).mockImplementation(async () => structuredClone(captured.envelope!))
  vi.mocked(checkpointClient.readAttachment).mockResolvedValue(blob)
  const commitCurrent = vi.fn(async () => workspace)
  const coordinator = createCheckpointCoordinator({ commitCurrent, attachments, client:checkpointClient,
    now:()=>new Date(stamp), randomUUID:()=>checkpointId })
  return { calls, captured, workspace, attachments, checkpointClient, commitCurrent, coordinator }
}

describe('safety checkpoint coordinator', () => {
  it('commits exactly once and returns only verified matching stored safety and binary', async () => {
    const f = await safetyFixture()
    expect(await f.coordinator.createSafety()).toEqual({ checkpointId, projectId, sequence:3,
      kind:'safety', locked:true, workspace:f.workspace })
    expect(f.commitCurrent).toHaveBeenCalledOnce()
    expect(f.checkpointClient.read).toHaveBeenCalledWith(checkpointId)
    expect(f.checkpointClient.readAttachment).toHaveBeenCalledWith(checkpointId, {
      attachmentId: 'a1', size: 3, mimeType: 'application/octet-stream', sha256: rawHash,
    })
    expect(f.captured.envelope).toMatchObject({kind:'safety',locked:true,workspace:f.workspace})
  })

  it('preserves an empty logical MIME while verifying the exact attachment reference', async () => {
    const f = await safetyFixture('')
    await expect(f.coordinator.createSafety()).resolves.toMatchObject({ checkpointId, projectId })
    expect(f.checkpointClient.readAttachment).toHaveBeenCalledWith(checkpointId, {
      attachmentId: 'a1', size: 3, mimeType: '', sha256: rawHash,
    })
  })

  it.each(['id','project','sequence','kind','unlocked','workspace','integrity'])('rejects mismatched stored %s', async defect => {
    const f = await safetyFixture()
    vi.mocked(f.checkpointClient.read).mockImplementation(async () => {
      const item = structuredClone(f.captured.envelope!)
      if (defect==='id') return {...item,checkpointId:parentId,parentIds:[]}
      if (defect==='project') return {...item,projectId:parentId}
      if (defect==='sequence') return {...item,sequence:99}
      if (defect==='kind') return {...item,kind:'manual'}
      if (defect==='unlocked') return {...item,locked:false,unlockedAtMs:null,
        lockEvents:[{sequence:1,action:'unlock',atMs:null}]}
      if (defect==='workspace') return {...item,workspace:await encodeWorkspaceSnapshot({
        boardState:item.workspace.body.boardState,elements:[],files:{},appState:item.workspace.body.scene.appState,
        snapshotId:'other-healthy',parentSnapshotId:null,sequence:8,reason:'autosave',now:new Date(stamp)})}
      return {...item,workspace:{...item.workspace,integrity:{algorithm:'SHA-256',sha256:'0'.repeat(64)}}}
    })
    await expect(f.coordinator.createSafety()).rejects.toThrow('safety-checkpoint-failed')
  })

  it.each(['size','mime','hash','missing'])('rejects stored attachment %s', async defect => {
    const f=await safetyFixture()
    if(defect==='missing') vi.mocked(f.checkpointClient.readAttachment).mockRejectedValue(new Error('attachment-missing'))
    else vi.mocked(f.checkpointClient.readAttachment).mockResolvedValue(new Blob([
      defect==='size'?'longer':defect==='hash'?'bad':'raw'],
      {type:defect==='mime'?'text/plain':'application/octet-stream'}))
    await expect(f.coordinator.createSafety()).rejects.toThrow('safety-checkpoint-failed')
  })

  it.each(['id','sequence'])('rejects mismatched commit ack %s', async defect => {
    const f=await safetyFixture()
    vi.mocked(f.checkpointClient.commitDraft).mockResolvedValue({checkpointId:defect==='id'?parentId:checkpointId,
      sequence:defect==='sequence'?99:3})
    await expect(f.coordinator.createSafety()).rejects.toThrow('safety-checkpoint-failed')
  })

  it('rejects unhealthy current state before draft and never exposes dependency details', async () => {
    const f=await safetyFixture(); f.commitCurrent.mockResolvedValue(snapshot())
    await expect(f.coordinator.createSafety()).rejects.toThrow('safety-checkpoint-failed')
    expect(f.checkpointClient.beginDraft).not.toHaveBeenCalled()
    const healthy=await safetyFixture()
    vi.mocked(healthy.checkpointClient.beginDraft).mockRejectedValue(new Error('E:\\secret\\token'))
    await expect(healthy.coordinator.createSafety()).rejects.toThrow('safety-checkpoint-failed')
  })

  it('captures commit data before asynchronous upload and rejects pairing changes', async () => {
    const f=await safetyFixture(); const expected=structuredClone(f.workspace)
    vi.mocked(f.checkpointClient.list).mockImplementation(async () => {
      ;(f.workspace.body.scene.appState.zoom as {value:number}).value=9
      return [{checkpointId:parentId,sequence:2,kind:'manual',locked:true,writtenAt:stamp,
        eventAt:null,summaryAt:null,firstAttemptAt:null,recoveredAfterOffline:false,
        parentIds:[],referenceBytes:3}]
    })
    expect((await f.coordinator.createSafety()).workspace).toEqual(expected)
    const changed=await safetyFixture()
    vi.mocked(changed.checkpointClient.read).mockImplementation(async () => {
      changed.checkpointClient.getProjectId=()=>parentId
      return structuredClone(changed.captured.envelope!)
    })
    await expect(changed.coordinator.createSafety()).rejects.toThrow('safety-checkpoint-failed')
  })
})

describe('automatic checkpoint coordinator', () => {
  it('creates an unlocked format 2 draft and verifies the authoritative stored result', async () => {
    const f = await safetyFixture()
    vi.mocked(f.checkpointClient.read).mockImplementation(async () => ({
      ...structuredClone(f.captured.envelope!), writtenAt: stamp,
    }))

    await expect(f.coordinator.createAutomatic({
      workspace: f.workspace,
      stateTime: '2026-09-09T00:00:01.000Z',
      firstAttemptTime: '2026-09-09T00:01:01.000Z',
      recoveredAfterOffline: true,
    })).resolves.toMatchObject({ checkpointId, sequence: 3, kind: 'automatic', locked: false })

    expect(f.commitCurrent).not.toHaveBeenCalled()
    expect(f.captured.envelope).toMatchObject({
      format: 2, kind: 'automatic', locked: false, writtenAt: null, summaryAt: null,
      eventAt: '2026-09-09T00:00:01.000Z',
      firstAttemptAt: '2026-09-09T00:01:01.000Z', recoveredAfterOffline: true,
    })
  })

  it.each(['id', 'sequence', 'kind', 'workspace'])('rejects an unverified stored automatic %s', async defect => {
    const f = await safetyFixture()
    vi.mocked(f.checkpointClient.read).mockImplementation(async () => {
      const item = { ...structuredClone(f.captured.envelope!), writtenAt: stamp }
      if (defect === 'id') return { ...item, checkpointId: parentId, parentIds: [] }
      if (defect === 'sequence') return { ...item, sequence: 99 }
      if (defect === 'kind') return { ...item, kind: 'manual', locked: true }
      return { ...item, workspace: await encodeWorkspaceSnapshot({
        boardState: item.workspace.body.boardState, elements: [], files: {},
        appState: item.workspace.body.scene.appState, snapshotId: 'other-auto',
        parentSnapshotId: null, sequence: 8, reason: 'autosave', now: new Date(stamp),
      }) }
    })
    await expect(f.coordinator.createAutomatic({
      workspace: f.workspace, stateTime: stamp, firstAttemptTime: stamp,
      recoveredAfterOffline: false,
    })).rejects.toThrow('automatic-checkpoint-failed')
  })

  it('rejects invalid automatic timestamps before opening a draft', async () => {
    const f = await safetyFixture()
    await expect(f.coordinator.createAutomatic({
      workspace: f.workspace, stateTime: 'not-time', firstAttemptTime: stamp,
      recoveredAfterOffline: false,
    })).rejects.toThrow('automatic-checkpoint-failed')
    expect(f.checkpointClient.beginDraft).not.toHaveBeenCalled()
  })
})
