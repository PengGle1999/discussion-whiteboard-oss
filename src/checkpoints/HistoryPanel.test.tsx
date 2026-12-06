import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RestoreView } from './restoreCoordinator'
import {
  HistoryPanel,
  type HistoryPreviewView,
  type HistoryRowView,
} from './HistoryPanel'

const validRow: HistoryRowView = {
  checkpointId: '11111111-1111-4111-8111-111111111111',
  sequence: 12,
  kind: 'milestone',
  locked: true,
  writtenAt: '2026-08-31T10:20:30.000Z',
  eventAt: null,
  firstAttemptAt: null,
  recoveredAfterOffline: false,
  note: '保留目前決策 <script>alert(1)</script>',
  tags: ['決策', '<img src=x onerror=alert(1)>'],
  validity: 'valid',
}

const invalidRow: HistoryRowView = {
  ...validRow,
  checkpointId: '22222222-2222-4222-8222-222222222222',
  sequence: 13,
  writtenAt: '2026-08-31T10:21:30.000Z',
  kind: 'automatic',
  locked: false,
  note: '內容驗證失敗',
  tags: [],
  validity: 'invalid',
}

const automaticRow: HistoryRowView = {
  ...validRow,
  checkpointId: '33333333-3333-4333-8333-333333333333',
  sequence: 14,
  kind: 'automatic',
  locked: false,
  eventAt: '2026-08-31T10:19:00.000Z',
  firstAttemptAt: '2026-08-31T10:19:30.000Z',
  writtenAt: '2026-08-31T10:22:00.000Z',
  recoveredAfterOffline: true,
}

const idle: RestoreView = { state: 'idle', error: null }

