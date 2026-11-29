import { describe, expect, it } from 'vitest'
import config from './vite.config'

describe('Vite checkpoint runtime isolation', () => {
  it('does not watch any project .runtime tree', () => {
    expect((config as { server?: { watch?: { ignored?: unknown } } }).server?.watch?.ignored)
      .toEqual(expect.arrayContaining(['**/.runtime/**']))
  })
})
