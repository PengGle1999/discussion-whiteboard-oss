import { describe, expect, it } from 'vitest'
import {
  CONTROL_BODY_MAX_BYTES,
  parsePairRequest,
  parseCheckpointListRows,
  parseCheckpointOverview,
  parseRegisterProjectRequest,
  parseRegisteredProjectOverview,
  parseCleanupPreview,
  parseMilestonePurgeRequest,
  parseCleanupPurgeResult,
  parseCommitResult,
  assertControlBodyBytes,
} from './checkpointSidecarProtocol'
// The service is plain ESM and intentionally has no TypeScript declaration file.
// @ts-expect-error integration test imports the runtime producer directly
import { createCleanupSuggestions } from '../../services/checkpoints/cleanupSuggestions.mjs'

const challengeId = '11111111-1111-4111-8111-111111111111'
const clientId = '22222222-2222-4222-8222-222222222222'
const checkpointId = '33333333-3333-4333-8333-333333333333'

describe('checkpoint sidecar protocol', () => {
  it('accepts an exact pairing request', () => {
    expect(parsePairRequest({ challengeId, pairingCode: '123456', clientId }))
      .toEqual({ challengeId, pairingCode: '123456', clientId })
  })

  it.each([
    { challengeId, pairingCode: '123456', clientId, path: 'C:\\private' },
    { challengeId, pairingCode: '12345', clientId },
    { challengeId: '../challenge', pairingCode: '123456', clientId },
    { challengeId, pairingCode: '123456', clientId: 'not-a-uuid' },
  ])('rejects unsafe pairing input %#', value => {
    expect(() => parsePairRequest(value)).toThrow('invalid-request')
  })

  it('enforces the exact control request byte ceiling', () => {
    expect(() => assertControlBodyBytes(CONTROL_BODY_MAX_BYTES)).not.toThrow()
    expect(() => assertControlBodyBytes(CONTROL_BODY_MAX_BYTES + 1)).toThrow('request-too-large')
    for (const value of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => assertControlBodyBytes(value)).toThrow('invalid-request')
    }
  })

  it('parses allowlisted checkpoint rows without paths or payloads', () => {
    const rows = parseCheckpointListRows([{
      checkpointId, sequence: 3, kind: 'manual', locked: true,
      writtenAt: '2026-08-30T00:00:00.000Z', eventAt: null, summaryAt: null,
      firstAttemptAt: null, recoveredAfterOffline: false,
      parentIds: [], referenceBytes: 36,
    }])
    expect(rows[0]).toEqual({
      checkpointId, sequence: 3, kind: 'manual', locked: true,
      writtenAt: '2026-08-30T00:00:00.000Z', eventAt: null, summaryAt: null,
      firstAttemptAt: null, recoveredAfterOffline: false,
      parentIds: [], referenceBytes: 36,
    })
    expect(() => parseCheckpointListRows([{ ...rows[0], path: 'E:\\secret' }]))
      .toThrow('invalid-response')
  })

  it('accepts format 2 attempt metadata and rejects missing or unsafe values', () => {
    const input = {
      checkpointId, sequence: 4, kind: 'automatic', locked: false,
      writtenAt: '2026-08-30T00:03:00.000Z', eventAt: '2026-08-30T00:00:00.000Z',
      summaryAt: null, firstAttemptAt: '2026-08-30T00:01:00.000Z',
      recoveredAfterOffline: true, parentIds: [], referenceBytes: 0,
    }
    expect(parseCheckpointListRows([input])).toEqual([input])
    const { firstAttemptAt: _missing, ...withoutAttempt } = input
    expect(() => parseCheckpointListRows([withoutAttempt])).toThrow('invalid-response')
    expect(() => parseCheckpointListRows([{ ...input, recoveredAfterOffline: 'true' }]))
      .toThrow('invalid-response')
  })

  it('parses an exact checkpoint overview while leaving usage semantics to the UI', () => {
    const row = {
      checkpointId, sequence: 3, kind: 'manual', locked: true,
      writtenAt: '2026-08-30T00:00:00.000Z', eventAt: null, summaryAt: null,
      firstAttemptAt: null, recoveredAfterOffline: false,
      parentIds: [], referenceBytes: 36,
    } as const
    const usage = { measuredAt: '2026-09-12T00:00:00.000Z', opaque: true }

    expect(parseCheckpointOverview({ rows: [row], usage })).toEqual({ rows: [row], usage })
  })

  it.each([
    { rows: [] },
    { usage: {} },
    { rows: [], usage: {}, invalidIds: [] },
    { rows: [], usage: {}, path: 'E:\\private' },
    { rows: [], usage: {}, token: 'secret' },
    { rows: [], usage: {}, attachments: ['raw'] },
    { rows: [], usage: undefined },
  ])('rejects an inexact checkpoint overview %#', value => {
    expect(() => parseCheckpointOverview(value)).toThrow('invalid-response')
  })

  it('rejects malformed rows inside an otherwise exact overview', () => {
    expect(() => parseCheckpointOverview({ rows: [{ checkpointId, sequence: 0 }], usage: {} }))
      .toThrow('invalid-response')
  })

  it('requires an exact commit result', () => {
    expect(parseCommitResult({ checkpointId, sequence: 1 }))
      .toEqual({ checkpointId, sequence: 1 })
    expect(() => parseCommitResult({ checkpointId, sequence: 1, token: 'secret' }))
      .toThrow('invalid-response')
  })

  it('accepts only revision plus an inert project label for registration', () => {
    expect(parseRegisterProjectRequest({ expectedRevision: 2, displayLabel: '<Alpha>' }))
      .toEqual({ expectedRevision: 2, displayLabel: '<Alpha>' })
    for (const value of [
      { expectedRevision: 2, displayLabel: 'Alpha', root: 'E:\\private' },
      { expectedRevision: -1, displayLabel: 'Alpha' },
      { expectedRevision: 2, displayLabel: ' padded ' },
      { expectedRevision: 2, displayLabel: '' },
    ]) expect(() => parseRegisterProjectRequest(value)).toThrow('invalid-request')
  })

  it('parses an exact registered-project overview without local roots', () => {
    const value = { revision: 3, projects: [{ projectId: clientId, displayLabel: 'Alpha',
      physicalBytes: 12, checkpointCount: 3, milestoneCount: 1,
      measuredAt: '2026-09-13T00:00:00.000Z', fresh: true, errorCode: null }],
    totals: { knownPhysicalBytes: 12, knownCheckpointCount: 3, knownMilestoneCount: 1,
      incompleteProjectIds: [], complete: true, globalMilestoneNotice: false } }
    expect(parseRegisteredProjectOverview(value)).toEqual(value)
    expect(() => parseRegisteredProjectOverview({ ...value,
      projects: [{ ...value.projects[0], rootLocator: 'E:\\private' }] })).toThrow('invalid-response')
    expect(() => parseRegisteredProjectOverview({ ...value,
      totals: { ...value.totals, knownCheckpointCount: 2 } })).toThrow('invalid-response')
    expect(() => parseRegisteredProjectOverview({ ...value,
      totals: { ...value.totals, incompleteProjectIds: [clientId], complete: false } }))
      .toThrow('invalid-response')
  })

  it('parses an exact cleanup preview and rejects path or inconsistent estimates', () => {
    const candidate = { checkpointId, sequence: 1, kind: 'automatic', locked: false,
      writtenAt: '2026-09-12T00:00:00.000Z', protectionRevision: 0, parentCount: 0,
      logicalReferenceBytes: 12, blocked: false }
    const value = { projectId: clientId, displayLabel: 'Alpha', suggestionDue: true,
      generatedAt: '2026-09-13T00:00:00.000Z', snapshotId: null,
      expiresAt: null, policyVersion: 'phase-b1-retention-v1',
      confirmationPhrase: null, complete: true, incompleteReason: null,
      triggers: { projectUsage70: true, projectUsage90: false,
        projectMilestones100: false, globalMilestones500: false },
      automaticCandidates: [candidate], milestoneCandidates: [],
      impact: { logicalReferenceBytes: 12, reclaimableLowerBytes: 0, reclaimableUpperBytes: 12 },
      automaticImpact: { logicalReferenceBytes: 12, reclaimableLowerBytes: 0,
        reclaimableUpperBytes: 12, complete: true, incompleteReason: null },
      milestoneImpact: { logicalReferenceBytes: 0, reclaimableLowerBytes: 0,
        reclaimableUpperBytes: 0, complete: true, incompleteReason: null } }
    expect(parseCleanupPreview(value)).toEqual(value)
    expect(() => parseCleanupPreview({ ...value, rootLocator: 'E:\\private' })).toThrow('invalid-response')
    expect(() => parseCleanupPreview({ ...value,
      impact: { ...value.impact, logicalReferenceBytes: 11 } })).toThrow('invalid-response')

    const milestone = { ...candidate, checkpointId: challengeId, kind: 'milestone' as const }
    const usableMilestone = { ...value, snapshotId: challengeId,
      expiresAt: '2026-09-13T00:05:00.000Z', confirmationPhrase: '永久清除 1 個里程碑',
      complete: false, incompleteReason: 'retained-reference' as const,
      automaticImpact: { ...value.automaticImpact, complete: false,
        incompleteReason: 'retained-reference' as const },
      milestoneCandidates: [milestone],
      impact: { ...value.impact, logicalReferenceBytes: 24, reclaimableUpperBytes: 24 },
      milestoneImpact: { logicalReferenceBytes: 12, reclaimableLowerBytes: 0,
        reclaimableUpperBytes: 12, complete: true, incompleteReason: null } }
    expect(parseCleanupPreview(usableMilestone)).toEqual(usableMilestone)
    const blockedMilestone = { ...usableMilestone, snapshotId: null, expiresAt: null,
      confirmationPhrase: null, milestoneImpact: { ...usableMilestone.milestoneImpact,
        complete: false, incompleteReason: 'retained-reference' as const } }
    expect(parseCleanupPreview(blockedMilestone)).toEqual(blockedMilestone)
    const invalidHistory = { ...blockedMilestone, incompleteReason: 'invalid-history' as const,
      automaticImpact: { ...blockedMilestone.automaticImpact, incompleteReason: 'invalid-history' as const },
      milestoneImpact: { ...blockedMilestone.milestoneImpact, incompleteReason: 'invalid-history' as const } }
    expect(parseCleanupPreview(invalidHistory)).toEqual(invalidHistory)
  })

  it('strictly parses producer previews for independent mode blocking and invalid history', async () => {
    const nowMs = Date.parse('2026-09-13T00:00:00.000Z')
    const id = (sequence: number) => `${String(sequence).padStart(8, '0')}-1111-4111-8111-111111111111`
    const automatic = Array.from({ length: 12 }, (_, index) => ({
      checkpointId: id(index + 1), sequence: index + 1, kind: 'automatic', locked: false,
      unlockedAtMs: null, protectionRevision: 0,
      writtenAt: `2025-01-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`,
      parentIds: [] as string[], referenceBytes: 0, references: [],
    }))
    const milestone = { checkpointId: id(14), sequence: 14, kind: 'milestone', locked: false,
      unlockedAtMs: Date.parse('2025-02-01T00:00:00.000Z'), protectionRevision: 0,
      writtenAt: '2025-01-14T00:00:00.000Z', parentIds: [] as string[],
      referenceBytes: 0, references: [] }
    const retainedChild = { checkpointId: id(13), sequence: 13, kind: 'manual', locked: false,
      unlockedAtMs: null, protectionRevision: 0, writtenAt: '2025-01-13T00:00:00.000Z',
      parentIds: [id(1)], referenceBytes: 0, references: [] }
    let rows = [...automatic, retainedChild, milestone]
    let invalidIds: string[] = []
    const registry = { async read() { return { revision: 1, projects: [{ projectId: clientId,
      rootLocator: 'E:\\registered', displayLabel: 'Alpha', observedAt: new Date(nowMs).toISOString(),
      lastKnown: { physicalBytes: 1, checkpointCount: rows.length, milestoneCount: 1,
        measuredAt: new Date(nowMs).toISOString() } }] } } }
    const store = { async cleanupProjection() { return { projectId: clientId, rows, invalidIds,
      stagedFileCount: 0, usage: { allocatedLowerBytes: 1, nodeCount: rows.length, milestoneCount: 1 },
      limitBytes: 100 } }, close() {} }
    const producer = createCleanupSuggestions({ registry, readIdentity: async () => ({ projectId: clientId }),
      openStore: async () => store, now: () => nowMs })
    const independent = await producer.preview(clientId)
    expect(independent.automaticImpact.complete).toBe(false)
    expect(independent.milestoneImpact.complete, JSON.stringify(independent)).toBe(true)
    expect(parseCleanupPreview(independent)).toEqual(independent)

    rows = [milestone, { ...retainedChild, checkpointId: id(15), sequence: 15,
      parentIds: [milestone.checkpointId] }]
    const blocked = await producer.preview(clientId)
    expect(blocked.snapshotId).toBeNull()
    expect(parseCleanupPreview(blocked)).toEqual(blocked)

    rows = [milestone]
    invalidIds = [id(16)]
    const invalid = await producer.preview(clientId)
    expect(invalid.snapshotId).toBeNull()
    expect(parseCleanupPreview(invalid)).toEqual(invalid)
  })

  it('binds milestone confirmation and parses only an exact purge result', () => {
    expect(parseMilestonePurgeRequest({ snapshotId: challengeId,
      confirmation: '永久清除 1 個里程碑' })).toEqual({ snapshotId: challengeId,
      confirmation: '永久清除 1 個里程碑' })
    expect(() => parseMilestonePurgeRequest({ snapshotId: challengeId, confirmation: 'bad\nphrase' }))
      .toThrow('invalid-request')
    const result = { projectId: clientId, mode: 'milestone', removedNodeCount: 1,
      removedBlobCount: 1, reclaimedLogicalBytes: 12, reclaimedAllocatedLowerBytes: 512,
      reclaimedAllocatedUpperBytes: 1023, completedAt: '2026-09-13T00:00:00.000Z' }
    expect(parseCleanupPurgeResult(result)).toEqual(result)
    expect(() => parseCleanupPurgeResult({ ...result, path: 'E:\\private' })).toThrow('invalid-response')
  })
})
