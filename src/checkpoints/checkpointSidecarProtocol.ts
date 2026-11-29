export const CONTROL_BODY_MAX_BYTES = 64 * 1024
export const CHECKPOINT_ENVELOPE_MAX_BYTES = 129 * 1024 * 1024
export const ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024
export const ATTACHMENT_AGGREGATE_MAX_BYTES = 100 * 1024 * 1024

export type SidecarErrorCode =
  | 'sidecar-offline'
  | 'pairing-required'
  | 'session-expired'
  | 'request-replayed'
  | 'invalid-request'
  | 'request-too-large'
  | 'checkpoint-write-failed'
  | 'checkpoint-unhealthy'
  | 'attachment-missing'
  | 'integrity-mismatch'
  | 'storage-full'
  | 'operation-timeout'
  | 'project-registry-conflict'
  | 'project-registry-collision'
  | 'project-registry-invalid'
  | 'project-overview-unavailable'
  | 'cleanup-project-unregistered'
  | 'cleanup-preview-invalid'
  | 'cleanup-suggestion-state-invalid'
  | 'cleanup-snapshot-stale'
  | 'cleanup-snapshot-expired'
  | 'cleanup-confirmation-invalid'
  | 'checkpoint-purge-stale'
  | 'checkpoint-purge-journal-invalid'
  | 'checkpoint-purge-recovery-required'
  | 'checkpoint-read-stale'
  | 'checkpoint-purge-grant-invalid'

export interface PairRequest {
  readonly challengeId: string
  readonly pairingCode: string
  readonly clientId: string
}

export interface CheckpointListRow {
  readonly checkpointId: string
  readonly sequence: number
  readonly kind: 'automatic' | 'milestone' | 'manual' | 'branch' | 'safety'
  readonly locked: boolean
  readonly writtenAt: string
  readonly eventAt: string | null
  readonly summaryAt: string | null
  readonly firstAttemptAt: string | null
  readonly recoveredAfterOffline: boolean
  readonly parentIds: readonly string[]
  readonly referenceBytes: number
}

export interface CommitResult {
  readonly checkpointId: string
  readonly sequence: number
}

export interface CheckpointOverview {
  readonly rows: readonly CheckpointListRow[]
  readonly usage: unknown
}

export interface RegisterProjectRequest {
  readonly expectedRevision: number
  readonly displayLabel: string
}

export interface RegisterProjectResult {
  readonly revision: number
  readonly projectId: string
  readonly displayLabel: string
}

export interface RegisteredProjectRow {
  readonly projectId: string
  readonly displayLabel: string
  readonly physicalBytes: number | null
  readonly checkpointCount: number | null
  readonly milestoneCount: number | null
  readonly measuredAt: string | null
  readonly fresh: boolean
  readonly errorCode: 'project-offline' | 'project-identity-mismatch'
    | 'checkpoint-purge-recovery-required' | 'checkpoint-read-stale' | null
}

export interface RegisteredProjectOverview {
  readonly revision: number
  readonly projects: readonly RegisteredProjectRow[]
  readonly totals: {
    readonly knownPhysicalBytes: number
    readonly knownCheckpointCount: number
    readonly knownMilestoneCount: number
    readonly incompleteProjectIds: readonly string[]
    readonly complete: boolean
    readonly globalMilestoneNotice: boolean
  }
}

export interface CleanupCandidateRow {
  readonly checkpointId: string
  readonly sequence: number
  readonly kind: 'automatic' | 'milestone'
  readonly locked: false
  readonly writtenAt: string
  readonly protectionRevision: number
  readonly parentCount: number
  readonly logicalReferenceBytes: number
  readonly blocked: boolean
}

