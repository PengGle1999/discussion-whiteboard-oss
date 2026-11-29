import {
  DAY_MS, DEFAULT_PROJECT_LIMIT_BYTES, assertCount, sumCounts, trustedClock,
  type PolicyClock,
} from './historyPolicyTypes.ts'

export interface ProjectUsage {
  readonly physicalBytes: number
  // Additional physical bytes including staging/reservations, not total referenced blob size.
  readonly incomingBytes: number
  readonly limitBytes: number
  readonly milestoneCount: number
}
export function evaluateProjectUsage(usage: ProjectUsage) {
  for (const value of Object.values(usage)) assertCount(value)
  if (usage.limitBytes === 0) throw new Error('invalid-history-policy-input')
  const projected = sumCounts(usage.physicalBytes, usage.incomingBytes)
  const percent100 = BigInt(usage.physicalBytes) * 100n
  const limit = BigInt(usage.limitBytes)
  const level = usage.physicalBytes >= usage.limitBytes ? 'at-limit'
    : percent100 >= limit * 90n ? 'warning'
    : percent100 >= limit * 70n ? 'notice' : 'normal'
  return {
    level,
    canCreateCheckpoint: usage.physicalBytes < usage.limitBytes
      && projected <= usage.limitBytes,
    milestoneNotice: usage.milestoneCount >= 100,
  } as const
}
export function defaultProjectLimitBytes(): number {
  return DEFAULT_PROJECT_LIMIT_BYTES
}
export interface RegisteredUsage {
  readonly projectId: string
  readonly physicalBytes: number | null
  readonly milestoneCount: number | null
  readonly measuredAtMs: number | null
  // The caller owns freshness; stale known values remain in explicitly incomplete totals.
  readonly fresh: boolean
}
export function summarizeRegisteredUsage(
  registeredIds: readonly string[],
  readings: readonly RegisteredUsage[],
  clock: PolicyClock,
) {
  const ids = new Set(registeredIds)
  if (ids.size !== registeredIds.length || registeredIds.some(id => !id)) {
    throw new Error('invalid-history-policy-input')
  }
  const values = new Map<string, RegisteredUsage>()
  for (const reading of readings) {
    if (!ids.has(reading.projectId) || values.has(reading.projectId)) {
      throw new Error('invalid-history-policy-input')
    }
    if (reading.physicalBytes !== null) assertCount(reading.physicalBytes)
    if (reading.milestoneCount !== null) assertCount(reading.milestoneCount)
    values.set(reading.projectId, reading)
  }
  let knownPhysicalBytes = 0
  let knownMilestoneCount = 0
  const incompleteProjectIds: string[] = []
  for (const id of registeredIds) {
    const reading = values.get(id)
    if (reading?.physicalBytes !== null && reading?.physicalBytes !== undefined) {
      knownPhysicalBytes = sumCounts(knownPhysicalBytes, reading.physicalBytes)
    }
    if (reading?.milestoneCount !== null && reading?.milestoneCount !== undefined) {
      knownMilestoneCount = sumCounts(knownMilestoneCount, reading.milestoneCount)
    }
    if (!reading || !reading.fresh || reading.physicalBytes === null
      || reading.milestoneCount === null || reading.measuredAtMs === null
      || !Number.isSafeInteger(reading.measuredAtMs) || reading.measuredAtMs < 0
      || reading.measuredAtMs > clock.nowMs || !trustedClock(clock)) {
      incompleteProjectIds.push(id)
    }
  }
  return {
    knownPhysicalBytes, knownMilestoneCount, incompleteProjectIds,
    complete: incompleteProjectIds.length === 0 && trustedClock(clock),
    globalMilestoneNotice: knownMilestoneCount >= 500,
  }
}
export function cleanupSuggestionDue(
  lastSuggestedAtMs: number | null, clock: PolicyClock,
): boolean {
  if (!trustedClock(clock)) return false
  if (lastSuggestedAtMs === null) return true
  if (!Number.isSafeInteger(lastSuggestedAtMs)
    || lastSuggestedAtMs < 0 || lastSuggestedAtMs > clock.nowMs) return false
  return clock.nowMs - lastSuggestedAtMs >= 90 * DAY_MS
}
