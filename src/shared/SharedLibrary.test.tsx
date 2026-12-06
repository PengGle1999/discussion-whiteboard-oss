import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SharedLibrary } from './SharedLibrary'
import { SharedFileMenu } from './SharedFileMenu'
import { preferenceStorage } from './preferenceStorage'
import { readToolbarLayout } from '../editor/toolbarGroups'
afterEach(() => { cleanup(); vi.unstubAllGlobals(); history.replaceState({}, '', '/') })
it('shows separate dates and persists list sorting and pin actions',async()=>{
  let pinned=false
  const fetcher=vi.fn(async (url:string,options:any)=>{
    const body=options.body?JSON.parse(options.body):null
    if(url.endsWith('/pin'))pinned=body.pinned
    return {ok:true,headers:{get:()=> 'application/json'},json:async()=>url.endsWith('/library')?{sortKey:body.sortKey,direction:body.direction,revision:2}:{boards:[{id:'a',name:'清單範例',createdAt:'2026-01-01',savedAt:null,pinned,pinRevision:pinned?1:0}],library:{sortKey:'savedAt',direction:'desc',revision:1}}}
  })
  vi.stubGlobal('fetch',fetcher)
  render(<SharedLibrary>{()=>null}</SharedLibrary>)
  expect(await screen.findByText('最後儲存：尚無紀錄')).toBeVisible()
  fireEvent.change(screen.getByLabelText('排序欄位'),{target:{value:'name'}})
  await waitFor(()=>expect(screen.getByLabelText('排序欄位')).toHaveValue('name'))
  fireEvent.click(screen.getByRole('button',{name:'釘選 清單範例'}))
  expect(await screen.findByRole('button',{name:'取消釘選 清單範例'})).toHaveAttribute('aria-pressed','true')
})
it('loads the same personal groups on either board instead of board-specific settings', async () => {
  const group = JSON.stringify({ tools: ['selection', 'custom-demo'], groups: [{ id: 'custom-demo', items: ['arrow', 'text'] }] })
  const key = 'discussion-whiteboard.toolbar-layout.v1'
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, headers: { get: () => 'application/json' }, json: async () =>
    url.endsWith('/settings/open') ? { profile: { id: 'preset', revision: 3, preferences: { [key]: group } } }
      : url.endsWith('local-whiteboards') ? { boards: [] }
        : { id: url.split('/').pop(), name: 'test', revision: 1, preferences: { [key]: 'old-board-specific' }, createdAt: '' } })))
  for (const id of ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']) {
    history.replaceState({}, '', `/?board=${id}`)
    const view = render(<SharedLibrary>{() => <output>{JSON.stringify(readToolbarLayout(preferenceStorage))}</output>}</SharedLibrary>)
    expect(await screen.findByText(group)).toBeVisible()
    view.unmount()
  }
})
it('keeps profile management in settings without requiring a board source', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, headers: { get: () => 'application/json' }, json: async () => ({ boards: [] }) })))
  render(<SharedLibrary>{() => <div>editor</div>}</SharedLibrary>)
  expect(await screen.findByText('設定檔')).toBeVisible()
  expect(screen.queryByText('採用為共用設定')).not.toBeInTheDocument()
})
it('opens an existing board with its original settings before a shared source is chosen', async () => {
  history.replaceState({}, '', '/?board=11111111-1111-4111-8111-111111111111')
  const key = 'discussion-whiteboard.mouse.v1'
  const fetcher = vi.fn(async (url: string) => ({ ok: true, headers: { get: () => 'application/json' }, json: async () =>
    url.endsWith('/settings/open') ? { profile: { id: 'own', revision: 1, preferences: { [key]: 'zoom' } } } : url.endsWith('local-whiteboards') ? { boards: [] }
      : { id: '11111111-1111-4111-8111-111111111111', name: 'original', revision: 1, preferences: { [key]: 'zoom' }, createdAt: '' } }))
  vi.stubGlobal('fetch', fetcher)
  render(<SharedLibrary>{() => <output>原白板已開啟：{preferenceStorage.getItem(key)}</output>}</SharedLibrary>)
  expect(await screen.findByText('原白板已開啟：zoom')).toBeVisible()
  expect(fetcher.mock.calls.some(([url]) => url.endsWith('/adopt'))).toBe(false)
})
it('warns before leaving a conflicted shared board without claiming it was saved', async () => {
  history.replaceState({}, '', '/?board=11111111-1111-4111-8111-111111111111')
  vi.stubGlobal('fetch', vi.fn(async (url: string, options: RequestInit) => {
    const write = options.method === 'POST' && !url.endsWith('/settings/open')
    const result = write ? { error: 'shared-revision-conflict' } : url.endsWith('/settings/open') ? { profile: { id: 'own', revision: 1, preferences: {} } } : url.endsWith('local-whiteboards') ? { boards: [] } : { id: '11111111-1111-4111-8111-111111111111', name: 'test', revision: 1, preferences: {}, createdAt: '' }
    return { ok: !write, headers: { get: () => 'application/json' }, json: async () => result }
  }))
  render(<SharedLibrary>{client => <><SharedFileMenu/><button onClick={() => { void client.savePreferences({}).catch(() => undefined) }}>改設定</button></>}</SharedLibrary>)
  fireEvent.click(await screen.findByText('改設定'))
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('尚未儲存'))
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(true)
  expect(screen.getByText('另存新檔')).toBeEnabled()
})
it('requires both deletion steps and the exact count before a batch can be trashed', async () => {
  const board = { id: '11111111-1111-4111-8111-111111111111', name: '測試資料', revision: 1, createdAt: '' }
  const fetcher = vi.fn(async (url: string) => ({ ok: true, headers: { get: () => 'application/json' }, json: async () => url.endsWith('/prepare') ? { token: 'challenge', boards: [board] } : { boards: [board] } }))
  vi.stubGlobal('fetch', fetcher)
  render(<SharedLibrary>{() => null}</SharedLibrary>)
  fireEvent.click(await screen.findByLabelText('選取 測試資料'))
  fireEvent.click(screen.getByText('刪除選取的白板（1）'))
  expect(screen.getByRole('dialog', { name: '第一次確認：刪除白板' })).toBeVisible()
  expect(fetcher.mock.calls.some(([url]) => url.endsWith('/confirm'))).toBe(false)
  fireEvent.click(screen.getByText('核對完成，下一步'))
  expect(await screen.findByRole('dialog', { name: '第二次確認：移入垃圾桶' })).toBeVisible()
  expect(screen.getByText('確認移入垃圾桶')).toBeDisabled()
  fireEvent.change(screen.getByLabelText('確認刪除數量'), { target: { value: '2' } })
  expect(screen.getByText('確認移入垃圾桶')).toBeDisabled()
  fireEvent.change(screen.getByLabelText('確認刪除數量'), { target: { value: '1' } })
  fireEvent.click(screen.getByText('取消刪除'))
  expect(fetcher.mock.calls.some(([url]) => url.endsWith('/confirm'))).toBe(false)
})
it('offers the four leave choices without saving or discarding on cancel', async () => {
  history.replaceState({}, '', '/?board=11111111-1111-4111-8111-111111111111')
  const fetcher = vi.fn(async (url: string) => ({ ok: true, headers: { get: () => 'application/json' }, json: async () => url.endsWith('/settings/open') ? { profile: { id: 'own', revision: 1, preferences: {} } } : url.endsWith('local-whiteboards') ? { boards: [] } : { id: '11111111-1111-4111-8111-111111111111', name: '原稿', revision: 1, preferences: {}, createdAt: '', saved: true, dirty: false } }))
  vi.stubGlobal('fetch', fetcher)
  render(<SharedLibrary>{() => <><SharedFileMenu/><div>畫布</div></>}</SharedLibrary>)
  fireEvent.click(await screen.findByText('離開白板'))
  const dialog = screen.getByRole('dialog', {name:'離開前儲存白板'})
  expect(dialog.textContent).not.toContain('並離開')
  for (const text of ['儲存', '另存新檔', '不儲存', '取消']) expect(dialog.textContent).toContain(text)
  expect(document.querySelector('.shared-board-bar')).toBeNull()
  expect(screen.getByText('畫布').parentElement).toHaveAttribute('inert')
  fireEvent.click(screen.getByText('取消'))
  expect(screen.getByText('畫布').parentElement).not.toHaveAttribute('inert')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(fetcher.mock.calls.some(([url]) => /\/(save|discard|save-as)$/.test(url))).toBe(false)
})