function props(overrides: Partial<React.ComponentProps<typeof HistoryPanel>> = {}) {
  return {
    rows: [validRow, invalidRow],
    selected: null,
    restoreState: idle,
    returnAvailability: { available: true, error: null },
    onSelect: vi.fn(),
    onRestore: vi.fn(async () => undefined),
    onReturn: vi.fn(async () => undefined),
    ...overrides,
  }
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('HistoryPanel', () => {
  it('shows bounded checkpoint details as inert text and keeps invalid restore disabled', () => {
    render(<HistoryPanel {...props()} />)

    expect(screen.getByText('#12 · 里程碑')).toBeInTheDocument()
    expect(screen.getByText('永久鎖定')).toBeInTheDocument()
    expect(screen.getByText(`寫入時間：${validRow.writtenAt}`)).toHaveAttribute('dateTime', validRow.writtenAt)
    expect(screen.getByText(validRow.note)).toBeInTheDocument()
    expect(screen.getByText('決策')).toBeInTheDocument()
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument()
    expect(document.querySelector('script')).not.toBeInTheDocument()
    expect(document.querySelector('img[src="x"]')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '還原節點 #13' })).toBeDisabled()
    expect(screen.getByText('此節點驗證失敗，只能查看錯誤資訊。')).toBeInTheDocument()
  })

  it('distinguishes automatic state, first-attempt, write, and offline-recovery times', () => {
    render(<HistoryPanel {...props({ rows: [automaticRow] })} />)

    expect(screen.getByText('#14 · 自動')).toBeInTheDocument()
    expect(screen.getByText('狀態時間：2026-08-31T10:19:00.000Z')).toHaveAttribute(
      'dateTime', automaticRow.eventAt,
    )
    expect(screen.getByText('首次嘗試：2026-08-31T10:19:30.000Z')).toHaveAttribute(
      'dateTime', automaticRow.firstAttemptAt,
    )
    expect(screen.getByText('寫入時間：2026-08-31T10:22:00.000Z')).toHaveAttribute(
      'dateTime', automaticRow.writtenAt,
    )
    expect(screen.getByText('離線後補存')).toBeInTheDocument()
  })

  it('dispatches selection synchronously without owning preview sequencing or starting restore', () => {
    const onSelect = vi.fn()
    const onRestore = vi.fn()
    render(<HistoryPanel {...props({ onSelect, onRestore })} />)

    fireEvent.click(screen.getByRole('button', { name: '查看節點 #13' }))

    expect(onSelect).toHaveBeenCalledWith(invalidRow.checkpointId)
    expect(onRestore).not.toHaveBeenCalled()
  })

  it('renders image and empty previews with safe alternatives', () => {
    const image: HistoryPreviewView = {
      row: validRow,
      preview: { kind: 'image', objectUrl: 'blob:preview', dispose: vi.fn() },
      error: null,
    }
    const view = render(<HistoryPanel {...props({ selected: image })} />)
    expect(screen.getByRole('img', { name: '節點 #12 畫布預覽' })).toHaveAttribute('src', 'blob:preview')

    view.rerender(<HistoryPanel {...props({ selected: {
      row: validRow,
      preview: { kind: 'empty', summary: '空白畫布；重點卡 0 張', dispose: vi.fn() },
      error: null,
    } })} />)
    expect(screen.getByText('空白畫布；重點卡 0 張')).toBeInTheDocument()
  })

  it('confirms restore, supports Escape/cancel, manages focus, and prevents double submit', async () => {
    let finish!: () => void
    const onRestore = vi.fn(() => new Promise<void>((resolve) => { finish = resolve }))
    render(<HistoryPanel {...props({ onRestore })} />)
    const trigger = screen.getByRole('button', { name: '還原節點 #12' })

    fireEvent.click(trigger)
    const confirm = screen.getByRole('button', { name: '確認還原節點 #12' })
    await waitFor(() => expect(confirm).toHaveFocus())
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Tab' })
    expect(screen.getByRole('button', { name: '取消' })).toHaveFocus()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Tab', shiftKey: true })
    expect(confirm).toHaveFocus()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()

    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('button', { name: '確認還原節點 #12' }))
    expect(screen.getByRole('button', { name: '正在送出還原要求' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '正在送出還原要求' }))
    expect(onRestore).toHaveBeenCalledTimes(1)
    finish()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(trigger).toHaveFocus()
  })

  it.each([
    ['validating', '正在驗證節點'],
    ['creating-safety', '正在建立 Safety 節點'],
    ['staging', '正在準備新的工作區世代'],
    ['activating', '正在切換工作區世代'],
    ['reloading', '即將重新載入白板'],
  ] as const)('announces %s restore progress without adding an output status', (state, label) => {
    render(<HistoryPanel {...props({ restoreState: { state, error: null } })} />)
    expect(screen.getByText(label)).toHaveAttribute('data-checkpoint-status')
    expect(document.querySelectorAll('output[role="status"]')).toHaveLength(0)
  })

  it('shows only the bounded restore failure and never leaks a path or stack', () => {
    render(<HistoryPanel {...props({
      restoreState: { state: 'failed', error: 'restore-failed' },
    })} />)
    expect(screen.getByRole('alert')).toHaveTextContent('restore-failed')
    expect(document.body.textContent).not.toContain('C:\\private')
  })

  it('confirms Safety return and reports explicit unavailable reasons', async () => {
    const onReturn = vi.fn(async () => undefined)
    const view = render(<HistoryPanel {...props({ onReturn })} />)
    fireEvent.click(screen.getByRole('button', { name: '返回 Safety 節點' }))
    fireEvent.click(screen.getByRole('button', { name: '確認返回 Safety 節點' }))
    await waitFor(() => expect(onReturn).toHaveBeenCalledOnce())

    view.rerender(<HistoryPanel {...props({
      returnAvailability: { available: false, error: 'pairing-required' },
    })} />)
    expect(screen.getByRole('button', { name: '返回 Safety 節點' })).toBeDisabled()
    expect(screen.getByText('請重新配對後再使用安全返回。')).toBeInTheDocument()

    view.rerender(<HistoryPanel {...props({
      returnAvailability: { available: false, error: 'safety-return-unavailable' },
    })} />)
    expect(screen.getByText('目前沒有有效的 Safety 返回目標。')).toBeInTheDocument()
  })

  it('normalizes rejected actions without exposing implementation errors', async () => {
    render(<HistoryPanel {...props({
      onRestore: vi.fn(async () => { throw new Error('E:\\secret token=abc stack') }),
    })} />)
    fireEvent.click(screen.getByRole('button', { name: '還原節點 #12' }))
    fireEvent.click(screen.getByRole('button', { name: '確認還原節點 #12' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('checkpoint-action-failed')
    expect(document.body.textContent).not.toContain('E:\\secret')
    expect(document.body.textContent).not.toContain('token=abc')
  })
})

it('keeps English restore confirmation separate from selection and preserves user text', async () => {
  localStorage.setItem('discussion-whiteboard.canvas-language.v1', 'en')
  const callbacks = props()
  render(<HistoryPanel {...callbacks} />)
  expect(screen.getByRole('heading', {name:'Checkpoint history'})).toBeVisible()
  expect(screen.getByText(validRow.note)).toBeVisible()
  expect(screen.getByRole('button', {name:'Restore checkpoint #13'})).toBeDisabled()
  fireEvent.click(screen.getByRole('button', {name:'Restore checkpoint #12'}))
  expect(callbacks.onRestore).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', {name:'Cancel'}))
  expect(callbacks.onRestore).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', {name:'Restore checkpoint #12'}))
  fireEvent.click(screen.getByRole('button', {name:'Confirm restore checkpoint #12'}))
  await waitFor(() => expect(callbacks.onRestore).toHaveBeenCalledExactlyOnceWith(validRow.checkpointId))
})
