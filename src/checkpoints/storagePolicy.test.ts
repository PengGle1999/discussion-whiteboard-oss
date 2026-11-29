import { describe, expect, it } from 'vitest'
import { DAY_MS } from './historyPolicyTypes'
import {
  cleanupSuggestionDue, defaultProjectLimitBytes, evaluateProjectUsage,
  summarizeRegisteredUsage, type RegisteredUsage,
} from './storagePolicy'

const nowMs = 1_800_000_000_000
const clock = { nowMs, lastObservedMs: nowMs }
const reading = (projectId: string, patch: Partial<RegisteredUsage> = {}): RegisteredUsage => ({
  projectId, physicalBytes: 100, milestoneCount: 1, measuredAtMs: nowMs,
  fresh: true, ...patch,
})
describe('space and management policy', () => {
  it('defines decimal GB explicitly', () => {
    expect(defaultProjectLimitBytes()).toBe(10_000_000_000)
  })
  it.each([
    [699, 'normal', true], [700, 'notice', true], [900, 'warning', true],
    [1000, 'at-limit', false], [1001, 'at-limit', false],
  ] as const)('classifies %s bytes as %s', (physicalBytes, level, canCreateCheckpoint) => {
    expect(evaluateProjectUsage({
      physicalBytes, incomingBytes: 0, limitBytes: 1000, milestoneCount: 0,
    })).toMatchObject({ level, canCreateCheckpoint })
  })
  it('reserves projected bytes; count thresholds never reject a checkpoint', () => {
    expect(evaluateProjectUsage({
      physicalBytes: 990, incomingBytes: 11, limitBytes: 1000, milestoneCount: 101,
    }).canCreateCheckpoint).toBe(false)
    expect(evaluateProjectUsage({
      physicalBytes: 990, incomingBytes: 10, limitBytes: 1000, milestoneCount: 101,
    })).toMatchObject({ canCreateCheckpoint: true, milestoneNotice: true })
  })
  it.each([[99, false], [100, true]] as const)(
    'project count %s only controls the notice', (milestoneCount, milestoneNotice) => {
      expect(evaluateProjectUsage({
        physicalBytes: 100, incomingBytes: 1, limitBytes: 1000, milestoneCount,
      })).toMatchObject({ canCreateCheckpoint: true, milestoneNotice })
    },
  )
  it.each([[499, false], [500, true]] as const)(
    'registered total %s controls the global notice', (total, globalMilestoneNotice) => {
      const result = summarizeRegisteredUsage(['a', 'b'], [
        reading('a', { milestoneCount: 250 }),
        reading('b', { milestoneCount: total - 250 }),
      ], clock)
      expect(result).toMatchObject({
        knownMilestoneCount: total, complete: true, globalMilestoneNotice,
      })
      expect(evaluateProjectUsage({
        physicalBytes: 100, incomingBytes: 1, limitBytes: 1000, milestoneCount: total,
      }).canCreateCheckpoint).toBe(true)
    },
  )
  it('rejects negative, zero limit, unsafe and overflowing inputs', () => {
    for (const limitBytes of [0, -1, NaN]) {
      expect(() => evaluateProjectUsage({
        physicalBytes: 0, incomingBytes: 0, limitBytes, milestoneCount: 0,
      })).toThrow()
    }
    expect(() => evaluateProjectUsage({
      physicalBytes: Number.MAX_SAFE_INTEGER, incomingBytes: 1,
      limitBytes: Number.MAX_SAFE_INTEGER, milestoneCount: 0,
    })).toThrow()
  })
  it('aggregates only the supplied registered projects without imposing a global byte cap', () => {
    expect(summarizeRegisteredUsage(['a', 'b'], [
      reading('a', { physicalBytes: 9_000_000_000, milestoneCount: 300 }),
      reading('b', { physicalBytes: 9_000_000_000, milestoneCount: 201 }),
    ], clock)).toEqual({
      knownPhysicalBytes: 18_000_000_000, knownMilestoneCount: 501,
      incompleteProjectIds: [], complete: true, globalMilestoneNotice: true,
    })
  })
  it('does not silently include unregistered or duplicate project data', () => {
    expect(() => summarizeRegisteredUsage(['a'], [reading('b')], clock)).toThrow()
    expect(() => summarizeRegisteredUsage(['a'], [reading('a'), reading('a')], clock)).toThrow()
    expect(() => summarizeRegisteredUsage(['a', 'a'], [], clock)).toThrow()
  })
  it('preserves last known counts while marking offline and missing data incomplete', () => {
    expect(summarizeRegisteredUsage(['a', 'b'], [
      reading('a', { fresh: false, measuredAtMs: nowMs - DAY_MS }),
    ], clock)).toEqual({
      knownPhysicalBytes: 100, knownMilestoneCount: 1,
      incompleteProjectIds: ['a', 'b'], complete: false, globalMilestoneNotice: false,
    })
  })
  it('does not claim complete totals when bytes, dates or counts are unknown', () => {
    for (const patch of [
      { physicalBytes: null }, { milestoneCount: null }, { measuredAtMs: null },
      { measuredAtMs: nowMs + 1 }, { measuredAtMs: NaN },
    ]) {
      expect(summarizeRegisteredUsage(['a'], [reading('a', patch)], clock).complete).toBe(false)
    }
  })
  it('offers review at 90 days but never deletes or schedules work', () => {
    expect(cleanupSuggestionDue(null, clock)).toBe(true)
    expect(cleanupSuggestionDue(nowMs - 90 * DAY_MS, clock)).toBe(true)
    expect(cleanupSuggestionDue(nowMs - 90 * DAY_MS + 1, clock)).toBe(false)
    expect(cleanupSuggestionDue(nowMs + 1, clock)).toBe(false)
    expect(cleanupSuggestionDue(null, { nowMs, lastObservedMs: nowMs + 1 })).toBe(false)
  })
})
