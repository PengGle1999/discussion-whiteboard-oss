import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ProfileSettings } from './ProfileSettings'
import { sharedRequest } from './sharedClient'

vi.mock('./sharedClient', () => ({ sharedRequest: vi.fn() }))
const a = { id: 'a', name: '工作', revision: 1, preferences: { theme: 'dark' } }
const b = { id: 'b', name: '繪圖', revision: 2, preferences: {} }
const settings = { shared: true, selectedProfileId: 'a', revision: 4, profiles: [a, b] }
beforeEach(() => { vi.mocked(sharedRequest).mockImplementation(async (path, body) => {
  if (path.endsWith('/settings/open')) return { settings, profile: a }
  if (path === '/settings/profiles') return { ...a, ...(body as object) }
  return settings
}) })
afterEach(() => { cleanup(); vi.resetAllMocks() })

it('stages selection and applies a named shared profile only on confirmation', async () => {
  const applied = vi.fn()
  render(<ProfileSettings onClose={vi.fn()} onApplied={applied} />)
  fireEvent.change(await screen.findByLabelText('使用的設定組'), { target: { value: 'b' } })
  expect(sharedRequest).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: '套用設定' }))
  await waitFor(() => expect(applied).toHaveBeenCalledOnce())
  expect(sharedRequest).toHaveBeenCalledWith('/settings', { expectedRevision: 4, shared: true, selectedProfileId: 'b' })
})

it('turns sharing off retaining current profile without rebinding it', async () => {
  render(<ProfileSettings boardId="board" onClose={vi.fn()} onApplied={vi.fn()} />)
  fireEvent.click(await screen.findByLabelText('所有白板共用設定'))
  fireEvent.click(screen.getByRole('button', { name: '套用設定' }))
  await waitFor(() => expect(sharedRequest).toHaveBeenCalledWith('/settings', { expectedRevision: 4, shared: false, selectedProfileId: 'a', boardId: 'board' }))
  expect(vi.mocked(sharedRequest).mock.calls.some(([path]) => path.endsWith('/bind'))).toBe(false)
})

it('explicitly binds another existing profile when sharing is off', async () => {
  const applied = vi.fn()
  render(<ProfileSettings boardId="board" onClose={vi.fn()} onApplied={applied} />)
  fireEvent.click(await screen.findByLabelText('所有白板共用設定'))
  fireEvent.change(screen.getByLabelText('使用的設定組'), { target: { value: 'b' } })
  fireEvent.click(screen.getByRole('button', { name: '套用設定' }))
  await waitFor(() => expect(applied).toHaveBeenCalledOnce())
  expect(sharedRequest).toHaveBeenCalledWith('/board/settings/bind', { profileId: 'b' })
})

it('creates a named copy without applying it or adopting any board source', async () => {
  const applied = vi.fn()
  render(<ProfileSettings onClose={vi.fn()} onApplied={applied} />)
  await screen.findByLabelText('使用的設定組')
  fireEvent.change(screen.getByLabelText('新設定組名稱'), { target: { value: '  草圖  ' } })
  fireEvent.click(screen.getByRole('button', { name: '建立設定組' }))
  await screen.findByRole('option', { name: '草圖' })
  expect(sharedRequest).toHaveBeenCalledWith('/settings/profiles', expect.objectContaining({ name: '草圖', preferences: a.preferences }))
  expect(applied).not.toHaveBeenCalled()
})

it('keeps the dialog open and reports failure without claiming applied', async () => {
  const applied = vi.fn()
  render(<ProfileSettings onClose={vi.fn()} onApplied={applied} />)
  await screen.findByLabelText('使用的設定組')
  vi.mocked(sharedRequest).mockRejectedValueOnce(new Error('settings-revision-conflict'))
  fireEvent.click(screen.getByRole('button', { name: '套用設定' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('重新載入')
  expect(applied).not.toHaveBeenCalled()
})

it('creates an empty named profile when none exists and prevents blank names', async () => {
  vi.mocked(sharedRequest).mockResolvedValueOnce({ shared: false, selectedProfileId: null, revision: 0, profiles: [] })
  render(<ProfileSettings onClose={vi.fn()} onApplied={vi.fn()} />)
  await screen.findByLabelText('新設定組名稱')
  expect(screen.getByRole('button', { name: '建立設定組' })).toBeDisabled()
  fireEvent.change(screen.getByLabelText('新設定組名稱'), { target: { value: '新偏好' } })
  fireEvent.click(screen.getByRole('button', { name: '建立設定組' }))
  await screen.findByRole('option', { name: '新偏好' })
  expect(sharedRequest).toHaveBeenCalledWith('/settings/profiles', expect.objectContaining({ name: '新偏好', preferences: {} }))
})

it('allows retrying a failed read without enabling an uninitialized apply', async () => {
  vi.mocked(sharedRequest).mockRejectedValueOnce(new Error('offline'))
  render(<ProfileSettings onClose={vi.fn()} onApplied={vi.fn()} />)
  expect(await screen.findByRole('alert')).toHaveTextContent('無法讀取設定')
  expect(screen.queryByRole('button', { name: '套用設定' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
  expect(await screen.findByLabelText('使用的設定組')).toHaveValue('a')
})
