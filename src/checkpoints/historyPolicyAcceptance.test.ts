import { expect, it } from 'vitest'
import { DAY_MS, initialProtection, type RetentionNode } from './historyPolicyTypes'
import { evaluateRetention } from './retentionPolicy'
import { evaluateProjectUsage, summarizeRegisteredUsage } from './storagePolicy'

it('keeps history during a week off and gives suggestions without mutating data', () => {
  const nowMs = 1_800_000_000_000
  const clock = { nowMs, lastObservedMs: nowMs }
  const nodes: RetentionNode[] = Array.from({ length: 30 }, (_, i) => ({
    id: 'a-' + i, projectId: 'p', sequence: i + 1, kind: 'automatic',
    ...initialProtection('automatic'), createdAtMs: nowMs - 7 * DAY_MS,
  }))
  nodes.push({
    id: 'milestone', projectId: 'p', sequence: 31, kind: 'milestone',
    ...initialProtection('milestone'), createdAtMs: nowMs - DAY_MS,
  })
  const before = structuredClone(nodes)
  const decision = evaluateRetention('p', nodes, clock)
  expect(decision.keepIds).toHaveLength(11)
  expect(decision.keepIds).toContain('milestone')
  expect(decision.automaticCandidates).toHaveLength(20)
  expect(nodes).toEqual(before)
  expect(evaluateProjectUsage({
    physicalBytes: 10_000_000_000, incomingBytes: 0,
    limitBytes: 10_000_000_000, milestoneCount: 101,
  })).toMatchObject({
    level: 'at-limit', canCreateCheckpoint: false, milestoneNotice: true,
  })
  expect(summarizeRegisteredUsage(['p', 'offline'], [{
    projectId: 'p', physicalBytes: 10_000_000_000, milestoneCount: 101,
    measuredAtMs: nowMs, fresh: true,
  }], clock)).toMatchObject({
    complete: false, incompleteProjectIds: ['offline'],
  })
})
