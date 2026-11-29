import { describe, expect, it } from 'vitest'
import { BoardStore } from '../board/boardStore'
import { encodeWorkspaceSnapshot } from '../board/workspaceCodec'
import {
  assertEnvelopeByteLength,
  checkpointAttemptMetadata,
  parseCheckpointDraftEnvelope,
  parseCheckpointEnvelope,
} from './checkpointEnvelope'

const projectId = '11111111-1111-4111-8111-111111111111'
const checkpointId = '22222222-2222-4222-8222-222222222222'
const parentId = '33333333-3333-4333-8333-333333333333'
const stamp = '2026-08-28T00:00:00.000Z'
const emptyHash = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

const sceneFile = {
  id: 'raster-1', mimeType: 'image/png', created: 1,
  dataURL: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
}

function sceneElement(type: 'image' | 'freedraw') {
  const base = {
    id: `element-${type}`, type, x: 1, y: 2, width: 100, height: 50,
    strokeColor: '#1b1b1f', backgroundColor: 'transparent', fillStyle: 'solid',
    strokeWidth: 1, strokeStyle: 'solid', roundness: null, roughness: 1,
    opacity: 100, angle: 0, seed: 1, version: 1, versionNonce: 2, index: 'a0',
    isDeleted: false, groupIds: [], frameId: null, boundElements: null,
    updated: 1, link: null, locked: false,
  }
  return type === 'image'
    ? { ...base, fileId: sceneFile.id, status: 'saved', scale: [1, 1], crop: null }
    : { ...base, points: [[0, 0], [10, 10]], pressures: [0.5, 0.6], simulatePressure: false, lastCommittedPoint: null }
}

async function fixture(withAttachment = false, withScene = false) {
  const board = new BoardStore().getBoard()
  if (withAttachment) {
    board.attachments.push({
      id: 'attachment-1', fileName: 'README', extension: null,
      mimeType: 'application/octet-stream', size: 0, sha256: emptyHash,
      importedAt: stamp, writtenAt: stamp,
      storageRef: 'indexeddb:attachments:attachment-1',
    })
    board.sourceCards.push({
      id: 'source-1', attachmentId: 'attachment-1', collapsed: true,
      position: { x: 0, y: 0 }, annotationIds: [],
      preview: { status: 'unavailable', adapterId: null, adapterVersion: null, errorCode: null },
    })
  }
  const workspace = await encodeWorkspaceSnapshot({
    boardState: board,
    elements: withScene ? [sceneElement('image'), sceneElement('freedraw')] : [],
    files: withScene ? { [sceneFile.id]: sceneFile } : {},
    appState: {
      viewBackgroundColor: '#ffffff', gridSize: null, gridStep: 5,
      gridModeEnabled: false, zenModeEnabled: false, viewModeEnabled: false,
      scrollX: 0, scrollY: 0, zoom: { value: 1 }, theme: 'light',
    },
    snapshotId: 'workspace-1', parentSnapshotId: null, sequence: 7,
    reason: 'autosave', now: new Date(stamp),
  })
  return {
    format: 1, projectId, checkpointId, sequence: 1, kind: 'milestone',
    locked: true, unlockedAtMs: null as number | null,
    lockEvents: [] as { sequence: number; action: string; atMs: number | null }[],
    eventAt: stamp as string | null, writtenAt: stamp, summaryAt: null as string | null,
    parentIds: [] as string[],
    resume: { topic: '討論', summary: '現況', questions: ['未決'], nextSteps: ['下一步'], tags: ['草稿'] },
    workspace,
    attachmentRefs: workspace.body.scene.attachmentReferences.map(({ attachmentId, sha256, size, mimeType }) => ({ attachmentId, sha256, size, mimeType })),
  }
}

async function automaticV2() {
  return {
    ...await fixture(),
    format: 2,
    kind: 'automatic',
    locked: false,
    eventAt: '2026-08-28T00:03:00.000Z',
    writtenAt: '2026-08-28T00:02:00.000Z',
    summaryAt: null,
    firstAttemptAt: '2026-08-28T00:01:00.000Z',
    recoveredAfterOffline: true,
  }
}