export interface CleanupPreview {
  readonly projectId: string
  readonly displayLabel: string
  readonly suggestionDue: boolean
  readonly generatedAt: string
  readonly snapshotId: string | null
  readonly expiresAt: string | null
  readonly policyVersion: 'phase-b1-retention-v1'
  readonly confirmationPhrase: string | null
  readonly complete: boolean
  readonly incompleteReason: 'time-untrusted' | 'invalid-history' | 'staging-active' | 'retained-reference' | null
  readonly triggers: { readonly projectUsage70: boolean; readonly projectUsage90: boolean;
    readonly projectMilestones100: boolean; readonly globalMilestones500: boolean }
  readonly automaticCandidates: readonly CleanupCandidateRow[]
  readonly milestoneCandidates: readonly CleanupCandidateRow[]
  readonly impact: { readonly logicalReferenceBytes: number; readonly reclaimableLowerBytes: number;
    readonly reclaimableUpperBytes: number }
  readonly automaticImpact: CleanupModeImpact
  readonly milestoneImpact: CleanupModeImpact
}

export interface CleanupModeImpact {
  readonly logicalReferenceBytes: number
  readonly reclaimableLowerBytes: number
  readonly reclaimableUpperBytes: number
  readonly complete: boolean
  readonly incompleteReason: CleanupPreview['incompleteReason']
}

export interface CleanupPurgeResult {
  readonly projectId: string
  readonly mode: 'automatic' | 'milestone'
  readonly removedNodeCount: number
  readonly removedBlobCount: number
  readonly reclaimedLogicalBytes: number
  readonly reclaimedAllocatedLowerBytes: number
  readonly reclaimedAllocatedUpperBytes: number
  readonly completedAt: string
}

function fail(code: 'invalid-request' | 'invalid-response'): never {
  throw new Error(code)
}

function exactRecord(
  value: unknown,
  keys: readonly string[],
  errorCode: 'invalid-request' | 'invalid-response',
): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return fail(errorCode)
  const ownKeys = Object.keys(value)
  if (ownKeys.length !== keys.length || ownKeys.some(key => !keys.includes(key))) return fail(errorCode)
  return value as Record<string, unknown>
}

function uuid(value: unknown, errorCode: 'invalid-request' | 'invalid-response'): string {
  if (typeof value !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    return fail(errorCode)
  }
  return value
}

function safeInteger(value: unknown, minimum: number, errorCode: 'invalid-request' | 'invalid-response'): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum) return fail(errorCode)
  return value
}

function canonicalInstant(value: unknown, nullable: boolean): string | null {
  if (nullable && value === null) return null
  if (typeof value !== 'string') return fail('invalid-response')
  const milliseconds = Date.parse(value)
  if (!Number.isFinite(milliseconds) || new Date(milliseconds).toISOString() !== value) return fail('invalid-response')
  return value
}

export function assertControlBodyBytes(value: number): void {
  safeInteger(value, 0, 'invalid-request')
  if (value > CONTROL_BODY_MAX_BYTES) throw new Error('request-too-large')
}

export function parsePairRequest(value: unknown): PairRequest {
  const input = exactRecord(value, ['challengeId', 'pairingCode', 'clientId'], 'invalid-request')
  if (typeof input.pairingCode !== 'string' || !/^\d{6}$/.test(input.pairingCode)) fail('invalid-request')
  return {
    challengeId: uuid(input.challengeId, 'invalid-request'),
    pairingCode: input.pairingCode,
    clientId: uuid(input.clientId, 'invalid-request'),
  }
}

function displayLabel(value: unknown, errorCode: 'invalid-request' | 'invalid-response'): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > 80
    || value !== value.trim() || value !== value.normalize('NFC')
    || /[\u0000-\u001f\u007f]/.test(value)) return fail(errorCode)
  return value
}

export function parseRegisterProjectRequest(value: unknown): RegisterProjectRequest {
  const input = exactRecord(value, ['expectedRevision', 'displayLabel'], 'invalid-request')
  return { expectedRevision: safeInteger(input.expectedRevision, 0, 'invalid-request'),
    displayLabel: displayLabel(input.displayLabel, 'invalid-request') }
}

