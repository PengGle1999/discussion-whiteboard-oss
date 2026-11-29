import { randomUUID } from 'node:crypto'
import { cleanupSuggestionDue } from '../../src/checkpoints/storagePolicy.ts'
import { analyzeCleanupImpact } from './cleanupImpact.mjs'

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const DEFAULT_TTL_MS = 5 * 60_000
const MAX_SNAPSHOTS = 128
const MAX_PUBLIC_CANDIDATES = 1_000
export const CLEANUP_POLICY_VERSION = 'phase-b1-retention-v1'
function fail(code = 'cleanup-preview-invalid') { throw new Error(code) }
function same(left, right) { return JSON.stringify(left) === JSON.stringify(right) }
function safeCount(value) {
  if (!Number.isSafeInteger(value) || value < 0) fail()
  return value
}

export function createCleanupSuggestions({ registry, readIdentity, openStore, now = Date.now,
  ttlMs = DEFAULT_TTL_MS, suggestionState = null } = {}) {
  if (!registry || typeof registry.read !== 'function' || typeof readIdentity !== 'function'
    || typeof openStore !== 'function' || typeof now !== 'function'
    || !Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > 60 * 60_000) fail()
  const memorySuggestions = new Map()
  const suggestionStore = suggestionState ?? {
    async read(projectId) { return memorySuggestions.get(projectId) ?? null },
    async write(projectId, value) { memorySuggestions.set(projectId, value) },
  }
  if (typeof suggestionStore.read !== 'function' || typeof suggestionStore.write !== 'function') fail()
  const lastObserved = new Map()
  const snapshots = new Map()

  function clock(projectId, persistedMs) {
    const nowMs = safeCount(now())
    if (persistedMs !== null) safeCount(persistedMs)
    const result = { nowMs, lastObservedMs: lastObserved.get(projectId) ?? persistedMs ?? nowMs }
    lastObserved.set(projectId, Math.max(result.lastObservedMs, nowMs))
    return result
  }
  function prune(nowMs) {
    for (const [id, item] of snapshots) if (item.expiresAtMs < nowMs) snapshots.delete(id)
    while (snapshots.size >= MAX_SNAPSHOTS) snapshots.delete(snapshots.keys().next().value)
  }
  async function current(projectId) {
    if (typeof projectId !== 'string' || !UUID.test(projectId)) fail()
    const registryState = await registry.read()
    const entry = registryState.projects.find(item => item.projectId === projectId)
    if (!entry) fail('cleanup-project-unregistered')
    const identity = await readIdentity(entry.rootLocator)
    if (identity?.projectId !== projectId) fail('project-identity-mismatch')
    const store = await openStore({ rootLocator: entry.rootLocator, projectId, readOnly: true })
    if (!store || typeof store.cleanupProjection !== 'function') fail()
    try {
      const projection = await store.cleanupProjection()
      if (projection?.projectId !== projectId) fail()
      const lastSuggestedAtMs = await suggestionStore.read(projectId)
      const policyClock = clock(projectId, lastSuggestedAtMs)
      const impact = analyzeCleanupImpact({ projectId, rows: projection.rows,
        invalidIds: projection.invalidIds, stagedFileCount: projection.stagedFileCount,
        clock: policyClock })
      return { registryState, entry, projection, policyClock, impact, lastSuggestedAtMs }
    } finally { store.close?.() }
  }
  function publicCandidate(row, blocked) {
    return Object.freeze({ checkpointId: row.checkpointId, sequence: row.sequence, kind: row.kind,
      locked: row.locked, writtenAt: row.writtenAt, protectionRevision: row.protectionRevision,
      parentCount: row.parentIds.length, logicalReferenceBytes: row.referenceBytes, blocked })
  }
  async function preview(projectId) {
    const state = await current(projectId)
    const { impact, projection, policyClock, registryState } = state
    if (impact.automaticCandidateIds.length + impact.milestoneCandidateIds.length > MAX_PUBLIC_CANDIDATES) fail()
    const byId = new Map(projection.rows.map(row => [row.checkpointId, row]))
    const automaticBlocked = new Set(impact.automaticBlockedCandidateIds)
    const milestoneBlocked = new Set(impact.milestoneBlockedCandidateIds)
    const automaticCandidates = impact.automaticCandidateIds.map(id => publicCandidate(byId.get(id), automaticBlocked.has(id)))
    const milestoneCandidates = impact.milestoneCandidateIds.map(id => publicCandidate(byId.get(id), milestoneBlocked.has(id)))
    const physicalBytes = safeCount(projection.usage.allocatedLowerBytes)
    const limitBytes = safeCount(projection.limitBytes)
    if (limitBytes < 1) fail()
    const milestoneCount = safeCount(projection.usage.milestoneCount)
    const registeredMilestones = registryState.projects.reduce((total, item) => {
      const value = item.lastKnown?.milestoneCount ?? 0
      return safeCount(total + safeCount(value))
    }, 0)
    const suggestionDue = cleanupSuggestionDue(state.lastSuggestedAtMs, policyClock)
    let snapshotId = null
    let expiresAt = null
    let confirmationPhrase = null
    const candidateIds = [...impact.automaticCandidateIds, ...impact.milestoneCandidateIds]
    if (impact.snapshotDigest !== null) {
      await suggestionStore.write(projectId, policyClock.nowMs)
      if (impact.milestoneImpact.complete && impact.milestoneCandidateIds.length > 0) {
        for (const [id, item] of snapshots) if (item.projectId === projectId) snapshots.delete(id)
        snapshotId = randomUUID()
        const expiresAtMs = safeCount(policyClock.nowMs + ttlMs)
        expiresAt = new Date(expiresAtMs).toISOString()
        confirmationPhrase = impact.milestoneCandidateIds.length > 0
          ? `永久清除 ${impact.milestoneCandidateIds.length} 個里程碑` : null
        prune(policyClock.nowMs)
      snapshots.set(snapshotId, Object.freeze({ projectId, registryRevision: registryState.revision,
          candidateIds: Object.freeze(candidateIds),
          automaticCandidateIds: Object.freeze([...impact.automaticCandidateIds]),
          milestoneCandidateIds: Object.freeze([...impact.milestoneCandidateIds]),
          snapshotDigest: impact.snapshotDigest,
          policyVersion: CLEANUP_POLICY_VERSION, confirmationPhrase,
          expiresAtMs }))
      }
    }
    return Object.freeze({ projectId, displayLabel: state.entry.displayLabel, suggestionDue,
      generatedAt: new Date(policyClock.nowMs).toISOString(), snapshotId, expiresAt,
      policyVersion: CLEANUP_POLICY_VERSION, confirmationPhrase,
      complete: impact.complete, incompleteReason: impact.incompleteReason,
      triggers: Object.freeze({ projectUsage70: BigInt(physicalBytes) * 100n >= BigInt(limitBytes) * 70n,
        projectUsage90: BigInt(physicalBytes) * 100n >= BigInt(limitBytes) * 90n,
        projectMilestones100: milestoneCount >= 100, globalMilestones500: registeredMilestones >= 500 }),
      automaticCandidates: Object.freeze(automaticCandidates),
      milestoneCandidates: Object.freeze(milestoneCandidates),
      impact: Object.freeze({ logicalReferenceBytes: impact.logicalReferenceBytes,
        reclaimableLowerBytes: impact.reclaimableLowerBytes,
        reclaimableUpperBytes: impact.reclaimableUpperBytes }),
      automaticImpact: impact.automaticImpact, milestoneImpact: impact.milestoneImpact })
  }
  async function validateSnapshot(snapshotId) {
    if (typeof snapshotId !== 'string' || !UUID.test(snapshotId)) fail('cleanup-snapshot-stale')
    const snapshot = snapshots.get(snapshotId)
    if (!snapshot) fail('cleanup-snapshot-stale')
    const nowMs = safeCount(now())
    if (nowMs >= snapshot.expiresAtMs) { snapshots.delete(snapshotId); fail('cleanup-snapshot-expired') }
    const state = await current(snapshot.projectId)
    const candidateIds = [...state.impact.automaticCandidateIds, ...state.impact.milestoneCandidateIds]
    if (!state.impact.milestoneImpact.complete || state.registryState.revision !== snapshot.registryRevision
      || state.impact.snapshotDigest !== snapshot.snapshotDigest
      || snapshot.policyVersion !== CLEANUP_POLICY_VERSION
      || !same(candidateIds, snapshot.candidateIds)) {
      snapshots.delete(snapshotId)
      fail('cleanup-snapshot-stale')
    }
    return Object.freeze({ ...snapshot })
  }
  function claimSnapshot(projectId, snapshotId, confirmation) {
    if (typeof snapshotId !== 'string' || !UUID.test(snapshotId)) fail('cleanup-snapshot-stale')
    const snapshot = snapshots.get(snapshotId)
    if (!snapshot || snapshot.projectId !== projectId) fail('cleanup-snapshot-stale')
    const nowMs = safeCount(now())
    if (nowMs >= snapshot.expiresAtMs) {
      snapshots.delete(snapshotId)
      fail('cleanup-snapshot-expired')
    }
    if (confirmation !== snapshot.confirmationPhrase) fail('cleanup-confirmation-invalid')
    snapshots.delete(snapshotId)
    return snapshot
  }
  async function purgeAutomatic(projectId) {
    const registryState = await registry.read()
    const locked = async currentRegistry => {
      const entry = currentRegistry.projects.find(item => item.projectId === projectId)
      if (!entry) fail('cleanup-project-unregistered')
      if ((await readIdentity(entry.rootLocator))?.projectId !== projectId) fail('project-identity-mismatch')
      const persisted = await suggestionStore.read(projectId)
      const policyClock = clock(projectId, persisted)
      const store = await openStore({ rootLocator: entry.rootLocator, projectId })
      if (!store || typeof store.purgeAutomatic !== 'function') fail()
      try { return await store.purgeAutomatic(policyClock) }
      finally { store.close?.() }
    }
    if (typeof registry.withRevision === 'function') {
      return registry.withRevision(registryState.revision, locked)
    }
    if ((await registry.read()).revision !== registryState.revision) fail('project-registry-conflict')
    return locked(registryState)
  }
  async function purgeMilestones(projectId, snapshotId, confirmation) {
    const snapshot = claimSnapshot(projectId, snapshotId, confirmation)
    if (snapshot.milestoneCandidateIds.length < 1) fail('cleanup-snapshot-stale')
    const registryState = await registry.read()
    if (registryState.revision !== snapshot.registryRevision) fail('cleanup-snapshot-stale')
    const locked = async currentRegistry => {
      if (safeCount(now()) >= snapshot.expiresAtMs) fail('cleanup-snapshot-expired')
      const entry = currentRegistry.projects.find(item => item.projectId === projectId)
      if (!entry || (await readIdentity(entry.rootLocator))?.projectId !== projectId) fail('cleanup-snapshot-stale')
      const persisted = await suggestionStore.read(projectId)
      const policyClock = clock(projectId, persisted)
      const store = await openStore({ rootLocator: entry.rootLocator, projectId })
      if (!store || typeof store.purgeMilestones !== 'function') fail()
      try { return await store.purgeMilestones({ candidateIds: snapshot.milestoneCandidateIds,
        snapshotDigest: snapshot.snapshotDigest, authorizationId: snapshotId,
        expiresAtMs: snapshot.expiresAtMs, clock: policyClock }) }
      finally { store.close?.() }
    }
    if (typeof registry.withRevision === 'function') {
      return registry.withRevision(snapshot.registryRevision, locked)
    }
    if ((await registry.read()).revision !== snapshot.registryRevision) fail('cleanup-snapshot-stale')
    return locked(registryState)
  }
  return Object.freeze({ preview, validateSnapshot, purgeAutomatic, purgeMilestones })
}
