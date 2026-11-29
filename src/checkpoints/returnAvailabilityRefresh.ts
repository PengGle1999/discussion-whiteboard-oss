import type { ReturnAvailability } from './restoreCoordinator'

export const RETURN_AVAILABILITY_RETRY_DELAYS_MS = [250, 750] as const

const unavailable = (): ReturnAvailability => ({
  available: false,
  error: 'safety-return-unavailable',
})

export async function refreshReturnAvailability({
  check,
  wait,
  isActive,
}: {
  readonly check: () => Promise<ReturnAvailability>
  readonly wait: (milliseconds: number) => Promise<void>
  readonly isActive: () => boolean
}): Promise<ReturnAvailability> {
  let last = unavailable()
  for (let attempt = 0; attempt <= RETURN_AVAILABILITY_RETRY_DELAYS_MS.length; attempt += 1) {
    if (!isActive()) return unavailable()
    try {
      last = await check()
    } catch {
      last = unavailable()
    }
    if (last.available || attempt === RETURN_AVAILABILITY_RETRY_DELAYS_MS.length) return last
    await wait(RETURN_AVAILABILITY_RETRY_DELAYS_MS[attempt]!)
  }
  return last
}