export function parseRegisterProjectResult(value: unknown): RegisterProjectResult {
  const input = exactRecord(value, ['revision', 'projectId', 'displayLabel'], 'invalid-response')
  return { revision: safeInteger(input.revision, 0, 'invalid-response'),
    projectId: uuid(input.projectId, 'invalid-response'),
    displayLabel: displayLabel(input.displayLabel, 'invalid-response') }
}

export function parseCheckpointListRows(value: unknown): readonly CheckpointListRow[] {
  if (!Array.isArray(value) || value.length > 10_000) fail('invalid-response')
  return value.map(raw => {
    const input = exactRecord(raw, [
      'checkpointId', 'sequence', 'kind', 'locked', 'writtenAt', 'eventAt',
      'summaryAt', 'firstAttemptAt', 'recoveredAfterOffline', 'parentIds', 'referenceBytes',
    ], 'invalid-response')
    const kinds = ['automatic', 'milestone', 'manual', 'branch', 'safety'] as const
    if (typeof input.kind !== 'string' || !kinds.includes(input.kind as typeof kinds[number])) fail('invalid-response')
    if (typeof input.locked !== 'boolean') fail('invalid-response')
    if (typeof input.recoveredAfterOffline !== 'boolean') fail('invalid-response')
    if (!Array.isArray(input.parentIds) || input.parentIds.length > 64) fail('invalid-response')
    const parentIds = input.parentIds.map(parent => uuid(parent, 'invalid-response'))
    if (new Set(parentIds).size !== parentIds.length) fail('invalid-response')
    return {
      checkpointId: uuid(input.checkpointId, 'invalid-response'),
      sequence: safeInteger(input.sequence, 1, 'invalid-response'),
      kind: input.kind as CheckpointListRow['kind'],
      locked: input.locked,
      writtenAt: canonicalInstant(input.writtenAt, false)!,
      eventAt: canonicalInstant(input.eventAt, true),
      summaryAt: canonicalInstant(input.summaryAt, true),
      firstAttemptAt: canonicalInstant(input.firstAttemptAt, true),
      recoveredAfterOffline: input.recoveredAfterOffline,
      parentIds,
      referenceBytes: safeInteger(input.referenceBytes, 0, 'invalid-response'),
    }
  })
}

export function parseCheckpointOverview(value: unknown): CheckpointOverview {
  const input = exactRecord(value, ['rows', 'usage'], 'invalid-response')
  if (input.usage === undefined) fail('invalid-response')
  return {
    rows: parseCheckpointListRows(input.rows),
    usage: input.usage,
  }
}

