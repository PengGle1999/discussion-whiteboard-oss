import { describe, expect, it, vi } from 'vitest'
import type { ReturnAvailability } from './restoreCoordinator'
import {
  refreshReturnAvailability,
  RETURN_AVAILABILITY_RETRY_DELAYS_MS,
} from './returnAvailabilityRefresh'

const available: ReturnAvailability = { available: true, error: null }
const unavailable: ReturnAvailability = { available: false, error: 'safety-return-unavailable' }

describe('refreshReturnAvailability', () => {
  it('returns immediately when the first availability check succeeds', async () => {
    const check = vi.fn(async () => available)
    const wait = vi.fn(async () => undefined)

    await expect(refreshReturnAvailability({ check, wait, isActive: () => true })).resolves.toEqual(available)
    expect(check).toHaveBeenCalledOnce()
    expect(wait).not.toHaveBeenCalled()
  })

  it('waits 250ms and returns when the second check succeeds', async () => {
    const check = vi.fn()
      .mockResolvedValueOnce(unavailable)
      .mockResolvedValueOnce(available)
    const wait = vi.fn(async () => undefined)

    await expect(refreshReturnAvailability({ check, wait, isActive: () => true })).resolves.toEqual(available)
    expect(wait).toHaveBeenCalledOnce()
    expect(wait).toHaveBeenCalledWith(RETURN_AVAILABILITY_RETRY_DELAYS_MS[0])
  })

  it('stops after the two bounded waits when all checks are unavailable', async () => {
    const check = vi.fn(async () => unavailable)
    const wait = vi.fn((milliseconds: number) => {
      void milliseconds
      return Promise.resolve()
    })

    await expect(refreshReturnAvailability({ check, wait, isActive: () => true })).resolves.toEqual(unavailable)
    expect(check).toHaveBeenCalledTimes(3)
    expect(wait.mock.calls.map(([milliseconds]) => milliseconds)).toEqual([250, 750])
  })

  it('does not check again when the lifecycle becomes inactive after waiting', async () => {
    const check = vi.fn(async () => unavailable)
    let active = true
    const wait = vi.fn(async () => {
      active = false
    })

    await expect(refreshReturnAvailability({ check, wait, isActive: () => active })).resolves.toEqual(unavailable)
    expect(wait).toHaveBeenCalledOnce()
    expect(check).toHaveBeenCalledOnce()
  })

  it('converts thrown checks to safe unavailable results without exposing private messages', async () => {
    const check = vi.fn()
      .mockRejectedValueOnce(new Error('private-sidecar-secret'))
      .mockRejectedValueOnce(new Error('private-sidecar-secret'))
      .mockRejectedValueOnce(new Error('private-sidecar-secret'))
    const wait = vi.fn(async () => undefined)

    await expect(refreshReturnAvailability({ check, wait, isActive: () => true })).resolves.toEqual(unavailable)
    expect(wait).toHaveBeenCalledTimes(2)
  })
})
