import {
  DAY_MS, HOUR_MS, assertCount, trustedClock,
  type PolicyClock, type RetentionDecision, type RetentionNode,
} from './historyPolicyTypes.ts'

// Supply a complete single-project history, never a UI page or Phase A latest/LKG records.
// Candidates are not deletion authority: recheck protection and references before any purge.
export function evaluateRetention(
  projectId: string, nodes: readonly RetentionNode[], clock: PolicyClock,
): RetentionDecision {
  const ids = new Set<string>()
  const sequences = new Set<number>()
  if (!projectId) throw new Error('invalid-history-policy-input')
  for (const node of nodes) {
    assertCount(node.sequence)
    if (!node.id || node.projectId !== projectId || node.sequence === 0
      || ids.has(node.id) || sequences.has(node.sequence)
      || typeof node.locked !== 'boolean'
      || !['automatic', 'milestone', 'manual', 'branch', 'safety'].includes(node.kind)) {
      throw new Error('invalid-history-policy-input')
    }
    ids.add(node.id)
    sequences.add(node.sequence)
  }
  const ordered = [...nodes].sort((a, b) => b.sequence - a.sequence)
  const validTime = (value: number | null): value is number =>
    value !== null && Number.isSafeInteger(value) && value >= 0 && value <= clock.nowMs
  const unsafe = !trustedClock(clock) || ordered.some((node, index) =>
    !validTime(node.createdAtMs)
    || (node.unlockedAtMs !== null && (!validTime(node.unlockedAtMs)
      || node.unlockedAtMs < node.createdAtMs!))
    || (index > 0 && node.createdAtMs! > ordered[index - 1].createdAtMs!)
  )
  if (unsafe) return {
    keepIds: ordered.map(node => node.id),
    automaticCandidates: [], milestoneCandidates: [], issues: ['time-untrusted'],
  }
  let automaticRank = 0
  const keepIds: string[] = []
  const automaticCandidates: string[] = []
  const milestoneCandidates: string[] = []
  for (const node of ordered) {
    if (node.locked) {
      keepIds.push(node.id)
    } else if (node.kind === 'automatic') {
      automaticRank += 1
      const age = clock.nowMs - node.createdAtMs!
      if (automaticRank <= 10 || (age <= 48 * HOUR_MS && automaticRank <= 288)) {
        keepIds.push(node.id)
      } else automaticCandidates.push(node.id)
    } else {
      // A review candidate remains retained until a separately confirmed purge.
      keepIds.push(node.id)
      if (node.kind === 'milestone' && node.unlockedAtMs !== null
        && clock.nowMs - node.unlockedAtMs >= 180 * DAY_MS) {
        milestoneCandidates.push(node.id)
      }
    }
  }
  return { keepIds, automaticCandidates, milestoneCandidates, issues: [] }
}