export function parseRegisteredProjectOverview(value: unknown): RegisteredProjectOverview {
  const input = exactRecord(value, ['revision', 'projects', 'totals'], 'invalid-response')
  if (!Array.isArray(input.projects) || input.projects.length > 512) fail('invalid-response')
  const projects = input.projects.map(raw => {
    const row = exactRecord(raw, ['projectId', 'displayLabel', 'physicalBytes', 'checkpointCount',
      'milestoneCount', 'measuredAt', 'fresh', 'errorCode'], 'invalid-response')
    if (typeof row.fresh !== 'boolean'
      || ![null, 'project-offline', 'project-identity-mismatch',
        'checkpoint-purge-recovery-required', 'checkpoint-read-stale'].includes(row.errorCode as never)
      || (row.fresh && row.errorCode !== null)) fail('invalid-response')
    const nullableCount = (candidate: unknown) => candidate === null
      ? null : safeInteger(candidate, 0, 'invalid-response')
    const result: RegisteredProjectRow = {
      projectId: uuid(row.projectId, 'invalid-response'),
      displayLabel: displayLabel(row.displayLabel, 'invalid-response'),
      physicalBytes: nullableCount(row.physicalBytes),
      checkpointCount: nullableCount(row.checkpointCount),
      milestoneCount: nullableCount(row.milestoneCount),
      measuredAt: canonicalInstant(row.measuredAt, true),
      fresh: row.fresh,
      errorCode: row.errorCode as RegisteredProjectRow['errorCode'],
    }
    if ((result.checkpointCount !== null && result.milestoneCount !== null
      && result.milestoneCount > result.checkpointCount)
      || (result.fresh && (result.physicalBytes === null || result.checkpointCount === null
        || result.milestoneCount === null || result.measuredAt === null))) {
      fail('invalid-response')
    }
    return result
  })
  if (new Set(projects.map(row => row.projectId)).size !== projects.length) fail('invalid-response')
  const totals = exactRecord(input.totals, ['knownPhysicalBytes', 'knownCheckpointCount',
    'knownMilestoneCount', 'incompleteProjectIds', 'complete', 'globalMilestoneNotice'], 'invalid-response')
  if (!Array.isArray(totals.incompleteProjectIds)
    || typeof totals.complete !== 'boolean' || typeof totals.globalMilestoneNotice !== 'boolean') fail('invalid-response')
  const incompleteProjectIds = totals.incompleteProjectIds.map(id => uuid(id, 'invalid-response'))
  const expectedIncompleteIds = projects.filter(row => !row.fresh).map(row => row.projectId)
  const resultTotals = {
    knownPhysicalBytes: safeInteger(totals.knownPhysicalBytes, 0, 'invalid-response'),
    knownCheckpointCount: safeInteger(totals.knownCheckpointCount, 0, 'invalid-response'),
    knownMilestoneCount: safeInteger(totals.knownMilestoneCount, 0, 'invalid-response'),
    incompleteProjectIds,
    complete: totals.complete,
    globalMilestoneNotice: totals.globalMilestoneNotice,
  }
  const sum = (key: 'physicalBytes' | 'checkpointCount' | 'milestoneCount') => projects.reduce(
    (total, row) => total + (row[key] ?? 0), 0)
  if (resultTotals.knownPhysicalBytes !== sum('physicalBytes')
    || resultTotals.knownCheckpointCount !== sum('checkpointCount')
    || resultTotals.knownMilestoneCount !== sum('milestoneCount')
    || new Set(incompleteProjectIds).size !== incompleteProjectIds.length
    || incompleteProjectIds.length !== expectedIncompleteIds.length
    || incompleteProjectIds.some((id, index) => id !== expectedIncompleteIds[index])
    || resultTotals.complete !== (incompleteProjectIds.length === 0)) fail('invalid-response')
  return { revision: safeInteger(input.revision, 0, 'invalid-response'), projects, totals: resultTotals }
}

