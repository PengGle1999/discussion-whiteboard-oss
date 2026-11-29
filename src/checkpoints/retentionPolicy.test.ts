import { describe, expect, it } from 'vitest'
import { DAY_MS, HOUR_MS, type RetentionNode } from './historyPolicyTypes'
import { evaluateRetention } from './retentionPolicy'

const nowMs = 1_800_000_000_000
const clock = { nowMs, lastObservedMs: nowMs }
const node = (sequence: number, age: number, patch: Partial<RetentionNode> = {}): RetentionNode => ({
  id: 'n-' + sequence, projectId: 'p', sequence, kind: 'automatic',
  locked: false, createdAtMs: nowMs - age, unlockedAtMs: null, ...patch,
})
const batch = (count: number, age: number) =>
  Array.from({ length: count }, (_, i) => node(i + 1, age))
const run = (nodes: readonly RetentionNode[]) => evaluateRetention('p', nodes, clock)

describe('retention planning without deletion', () => {
  it('keeps all when there are fewer than ten, even after a week', () => {
    expect(run(batch(5, 7 * DAY_MS)).keepIds).toHaveLength(5)
  })
  it('keeps the newest ten when all thirty have expired', () => {
    const result = run(batch(30, 7 * DAY_MS))
    expect(result.keepIds).toEqual(Array.from({ length: 10 }, (_, i) => 'n-' + (30 - i)))
    expect(result.automaticCandidates).toHaveLength(20)
  })
  it('keeps 288 of 400 recent nodes, not only ten', () => {
    const result = run(batch(400, HOUR_MS))
    expect(result.keepIds).toHaveLength(288)
    expect(result.automaticCandidates).toHaveLength(112)
  })
  it('fills the ten-node floor with older nodes', () => {
    const nodes = batch(30, 7 * DAY_MS).map(n =>
      n.sequence > 25 ? { ...n, createdAtMs: nowMs - HOUR_MS } : n)
    expect(run(nodes).keepIds).toHaveLength(10)
  })
  it('retains an eleventh recent node and defines the exact 48h boundary', () => {
    expect(run(batch(11, HOUR_MS)).automaticCandidates).toEqual([])
    expect(run(batch(11, 48 * HOUR_MS)).keepIds).toHaveLength(11)
    expect(run(batch(11, 48 * HOUR_MS + 1)).keepIds).toHaveLength(10)
  })
  it('does not count locked nodes and milestones in the automatic floor', () => {
    const nodes = [...batch(20, 7 * DAY_MS),
      node(21, DAY_MS, { locked: true }),
      node(22, DAY_MS, { kind: 'milestone', locked: true }),
      node(23, DAY_MS, { kind: 'safety', locked: true })]
    const result = run(nodes)
    expect(result.keepIds).toHaveLength(13)
    expect(result.automaticCandidates).toHaveLength(10)
    expect(result.milestoneCandidates).toEqual([])
  })
  it('never expires a locked milestone, regardless of age', () => {
    expect(run([node(1, 400 * DAY_MS, { kind: 'milestone', locked: true })]))
      .toMatchObject({ keepIds: ['n-1'], milestoneCandidates: [] })
  })
  it('uses unlock age, keeps candidates, and requires no automatic purge', () => {
    const milestone = node(1, 400 * DAY_MS, {
      kind: 'milestone', unlockedAtMs: nowMs - 180 * DAY_MS,
    })
    expect(run([milestone])).toMatchObject({
      keepIds: ['n-1'], automaticCandidates: [], milestoneCandidates: ['n-1'],
    })
    expect(run([{ ...milestone, unlockedAtMs: nowMs - 180 * DAY_MS + 1 }])
      .milestoneCandidates).toEqual([])
    expect(run([{ ...milestone, unlockedAtMs: null }]).milestoneCandidates).toEqual([])
    expect(run([{ ...milestone, locked: true }]).milestoneCandidates).toEqual([])
  })
  it('does not invent purge policy for unlocked manual, branch or safety records', () => {
    const nodes = (['manual', 'branch', 'safety'] as const).map((kind, i) =>
      node(i + 1, 400 * DAY_MS, { kind, unlockedAtMs: nowMs - 200 * DAY_MS }))
    expect(run(nodes)).toMatchObject({
      keepIds: ['n-3', 'n-2', 'n-1'], automaticCandidates: [], milestoneCandidates: [],
    })
  })
  it('preserves everything if the clock reverses or any date is unknown/future', () => {
    const nodes = batch(30, 7 * DAY_MS)
    const reversed = evaluateRetention('p', nodes, { nowMs, lastObservedMs: nowMs + 1 })
    expect(reversed).toMatchObject({ automaticCandidates: [], issues: ['time-untrusted'] })
    expect(reversed.keepIds).toHaveLength(30)
    for (const createdAtMs of [null, NaN, nowMs + 1]) {
      const result = run([...nodes.slice(1), { ...nodes[0], createdAtMs }])
      expect(result.keepIds).toHaveLength(30)
      expect(result.automaticCandidates).toEqual([])
    }
  })
  it('suspends proposals for reversed record time and invalid unlock time', () => {
    expect(run([node(1, HOUR_MS), node(2, DAY_MS)]).issues).toEqual(['time-untrusted'])
    expect(run([node(1, DAY_MS, {
      kind: 'milestone', unlockedAtMs: nowMs - 2 * DAY_MS,
    })]).issues).toEqual(['time-untrusted'])
  })
  it('rejects cross-project data, duplicate IDs or sequence, and invalid kinds', () => {
    expect(() => run([node(1, HOUR_MS, { projectId: 'other' })])).toThrow()
    expect(() => run([node(1, HOUR_MS), node(2, HOUR_MS, { id: 'n-1' })])).toThrow()
    expect(() => run([node(1, HOUR_MS), node(1, HOUR_MS, { id: 'other' })])).toThrow()
    expect(() => run([node(0, HOUR_MS)])).toThrow()
    expect(() => run([node(1, HOUR_MS, { kind: 'invalid' as RetentionNode['kind'] })])).toThrow()
  })
  it('uses stable sequence regardless of input order and does not mutate input', () => {
    const nodes = Object.freeze(batch(30, DAY_MS).map(n => Object.freeze(n)))
    const before = JSON.stringify(nodes)
    expect(run(nodes)).toEqual(run([...nodes].reverse()))
    expect(JSON.stringify(nodes)).toBe(before)
  })
})
