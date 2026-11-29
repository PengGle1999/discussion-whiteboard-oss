import { describe, expect, it } from 'vitest'
import {
  assertCount, initialProtection, sumCounts, trustedClock, type HistoryKind,
} from './historyPolicyTypes'

describe('history policy contracts', () => {
  it.each(['milestone', 'manual', 'branch', 'safety'] as HistoryKind[])(
    '%s starts locked', kind => {
      expect(initialProtection(kind)).toEqual({ locked: true, unlockedAtMs: null })
    },
  )
  it('automatic starts unlocked without a forged unlock event', () => {
    expect(initialProtection('automatic')).toEqual({ locked: false, unlockedAtMs: null })
  })
  it.each([-1, NaN, Infinity, 0.5, Number.MAX_SAFE_INTEGER + 1])(
    'rejects invalid count %s', value => {
      expect(() => assertCount(value)).toThrow('invalid-history-policy-input')
    },
  )
  it('rejects arithmetic overflow and unknown kinds', () => {
    expect(() => sumCounts(Number.MAX_SAFE_INTEGER, 1)).toThrow()
    expect(() => initialProtection('unknown' as HistoryKind)).toThrow()
  })
  it('distinguishes trusted time from reversal', () => {
    expect(trustedClock({ nowMs: 10, lastObservedMs: 10 })).toBe(true)
    expect(trustedClock({ nowMs: 9, lastObservedMs: 10 })).toBe(false)
    expect(trustedClock({ nowMs: NaN, lastObservedMs: 0 })).toBe(false)
  })
})