export function parseCleanupPreview(value: unknown): CleanupPreview {
  const input = exactRecord(value, ['projectId', 'displayLabel', 'suggestionDue', 'generatedAt',
    'snapshotId', 'expiresAt', 'policyVersion', 'confirmationPhrase', 'complete', 'incompleteReason', 'triggers',
    'automaticCandidates', 'milestoneCandidates', 'impact', 'automaticImpact', 'milestoneImpact'], 'invalid-response')
  if (typeof input.suggestionDue !== 'boolean' || typeof input.complete !== 'boolean'
    || ![null, 'time-untrusted', 'invalid-history', 'staging-active', 'retained-reference']
      .includes(input.incompleteReason as never)) fail('invalid-response')
  const generatedAt = canonicalInstant(input.generatedAt, false)!
  const snapshotId = input.snapshotId === null ? null : uuid(input.snapshotId, 'invalid-response')
  const expiresAt = canonicalInstant(input.expiresAt, true)
  if (input.policyVersion !== 'phase-b1-retention-v1') fail('invalid-response')
  if ((snapshotId === null) !== (expiresAt === null)
    || input.complete !== (input.incompleteReason === null)
    || (expiresAt !== null && Date.parse(expiresAt) <= Date.parse(generatedAt))) fail('invalid-response')
  const candidates = (raw: unknown, kind: 'automatic' | 'milestone') => {
    if (!Array.isArray(raw) || raw.length > 10_000) fail('invalid-response')
    return raw.map(value => {
      const row = exactRecord(value, ['checkpointId', 'sequence', 'kind', 'locked', 'writtenAt',
        'protectionRevision', 'parentCount', 'logicalReferenceBytes', 'blocked'], 'invalid-response')
      if (row.kind !== kind || row.locked !== false || typeof row.blocked !== 'boolean') fail('invalid-response')
      return { checkpointId: uuid(row.checkpointId, 'invalid-response'),
        sequence: safeInteger(row.sequence, 1, 'invalid-response'), kind, locked: false as const,
        writtenAt: canonicalInstant(row.writtenAt, false)!,
        protectionRevision: safeInteger(row.protectionRevision, 0, 'invalid-response'),
        parentCount: safeInteger(row.parentCount, 0, 'invalid-response'),
        logicalReferenceBytes: safeInteger(row.logicalReferenceBytes, 0, 'invalid-response'),
        blocked: row.blocked }
    })
  }
  const automaticCandidates = candidates(input.automaticCandidates, 'automatic')
  const milestoneCandidates = candidates(input.milestoneCandidates, 'milestone')
  const ids = [...automaticCandidates, ...milestoneCandidates].map(row => row.checkpointId)
  if (new Set(ids).size !== ids.length) fail('invalid-response')
  const triggers = exactRecord(input.triggers, ['projectUsage70', 'projectUsage90',
    'projectMilestones100', 'globalMilestones500'], 'invalid-response')
  if (Object.values(triggers).some(item => typeof item !== 'boolean')
    || (triggers.projectUsage90 && !triggers.projectUsage70)) fail('invalid-response')
  const impact = exactRecord(input.impact, ['logicalReferenceBytes', 'reclaimableLowerBytes',
    'reclaimableUpperBytes'], 'invalid-response')
  const parsedImpact = { logicalReferenceBytes: safeInteger(impact.logicalReferenceBytes, 0, 'invalid-response'),
    reclaimableLowerBytes: safeInteger(impact.reclaimableLowerBytes, 0, 'invalid-response'),
    reclaimableUpperBytes: safeInteger(impact.reclaimableUpperBytes, 0, 'invalid-response') }
  const modeImpact = (raw: unknown): CleanupModeImpact => {
    const value = exactRecord(raw, ['logicalReferenceBytes', 'reclaimableLowerBytes',
      'reclaimableUpperBytes', 'complete', 'incompleteReason'], 'invalid-response')
    if (typeof value.complete !== 'boolean'
      || ![null, 'time-untrusted', 'invalid-history', 'staging-active', 'retained-reference']
        .includes(value.incompleteReason as never)
      || value.complete !== (value.incompleteReason === null)) fail('invalid-response')
    const result = { logicalReferenceBytes: safeInteger(value.logicalReferenceBytes, 0, 'invalid-response'),
      reclaimableLowerBytes: safeInteger(value.reclaimableLowerBytes, 0, 'invalid-response'),
      reclaimableUpperBytes: safeInteger(value.reclaimableUpperBytes, 0, 'invalid-response'),
      complete: value.complete, incompleteReason: value.incompleteReason as CleanupPreview['incompleteReason'] }
    if (result.reclaimableLowerBytes > result.reclaimableUpperBytes) fail('invalid-response')
    return result
  }
  const automaticImpact = modeImpact(input.automaticImpact)
  const milestoneImpact = modeImpact(input.milestoneImpact)
  let logicalReferenceBytes = 0
  for (const row of [...automaticCandidates, ...milestoneCandidates]) {
    logicalReferenceBytes += row.logicalReferenceBytes
    if (!Number.isSafeInteger(logicalReferenceBytes)) fail('invalid-response')
  }
  const candidateBytes = (rows: readonly { logicalReferenceBytes: number }[]) => {
    let total = 0
    for (const row of rows) {
      total += row.logicalReferenceBytes
      if (!Number.isSafeInteger(total)) fail('invalid-response')
    }
    return total
  }
  if (parsedImpact.reclaimableLowerBytes > parsedImpact.reclaimableUpperBytes
    || parsedImpact.logicalReferenceBytes !== logicalReferenceBytes
    || automaticImpact.logicalReferenceBytes !== candidateBytes(automaticCandidates)
    || milestoneImpact.logicalReferenceBytes !== candidateBytes(milestoneCandidates)) fail('invalid-response')
  const confirmationPhrase = input.confirmationPhrase
  if (confirmationPhrase !== null && typeof confirmationPhrase !== 'string') fail('invalid-response')
  const snapshotExpected = milestoneImpact.complete && milestoneCandidates.length > 0
  const expectedPhrase = snapshotExpected ? `永久清除 ${milestoneCandidates.length} 個里程碑` : null
  if ((snapshotId !== null) !== snapshotExpected || confirmationPhrase !== expectedPhrase) fail('invalid-response')
  return { projectId: uuid(input.projectId, 'invalid-response'),
    displayLabel: displayLabel(input.displayLabel, 'invalid-response'), suggestionDue: input.suggestionDue,
    generatedAt, snapshotId, expiresAt, policyVersion: input.policyVersion,
    confirmationPhrase: confirmationPhrase as string | null, complete: input.complete,
    incompleteReason: input.incompleteReason as CleanupPreview['incompleteReason'],
    triggers: triggers as CleanupPreview['triggers'], automaticCandidates, milestoneCandidates,
    impact: parsedImpact, automaticImpact, milestoneImpact }
}

