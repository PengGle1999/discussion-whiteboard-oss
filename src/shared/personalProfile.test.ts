import { afterEach, expect, it, vi } from 'vitest'
import { PersonalProfileWriter } from './personalProfile'

afterEach(() => vi.unstubAllGlobals())
const key = 'discussion-whiteboard.mouse.v1'
it('serializes personal settings separately from boards and retries a lost response with the same receipt', async () => {
  const requests: any[] = []; let fail = true
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe('/api/local-whiteboards/profile')
    const body = JSON.parse(init.body as string); requests.push(body)
    if (fail) { fail = false; throw new Error('offline') }
    return { ok: true, headers: { get: () => 'application/json' }, json: async () => ({ revision: body.expectedRevision + 1, preferences: body.preferences }) }
  }))
  const status = vi.fn(), writer = new PersonalProfileWriter({ revision: 1, preferences: {} }, status)
  await writer.save({ [key]: 'zoom' })
  expect(status).toHaveBeenLastCalledWith(expect.stringContaining('尚未儲存'))
  await writer.save({ [key]: 'pan' })
  expect(requests).toHaveLength(1)
  await writer.retry()
  expect(requests[1]).toEqual(requests[0])
  expect(requests[2].expectedRevision).toBe(2)
  expect(requests[2].preferences[key]).toBe('pan')
  expect(status).toHaveBeenLastCalledWith('設定檔已儲存')
})
