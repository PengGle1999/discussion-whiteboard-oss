import { createHash } from 'node:crypto'
import { evaluateRetention } from '../../src/checkpoints/retentionPolicy.ts'

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const HASH = /^[a-f0-9]{64}$/
function fail() { throw new Error('cleanup-impact-invalid') }
function count(value) {
  if (!Number.isSafeInteger(value) || value < 0) fail()
  return value
}
function add(a, b) { return count(count(a) + count(b)) }
function instant(value) {
  if (typeof value !== 'string') fail()
  const result = Date.parse(value)
  if (!Number.isSafeInteger(result) || new Date(result).toISOString() !== value) fail()
  return result
}
function normalizedRows(projectId, rows) {
  if (!UUID.test(projectId) || !Array.isArray(rows) || rows.length > 10_000) fail()
  return rows.map(row => {
    if (!row || typeof row !== 'object' || !UUID.test(row.checkpointId)
      || !Array.isArray(row.parentIds) || !Array.isArray(row.references)
      || typeof row.locked !== 'boolean' || !['automatic', 'milestone', 'manual', 'branch', 'safety'].includes(row.kind)) fail()
    const referenceBytes = count(row.referenceBytes)
    let sum = 0
    const references = row.references.map(ref => {
      if (!ref || typeof ref !== 'object' || !HASH.test(ref.sha256)) fail()
      const size = count(ref.size)
      sum = add(sum, size)
      return { sha256: ref.sha256, size }
    })
    if (sum !== referenceBytes || row.parentIds.some(id => !UUID.test(id))) fail()
    return { checkpointId: row.checkpointId, sequence: count(row.sequence), kind: row.kind,
      locked: row.locked, unlockedAtMs: row.unlockedAtMs, protectionRevision: count(row.protectionRevision),
      writtenAt: row.writtenAt, createdAtMs: instant(row.writtenAt), parentIds: [...row.parentIds],
      referenceBytes, references }
  })
}
function digestProjection(rows) {
  const projection = [...rows].sort((a, b) => a.sequence - b.sequence).map(row => ({
    checkpointId: row.checkpointId, sequence: row.sequence, kind: row.kind, locked: row.locked,
    unlockedAtMs: row.unlockedAtMs, protectionRevision: row.protectionRevision,
    writtenAt: row.writtenAt, parentIds: [...row.parentIds].sort(),
    references: [...row.references].sort((a, b) => a.sha256.localeCompare(b.sha256)),
  }))
  return createHash('sha256').update(JSON.stringify(projection)).digest('hex')
}

export function analyzeCleanupImpact({ projectId, rows, invalidIds, stagedFileCount, clock } = {}) {
  const normalized = normalizedRows(projectId, rows)
  if (!Array.isArray(invalidIds) || invalidIds.some(id => !UUID.test(id))) fail()
  count(stagedFileCount)
  const decision = evaluateRetention(projectId, normalized.map(row => ({ id: row.checkpointId,
    projectId, sequence: row.sequence, kind: row.kind, locked: row.locked,
    createdAtMs: row.createdAtMs, unlockedAtMs: row.unlockedAtMs })), clock)
  const automaticCandidateIds = [...decision.automaticCandidates]
  const milestoneCandidateIds = [...decision.milestoneCandidates]
  const candidateIds = new Set([...automaticCandidateIds, ...milestoneCandidateIds])
  const blockedFor = ids => {
    const deleting = new Set(ids)
    return [...new Set(normalized.filter(row => !deleting.has(row.checkpointId))
      .flatMap(row => row.parentIds.filter(id => deleting.has(id))))]
  }
  const automaticBlockedCandidateIds = blockedFor(automaticCandidateIds)
  const milestoneBlockedCandidateIds = blockedFor(milestoneCandidateIds)
  const blockedCandidateIds = [...new Set([
    ...automaticBlockedCandidateIds, ...milestoneBlockedCandidateIds,
  ])]
  const baseIncompleteReason = decision.issues.includes('time-untrusted') ? 'time-untrusted'
    : invalidIds.length > 0 ? 'invalid-history'
    : stagedFileCount > 0 ? 'staging-active' : null
  function impactFor(ids, blocked) {
    const deleting = new Set(ids)
    const candidateRows = normalized.filter(row => deleting.has(row.checkpointId))
    let logicalReferenceBytes = 0
    for (const row of candidateRows) logicalReferenceBytes = add(logicalReferenceBytes, row.referenceBytes)
    const keptHashes = new Set(normalized.filter(row => !deleting.has(row.checkpointId))
      .flatMap(row => row.references.map(ref => ref.sha256)))
    const exclusive = new Map()
    for (const row of candidateRows) for (const ref of row.references) {
      if (!keptHashes.has(ref.sha256)) exclusive.set(ref.sha256, ref.size)
    }
    let reclaimableUpperBytes = 0
    for (const size of exclusive.values()) reclaimableUpperBytes = add(reclaimableUpperBytes, size)
    const incompleteReason = baseIncompleteReason ?? (blocked.length ? 'retained-reference' : null)
    return Object.freeze({ logicalReferenceBytes, reclaimableLowerBytes: 0,
      reclaimableUpperBytes, complete: incompleteReason === null, incompleteReason })
  }
  const automaticImpact = impactFor(automaticCandidateIds, automaticBlockedCandidateIds)
  const milestoneImpact = impactFor(milestoneCandidateIds, milestoneBlockedCandidateIds)
  const logicalReferenceBytes = add(automaticImpact.logicalReferenceBytes, milestoneImpact.logicalReferenceBytes)
  const reclaimableUpperBytes = add(automaticImpact.reclaimableUpperBytes, milestoneImpact.reclaimableUpperBytes)
  const incompleteReason = baseIncompleteReason ?? (blockedCandidateIds.length ? 'retained-reference' : null)
  return Object.freeze({ automaticCandidateIds: Object.freeze(automaticCandidateIds),
    milestoneCandidateIds: Object.freeze(milestoneCandidateIds),
    automaticBlockedCandidateIds: Object.freeze(automaticBlockedCandidateIds),
    milestoneBlockedCandidateIds: Object.freeze(milestoneBlockedCandidateIds),
    automaticImpact, milestoneImpact,
    blockedCandidateIds: Object.freeze(blockedCandidateIds), logicalReferenceBytes,
    reclaimableLowerBytes: 0, reclaimableUpperBytes, complete: incompleteReason === null,
    incompleteReason, snapshotDigest: baseIncompleteReason === null ? digestProjection(normalized) : null })
}