export function parseMilestonePurgeRequest(value: unknown): { readonly snapshotId: string;
  readonly confirmation: string } {
  const input = exactRecord(value, ['snapshotId', 'confirmation'], 'invalid-request')
  if (typeof input.confirmation !== 'string' || input.confirmation.length < 1
    || input.confirmation.length > 100 || input.confirmation !== input.confirmation.normalize('NFC')
    || /[\u0000-\u001f\u007f]/.test(input.confirmation)) fail('invalid-request')
  return { snapshotId: uuid(input.snapshotId, 'invalid-request'), confirmation: input.confirmation }
}

export function parseCleanupPurgeResult(value: unknown): CleanupPurgeResult {
  const input = exactRecord(value, ['projectId', 'mode', 'removedNodeCount', 'removedBlobCount',
    'reclaimedLogicalBytes', 'reclaimedAllocatedLowerBytes', 'reclaimedAllocatedUpperBytes',
    'completedAt'], 'invalid-response')
  if (!['automatic', 'milestone'].includes(input.mode as never)) fail('invalid-response')
  const reclaimedAllocatedLowerBytes = safeInteger(input.reclaimedAllocatedLowerBytes, 0, 'invalid-response')
  const reclaimedAllocatedUpperBytes = safeInteger(input.reclaimedAllocatedUpperBytes, 0, 'invalid-response')
  if (reclaimedAllocatedLowerBytes > reclaimedAllocatedUpperBytes) fail('invalid-response')
  return { projectId: uuid(input.projectId, 'invalid-response'),
    mode: input.mode as CleanupPurgeResult['mode'],
    removedNodeCount: safeInteger(input.removedNodeCount, 0, 'invalid-response'),
    removedBlobCount: safeInteger(input.removedBlobCount, 0, 'invalid-response'),
    reclaimedLogicalBytes: safeInteger(input.reclaimedLogicalBytes, 0, 'invalid-response'),
    reclaimedAllocatedLowerBytes, reclaimedAllocatedUpperBytes,
    completedAt: canonicalInstant(input.completedAt, false)! }
}

export function parseCommitResult(value: unknown): CommitResult {
  const input = exactRecord(value, ['checkpointId', 'sequence'], 'invalid-response')
  return {
    checkpointId: uuid(input.checkpointId, 'invalid-response'),
    sequence: safeInteger(input.sequence, 1, 'invalid-response'),
  }
}
