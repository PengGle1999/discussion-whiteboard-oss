import { describe, expect, it } from 'vitest'
import { BoardStore } from '../board/boardStore'
import { BoardBridge } from './boardBridge'

describe('BoardBridge', () => {
  it('reads focus and writes a key-point card without exposing the full board', () => {
    const store = new BoardStore(() => new Date('2026-08-10T02:10:00+08:00'))
    store.setFocus(['pdf-page-2', 'ink-circle-4'])
    const bridge = new BoardBridge(store)

    expect(bridge.getCurrentFocus()).toEqual(['pdf-page-2', 'ink-circle-4'])

    const card = bridge.createKeyPointCard({
      kind: 'question',
      text: '第二頁的假設是否需要修改？',
    })

    expect(card.sourceIds).toEqual(['pdf-page-2', 'ink-circle-4'])
    expect(store.getBoard().elements).toHaveLength(1)
  })
})
