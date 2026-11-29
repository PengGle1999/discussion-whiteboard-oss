import { describe, expect, it } from 'vitest'
import {
  assertPreviewLimits,
  DEFAULT_PREVIEW_LIMITS,
  sliceTextSelection,
  type PreviewLimits,
} from './previewTypes'

describe('preview contracts', () => {
  it('uses bounded defaults', () => {
    expect(DEFAULT_PREVIEW_LIMITS).toEqual({
      maxInputBytes: 5 * 1024 * 1024,
      maxOutputChars: 200_000,
      timeoutMs: 2_000,
    })
  })

  it('prevents importers from mutating the shared defaults', () => {
    expect(Object.isFrozen(DEFAULT_PREVIEW_LIMITS)).toBe(true)

    try {
      (DEFAULT_PREVIEW_LIMITS as { maxInputBytes: number }).maxInputBytes = 1
    } catch (error) {
      expect(error).toBeInstanceOf(TypeError)
    }

    expect(DEFAULT_PREVIEW_LIMITS.maxInputBytes).toBe(5 * 1024 * 1024)
  })

  it.each(['maxInputBytes', 'maxOutputChars', 'timeoutMs'] as const)(
    'rejects invalid %s limits',
    (field) => {
      for (const invalidValue of [Number.NaN, Number.POSITIVE_INFINITY, 0, -1, 1.5]) {
        const limits: PreviewLimits = { ...DEFAULT_PREVIEW_LIMITS, [field]: invalidValue }
        expect(() => assertPreviewLimits(limits)).toThrow('invalid-preview-limits')
      }
    },
  )

  it('accepts finite positive integer limits', () => {
    expect(() => assertPreviewLimits(DEFAULT_PREVIEW_LIMITS)).not.toThrow()
  })

  it('returns only the selected text range', () => {
    expect(sliceTextSelection('alpha beta gamma', { start: 6, end: 10 })).toBe('beta')
    expect(sliceTextSelection('a😀b', { start: 1, end: 3 })).toBe('😀')
  })

  it.each([
    { start: 0.5, end: 2 },
    { start: 0, end: 1.5 },
    { start: -1, end: 1 },
    { start: 1, end: 1 },
    { start: 2, end: 1 },
    { start: 0, end: 4 },
  ])('rejects an invalid text selection range %#', (range) => {
    expect(() => sliceTextSelection('abc', range)).toThrow('selection-out-of-range')
  })
})