describe('checkpoint envelope boundary', () => {
  it('accepts a stored format 2 automatic checkpoint without ordering wall clocks', async () => {
    const input = await automaticV2()
    const result = await parseCheckpointEnvelope(JSON.stringify(input), projectId)
    expect(result).toEqual(input)
    expect(checkpointAttemptMetadata(result)).toEqual({
      firstAttemptAt: input.firstAttemptAt,
      recoveredAfterOffline: true,
    })
  })

  it('normalizes attempt metadata for legacy format 1 without rewriting the envelope', async () => {
    const input = await fixture()
    const result = await parseCheckpointEnvelope(JSON.stringify(input), projectId)
    expect(result).toEqual(input)
    expect(checkpointAttemptMetadata(result)).toEqual({
      firstAttemptAt: null,
      recoveredAfterOffline: false,
    })
  })

  it('accepts only a format 2 automatic draft with a null server write time', async () => {
    const input = { ...await automaticV2(), writtenAt: null }
    await expect(parseCheckpointEnvelope(JSON.stringify(input), projectId))
      .rejects.toThrow('invalid-checkpoint-envelope')
    await expect(parseCheckpointDraftEnvelope(JSON.stringify(input), projectId))
      .resolves.toEqual(input)
    await expect(parseCheckpointDraftEnvelope(JSON.stringify({ ...input, writtenAt: stamp }), projectId))
      .rejects.toThrow('invalid-checkpoint-envelope')
    await expect(parseCheckpointDraftEnvelope(JSON.stringify({ ...input, kind: 'manual', locked: true }), projectId))
      .rejects.toThrow('invalid-checkpoint-envelope')
  })

  it.each([
    ['legacy fields on format 1', async () => ({ ...await fixture(), firstAttemptAt: stamp, recoveredAfterOffline: false })],
    ['missing first attempt', async () => { const { firstAttemptAt: _drop, ...value } = await automaticV2(); return value }],
    ['extra format 2 field', async () => ({ ...await automaticV2(), path: 'E:/secret' })],
    ['noncanonical first attempt', async () => ({ ...await automaticV2(), firstAttemptAt: '2026-08-28T08:00:00+08:00' })],
    ['nonboolean recovery marker', async () => ({ ...await automaticV2(), recoveredAfterOffline: 'true' })],
  ])('rejects %s', async (_label, makeValue) => {
    await expect(parseCheckpointEnvelope(JSON.stringify(await makeValue()), projectId))
      .rejects.toThrow('invalid-checkpoint-envelope')
  })

  it('retains independent checkpoint and workspace sequences, full body and refs', async () => {
    const input = await fixture(true)
    const result = await parseCheckpointEnvelope(JSON.stringify(input), projectId)
    expect(result.sequence).toBe(1)
    expect(result.workspace.body.sequence).toBe(7)
    expect(result.workspace).toEqual(input.workspace)
    expect(result.attachmentRefs).toEqual(input.attachmentRefs)
    expect(result.locked).toBe(true)
  })
  it.each(['automatic', 'milestone', 'manual', 'branch', 'safety'])('accepts initial %s protection', async kind => {
    const input = { ...await fixture(), kind, locked: kind !== 'automatic' }
    expect((await parseCheckpointEnvelope(JSON.stringify(input), projectId)).locked).toBe(kind !== 'automatic')
  })
  it('preserves a non-empty full scene, embedded raster and source metadata', async () => {
    const input = await fixture(true, true)
    const result = await parseCheckpointEnvelope(JSON.stringify(input), projectId)
    expect(result).toEqual(input)
    expect(result.workspace.body.scene.elements).toHaveLength(2)
    expect(result.workspace.body.scene.files[sceneFile.id].dataURL).toBe(sceneFile.dataURL)
    expect(result.workspace.body.boardState.attachments[0].fileName).toBe('README')
  })
  it('accepts resume fields at their exact limits without truncation', async () => {
    const input = await fixture()
    input.resume = {
      topic: '文'.repeat(200), summary: '文'.repeat(8000),
      questions: Array(64).fill('文'.repeat(2000)),
      nextSteps: Array(64).fill('文'.repeat(2000)), tags: Array(32).fill('文'.repeat(64)),
    }
    expect((await parseCheckpointEnvelope(JSON.stringify(input), projectId)).resume).toEqual(input.resume)
  })
  it('orders lock transitions by sequence, not wall-clock changes', async () => {
    const input = await fixture()
    input.lockEvents = [
      { sequence: 1, action: 'unlock', atMs: 100 },
      { sequence: 2, action: 'lock', atMs: 1 },
    ]
    input.summaryAt = stamp
    expect((await parseCheckpointEnvelope(JSON.stringify(input), projectId)).lockEvents).toEqual(input.lockEvents)
  })
  it('accepts the lock-event count boundary', async () => {
    const input = await fixture()
    input.lockEvents = Array.from({ length: 1024 }, (_, index) => ({
      sequence: index + 1, action: index % 2 === 0 ? 'unlock' : 'lock', atMs: null,
    }))
    expect((await parseCheckpointEnvelope(JSON.stringify(input), projectId)).lockEvents).toHaveLength(1024)
  })
  it('keeps unknown event time, null unlock time and inert text', async () => {
    const input = await fixture()
    input.eventAt = null
    input.locked = false
    input.lockEvents = [{ sequence: 1, action: 'unlock', atMs: null }]
    input.resume.summary = '<script>do not execute</script>'
    const result = await parseCheckpointEnvelope(JSON.stringify(input), projectId)
    expect(result.eventAt).toBeNull()
    expect(result.unlockedAtMs).toBeNull()
    expect(result.resume.summary).toBe(input.resume.summary)
  })
  it('accepts unlock then relock without retaining unlock date', async () => {
    const input = await fixture()
    input.lockEvents = [
      { sequence: 1, action: 'unlock', atMs: 1 },
      { sequence: 2, action: 'lock', atMs: 2 },
    ]
    expect((await parseCheckpointEnvelope(JSON.stringify(input), projectId)).unlockedAtMs).toBeNull()
  })
  it('accepts a non-self parent and known unlock time', async () => {
    const input = await fixture()
    input.parentIds = [parentId]
    input.locked = false
    input.unlockedAtMs = 1
    input.lockEvents = [{ sequence: 1, action: 'unlock', atMs: 1 }]
    expect((await parseCheckpointEnvelope(JSON.stringify(input), projectId)).parentIds).toEqual([parentId])
  })
  const changes: [string, (value: Awaited<ReturnType<typeof fixture>>) => unknown][] = [
    ['version', x => ({ ...x, format: 2 })],
    ['extra path', x => ({ ...x, path: 'E:/secret' })],
    ['traversal ID', x => ({ ...x, checkpointId: '../outside' })],
    ['wrong project', x => ({ ...x, projectId: parentId })],
    ['invalid kind', x => ({ ...x, kind: 'autosave' })],
    ['zero sequence', x => ({ ...x, sequence: 0 })],
    ['fractional sequence', x => ({ ...x, sequence: 1.5 })],
    ['unsafe sequence', x => ({ ...x, sequence: Number.MAX_SAFE_INTEGER + 1 })],
    ['unlocked milestone without event', x => ({ ...x, locked: false })],
    ['unlock date without event', x => ({ ...x, unlockedAtMs: 1 })],
    ['duplicate transition', x => ({ ...x, lockEvents: [{ sequence: 1, action: 'lock', atMs: 1 }] })],
    ['event order', x => ({ ...x, lockEvents: [{ sequence: 2, action: 'unlock', atMs: 1 }] })],
    ['unknown action', x => ({ ...x, lockEvents: [{ sequence: 1, action: 'purge', atMs: 1 }] })],
    ['negative event time', x => ({ ...x, lockEvents: [{ sequence: 1, action: 'unlock', atMs: -1 }] })],
    ['event extra field', x => ({ ...x, lockEvents: [{ sequence: 1, action: 'unlock', atMs: 1, path: 'x' }] })],
    ['unrepresentable event date', x => ({ ...x, lockEvents: [{ sequence: 1, action: 'unlock', atMs: 8_640_000_000_000_001 }] })],
    ['too many lock events', x => ({ ...x, lockEvents: Array(1025).fill(null) })],
    ['nonboolean protection', x => ({ ...x, locked: 'true' })],
    ['unlock date mismatch', x => ({ ...x, locked: false, unlockedAtMs: 2, lockEvents: [{ sequence: 1, action: 'unlock', atMs: 1 }] })],
    ['missing write time', x => ({ ...x, writtenAt: null })],
    ['noncanonical time', x => ({ ...x, writtenAt: '2026-02-30T00:00:00Z' })],
    ['invalid calendar date', x => ({ ...x, writtenAt: '2026-02-30T00:00:00.000Z' })],
    ['timezone instead of canonical UTC', x => ({ ...x, eventAt: '2026-08-28T08:00:00+08:00' })],
    ['nonstring summary time', x => ({ ...x, summaryAt: 1 })],
    ['self parent', x => ({ ...x, parentIds: [checkpointId] })],
    ['duplicate parent', x => ({ ...x, parentIds: [parentId, parentId] })],
    ['too many parents', x => ({ ...x, parentIds: Array(65).fill(parentId) })],
    ['resume unknown key', x => ({ ...x, resume: { ...x.resume, token: 'secret' } })],
    ['long topic', x => ({ ...x, resume: { ...x.resume, topic: 'x'.repeat(201) } })],
    ['long summary', x => ({ ...x, resume: { ...x.resume, summary: 'x'.repeat(8001) } })],
    ['long question', x => ({ ...x, resume: { ...x.resume, questions: ['x'.repeat(2001)] } })],
    ['long next step', x => ({ ...x, resume: { ...x.resume, nextSteps: ['x'.repeat(2001)] } })],
    ['long tag', x => ({ ...x, resume: { ...x.resume, tags: ['x'.repeat(65)] } })],
    ['too many questions', x => ({ ...x, resume: { ...x.resume, questions: Array(65).fill('q') } })],
    ['too many next steps', x => ({ ...x, resume: { ...x.resume, nextSteps: Array(65).fill('n') } })],
    ['too many tags', x => ({ ...x, resume: { ...x.resume, tags: Array(33).fill('t') } })],
    ['nonstring tag', x => ({ ...x, resume: { ...x.resume, tags: [1] } })],
    ['missing ref', x => ({ ...x, attachmentRefs: [] })],
    ['duplicate ref', x => ({ ...x, attachmentRefs: [...x.attachmentRefs, ...x.attachmentRefs] })],
    ['wrong size', x => ({ ...x, attachmentRefs: x.attachmentRefs.map(r => ({ ...r, size: 1 })) })],
    ['wrong MIME', x => ({ ...x, attachmentRefs: x.attachmentRefs.map(r => ({ ...r, mimeType: 'text/plain' })) })],
    ['wrong hash', x => ({ ...x, attachmentRefs: x.attachmentRefs.map(r => ({ ...r, sha256: 'a'.repeat(64) })) })],
    ['unknown attachment ID', x => ({ ...x, attachmentRefs: x.attachmentRefs.map(r => ({ ...r, attachmentId: 'unknown' })) })],
    ['extra ref path', x => ({ ...x, attachmentRefs: x.attachmentRefs.map(r => ({ ...r, path: '../x' })) })],
  ]
  it.each(changes)('rejects %s', async (_label, change) => {
    await expect(parseCheckpointEnvelope(JSON.stringify(change(await fixture(true))), projectId)).rejects.toThrow('invalid-checkpoint-envelope')
  })
  it('does not accept a forged workspace digest', async () => {
    const input = await fixture()
    const changed = {
      ...input,
      workspace: { ...input.workspace, integrity: { algorithm: 'SHA-256', sha256: 'f'.repeat(64) } },
    }
    await expect(parseCheckpointEnvelope(JSON.stringify(changed), projectId)).rejects.toThrow('workspace-integrity-failed')
  })
  it('does not call toJSON/getters on object input', async () => {
    let called = false
    const input = { get toJSON() { called = true; throw new Error('unsafe') } }
    await expect(parseCheckpointEnvelope(input, projectId)).rejects.toThrow('invalid-checkpoint-envelope')
    expect(called).toBe(false)
  })
  it('rejects an invalid trusted project ID without coercing object input', async () => {
    const serialized = JSON.stringify(await fixture())
    let coerced = false
    const invalidProject = { toString() { coerced = true; return projectId } }
    await expect(parseCheckpointEnvelope(serialized, invalidProject as unknown as string))
      .rejects.toThrow('invalid-checkpoint-envelope')
    expect(coerced).toBe(false)
  })
  it('preserves the existing workspace schema rejection', async () => {
    const input = await fixture()
    const changed = { ...input, workspace: { ...input.workspace, path: '../private' } }
    await expect(parseCheckpointEnvelope(JSON.stringify(changed), projectId))
      .rejects.toThrow('unsupported-workspace-state')
  })
  it.each(['{', 'null', '[]', '"text"', '{"__proto__":{}}'])('rejects invalid text %s', async value => {
    await expect(parseCheckpointEnvelope(value, projectId)).rejects.toThrow('invalid-checkpoint-envelope')
  })
  it('checks bounded size without allocating a giant fixture', () => {
    expect(() => assertEnvelopeByteLength(129 * 1024 * 1024)).not.toThrow()
    expect(() => assertEnvelopeByteLength(129 * 1024 * 1024 + 1)).toThrow('checkpoint-envelope-too-large')
    for (const size of [-1, NaN, Infinity, 0.5]) {
      expect(() => assertEnvelopeByteLength(size)).toThrow('invalid-checkpoint-envelope')
    }
  })
})
