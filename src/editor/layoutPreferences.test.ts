import { describe, expect, it } from 'vitest'
import { clampPanel, readLayout } from './layoutPreferences'

describe('layout preferences', () => {
  it('pins the toolbar by default and migrates older saved preferences', () => {
    expect(readLayout({ getItem: () => null }).pinned).toBe(true)
    expect(readLayout({ getItem: () => '{"collapsed":true,"position":{"x":10,"y":20}}' })).toEqual({ collapsed: true, position: {x:10,y:20}, pinned:true })
    expect(readLayout({ getItem: () => '{"pinned":false}' }).pinned).toBe(false)
    expect(readLayout({ getItem: () => '{"pinned":"false"}' }).pinned).toBe(true)
  })
  it('keeps a floating panel inside a resized viewport', () => {
    expect(clampPanel({ x: 900, y: 700 }, { width: 320, height: 240 }, { width: 280, height: 150 })).toEqual({ x: 32, y: 82 })
    expect(clampPanel({ x: -50, y: -2 }, { width: 320, height: 240 }, { width: 600, height: 400 })).toEqual({ x: 8, y: 8 })
  })
  it('recovers safely from corrupt or unavailable preferences', () => {
    expect(readLayout({ getItem: () => '{' })).toEqual({ collapsed: false, position: null, pinned: true })
    expect(readLayout({ getItem: () => { throw Error('denied') } })).toEqual({ collapsed: false, position: null, pinned: true })
    expect(readLayout({ getItem: () => '{"collapsed":true,"position":{"x":"bad","y":2}}' })).toEqual({ collapsed: true, position: null, pinned: true })
  })
})
