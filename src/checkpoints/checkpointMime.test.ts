import { describe, expect, it } from 'vitest'
import { isCheckpointTransportMime, toCheckpointTransportMime } from './checkpointMime'

describe('checkpoint MIME transport contract', () => {
  it('maps only an empty logical MIME to the binary transport fallback', () => {
    expect(toCheckpointTransportMime('')).toBe('application/octet-stream')
    expect(toCheckpointTransportMime('image/png')).toBe('image/png')
  })

  it('accepts only the transport MIME derived from the exact logical MIME', () => {
    expect(isCheckpointTransportMime('', 'application/octet-stream')).toBe(true)
    expect(isCheckpointTransportMime('', '')).toBe(false)
    expect(isCheckpointTransportMime('', 'text/plain')).toBe(false)
    expect(isCheckpointTransportMime('image/png', 'image/png')).toBe(true)
    expect(isCheckpointTransportMime('image/png', 'application/octet-stream')).toBe(false)
  })
})