it('uses English library and profile controls without translating board names', async () => {
  localStorage.setItem('discussion-whiteboard.canvas-language.v1', 'en')
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ok:true,headers:{get:()=> 'application/json'},json:async()=>url.endsWith('/settings') ? {shared:false,selectedProfileId:null,revision:1,profiles:[]} : {boards:[{id:'example',name:'我的白板',createdAt:'2026-01-01',savedAt:null}]} })))
  try {
    render(<SharedLibrary>{()=>null}</SharedLibrary>)
    expect(await screen.findByRole('heading',{name:'My whiteboards'})).toBeVisible()
    expect(screen.getByRole('button',{name:'我的白板'})).toBeVisible()
    fireEvent.click(screen.getByRole('button',{name:'Profiles'}))
    expect(await screen.findByRole('heading',{name:'Preference profiles'})).toBeVisible()
    expect(screen.getByRole('button',{name:'Close'})).toBeVisible()
    fireEvent.click(screen.getByRole('button',{name:'Close'}))
    fireEvent.click(screen.getByRole('checkbox',{name:'Select 我的白板'}))
    fireEvent.click(screen.getByRole('button',{name:'Delete selected boards (1)'}))
    expect(screen.getByText(/Profiles will not be deleted/)).toBeVisible()
    fireEvent.click(screen.getByRole('button',{name:'Cancel deletion'}))
  } finally { localStorage.removeItem('discussion-whiteboard.canvas-language.v1') }
})
