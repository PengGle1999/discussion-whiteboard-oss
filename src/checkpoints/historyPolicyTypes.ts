export const DAY_MS = 86_400_000
export const HOUR_MS = 3_600_000
export const DEFAULT_PROJECT_LIMIT_BYTES = 10_000_000_000

export type HistoryKind = 'automatic' | 'milestone' | 'manual' | 'branch' | 'safety'
// Internal validated metadata only; transport parsing and safe cloning belong to the caller.
export interface RetentionNode {
  readonly id: string
  readonly projectId: string
  readonly sequence: number
  readonly kind: HistoryKind
  readonly locked: boolean
  readonly createdAtMs: number | null
  readonly unlockedAtMs: number | null
}
export interface PolicyClock {
  readonly nowMs: number
  readonly lastObservedMs: number
}
export interface RetentionDecision {
  readonly keepIds: readonly string[]
  readonly automaticCandidates: readonly string[]
  readonly milestoneCandidates: readonly string[]
  readonly issues: readonly ('time-untrusted')[]
}
export function initialProtection(kind: HistoryKind): {
  readonly locked: boolean
  readonly unlockedAtMs: null
} {
  if (!['automatic', 'milestone', 'manual', 'branch', 'safety'].includes(kind)) {
    throw new Error('invalid-history-policy-input')
  }
  return { locked: kind !== 'automatic', unlockedAtMs: null }
}
export function assertCount(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error('invalid-history-policy-input')
  }
}
export function sumCounts(a: number, b: number): number {
  assertCount(a)
  assertCount(b)
  const result = a + b
  assertCount(result)
  return result
}
export function trustedClock(clock: PolicyClock): boolean {
  return Number.isSafeInteger(clock.nowMs) && clock.nowMs >= 0
    && Number.isSafeInteger(clock.lastObservedMs) && clock.lastObservedMs >= 0
    && clock.nowMs >= clock.lastObservedMs
}
