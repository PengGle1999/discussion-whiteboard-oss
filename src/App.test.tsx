import { act, cleanup, fireEvent, render, screen, waitFor, type RenderResult } from '@testing-library/react'
import { StrictMode, type ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryAttachmentRepository } from './attachments/attachmentRepository'
import { saveBoard } from './board/boardPersistence'
import type { BoardState } from './board/boardStore'
import { AutosaveController } from './board/autosaveController'
import { MemoryWorkspaceRepository } from './board/workspaceRepository'
import { SharedFileMenuContext } from './shared/SharedFileMenu'

const excalidrawHarness = vi.hoisted(() => ({
  children: null as unknown,
  history: null as unknown,
  onChange: null as null | ((elements: unknown[], appState: any, files: unknown) => void),
  scrollToContent: vi.fn(),
  addFiles: vi.fn(),
  updateScene: vi.fn(),
}))

vi.mock('@excalidraw/excalidraw', async () => {
  const React = await vi.importActual<typeof import('react')>('react')
  return {
  MainMenu: Object.assign(() => null, { ItemCustom: () => null, Separator: () => null, Group: () => null, DefaultItems: new Proxy({}, { get: () => () => null }) }),
  Excalidraw: (props: { children?: unknown; onChange?: typeof excalidrawHarness.onChange; excalidrawAPI?: (api: unknown) => void }) => {
    excalidrawHarness.children = props.children
    excalidrawHarness.onChange = props.onChange ?? null
    React.useEffect(() => {
      props.excalidrawAPI?.({ history: excalidrawHarness.history, scrollToContent: excalidrawHarness.scrollToContent, addFiles:excalidrawHarness.addFiles, updateScene:excalidrawHarness.updateScene, getSceneElements:()=>[], getSceneElementsIncludingDeleted:()=>[], getAppState:()=>({selectedElementIds:{},width:1000,height:800,zoom:{value:1},scrollX:0,scrollY:0}) })
    }, [props.excalidrawAPI])
    return <div data-testid="canvas" />
  },
  convertToExcalidrawElements: (elements:unknown[]) => elements,
  CaptureUpdateAction:{IMMEDIATELY:"IMMEDIATELY"},
  getCommonBounds: () => [0, 0, 0, 0],
  }
})

import WorkspaceApp, { type AppProps, type AppStorage } from './App'
vi.mock('./preview/pdfRuntime',()=>({openPdf:async()=>({pages:2,close:()=>{},render:async(page:number)=>({blob:new Blob(['png'],{type:'image/png'}),page,width:100,height:200})})}))
vi.mock('./preview/officeRuntime',()=>({openOffice:async()=>({pages:2,close:()=>{},render:async(page:number)=>({blob:new Blob(['png'],{type:'image/png'}),page,width:100,height:200})})}))
import { createMeetingBrowserClient, type MeetingBrowserClient } from './meeting/meetingClient'
import type { MeetingConnectionAdapter, MeetingConnectionState, MeetingReadHostEndpoint } from './meeting/meetingReadHost'

function App(props: AppProps = {}) {
  let storage: AppStorage
  try {
    storage = props.storage ?? window.localStorage
  } catch {
    return <WorkspaceApp {...props} />
  }
  return <WorkspaceApp
    {...props}
    storage={storage}
    workspaceRepository={props.workspaceRepository ?? new MemoryWorkspaceRepository()}
    persistBoard={props.workspaceRepository
      ? props.persistBoard
      : props.persistBoard ?? ((board) => saveBoard(storage, board))}
  />
}

function showPanel(name: string) {
  fireEvent.click(screen.getByRole('button', { name }))
}

function sourceInput() {
  showPanel('來源')
  return screen.getByLabelText('拖放任意檔案，或選擇檔案')
}

function createNote(name: string) {
  showPanel('重點')
  showPanel('新增重點卡')
  showPanel(name)
}

async function renderApp(ui: ReactElement): Promise<RenderResult> {
  const view = render(ui)
  await screen.findByTestId('canvas')
  return view
}

it('keeps the tunneled main menu stable across editor status renders', async () => {
  await renderApp(<SharedFileMenuContext.Provider value={<span>檔案</span>}><App attachmentRepository={new MemoryAttachmentRepository()}/></SharedFileMenuContext.Provider>)
  const menu = excalidrawHarness.children
  act(() => { excalidrawHarness.onChange?.([], {selectedElementIds:{},scrollX:0,scrollY:0,zoom:{value:1},viewBackgroundColor:'#ffffff',gridSize:null,gridStep:5,gridModeEnabled:false,zenModeEnabled:false,viewModeEnabled:false,theme:'light'}, {}) })
  expect(excalidrawHarness.children).toBe(menu)
})

it('coalesces drag snapshots and captures the final position on release', async () => {
  const material = vi.spyOn(AutosaveController.prototype,'markMaterialChange').mockImplementation(()=>{})
  const deferred = vi.spyOn(AutosaveController.prototype,'markViewportChange').mockImplementation(()=>{})
  await renderApp(<App attachmentRepository={new MemoryAttachmentRepository()}/>)
  const elements = [{id:'a',version:1,versionNonce:1}]
  const state = {selectedElementIds:{a:true},scrollX:0,scrollY:0,zoom:{value:1}}
  act(() => { for(let i=0;i<30;i++){elements[0].version++;excalidrawHarness.onChange?.(elements,{...state,selectedElementsAreBeingDragged:true},{})} })
  expect(material).not.toHaveBeenCalled()
  expect(deferred).toHaveBeenCalledTimes(30)
  act(() => {excalidrawHarness.onChange?.(elements,{...state,selectedElementsAreBeingDragged:false},{})})
  expect(material).toHaveBeenCalledOnce()
})

it('routes viewport motion away from per-frame snapshot encoding without delaying content edits',async()=>{
 const material=vi.spyOn(AutosaveController.prototype,'markMaterialChange').mockImplementation(()=>{})
 const viewport=vi.spyOn(AutosaveController.prototype,'markViewportChange').mockImplementation(()=>{})
 await renderApp(<App attachmentRepository={new MemoryAttachmentRepository()}/>)
 const elements=[{id:'a',version:1,versionNonce:1}],files={}
 const state={selectedElementIds:{},viewBackgroundColor:'#fff',gridSize:null,gridStep:5,gridModeEnabled:false,zenModeEnabled:false,viewModeEnabled:false,scrollX:0,scrollY:0,zoom:{value:1},theme:'light'}
 act(()=>{excalidrawHarness.onChange?.(elements,state,files)})
 const initial=material.mock.calls.length
 act(()=>{for(let i=1;i<=20;i++)excalidrawHarness.onChange?.(elements,{...state,scrollX:i},files)})
 expect(material).toHaveBeenCalledTimes(initial);expect(viewport).toHaveBeenCalledTimes(20)
 elements[0].version++
 act(()=>{excalidrawHarness.onChange?.(elements,{...state,scrollX:20},files)})
 expect(material).toHaveBeenCalledTimes(initial+1)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  window.localStorage.removeItem('discussion-whiteboard.layout.v1')
  vi.unstubAllGlobals()
  window.history.replaceState({}, '', '/')
  excalidrawHarness.history = null
  excalidrawHarness.onChange = null
  excalidrawHarness.scrollToContent.mockReset()
  excalidrawHarness.addFiles.mockReset()
  excalidrawHarness.updateScene.mockReset()
})

it('switches collaboration sections without losing local notes or granting access', async () => {
  await renderApp(<App storage={{ getItem: () => null, setItem: () => {} }} workspaceRepository={new MemoryWorkspaceRepository()} attachmentRepository={new MemoryAttachmentRepository()} />)
  const press = (name: string) => fireEvent.click(screen.getByRole('button', {name}))
  press('重點')
  press('新增重點卡')
  press('新增待確認問題')
  const card = await screen.findByText('待確認問題：請在 Codex 討論後替換這張重點卡。')
  press('來源')
  expect(card).not.toBeVisible()
  expect(screen.getByLabelText('拖放任意檔案，或選擇檔案')).toBeVisible()
  press('歷史')
  expect(screen.getByLabelText('拖放任意檔案，或選擇檔案')).not.toBeVisible()
  press('AI 協作')
  expect(screen.getByRole('button', { name: '請 AI 查看' })).toBeDisabled()
  press('重點')
  expect(card).toBeVisible()
})

it('keeps typed notes across panel changes and filters without hiding the other categories permanently', async () => {
  await renderApp(<App workspaceRepository={new MemoryWorkspaceRepository()} attachmentRepository={new MemoryAttachmentRepository()} />)
  showPanel('新增重點卡')
  fireEvent.change(screen.getByLabelText('重點內容'), { target: { value: '測試計畫' } })
  showPanel('歷史')
  showPanel('重點')
  expect(screen.getByLabelText('重點內容')).toHaveValue('測試計畫')
  showPanel('新增下一步')
  expect(await screen.findByText('測試計畫')).toBeVisible()
  showPanel('待確認')
  expect(screen.queryByText('測試計畫')).not.toBeInTheDocument()
  showPanel('全部')
  expect(screen.getByText('測試計畫')).toBeVisible()
})

it('edits a note without adding a second card and preserves it on reopening', async () => {
  const workspaceRepository = new MemoryWorkspaceRepository()
  const props = {workspaceRepository, attachmentRepository: new MemoryAttachmentRepository()}
  const view = await renderApp(<App {...props}/>)
  createNote('新增下一步')
  fireEvent.click(await screen.findByRole('button', {name:'編輯重點'}))
  fireEvent.change(screen.getByRole('textbox', {name:'編輯重點'}), {target:{value:'第二輪核對'}})
  showPanel('儲存')
  expect(await screen.findByText('第二輪核對',{selector:'article p'})).toBeVisible()
  expect((await workspaceRepository.readLatest())?.body.boardState.elements).toHaveLength(1)
  view.unmount()
  await renderApp(<App {...props}/>)
  expect(await screen.findByText('第二輪核對',{selector:'article p'})).toBeVisible()
})

it('collapses collaboration without unmounting its content and remembers the choice', async () => {
  window.localStorage.removeItem('discussion-whiteboard.layout.v1')
  const view = await renderApp(<App attachmentRepository={new MemoryAttachmentRepository()} />)
  const panel = screen.getByRole('complementary', { name: 'AI 重點摘要' })
  fireEvent.click(screen.getByRole('button', { name: '收合協作' }))
  expect(screen.getByRole('button', { name: '展開協作' })).toHaveAttribute('aria-expanded', 'false')
  expect(panel.querySelector('#collaboration-content')).toHaveAttribute('hidden')
  expect(panel.querySelector('#collaboration-content')).toHaveTextContent('目前重點')
  view.unmount()
  await renderApp(<App attachmentRepository={new MemoryAttachmentRepository()} />)
  expect(screen.getByRole('button', { name: '展開協作' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '展開協作' }))
  expect(screen.getByRole('heading', { name: '目前重點' })).toBeVisible()
  window.localStorage.removeItem('discussion-whiteboard.layout.v1')
})

describe('App', () => {
  it('sends write-permission events from the two local consent buttons without another chat reply', async () => {
    excalidrawHarness.history = {
      prepare: () => null, cancel: () => true, commit: () => undefined,
      onCommitted: () => () => undefined, onRequest: () => () => undefined,
      getCursor: () => ({ sessionId: 'test', revision: 0, latestSequence: 0, oldestReachableEntrySequence: null, reachableCoverage: 'complete' }),
    }
    vi.stubGlobal('navigator', { locks: { request: async (_name: string, _options: unknown, run: (lock: object) => unknown) => run({}) } })
    const notifyWriteConsent = vi.fn(async () => undefined)
    let exposed = false
    const adapter: MeetingConnectionAdapter = {
      identity: { workspaceId: 'local-workspace', meetingId: 'meeting-consent' },
      getState: () => ({ connection: 'connected', permission: 'none' }), subscribe: () => () => undefined,
      requestGrant: () => ({ actorId: 'actor-a', ttlMs: 60_000 }),
      requestPause: () => undefined, requestResume: () => undefined, requestRevoke: () => undefined,
      connectHost: () => () => undefined,
    }
    const client: MeetingBrowserClient = {
      getState: () => exposed ? { status: 'active', connection: 'connected', remoteAckPending: false }
        : { status: 'awaiting-consent', connection: 'disconnected', remoteAckPending: false },
      subscribe: () => () => undefined, requestGrant: async () => { exposed = true; return adapter },
      getAdapter: () => exposed ? adapter : null, dispose: () => undefined, notifyWriteConsent,
    }
    await renderApp(<App meetingClient={client} meetingGrantTtlMs={60_000}
      workspaceRepository={new MemoryWorkspaceRepository()} attachmentRepository={new MemoryAttachmentRepository()} />)
    fireEvent.click(screen.getByRole('button', { name: '配對並授權' }))
    await waitFor(() => expect(screen.getByText('已授權讀取')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: '允許 AI 新增文字、圖形與指定素材' }))
    fireEvent.click(screen.getByRole('button', { name: '允許 AI 修改既有內容' }))
    expect(notifyWriteConsent.mock.calls).toEqual([['addition', true], ['modification', true]])
    fireEvent.click(screen.getByRole('button', { name: '停止 AI 新增' }))
    expect(notifyWriteConsent).toHaveBeenLastCalledWith('addition', false)
  })
  it('keeps local editing and autosave available when the meeting disconnects at grant expiry', async () => {
    const workspaceRepository = new MemoryWorkspaceRepository()
    let state: ReturnType<MeetingBrowserClient['getState']> = { status: 'active', connection: 'connected', remoteAckPending: false }
    let notify: () => void = () => undefined
    const client: MeetingBrowserClient = {
      getState: () => state,
      subscribe: (listener) => { notify = listener; return () => { notify = () => undefined } },
      requestGrant: async () => null,
      resumeStoredGrant: async () => null,
      getAdapter: () => null,
      dispose: () => undefined,
    }
    await renderApp(<App meetingClient={client} meetingGrantTtlMs={10_000}
      workspaceRepository={workspaceRepository} attachmentRepository={new MemoryAttachmentRepository()} />)
    createNote('新增暫定結論')
    await waitFor(async () => {
      expect((await workspaceRepository.readLatest())?.body.boardState.elements).toHaveLength(1)
    })
    act(() => { state = { status: 'expired', connection: 'disconnected', remoteAckPending: false }; notify() })
    showPanel('AI 協作')
    expect(screen.getByText('讀取授權已到期')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '配對並授權' })).toBeDisabled()
    createNote('新增待確認問題')
    await waitFor(async () => {
      expect((await workspaceRepository.readLatest())?.body.boardState.elements).toHaveLength(2)
    })
    expect(screen.getByText('暫定結論：請在 Codex 討論後替換這張重點卡。')).toBeInTheDocument()
    expect(screen.getByText('待確認問題：請在 Codex 討論後替換這張重點卡。')).toBeInTheDocument()
  })

  it('resumes the host after a real client reattach and completes the next board request', async () => {
    const current = Date.now()
    const scheduled: Array<{ callback: () => void; delay: number; cancelled: boolean }> = []
    const profile = { profileId: 'profile-a', profileFingerprint: 'fingerprint-a', stableWorkspaceId: 'workspace-a',
      publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y', ext: true, key_ops: ['verify'] } }
    const resumeRecord = { meetingId: 'meeting-a', workspaceId: 'workspace-a', resumeTicket: 'resume-old',
      actorId: 'actor-a', grantExpiresAt: current + 60_000 }
    const resumeStore = { read: () => resumeRecord, write: vi.fn(), clear: vi.fn() }
    const intentStore = { read: () => null, readAll: () => [], write: vi.fn(), clear: vi.fn(() => false) }
    let pollCount = 0
    const results: any[] = []
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body))
      if (url.endsWith('/profile/challenge')) {
        const purpose = body.purpose as string
        const context = body.context
        return new Response(JSON.stringify({ status: 'challenge', purpose, challengeId: `challenge-${purpose}`,
          expiresAt: current + 10_000, attemptsRemaining: 5, profileFingerprint: profile.profileFingerprint,
          signingPayload: JSON.stringify(['discussion-whiteboard-profile-proof-v1', purpose, `challenge-${purpose}`,
            'broker-a', 'http://localhost:4173', 'actor-a', 'workspace-a', 'page-a', 'generation-a',
            profile.profileId, current + 10_000, context]) }), { headers: { 'Content-Type': 'application/json' } })
      }
      if (url.endsWith('/resume') || url.endsWith('/reattach')) return new Response(JSON.stringify({ status: 'active', permission: 'active',
        meetingId: 'meeting-a', workspaceId: 'workspace-a', ownerCredential: 'owner-a', hostControlCapability: 'control-a',
        resumeTicket: 'resume-new', leaseEpoch: 3, grantEpoch: 2, nextHeartbeatInMs: 5_000,
        actorId: 'actor-a', grantExpiresAt: current + 60_000 }), { headers: { 'Content-Type': 'application/json' } })
      if (url.endsWith('/channel') && body.type === 'poll') {
        pollCount += 1
        if (pollCount === 1) throw new Error('offline')
        if (pollCount === 2) return new Response(JSON.stringify({ type: 'dispatch', dispatch: {
          dispatchId: 'dispatch-after-reattach', requestId: 'request-after-reattach', toolName: 'board_overview',
          input: { meetingId: 'meeting-a' }, deadline: current + 5_000, grantEpoch: 2, leaseEpoch: 3,
        } }), { headers: { 'Content-Type': 'application/json' } })
        return new Response(JSON.stringify({ type: 'idle', retryAfterMs: 25_000 }), { headers: { 'Content-Type': 'application/json' } })
      }
      if (url.endsWith('/channel') && body.type === 'result') {
        results.push(body)
        return new Response(JSON.stringify({ type: 'result-ack', dispatchId: body.dispatchId, status: 'deliver' }),
          { headers: { 'Content-Type': 'application/json' } })
      }
      throw new Error('unexpected-request')
    })
    const client = createMeetingBrowserClient({
      bootstrap: { bridgeOrigin: 'http://127.0.0.1:43123', meetingId: 'meeting-a', workspaceId: 'workspace-a',
        pageInstanceId: 'page-a', generationId: 'generation-a' },
      fetch: fetchMock, now: () => current,
      profileProvider: { loadProfile: async () => profile, createProfileKey: async () => ({ publicKeyJwk: profile.publicKeyJwk }),
        persistProfile: async () => undefined, sign: async () => 'signature-a' },
      resumeStore, reconnectIntentStore: intentStore,
      schedule: (callback, delay) => { const timer = { callback, delay, cancelled: false }; scheduled.push(timer); return timer as any },
      cancelSchedule: (handle) => { (handle as any).cancelled = true },
    })

    await renderApp(<App meetingClient={client} meetingGrantTtlMs={10_000}
      attachmentRepository={new MemoryAttachmentRepository()} />)
    await waitFor(() => expect(client.getState()).toMatchObject({ status: 'disconnected', connection: 'disconnected' }))
    act(() => scheduled.find((timer) => !timer.cancelled && timer.delay === 1_000)!.callback())
    await waitFor(() => expect(client.getState()).toMatchObject({ status: 'active', connection: 'connected' }))
    await waitFor(() => expect(results).toHaveLength(1))
    expect(results[0]).toMatchObject({ type: 'result', dispatchId: 'dispatch-after-reattach', outcome: { kind: 'success' } })
  })

  it('keeps the replayed factory client alive in StrictMode and disposes each owned instance once', async () => {
    const clients: MeetingBrowserClient[] = []
    const disposals: Array<ReturnType<typeof vi.fn<() => void>>> = []
    const factory = vi.fn(() => {
      const dispose = vi.fn<() => void>()
      const client: MeetingBrowserClient = {
        getState: () => ({ status: 'awaiting-consent', connection: 'disconnected', remoteAckPending: false }),
        subscribe: () => () => undefined,
        requestGrant: async () => null,
        getAdapter: () => null,
        dispose,
      }
      clients.push(client); disposals.push(dispose)
      return client
    })
    const view = await renderApp(<StrictMode><App meetingClientFactory={factory} meetingGrantTtlMs={10_000}
      attachmentRepository={new MemoryAttachmentRepository()} /></StrictMode>)
    await waitFor(() => expect(factory).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(disposals.map((dispose) => dispose.mock.calls.length)).toEqual([1, 0]))
    expect(screen.getByRole('button', { name: '配對並授權' })).toBeEnabled()
    view.unmount()
    await waitFor(() => expect(disposals.map((dispose) => dispose.mock.calls.length)).toEqual([1, 1]))
  })

  it('cancels an actual factory grant POST before disposing it when the board generation changes', async () => {
    const grantNever = new Promise<Response>(() => undefined)
    const grantBodies: any[] = []; const cancelBodies: any[] = []; const clients: MeetingBrowserClient[] = []
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body))
      if (url.endsWith('/v1/meeting/control/grant')) { grantBodies.push(body); return grantNever }
      if (url.endsWith('/v1/meeting/control/cancel-grant')) {
        cancelBodies.push(body)
        return new Response(JSON.stringify({ status: 'cancelled' }), { headers: { 'Content-Type': 'application/json' } })
      }
      throw new Error('unexpected-request')
    })
    const factory = vi.fn((generationId: string) => {
      const index = clients.length + 1
      const client = createMeetingBrowserClient({
        bootstrap: { bridgeOrigin: 'http://127.0.0.1:43123', locatorId: 'locator-a', workspaceId: 'workspace-a',
          pageInstanceId: 'page-a', generationId },
        fetch: fetchMock, now: Date.now, proofProvider: () => 'synthetic-proof',
        createGrantAttempt: () => ({ grantRequestId: `request-${index}`, cancelCapability: `cancel-${index}` }),
      })
      clients.push(client); return client
    })
    const repository = new MemoryAttachmentRepository()
    const view = await renderApp(<App workspaceRepository={new MemoryWorkspaceRepository()} attachmentRepository={repository}
      meetingClientFactory={factory} meetingGrantTtlMs={10_000} />)
    fireEvent.click(await screen.findByRole('button', { name: '配對並授權' }))
    await waitFor(() => expect(grantBodies).toHaveLength(1))
    const oldGenerationId = grantBodies[0].generationId
    view.rerender(<App workspaceRepository={new MemoryWorkspaceRepository()} attachmentRepository={repository}
      meetingClientFactory={factory} meetingGrantTtlMs={10_000} />)
    await waitFor(() => expect(cancelBodies).toHaveLength(1))
    expect(cancelBodies[0]).toMatchObject({ grantRequestId: 'request-1', cancelCapability: 'cancel-1',
      locatorId: 'locator-a', workspaceId: 'workspace-a', pageInstanceId: 'page-a', generationId: oldGenerationId })
    await waitFor(() => expect(clients[0]?.getState().status).toBe('disconnected'))
    await waitFor(() => expect(factory).toHaveBeenCalledTimes(2))
  })

  it('cancels an actual factory grant while attach is pending before disposing on unmount', async () => {
    const attachNever = new Promise<Response>(() => undefined)
    const attachBodies: any[] = []; const cancelBodies: any[] = []; const clients: MeetingBrowserClient[] = []
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body))
      if (url.endsWith('/v1/meeting/control/grant')) return new Response(JSON.stringify({
        status: 'challenge', meetingId: 'meeting-a', workspaceId: 'workspace-a', actorId: 'actor-a',
        grantExpiresAt: Date.now() + 60_000, challenge: 'challenge-a', challengeExpiresAt: Date.now() + 10_000,
        hostControlCapability: 'control-a',
      }), { headers: { 'Content-Type': 'application/json' } })
      if (url.endsWith('/v1/meeting/attach')) { attachBodies.push(body); return attachNever }
      if (url.endsWith('/v1/meeting/control/cancel-grant')) {
        cancelBodies.push(body)
        return new Response(JSON.stringify({ status: 'cancelled' }), { headers: { 'Content-Type': 'application/json' } })
      }
      throw new Error('unexpected-request')
    })
    const factory = (generationId: string) => {
      const client = createMeetingBrowserClient({
        bootstrap: { bridgeOrigin: 'http://127.0.0.1:43123', locatorId: 'locator-a', workspaceId: 'workspace-a',
          pageInstanceId: 'page-a', generationId },
        fetch: fetchMock, now: Date.now, proofProvider: () => 'synthetic-proof',
        createGrantAttempt: () => ({ grantRequestId: 'request-attach', cancelCapability: 'cancel-attach' }),
      })
      clients.push(client); return client
    }
    const view = await renderApp(<App attachmentRepository={new MemoryAttachmentRepository()}
      meetingClientFactory={factory} meetingGrantTtlMs={10_000} />)
    fireEvent.click(await screen.findByRole('button', { name: '配對並授權' }))
    await waitFor(() => expect(attachBodies).toHaveLength(1))
    view.unmount()
    await waitFor(() => expect(cancelBodies).toHaveLength(1))
    expect(cancelBodies[0]).toMatchObject({ grantRequestId: 'request-attach', cancelCapability: 'cancel-attach' })
    await waitFor(() => expect(clients[0]?.getState().status).toBe('disconnected'))
  })

  it('turns one explicit browser-client grant into a local grant before transport starts', async () => {
    let host: MeetingReadHostEndpoint | null = null
    let stateListener: () => void = () => undefined
    let clientListener: () => void = () => undefined
    let localGrantConfirmed = false
    let requestCount = 0
    let adapterGrantCount = 0
    let confirmCount = 0
    const cancelPendingGrant = vi.fn(async () => undefined)
    let adapterState: MeetingConnectionState = {
      connection: 'connected', permission: 'none', workspaceId: 'board-a',
    }
    const adapter: MeetingConnectionAdapter = {
      identity: { workspaceId: 'board-a', meetingId: 'meeting-a' },
      getState: () => adapterState,
      subscribe: (listener) => { stateListener = listener; return () => { stateListener = () => undefined } },
      requestGrant: () => { adapterGrantCount += 1; return { actorId: 'actor-a', ttlMs: 10_000 } },
      requestPause: () => undefined,
      requestResume: () => undefined,
      requestRevoke: () => undefined,
      connectHost: (value) => { host = value; return () => { host = null } },
      confirmLocalGrant: () => { confirmCount += 1; localGrantConfirmed = true },
    }
    let exposedAdapter: MeetingConnectionAdapter | null = null
    const client: MeetingBrowserClient = {
      getState: () => exposedAdapter
        ? { status: 'active', connection: 'connected', remoteAckPending: false }
        : { status: 'awaiting-consent', connection: 'disconnected', remoteAckPending: false },
      subscribe: (listener) => { clientListener = listener; return () => { clientListener = () => undefined } },
      requestGrant: async () => {
        requestCount += 1
        expect(localGrantConfirmed).toBe(false)
        exposedAdapter = adapter
        clientListener()
        return adapter
      },
      cancelPendingGrant,
      getAdapter: () => exposedAdapter,
      dispose: () => undefined,
    }

    await renderApp(<StrictMode><App meetingClient={client} meetingGrantTtlMs={10_000}
      attachmentRepository={new MemoryAttachmentRepository()} /></StrictMode>)
    fireEvent.click(await screen.findByRole('button', { name: '配對並授權' }))
    await waitFor(() => expect({ requestCount, adapterGrantCount, confirmCount, hostConnected: host !== null }).toEqual({
      requestCount: 1, adapterGrantCount: 1, confirmCount: 1, hostConnected: true,
    }))
    expect(screen.getByText('已授權讀取')).toBeInTheDocument()
    expect(cancelPendingGrant).not.toHaveBeenCalled()

    const delivered: any[] = []
    await act(async () => {
      await host!.handleBoardRequest({ tool: 'board_overview', actorId: 'actor-a', input: { meetingId: 'meeting-a' } },
        (value) => delivered.push(value))
    })
    expect(delivered[0]).toMatchObject({ status: 'success', snapshotId: expect.any(String) })
    adapterState = { ...adapterState, permission: 'paused' }
    act(() => { stateListener() })
    await waitFor(() => expect(screen.getByText('讀取已暫停')).toBeInTheDocument())
    expect(await host!.capture('actor-a')).toEqual({ ok: false, error: 'paused' })
  })

  it.each([['locator-invalid', '授權入口已失效或不存在'], ['bridge-unavailable', '無法連線至協作服務']])('explains %s and removes retry', async (error, message) => {
    const client: MeetingBrowserClient = {
      getState: () => ({ status: 'error', connection: 'disconnected', remoteAckPending: false, error }),
      subscribe: () => () => undefined, requestGrant: vi.fn(async () => null), getAdapter: () => null, dispose: () => undefined,
    }
    await renderApp(<App meetingClient={client} meetingGrantTtlMs={60000} attachmentRepository={new MemoryAttachmentRepository()} />)
    expect(screen.getByRole('alert')).toHaveTextContent(message)
    expect(screen.getByRole('button', { name: '配對並授權' })).toBeDisabled()
  })

  it('explains an expired entry and removes the retry action', async () => {
    const client: MeetingBrowserClient = {
      getState: () => ({ status: 'error', connection: 'disconnected', remoteAckPending: false, error: 'locator-expired' }),
      subscribe: () => () => undefined,
      requestGrant: vi.fn(async () => null), getAdapter: () => null, dispose: () => undefined,
    }
    await renderApp(<App meetingClient={client} meetingGrantTtlMs={60000} attachmentRepository={new MemoryAttachmentRepository()} />)
    expect(screen.getByRole('alert')).toHaveTextContent('授權入口已過期')
    expect(screen.getByRole('button', { name: '配對並授權' })).toBeDisabled()
  })

  it('cancels the remote grant when local host adoption cannot be confirmed', async () => {
    let listener: () => void = () => undefined
    let exposed = false
    const cancelPendingGrant = vi.fn(async () => undefined)
    const adapter: MeetingConnectionAdapter = {
      identity: { workspaceId: 'board-a', meetingId: 'meeting-a' },
      getState: () => ({ connection: 'connected', permission: 'none' }),
      subscribe: () => () => undefined,
      requestGrant: () => ({ actorId: 'actor-a', ttlMs: 10_000 }),
      requestPause: () => undefined,
      requestResume: () => undefined,
      requestRevoke: () => undefined,
      connectHost: () => () => undefined,
      confirmLocalGrant: () => { throw new Error('confirm-failed') },
    }
    const client: MeetingBrowserClient = {
      getState: () => exposed
        ? { status: 'active', connection: 'connected', remoteAckPending: false }
        : { status: 'awaiting-consent', connection: 'disconnected', remoteAckPending: false },
      subscribe: (next) => { listener = next; return () => { listener = () => undefined } },
      requestGrant: async () => { exposed = true; listener(); return adapter },
      cancelPendingGrant,
      getAdapter: () => exposed ? adapter : null,
      dispose: () => undefined,
    }
    await renderApp(<App meetingClient={client} meetingGrantTtlMs={10_000}
      attachmentRepository={new MemoryAttachmentRepository()} />)
    fireEvent.click(screen.getByRole('button', { name: '配對並授權' }))
    await waitFor(() => expect(cancelPendingGrant).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('alert')).toHaveTextContent('授權未完成')
  })

  it('does not let a replaced browser client grant a new host when its old request resolves late', async () => {
    let resolveOld!: (adapter: MeetingConnectionAdapter) => void
    const oldGrant = new Promise<MeetingConnectionAdapter>((resolve) => { resolveOld = resolve })
    let oldListener: () => void = () => undefined
    let oldAdapter: MeetingConnectionAdapter | null = null
    let oldConfirmCount = 0
    const cancelOldGrant = vi.fn(async () => undefined)
    const adapter: MeetingConnectionAdapter = {
      identity: { workspaceId: 'old-board', meetingId: 'old-meeting' },
      getState: () => ({ connection: 'connected', permission: 'none' }),
      subscribe: () => () => undefined,
      requestGrant: () => ({ actorId: 'old-actor', ttlMs: 10_000 }),
      requestPause: () => undefined,
      requestResume: () => undefined,
      requestRevoke: () => undefined,
      confirmLocalGrant: () => { oldConfirmCount += 1 },
    }
    const oldClient: MeetingBrowserClient = {
      getState: () => ({ status: 'awaiting-consent', connection: 'connected', remoteAckPending: false }),
      subscribe: (listener) => { oldListener = listener; return () => { oldListener = () => undefined } },
      requestGrant: () => oldGrant,
      cancelPendingGrant: cancelOldGrant,
      getAdapter: () => oldAdapter,
      dispose: () => undefined,
    }
    const replacement: MeetingBrowserClient = {
      getState: () => ({ status: 'awaiting-consent', connection: 'connected', remoteAckPending: false }),
      subscribe: () => () => undefined,
      requestGrant: async () => null,
      getAdapter: () => null,
      dispose: () => undefined,
    }
    const view = await renderApp(<App meetingClient={oldClient} meetingGrantTtlMs={10_000}
      attachmentRepository={new MemoryAttachmentRepository()} />)
    fireEvent.click(screen.getByRole('button', { name: '配對並授權' }))
    view.rerender(<App meetingClient={replacement} meetingGrantTtlMs={10_000}
      attachmentRepository={new MemoryAttachmentRepository()} />)
    oldAdapter = adapter
    oldListener()
    resolveOld(adapter)
    await act(async () => { await oldGrant })
    await waitFor(() => expect(cancelOldGrant).toHaveBeenCalledTimes(1))
    expect(oldConfirmCount).toBe(0)
    expect(await screen.findByText('尚未授權 AI 協作')).toBeInTheDocument()
  })

  it('lets a replacement browser client complete its own grant while the old grant resolves late', async () => {
    let resolveOld!: (adapter: MeetingConnectionAdapter) => void
    const oldGrant = new Promise<MeetingConnectionAdapter>((resolve) => { resolveOld = resolve })
    let oldConfirmCount = 0
    let newConfirmCount = 0
    const cancelOldGrant = vi.fn(async () => undefined)
    const createAdapter = (meetingId: string, confirm: () => void): MeetingConnectionAdapter => ({
      identity: { workspaceId: 'board-a', meetingId },
      getState: () => ({ connection: 'connected', permission: 'none' }),
      subscribe: () => () => undefined,
      requestGrant: () => ({ actorId: 'actor-a', ttlMs: 10_000 }),
      requestPause: () => undefined,
      requestResume: () => undefined,
      requestRevoke: () => undefined,
      connectHost: () => () => undefined,
      confirmLocalGrant: confirm,
    })
    const oldAdapter = createAdapter('old-meeting', () => { oldConfirmCount += 1 })
    const newAdapter = createAdapter('new-meeting', () => { newConfirmCount += 1 })
    const oldClient: MeetingBrowserClient = {
      getState: () => ({ status: 'awaiting-consent', connection: 'disconnected', remoteAckPending: false }),
      subscribe: () => () => undefined,
      requestGrant: () => oldGrant,
      cancelPendingGrant: cancelOldGrant,
      getAdapter: () => null,
      dispose: () => undefined,
    }
    let newListener: () => void = () => undefined
    let exposedNewAdapter: MeetingConnectionAdapter | null = null
    const newClient: MeetingBrowserClient = {
      getState: () => exposedNewAdapter
        ? { status: 'active', connection: 'connected', remoteAckPending: false }
        : { status: 'awaiting-consent', connection: 'disconnected', remoteAckPending: false },
      subscribe: (listener) => { newListener = listener; return () => { newListener = () => undefined } },
      requestGrant: async () => { exposedNewAdapter = newAdapter; newListener(); return newAdapter },
      getAdapter: () => exposedNewAdapter,
      dispose: () => undefined,
    }
    const repository = new MemoryAttachmentRepository()
    const view = await renderApp(<App meetingClient={oldClient} meetingGrantTtlMs={10_000} attachmentRepository={repository} />)
    fireEvent.click(screen.getByRole('button', { name: '配對並授權' }))
    view.rerender(<App meetingClient={newClient} meetingGrantTtlMs={10_000} attachmentRepository={repository} />)
    fireEvent.click(await screen.findByRole('button', { name: '配對並授權' }))
    await waitFor(() => expect(newConfirmCount).toBe(1))
    resolveOld(oldAdapter)
    await act(async () => { await oldGrant })
    expect(cancelOldGrant).toHaveBeenCalledTimes(1)
    expect({ oldConfirmCount, newConfirmCount }).toEqual({ oldConfirmCount: 0, newConfirmCount: 1 })
    expect(screen.getByText('已授權讀取')).toBeInTheDocument()
  })

  it('does not grant a host when a browser-client request resolves after unmount', async () => {
    let resolveGrant!: (adapter: MeetingConnectionAdapter) => void
    const grant = new Promise<MeetingConnectionAdapter>((resolve) => { resolveGrant = resolve })
    let confirmCount = 0
    const cancelPendingGrant = vi.fn(async () => undefined)
    const adapter: MeetingConnectionAdapter = {
      identity: { workspaceId: 'board-a', meetingId: 'meeting-a' },
      getState: () => ({ connection: 'connected', permission: 'none' }),
      subscribe: () => () => undefined,
      requestGrant: () => ({ actorId: 'actor-a', ttlMs: 10_000 }),
      requestPause: () => undefined,
      requestResume: () => undefined,
      requestRevoke: () => undefined,
      confirmLocalGrant: () => { confirmCount += 1 },
    }
    const client: MeetingBrowserClient = {
      getState: () => ({ status: 'awaiting-consent', connection: 'disconnected', remoteAckPending: false }),
      subscribe: () => () => undefined,
      requestGrant: () => grant,
      cancelPendingGrant,
      getAdapter: () => null,
      dispose: () => undefined,
    }
    const view = await renderApp(<App meetingClient={client} meetingGrantTtlMs={10_000}
      attachmentRepository={new MemoryAttachmentRepository()} />)
    fireEvent.click(screen.getByRole('button', { name: '配對並授權' }))
    view.unmount()
    resolveGrant(adapter)
    await act(async () => { await grant })
    await waitFor(() => expect(cancelPendingGrant).toHaveBeenCalledTimes(1))
    expect(confirmCount).toBe(0)
  })

  it('cancels its owned grant when the host generation changes before local adoption', async () => {
    let resolveLocalGrant!: (value: { actorId: string; ttlMs: number }) => void
    const localGrant = new Promise<{ actorId: string; ttlMs: number }>((resolve) => { resolveLocalGrant = resolve })
    let listener: () => void = () => undefined
    let exposed = false
    const cancelPendingGrant = vi.fn(async () => undefined)
    const requestLocalGrant = vi.fn(() => localGrant)
    const adapter: MeetingConnectionAdapter = {
      identity: { workspaceId: 'board-a', meetingId: 'meeting-a' },
      getState: () => ({ connection: 'connected', permission: 'none' }), subscribe: () => () => undefined,
      requestGrant: requestLocalGrant, requestPause: () => undefined, requestResume: () => undefined,
      requestRevoke: () => undefined, connectHost: () => () => undefined,
    }
    const client: MeetingBrowserClient = {
      getState: () => exposed ? { status: 'active', connection: 'connected', remoteAckPending: false }
        : { status: 'awaiting-consent', connection: 'disconnected', remoteAckPending: false },
      subscribe: (next) => { listener = next; return () => undefined },
      requestGrant: async () => { exposed = true; listener(); return adapter }, cancelPendingGrant,
      getAdapter: () => exposed ? adapter : null, dispose: () => undefined,
    }
    const repository = new MemoryAttachmentRepository()
    const view = await renderApp(<App meetingClient={client} meetingGrantTtlMs={10_000} attachmentRepository={repository} />)
    fireEvent.click(screen.getByRole('button', { name: '配對並授權' }))
    await waitFor(() => expect(requestLocalGrant).toHaveBeenCalledOnce())
    view.rerender(<App meetingClient={client} meetingGrantTtlMs={10_000}
      attachmentRepository={new MemoryAttachmentRepository()} />)
    resolveLocalGrant({ actorId: 'actor-a', ttlMs: 10_000 })
    await waitFor(() => expect(cancelPendingGrant).toHaveBeenCalledTimes(1))
  })

  it('injects a trusted meeting host and blocks reads while a BoardStore mutation is not durable', async () => {
    let host: MeetingReadHostEndpoint | null = null
    let release!: () => void
    const adapter: MeetingConnectionAdapter = {
      identity: { workspaceId: 'local-workspace', meetingId: 'meeting-a' },
      getState: () => ({ connection: 'connected', permission: 'none', workspaceId: 'local-workspace' }),
      subscribe: () => () => undefined,
      requestGrant: () => ({ actorId: 'actor-a', ttlMs: 10_000 }),
      requestPause: () => undefined,
      requestResume: () => undefined,
      requestRevoke: () => undefined,
      connectHost: (value) => { host = value; return () => { host = null } },
    }
    await renderApp(<App meetingAdapter={adapter} attachmentRepository={new MemoryAttachmentRepository()}
      persistBoard={() => new Promise<void>((done) => { release = done })} />)
    expect(screen.getByText('尚未授權 AI 協作')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '授權讀取' }))
    await waitFor(() => expect(screen.getByText('已授權讀取')).toBeInTheDocument())
    const displayedDeadline = Date.parse(screen.getByText(/授權到期：/).querySelector('time')!.dateTime)
    expect(displayedDeadline).toBeGreaterThan(Date.now())
    expect(displayedDeadline).toBeLessThanOrEqual(Date.now() + 10_000)
    createNote('新增暫定結論')
    await waitFor(() => expect(host?.isBoardMutationPending()).toBe(true))
    expect(await host!.capture('actor-a')).toEqual({ ok: false, error: 'busy' })
    release()
    await waitFor(() => expect(host?.isBoardMutationPending()).toBe(false))
    expect((await host!.capture('actor-a')).ok).toBe(true)
    act(() => { excalidrawHarness.onChange?.([], { selectedElementIds: {}, viewBackgroundColor: '#fff', gridSize: null,
      gridStep: 5, gridModeEnabled: false, zenModeEnabled: false, viewModeEnabled: false, scrollX: 0, scrollY: 0,
      zoom: { value: 1 }, theme: 'light' }, {}) })
    expect(await host!.capture('actor-a')).toEqual({ ok: false, error: 'busy' })
  })

  it('does not revive a cancelled late grant or resume after remote rejection', async () => {
    let resolveGrant!: (value: { actorId: string; ttlMs: number }) => void
    const grant = new Promise<{ actorId: string; ttlMs: number }>((done) => { resolveGrant = done })
    let requestGrant = () => grant as Promise<{ actorId: string; ttlMs: number }> | { actorId: string; ttlMs: number }
    const adapter: MeetingConnectionAdapter = {
      identity: { workspaceId: 'local-workspace', meetingId: 'meeting-a' },
      getState: () => ({ connection: 'connected', permission: 'none', workspaceId: 'local-workspace' }),
      subscribe: () => () => undefined,
      requestGrant: () => requestGrant(),
      requestPause: () => undefined,
      requestResume: () => { throw new Error('remote-rejected') },
      requestRevoke: () => undefined,
    }
    await renderApp(<App meetingAdapter={adapter} attachmentRepository={new MemoryAttachmentRepository()} />)
    fireEvent.click(screen.getByRole('button', { name: '授權讀取' }))
    fireEvent.click(await screen.findByRole('button', { name: '取消授權請求' }))
    resolveGrant({ actorId: 'actor-a', ttlMs: 10_000 })
    await act(async () => { await grant })
    expect(screen.getByText('尚未授權 AI 協作')).toBeInTheDocument()

    // A fresh grant may activate, but a rejected resume must leave the local host paused.
    requestGrant = () => ({ actorId: 'actor-a', ttlMs: 10_000 })
    fireEvent.click(screen.getByRole('button', { name: '授權讀取' }))
    expect(await screen.findByText('已授權讀取')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '暫停讀取' }))
    await waitFor(() => expect(screen.getByText('讀取已暫停')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: '恢復讀取' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('仍保持暫停')
    expect(screen.getByText('讀取已暫停')).toBeInTheDocument()
  })
  it('binds a disconnected adapter to its immutable identity and surfaces host-driven region locate before moving the viewport', async () => {
    let host: MeetingReadHostEndpoint | null = null
    let listener: () => void = () => undefined
    let state: MeetingConnectionState = { connection: 'disconnected', permission: 'none' }
    const adapter: MeetingConnectionAdapter = {
      identity: { workspaceId: 'board-a', meetingId: 'meeting-a' },
      getState: () => state,
      subscribe: (next) => { listener = next; return () => { listener = () => undefined } },
      requestGrant: () => ({ actorId: 'actor-a', ttlMs: 10_000 }),
      requestPause: () => undefined,
      requestResume: () => undefined,
      requestRevoke: () => undefined,
      connectHost: (value) => { host = value; return () => { host = null } },
    }
    await renderApp(<App meetingAdapter={adapter} attachmentRepository={new MemoryAttachmentRepository()} />)
    expect(screen.getByRole('button', { name: '授權讀取' })).toBeDisabled()
    state = { connection: 'connected', permission: 'none' }
    act(() => listener())
    fireEvent.click(await screen.findByRole('button', { name: '授權讀取' }))
    await screen.findByText('已授權讀取')
    const overview: any[] = []
    await act(async () => {
      await host!.handleBoardRequest({ tool: 'board_overview', actorId: 'actor-a', input: { meetingId: 'meeting-a' } },
        (value) => overview.push(value))
    })
    expect(overview[0].status).toBe('success')
    const snapshotId = overview[0].snapshotId
    const locate: any[] = []
    await act(async () => {
      await host!.handleBoardRequest({ tool: 'board_locate', actorId: 'actor-a', input: { snapshotId, anchor: {
        kind: 'board-region', snapshotId, workspaceId: 'board-a', region: { x: -25, y: 10, width: 50, height: 30 },
      } } }, (value) => locate.push(value))
    })
    expect(locate[0].status).toBe('success')
    fireEvent.click(await screen.findByRole('button', { name: '前往查看' }))
    expect(excalidrawHarness.scrollToContent).toHaveBeenCalledWith([
      expect.objectContaining({ x: -25, y: 10, width: 50, height: 30 }),
    ], { fitToContent: true })
    await waitFor(() => expect(screen.queryByText(/AI 想查看/u)).toBeNull())
    state = { connection: 'disconnected', permission: 'none' }
    act(() => listener())
    await waitFor(() => expect(screen.getByText('讀取已暫停')).toBeInTheDocument())
    expect(await host!.capture('actor-a')).toEqual({ ok: false, error: 'paused' })
  })
  it('expands a verified text asset only after the user accepts locate and selects the requested UTF-16 range', async () => {
    let host: MeetingReadHostEndpoint | null = null
    const repository = new MemoryAttachmentRepository()
    const adapter: MeetingConnectionAdapter = {
      identity: { workspaceId: 'board-a', meetingId: 'meeting-a' },
      getState: () => ({ connection: 'connected', permission: 'none' }),
      subscribe: () => () => undefined,
      requestGrant: () => ({ actorId: 'actor-a', ttlMs: 10_000 }),
      requestPause: () => undefined,
      requestResume: () => undefined,
      requestRevoke: () => undefined,
      connectHost: (value) => { host = value; return () => { host = null } },
    }
    const scrollIntoView = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView })
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 1 })
    await renderApp(<App meetingAdapter={adapter} attachmentRepository={repository} storage={new Map<string, string>()} />)
    fireEvent.change(sourceInput(), {
      target: { files: [new File(['hello world'], 'note.txt', { type: 'text/plain' })] },
    })
    expect(await screen.findAllByText('note.txt')).not.toHaveLength(0)
    showPanel('AI 協作')
    fireEvent.click(screen.getByRole('button', { name: '授權讀取' }))
    await screen.findByText('已授權讀取')
    const captured = await host!.capture('actor-a')
    if (!captured.ok) throw new Error(captured.error)
    const metadata = captured.snapshot.content.boardState.attachments[0]!
    const locate: any[] = []
    await act(async () => {
      await host!.handleBoardRequest({ tool: 'board_locate', actorId: 'actor-a', input: {
        snapshotId: captured.snapshot.snapshotId,
        anchor: { kind: 'text-range', snapshotId: captured.snapshot.snapshotId, workspaceId: 'board-a',
          assetId: metadata.id, assetVersion: metadata.sha256, startUtf16: 0, endUtf16: 5 },
      } }, (value) => locate.push(value))
    })
    expect(locate[0].status).toBe('success')
    expect(screen.queryByLabelText('附件文字預覽')).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: '前往查看' }))
    const textarea = await screen.findByLabelText('附件文字預覽') as HTMLTextAreaElement
    await waitFor(() => expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([0, 5]))
    expect(scrollIntoView).toHaveBeenCalled()
    expect(screen.queryByText(/AI 想查看/u)).toBeNull()
    delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView
  })
  it('keeps browser autosave available while the project checkpoint sidecar is offline', async () => {
    await renderApp(<App
      storage={new Map<string, string>()}
      attachmentRepository={new MemoryAttachmentRepository()}
    />)

    expect(screen.getByText('Offline')).toBeInTheDocument()
    createNote('新增暫定結論')
    await waitFor(() => expect(
      document.querySelector('[data-save-status="saved"]'),
    ).toBeInTheDocument())
    expect(screen.getByText('Offline')).toBeInTheDocument()
  })

  it('does not create a text preview until the user explicitly expands its source card', async () => {
    const storage = new Map<string, string>()
    const repository = new MemoryAttachmentRepository()
    await renderApp(<App storage={storage} attachmentRepository={repository} />)
    fireEvent.change(sourceInput(), {
      target: { files: [new File(['# heading'], 'note.md', { type: 'text/markdown' })] },
    })
    expect(await screen.findAllByText('note.md')).not.toHaveLength(0)
    expect(screen.queryByLabelText('附件文字預覽')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '展開 note.md' }))

    expect(await screen.findByLabelText('附件文字預覽')).toHaveValue('# heading')
  })

  it('persists only the explicitly confirmed text range', async () => {
    const storage = new Map<string, string>()
    const repository = new MemoryAttachmentRepository()
    await renderApp(<App storage={storage} attachmentRepository={repository} />)
    fireEvent.change(sourceInput(), {
      target: { files: [new File(['prefix approved suffix'], 'note.txt', { type: 'text/plain' })] },
    })
    await screen.findAllByText('note.txt')
    fireEvent.click(screen.getByRole('button', { name: '展開 note.txt' }))
    const textarea = await screen.findByLabelText('附件文字預覽') as HTMLTextAreaElement

    textarea.setSelectionRange(7, 15)
    fireEvent.select(textarea)
    const beforeConfirmation = [...storage.values()].join('')
    expect(beforeConfirmation).not.toContain('approved')

    fireEvent.click(screen.getByRole('button', { name: '確認文字選取' }))

    const envelope = JSON.parse([...storage.values()][0]) as {
      board: { selections: Array<{ selectedText: string; start: number; end: number }> }
    }
    expect(envelope.board.selections).toMatchObject([
      { selectedText: 'approved', start: 7, end: 15 },
    ])
    expect([...storage.values()].join('')).not.toContain('prefix approved suffix')
  })

  it('does not auto-create transient preview resources after restoring an expanded card', async () => {
    const storage = new Map<string, string>()
    const repository = new MemoryAttachmentRepository()
    const first = await renderApp(<App storage={storage} attachmentRepository={repository} />)
    fireEvent.change(sourceInput(), {
      target: { files: [new File(['restored text'], 'restore.txt', { type: 'text/plain' })] },
    })
    await screen.findAllByText('restore.txt')
    fireEvent.click(screen.getByRole('button', { name: '展開 restore.txt' }))
    const firstPreview = await screen.findByLabelText('附件文字預覽') as HTMLTextAreaElement
    expect(firstPreview).toHaveValue('restored text')
    firstPreview.setSelectionRange(0, 8)
    fireEvent.select(firstPreview)
    fireEvent.click(screen.getByRole('button', { name: '確認文字選取' }))
    first.unmount()

    const get = vi.spyOn(repository, 'get')
    await renderApp(<App storage={storage} attachmentRepository={repository} />)

    expect(screen.queryByLabelText('附件文字預覽')).not.toBeInTheDocument()
    showPanel('來源')
    expect(screen.getByRole('button', { name: '載入預覽 restore.txt' })).toBeInTheDocument()
    expect(get).not.toHaveBeenCalled()
    expect(JSON.parse([...storage.values()][0])).toMatchObject({
      board: {
        selections: [{ selectedText: 'restored', start: 0, end: 8 }],
      },
    })

    fireEvent.click(screen.getByRole('button', { name: '載入預覽 restore.txt' }))

    expect(await screen.findByLabelText('附件文字預覽')).toHaveValue('restored text')
    expect(get).toHaveBeenCalledOnce()
    expect(JSON.parse([...storage.values()][0])).toMatchObject({
      board: {
        selections: [{ selectedText: 'restored', start: 0, end: 8 }],
      },
    })
  })

  it('creates a fresh image object URL only after explicit demand following reload', async () => {
    const storage = new Map<string, string>()
    const repository = new MemoryAttachmentRepository()
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ close: vi.fn() }))
    const createObjectURL = vi.spyOn(URL, 'createObjectURL')
      .mockReturnValueOnce('blob:first-preview')
      .mockReturnValueOnce('blob:restored-preview')
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    const first = await renderApp(<App storage={storage} attachmentRepository={repository} />)
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0])
    fireEvent.change(sourceInput(), {
      target: { files: [new File([png], 'restore.png', { type: 'image/png' })] },
    })
    await screen.findAllByText('restore.png')
    fireEvent.click(screen.getByRole('button', { name: '展開 restore.png' }))
    expect(await screen.findByRole('img', { name: '附件預覽 restore.png' })).toHaveAttribute(
      'src',
      'blob:first-preview',
    )
    first.unmount()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:first-preview')

    const get = vi.spyOn(repository, 'get')
    await renderApp(<App storage={storage} attachmentRepository={repository} />)

    expect(screen.queryByRole('img', { name: '附件預覽 restore.png' })).not.toBeInTheDocument()
    showPanel('來源')
    expect(screen.getByRole('button', { name: '載入預覽 restore.png' })).toBeInTheDocument()
    expect(get).not.toHaveBeenCalled()
    expect(createObjectURL).toHaveBeenCalledOnce()

    fireEvent.click(screen.getByRole('button', { name: '載入預覽 restore.png' }))

    expect(await screen.findByRole('img', { name: '附件預覽 restore.png' })).toHaveAttribute(
      'src',
      'blob:restored-preview',
    )
    expect(get).toHaveBeenCalledOnce()
    expect(createObjectURL).toHaveBeenCalledTimes(2)
  })

  it('ignores a late preview result after the card is collapsed', async () => {
    const storage = new Map<string, string>()
    const repository = new MemoryAttachmentRepository()
    await renderApp(<App storage={storage} attachmentRepository={repository} />)
    fireEvent.change(sourceInput(), {
      target: { files: [new File(['late text'], 'late.txt', { type: 'text/plain' })] },
    })
    await screen.findAllByText('late.txt')
    const persisted = await repository.get(
      (JSON.parse([...storage.values()][0]) as { board: { attachments: Array<{ id: string }> } })
        .board.attachments[0].id,
    )
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    repository.get = vi.fn(async () => {
      await gate
      return persisted
    })

    fireEvent.click(screen.getByRole('button', { name: '展開 late.txt' }))
    await screen.findByRole('button', { name: '收合 late.txt' })
    fireEvent.click(screen.getByRole('button', { name: '收合 late.txt' }))
    release()
    await act(async () => { await gate; await Promise.resolve(); await Promise.resolve() })

    expect(screen.queryByLabelText('附件文字預覽')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '展開 late.txt' })).toHaveAttribute('aria-expanded', 'false')
  })

  it('disposes a late image object URL after the App unmounts', async () => {
    const storage = new Map<string, string>()
    const repository = new MemoryAttachmentRepository()
    let releaseDecode!: (bitmap: { close: () => void }) => void
    const decode = new Promise<{ close: () => void }>((resolve) => { releaseDecode = resolve })
    const createImageBitmap = vi.fn(() => decode)
    vi.stubGlobal('createImageBitmap', createImageBitmap)
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:late-preview')
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    const view = await renderApp(<App storage={storage} attachmentRepository={repository} />)
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0])
    fireEvent.change(sourceInput(), {
      target: { files: [new File([png], 'late.png', { type: 'image/png' })] },
    })
    await screen.findAllByText('late.png')
    fireEvent.click(screen.getByRole('button', { name: '展開 late.png' }))
    await waitFor(() => expect(createImageBitmap).toHaveBeenCalledOnce())

    view.unmount()
    await act(async () => {
      releaseDecode({ close: vi.fn() })
      await decode
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(createObjectURL).toHaveBeenCalledOnce()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:late-preview')
  })

  it.each(['resolve', 'reject'] as const)(
    'disposes a ready preview when a successful collapse takes ownership before final persistence %s',
    async (outcome) => {
      const storage = new Map<string, string>()
      const repository = new MemoryAttachmentRepository()
      vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ close: vi.fn() }))
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:stale-after-collapse')
      const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
      let settleFinal!: () => void
      let rejectFinal!: (error: Error) => void
      const finalGate = new Promise<void>((resolve, reject) => {
        settleFinal = resolve
        rejectFinal = reject
      })
      let markFinalStarted!: () => void
      const finalStarted = new Promise<void>((resolve) => { markFinalStarted = resolve })
      const persistedBoards: BoardState[] = []
      const persistBoard = vi.fn((board: BoardState): void | Promise<void> => {
        const card = board.sourceCards[0]
        if (card?.preview.status === 'ready' && !card.collapsed) {
          markFinalStarted()
          return finalGate
        }
        persistedBoards.push(structuredClone(board))
        saveBoard(storage, board)
      })
      await renderApp(<App storage={storage} attachmentRepository={repository} persistBoard={persistBoard} />)
      const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0])
      fireEvent.change(sourceInput(), {
        target: { files: [new File([png], 'ownership.png', { type: 'image/png' })] },
      })
      await screen.findAllByText('ownership.png')
      fireEvent.click(screen.getByRole('button', { name: '展開 ownership.png' }))
      await finalStarted

      fireEvent.click(screen.getByRole('button', { name: '收合 ownership.png' }))
      await screen.findByRole('button', { name: '展開 ownership.png' })
      if (outcome === 'resolve') settleFinal()
      else rejectFinal(new Error('stale-final-persistence-failed'))
      await act(async () => { await finalGate.catch(() => undefined); await Promise.resolve() })

      expect(screen.queryByRole('img', { name: '附件預覽 ownership.png' })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: '展開 ownership.png' })).toHaveAttribute('aria-expanded', 'false')
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:stale-after-collapse')
      expect(screen.queryByText(/stale-final-persistence-failed/)).not.toBeInTheDocument()

      createNote('新增暫定結論')
      expect(persistedBoards.at(-1)?.sourceCards[0]).toMatchObject({
        collapsed: true,
        preview: { status: 'ready' },
      })
    },
  )

  it.each(['resolve', 'reject'] as const)(
    'disposes a ready preview when unmounted before final persistence %s',
    async (outcome) => {
      const storage = new Map<string, string>()
      const repository = new MemoryAttachmentRepository()
      vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ close: vi.fn() }))
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:stale-after-unmount')
      const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
      let settleFinal!: () => void
      let rejectFinal!: (error: Error) => void
      const finalGate = new Promise<void>((resolve, reject) => {
        settleFinal = resolve
        rejectFinal = reject
      })
      let markFinalStarted!: () => void
      const finalStarted = new Promise<void>((resolve) => { markFinalStarted = resolve })
      const persistBoard = (board: BoardState): void | Promise<void> => {
        const card = board.sourceCards[0]
        if (card?.preview.status === 'ready' && !card.collapsed) {
          markFinalStarted()
          return finalGate
        }
        saveBoard(storage, board)
      }
      const view = await renderApp(
        <App storage={storage} attachmentRepository={repository} persistBoard={persistBoard} />,
      )
      const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0])
      fireEvent.change(sourceInput(), {
        target: { files: [new File([png], 'unmount-ownership.png', { type: 'image/png' })] },
      })
      await screen.findAllByText('unmount-ownership.png')
      fireEvent.click(screen.getByRole('button', { name: '展開 unmount-ownership.png' }))
      await finalStarted
      view.unmount()

      if (outcome === 'resolve') settleFinal()
      else rejectFinal(new Error('stale-unmount-persistence-failed'))
      await act(async () => { await finalGate.catch(() => undefined); await Promise.resolve() })

      expect(revokeObjectURL).toHaveBeenCalledWith('blob:stale-after-unmount')
    },
  )

  it('keeps an image preview visible and unreleased when collapse persistence fails', async () => {
    let serialized: string | null = null
    let failNextWrite = false
    const storage = {
      getItem: vi.fn(() => serialized),
      setItem: vi.fn((_key: string, value: string) => {
        if (failNextWrite) {
          failNextWrite = false
          throw new Error('collapse-save-failed')
        }
        serialized = value
      }),
    }
    const repository = new MemoryAttachmentRepository()
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ close: vi.fn() }))
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:kept-preview')
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    await renderApp(<App storage={storage} attachmentRepository={repository} />)
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0])
    fireEvent.change(sourceInput(), {
      target: { files: [new File([png], 'kept.png', { type: 'image/png' })] },
    })
    await screen.findAllByText('kept.png')
    fireEvent.click(screen.getByRole('button', { name: '展開 kept.png' }))
    expect(await screen.findByRole('img', { name: '附件預覽 kept.png' })).toBeInTheDocument()

    failNextWrite = true
    fireEvent.click(screen.getByRole('button', { name: '收合 kept.png' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('board-save-failed')
    expect(screen.getByRole('img', { name: '附件預覽 kept.png' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '收合 kept.png' })).toHaveAttribute('aria-expanded', 'true')
    expect(revokeObjectURL).not.toHaveBeenCalled()
  })

  it('keeps development diagnostics hidden unless the explicit query is present', async () => {
    await renderApp(
      <App
        storage={new Map<string, string>()}
        attachmentRepository={new MemoryAttachmentRepository()}
      />,
    )
    expect(screen.queryByRole('region', { name: 'Foundation 開發診斷' })).not.toBeInTheDocument()
  })

  it('shows development diagnostics only with the explicit query', async () => {
    window.history.replaceState({}, '', '/?diagnostics=1')
    await renderApp(
      <App
        storage={new Map<string, string>()}
        attachmentRepository={new MemoryAttachmentRepository()}
      />,
    )
    expect(screen.getByRole('region', { name: 'Foundation 開發診斷' })).toBeInTheDocument()
  })

  it('applies a missing-binary simulation without mutating durable state and clears it on cancel or remount', async () => {
    window.history.replaceState({}, '', '/?diagnostics=1')
    const storage = new Map<string, string>()
    const repository = new MemoryAttachmentRepository()
    const put = vi.spyOn(repository, 'put')
    const putIfAbsent = vi.spyOn(repository, 'putIfAbsent')
    const remove = vi.spyOn(repository, 'delete')
    const workspaceRepository = new MemoryWorkspaceRepository()
    const commit = vi.spyOn(workspaceRepository, 'commit')
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ close: vi.fn() }))
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:diagnostic-toggle-preview')
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    const firstRender = await renderApp(
      <App
        storage={storage}
        attachmentRepository={repository}
        workspaceRepository={workspaceRepository}
      />,
    )

    fireEvent.change(sourceInput(), {
      target: {
        files: [new File(
          [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0])],
          'diagnostic-toggle.png',
          { type: 'image/png' },
        )],
      },
    })
    expect(await screen.findByRole('button', { name: '下載 diagnostic-toggle.png' }))
      .toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '展開 diagnostic-toggle.png' }))
    expect(await screen.findByRole('img', { name: '附件預覽 diagnostic-toggle.png' }))
      .toBeInTheDocument()
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveAttribute('data-save-status', 'saved')
    })

    const latestBeforeClick = await workspaceRepository.readLatest()
    expect(latestBeforeClick).not.toBeNull()
    const boardBeforeClick = latestBeforeClick!.body.boardState
    const attachmentId = boardBeforeClick.attachments[0]!.id
    const sourceCardCountBeforeClick = document.querySelectorAll('[data-source-card-id]').length
    const commitsBeforeSimulation = commit.mock.calls.length
    expect(boardBeforeClick.attachments).toHaveLength(1)
    expect(boardBeforeClick.sourceCards).toHaveLength(1)
    expect(await repository.has(attachmentId)).toBe(true)
    expect(put).not.toHaveBeenCalled()
    expect(putIfAbsent).toHaveBeenCalledOnce()
    expect(remove).not.toHaveBeenCalled()

    const toggle = screen.getByRole('button', {
      name: '模擬附件遺失 diagnostic-toggle.png',
    })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(toggle)

    expect(await screen.findByText('attachment-missing: diagnostic-toggle.png'))
      .toBeInTheDocument()
    expect(screen.getByRole('button', {
      name: '取消附件遺失模擬 diagnostic-toggle.png',
    })).toHaveAttribute('aria-pressed', 'true')
    expect(document.querySelectorAll('[data-source-card-id]')).toHaveLength(sourceCardCountBeforeClick)
    expect(screen.getByRole('button', { name: '下載 diagnostic-toggle.png' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '收合 diagnostic-toggle.png' })).toBeEnabled()
    expect(screen.queryByRole('img', { name: '附件預覽 diagnostic-toggle.png' }))
      .not.toBeInTheDocument()
    expect(revokeObjectURL).toHaveBeenCalledTimes(1)
    expect(await repository.has(attachmentId)).toBe(true)
    expect(commit).toHaveBeenCalledTimes(commitsBeforeSimulation)
    expect(put).not.toHaveBeenCalled()
    expect(putIfAbsent).toHaveBeenCalledOnce()
    expect(remove).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', {
      name: '取消附件遺失模擬 diagnostic-toggle.png',
    }))

    await waitFor(() => {
      expect(screen.queryByText('attachment-missing: diagnostic-toggle.png'))
        .not.toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: '下載 diagnostic-toggle.png' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '收合 diagnostic-toggle.png' })).toBeEnabled()
    expect(commit).toHaveBeenCalledTimes(commitsBeforeSimulation)
    expect(put).not.toHaveBeenCalled()
    expect(putIfAbsent).toHaveBeenCalledOnce()
    expect(remove).not.toHaveBeenCalled()
    expect(revokeObjectURL).toHaveBeenCalledTimes(1)

    firstRender.unmount()
    await renderApp(
      <App
        storage={storage}
        attachmentRepository={repository}
        workspaceRepository={workspaceRepository}
      />,
    )

    expect(screen.queryByText('attachment-missing: diagnostic-toggle.png'))
      .not.toBeInTheDocument()
    expect(screen.getByRole('button', {
      name: '模擬附件遺失 diagnostic-toggle.png',
    })).toHaveAttribute('aria-pressed', 'false')
    showPanel('來源')
    expect(screen.getByRole('button', { name: '下載 diagnostic-toggle.png' })).toBeEnabled()
    expect(await repository.has(attachmentId)).toBe(true)
    expect(put).not.toHaveBeenCalled()
    expect(putIfAbsent).toHaveBeenCalledOnce()
    expect(remove).not.toHaveBeenCalled()
    expect(revokeObjectURL).toHaveBeenCalledTimes(1)
  })

  it('does not dispose a ready preview twice when collapse and missing-binary simulation overlap', async () => {
    window.history.replaceState({}, '', '/?diagnostics=1')
    const storage = new Map<string, string>()
    const repository = new MemoryAttachmentRepository()
    const workspaceRepository = new MemoryWorkspaceRepository()
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ close: vi.fn() }))
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:collapse-simulation-race')
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    let blockCollapse = false
    let markCollapseStarted!: () => void
    const collapseStarted = new Promise<void>((resolve) => { markCollapseStarted = resolve })
    let releaseCollapse!: () => void
    const collapseGate = new Promise<void>((resolve) => { releaseCollapse = resolve })
    const persistBoard = vi.fn(async (board: BoardState) => {
      if (blockCollapse && board.sourceCards[0]?.collapsed) {
        markCollapseStarted()
        await collapseGate
      }
      saveBoard(storage, board)
    })
    await renderApp(
      <App
        storage={storage}
        attachmentRepository={repository}
        workspaceRepository={workspaceRepository}
        persistBoard={persistBoard}
      />,
    )
    fireEvent.change(sourceInput(), {
      target: {
        files: [new File(
          [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0])],
          'collapse-race.png',
          { type: 'image/png' },
        )],
      },
    })
    await screen.findAllByText('collapse-race.png')
    fireEvent.click(screen.getByRole('button', { name: '展開 collapse-race.png' }))
    expect(await screen.findByRole('img', { name: '附件預覽 collapse-race.png' }))
      .toBeInTheDocument()

    blockCollapse = true
    fireEvent.click(screen.getByRole('button', { name: '收合 collapse-race.png' }))
    await collapseStarted
    fireEvent.click(screen.getByRole('button', {
      name: '模擬附件遺失 collapse-race.png',
    }))
    expect(await screen.findByText('attachment-missing: collapse-race.png'))
      .toBeInTheDocument()
    expect(revokeObjectURL).toHaveBeenCalledTimes(1)

    await act(async () => {
      releaseCollapse()
      await collapseGate
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(revokeObjectURL).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('img', { name: '附件預覽 collapse-race.png' }))
      .not.toBeInTheDocument()
  })

  it('disposes a preview that finishes after its missing-binary simulation starts', async () => {
    window.history.replaceState({}, '', '/?diagnostics=1')
    const storage = new Map<string, string>()
    const repository = new MemoryAttachmentRepository()
    let resolveDecode!: (bitmap: { close: () => void }) => void
    const decode = new Promise<{ close: () => void }>((resolve) => { resolveDecode = resolve })
    const createImageBitmap = vi.fn(() => decode)
    vi.stubGlobal('createImageBitmap', createImageBitmap)
    const createObjectURL = vi.spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:late-after-simulation')
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    await renderApp(<App storage={storage} attachmentRepository={repository} />)
    fireEvent.change(sourceInput(), {
      target: {
        files: [new File(
          [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0])],
          'late-simulation.png',
          { type: 'image/png' },
        )],
      },
    })
    await screen.findAllByText('late-simulation.png')
    fireEvent.click(screen.getByRole('button', { name: '展開 late-simulation.png' }))
    await waitFor(() => expect(createImageBitmap).toHaveBeenCalledOnce())

    fireEvent.click(screen.getByRole('button', {
      name: '模擬附件遺失 late-simulation.png',
    }))
    expect(await screen.findByText('attachment-missing: late-simulation.png'))
      .toBeInTheDocument()
    await act(async () => {
      resolveDecode({ close: vi.fn() })
      await decode
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(createObjectURL).toHaveBeenCalledOnce()
    expect(revokeObjectURL).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('img', { name: '附件預覽 late-simulation.png' }))
      .not.toBeInTheDocument()
  })

  it('retains both exact IDs when two missing-binary simulations are enabled rapidly', async () => {
    window.history.replaceState({}, '', '/?diagnostics=1')
    const repository = new MemoryAttachmentRepository()
    await renderApp(
      <App storage={new Map<string, string>()} attachmentRepository={repository} />,
    )
    for (const fileName of ['first-simulation.bin', 'second-simulation.bin']) {
      fireEvent.change(sourceInput(), {
        target: { files: [new File([fileName], fileName)] },
      })
      await screen.findAllByText(fileName)
    }

    fireEvent.click(screen.getByRole('button', {
      name: '模擬附件遺失 first-simulation.bin',
    }))
    fireEvent.click(screen.getByRole('button', {
      name: '模擬附件遺失 second-simulation.bin',
    }))

    expect(await screen.findByText('attachment-missing: first-simulation.bin'))
      .toBeInTheDocument()
    expect(await screen.findByText('attachment-missing: second-simulation.bin'))
      .toBeInTheDocument()
    expect(screen.getByRole('button', {
      name: '取消附件遺失模擬 first-simulation.bin',
    })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', {
      name: '取消附件遺失模擬 second-simulation.bin',
    })).toHaveAttribute('aria-pressed', 'true')
  })

  it('disposes every preview once when two source cards share a simulated-missing attachment', async () => {
    window.history.replaceState({}, '', '/?diagnostics=1')
    const storage = new Map<string, string>()
    const repository = new MemoryAttachmentRepository()
    const workspaceRepository = new MemoryWorkspaceRepository()
    const attachmentId = '00000000-0000-4000-8000-000000000301'
    const timestamp = '2026-08-21T00:00:00.000Z'
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0])
    const seededBoard: BoardState = {
      elements: [],
      attachments: [{
        id: attachmentId,
        fileName: 'shared.png',
        mimeType: 'image/png',
        extension: 'png',
        size: png.byteLength,
        sha256: 'a'.repeat(64),
        importedAt: timestamp,
        writtenAt: timestamp,
        storageRef: `indexeddb:attachments:${attachmentId}`,
      }],
      sourceCards: [
        {
          id: 'source-card-shared-first',
          attachmentId,
          collapsed: true,
          position: { x: 10, y: 20 },
          annotationIds: [],
          preview: {
            status: 'unavailable', adapterId: null, adapterVersion: null, errorCode: null,
          },
        },
        {
          id: 'source-card-shared-second',
          attachmentId,
          collapsed: true,
          position: { x: 30, y: 40 },
          annotationIds: [],
          preview: {
            status: 'unavailable', adapterId: null, adapterVersion: null, errorCode: null,
          },
        },
      ],
      selections: [],
      checkpoints: [
        {
          id: 'checkpoint-source-card-shared-first',
          reason: 'source-card-created',
          eventTime: timestamp,
          writeTime: timestamp,
        },
        {
          id: 'checkpoint-source-card-shared-second',
          reason: 'source-card-created',
          eventTime: timestamp,
          writeTime: timestamp,
        },
      ],
    }
    saveBoard(storage, seededBoard)
    await repository.put(attachmentId, new Blob([png], { type: 'image/png' }))
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ close: vi.fn() }))
    const createObjectURL = vi.spyOn(URL, 'createObjectURL')
      .mockReturnValueOnce('blob:shared-first')
      .mockReturnValueOnce('blob:shared-second')
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    const view = await renderApp(
      <App
        storage={storage}
        attachmentRepository={repository}
        workspaceRepository={workspaceRepository}
      />,
    )

    showPanel('來源')
    const initialExpandButtons = screen.getAllByRole('button', { name: '展開 shared.png' })
    expect(initialExpandButtons).toHaveLength(2)
    fireEvent.click(initialExpandButtons[0])
    await waitFor(() => {
      expect(screen.getAllByRole('img', { name: '附件預覽 shared.png' })).toHaveLength(1)
    })
    fireEvent.click(screen.getByRole('button', { name: '展開 shared.png' }))
    await waitFor(() => {
      expect(screen.getAllByRole('img', { name: '附件預覽 shared.png' })).toHaveLength(2)
    })
    expect(createObjectURL).toHaveBeenCalledTimes(2)

    fireEvent.click(screen.getByRole('button', { name: '模擬附件遺失 shared.png' }))

    expect(await screen.findByText('attachment-missing: shared.png')).toBeInTheDocument()
    expect(screen.queryAllByRole('img', { name: '附件預覽 shared.png' })).toHaveLength(0)
    for (const download of screen.getAllByRole('button', { name: '下載 shared.png' })) {
      expect(download).toBeDisabled()
    }
    expect(revokeObjectURL).toHaveBeenCalledTimes(2)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:shared-first')
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:shared-second')

    view.unmount()
    expect(revokeObjectURL).toHaveBeenCalledTimes(2)
  })

  it('disposes ready and late previews once when shared attachment simulation starts mid-decode', async () => {
    window.history.replaceState({}, '', '/?diagnostics=1')
    const storage = new Map<string, string>()
    const repository = new MemoryAttachmentRepository()
    const workspaceRepository = new MemoryWorkspaceRepository()
    const attachmentId = '00000000-0000-4000-8000-000000000302'
    const timestamp = '2026-08-21T00:00:00.000Z'
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0])
    saveBoard(storage, {
      elements: [],
      attachments: [{
        id: attachmentId,
        fileName: 'shared-late.png',
        mimeType: 'image/png',
        extension: 'png',
        size: png.byteLength,
        sha256: 'd'.repeat(64),
        importedAt: timestamp,
        writtenAt: timestamp,
        storageRef: `indexeddb:attachments:${attachmentId}`,
      }],
      sourceCards: [
        {
          id: 'source-card-shared-ready', attachmentId, collapsed: true,
          position: { x: 10, y: 20 }, annotationIds: [],
          preview: {
            status: 'unavailable', adapterId: null, adapterVersion: null, errorCode: null,
          },
        },
        {
          id: 'source-card-shared-pending', attachmentId, collapsed: true,
          position: { x: 30, y: 40 }, annotationIds: [],
          preview: {
            status: 'unavailable', adapterId: null, adapterVersion: null, errorCode: null,
          },
        },
      ],
      selections: [],
      checkpoints: [
        {
          id: 'checkpoint-source-card-shared-ready', reason: 'source-card-created',
          eventTime: timestamp, writeTime: timestamp,
        },
        {
          id: 'checkpoint-source-card-shared-pending', reason: 'source-card-created',
          eventTime: timestamp, writeTime: timestamp,
        },
      ],
    })
    await repository.put(attachmentId, new Blob([png], { type: 'image/png' }))
    let resolveLateDecode!: (bitmap: { close: () => void }) => void
    const lateDecode = new Promise<{ close: () => void }>((resolve) => {
      resolveLateDecode = resolve
    })
    const createImageBitmap = vi.fn()
      .mockResolvedValueOnce({ close: vi.fn() })
      .mockReturnValueOnce(lateDecode)
    vi.stubGlobal('createImageBitmap', createImageBitmap)
    const createObjectURL = vi.spyOn(URL, 'createObjectURL')
      .mockReturnValueOnce('blob:shared-ready')
      .mockReturnValueOnce('blob:shared-late')
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    const view = await renderApp(
      <App
        storage={storage}
        attachmentRepository={repository}
        workspaceRepository={workspaceRepository}
      />,
    )

    showPanel('來源')
    const initialExpandButtons = screen.getAllByRole('button', { name: '展開 shared-late.png' })
    fireEvent.click(initialExpandButtons[0])
    await waitFor(() => {
      expect(screen.getAllByRole('img', { name: '附件預覽 shared-late.png' })).toHaveLength(1)
    })
    fireEvent.click(screen.getByRole('button', { name: '展開 shared-late.png' }))
    await waitFor(() => expect(createImageBitmap).toHaveBeenCalledTimes(2))

    fireEvent.click(screen.getByRole('button', {
      name: '模擬附件遺失 shared-late.png',
    }))
    expect(await screen.findByText('attachment-missing: shared-late.png')).toBeInTheDocument()
    expect(revokeObjectURL).toHaveBeenCalledTimes(1)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:shared-ready')
    expect(screen.queryAllByRole('img', { name: '附件預覽 shared-late.png' })).toHaveLength(0)

    await act(async () => {
      resolveLateDecode({ close: vi.fn() })
      await lateDecode
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(createObjectURL).toHaveBeenCalledTimes(2)
    expect(revokeObjectURL).toHaveBeenCalledTimes(2)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:shared-late')
    expect(screen.queryAllByRole('img', { name: '附件預覽 shared-late.png' })).toHaveLength(0)
    view.unmount()
    expect(revokeObjectURL).toHaveBeenCalledTimes(2)
  })

  it('injects one attachment persistence failure and verifies rollback before allowing retry', async () => {
    window.history.replaceState({}, '', '/?diagnostics=1')
    const storage = new Map<string, string>()
    const repository = new MemoryAttachmentRepository()
    const failedId = '00000000-0000-4000-8000-000000000111'
    const retryId = '00000000-0000-4000-8000-000000000112'
    vi.spyOn(crypto, 'randomUUID')
      .mockReturnValueOnce('00000000-0000-4000-8000-000000000110')
      .mockReturnValueOnce(failedId)
      .mockReturnValueOnce(retryId)
    await renderApp(<App storage={storage} attachmentRepository={repository} />)

    fireEvent.click(screen.getByRole('button', { name: '下一次附件保存失敗' }))
    fireEvent.change(sourceInput(), {
      target: { files: [new File(['fail'], 'fault.bin')] },
    })

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'fault.bin: diagnostic-persistence-failure',
    )
    expect(document.querySelectorAll('[data-source-card-id]')).toHaveLength(0)
    expect(await repository.has(failedId)).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '檢查故障清理' }))
    expect(await screen.findByLabelText('故障清理結果')).toHaveTextContent('"cleanupPass": true')

    fireEvent.change(sourceInput(), {
      target: { files: [new File(['retry'], 'retry.bin')] },
    })
    expect(await screen.findByRole('button', { name: '下載 retry.bin' })).toBeInTheDocument()
    expect(await repository.has(retryId)).toBe(true)
  })

  it('injects one workspace quota failure without orphaning state, then saves the retry', async () => {
    window.history.replaceState({}, '', '/?diagnostics=1')
    const workspaceRepository = new MemoryWorkspaceRepository()
    await renderApp(
      <App
        storage={new Map<string, string>()}
        attachmentRepository={new MemoryAttachmentRepository()}
        workspaceRepository={workspaceRepository}
      />,
    )
    const latestBefore = await workspaceRepository.readLatest()
    const previousBefore = await workspaceRepository.readPreviousKnownGood()

    fireEvent.click(screen.getByRole('button', { name: 'Arm workspace quota failure' }))
    createNote('新增暫定結論')

    expect(await screen.findByRole('alert')).toHaveTextContent('board-save-failed')
    expect(screen.queryByText('暫定結論：請在 Codex 討論後替換這張重點卡。')).not.toBeInTheDocument()
    expect(await workspaceRepository.readLatest()).toEqual(latestBefore)
    expect(await workspaceRepository.readPreviousKnownGood()).toEqual(previousBefore)

    createNote('新增暫定結論')
    expect(await screen.findByText('暫定結論：請在 Codex 討論後替換這張重點卡。')).toBeInTheDocument()
    await waitFor(async () => {
      expect((await workspaceRepository.readLatest())?.body.boardState.elements).toHaveLength(1)
    })
    expect((await workspaceRepository.readLatest())?.body.sequence)
      .toBeGreaterThan(latestBefore?.body.sequence ?? 0)
    expect(await workspaceRepository.readPreviousKnownGood()).toEqual(latestBefore)
  })

  it('retries the authoritative rollback state instead of reviving a rejected key-point card', async () => {
    window.history.replaceState({}, '', '/?diagnostics=1')
    const workspaceRepository = new MemoryWorkspaceRepository()
    const storage = new Map<string, string>()
    const attachmentRepository = new MemoryAttachmentRepository()
    const first = await renderApp(
      <App
        storage={storage}
        attachmentRepository={attachmentRepository}
        workspaceRepository={workspaceRepository}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Arm workspace quota failure' }))
    createNote('新增下一步')
    expect(await screen.findByRole('alert')).toHaveTextContent('board-save-failed')
    expect(screen.queryByText('下一步：請在 Codex 討論後替換這張重點卡。')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Retry save' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveAttribute('data-save-status', 'saved'))
    expect((await workspaceRepository.readLatest())?.body.boardState.elements).toEqual([])

    first.unmount()
    await renderApp(
      <App
        storage={storage}
        attachmentRepository={attachmentRepository}
        workspaceRepository={workspaceRepository}
      />,
    )
    expect(screen.queryByText('下一步：請在 Codex 討論後替換這張重點卡。')).not.toBeInTheDocument()
  })

  it('contains persistent Retry failures, preserves the safe rollback, and coalesces rapid Retry clicks', async () => {
    const secret = 'tenant-private-token'
    const workspaceRepository = new MemoryWorkspaceRepository()
    const storage = new Map<string, string>()
    const attachmentRepository = new MemoryAttachmentRepository()
    const view = await renderApp(
      <App
        storage={storage}
        attachmentRepository={attachmentRepository}
        workspaceRepository={workspaceRepository}
      />,
    )
    const initialLatest = await workspaceRepository.readLatest()
    const initialPrevious = await workspaceRepository.readPreviousKnownGood()
    const initialStatus = screen.getByRole('status').textContent
    const commit = workspaceRepository.commit.bind(workspaceRepository)
    let attempts = 0
    let releaseRapidFailure!: () => void
    const rapidFailureGate = new Promise<void>((resolve) => { releaseRapidFailure = resolve })
    workspaceRepository.commit = vi.fn(async (snapshot) => {
      attempts += 1
      if (attempts <= 2) throw new Error(secret)
      if (attempts === 3) {
        await rapidFailureGate
        throw new Error(secret)
      }
      await commit(snapshot)
    })
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const unhandled: unknown[] = []
    const onUnhandled = (event: PromiseRejectionEvent) => {
      event.preventDefault()
      unhandled.push(event.reason)
    }
    window.addEventListener('unhandledrejection', onUnhandled)

    createNote('新增下一步')
    expect(await screen.findByRole('alert')).toHaveTextContent('board-save-failed')
    expect(document.body).not.toHaveTextContent(secret)
    expect(screen.queryByText('下一步：請在 Codex 討論後替換這張重點卡。')).not.toBeInTheDocument()
    expect(await workspaceRepository.readLatest()).toEqual(initialLatest)
    expect(await workspaceRepository.readPreviousKnownGood()).toEqual(initialPrevious)

    fireEvent.click(screen.getByRole('button', { name: 'Retry save' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveAttribute('data-save-status', 'error'))
    expect(screen.getByRole('button', { name: 'Retry save' })).toBeInTheDocument()
    expect(screen.getByText('board-save-failed')).toBeInTheDocument()
    expect(screen.getByRole('status').textContent).toBe(initialStatus?.replace('草稿已保存', '保存失敗'))
    expect(document.body).not.toHaveTextContent(secret)
    expect(await workspaceRepository.readLatest()).toEqual(initialLatest)
    expect(await workspaceRepository.readPreviousKnownGood()).toEqual(initialPrevious)

    const retry = screen.getByRole('button', { name: 'Retry save' })
    fireEvent.click(retry)
    fireEvent.click(retry)
    await waitFor(() => expect(workspaceRepository.commit).toHaveBeenCalledTimes(3))
    expect(attempts).toBe(3)
    expect(screen.getByText('board-save-failed')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveAttribute('data-save-status', 'saving')

    releaseRapidFailure()
    await waitFor(() => expect(screen.getByRole('status')).toHaveAttribute('data-save-status', 'error'))
    expect(screen.getByText('board-save-failed')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Retry save' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveAttribute('data-save-status', 'saved'))
    expect(attempts).toBe(4)
    expect((await workspaceRepository.readLatest())?.body.boardState.elements).toEqual([])
    expect(screen.queryByText('board-save-failed')).not.toBeInTheDocument()
    expect(unhandled).toEqual([])
    expect(consoleError).not.toHaveBeenCalled()

    view.unmount()
    window.removeEventListener('unhandledrejection', onUnhandled)
    await renderApp(
      <App
        storage={storage}
        attachmentRepository={attachmentRepository}
        workspaceRepository={workspaceRepository}
      />,
    )
    expect(screen.queryByText('下一步：請在 Codex 討論後替換這張重點卡。')).not.toBeInTheDocument()
  })

  it('does not let a rapid no-op Retry clear the alert while the real Retry is pending or fails', async () => {
    const workspaceRepository = new MemoryWorkspaceRepository()
    await renderApp(
      <App
        storage={new Map<string, string>()}
        attachmentRepository={new MemoryAttachmentRepository()}
        workspaceRepository={workspaceRepository}
      />,
    )
    const commit = workspaceRepository.commit.bind(workspaceRepository)
    let failInitial = true
    workspaceRepository.commit = vi.fn(async (snapshot) => {
      if (failInitial) {
        failInitial = false
        throw new Error('tenant-private-token')
      }
      await commit(snapshot)
    })
    createNote('新增下一步')
    expect(await screen.findByText('board-save-failed')).toBeInTheDocument()

    let rejectPending!: (error: unknown) => void
    const pendingRetry = new Promise<void>((_resolve, reject) => { rejectPending = reject })
    const retrySpy = vi.spyOn(AutosaveController.prototype, 'retry')
      .mockImplementationOnce(() => pendingRetry)
      .mockResolvedValueOnce(undefined)
    const retryButton = screen.getByRole('button', { name: 'Retry save' })
    fireEvent.click(retryButton)
    fireEvent.click(retryButton)
    await waitFor(() => expect(retrySpy).toHaveBeenCalledTimes(2))

    expect(screen.getByText('board-save-failed')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveAttribute('data-save-status', 'error')

    rejectPending(new Error('tenant-private-token'))
    await Promise.resolve()
    expect(screen.getByText('board-save-failed')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveAttribute('data-save-status', 'error')

    retrySpy.mockRestore()
    fireEvent.click(screen.getByRole('button', { name: 'Retry save' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveAttribute('data-save-status', 'saved'))
    expect(screen.queryByText('board-save-failed')).not.toBeInTheDocument()
  })

  it('clears only the stale board save alert after Retry succeeds', async () => {
    const workspaceRepository = new MemoryWorkspaceRepository()
    const attachmentRepository = new MemoryAttachmentRepository()
    await renderApp(
      <App
        storage={new Map<string, string>()}
        attachmentRepository={attachmentRepository}
        workspaceRepository={workspaceRepository}
      />,
    )
    fireEvent.change(sourceInput(), {
      target: { files: [new File(['kept'], 'independent-error.weird')] },
    })
    await screen.findAllByText('independent-error.weird')
    const attachmentId = (await workspaceRepository.readLatest())?.body.boardState.attachments[0]?.id
    expect(attachmentId).toBeDefined()
    await attachmentRepository.delete(attachmentId!)
    fireEvent.click(screen.getByRole('button', { name: '下載 independent-error.weird' }))
    expect(await screen.findByText('independent-error.weird: attachment-missing')).toBeInTheDocument()

    const commit = workspaceRepository.commit.bind(workspaceRepository)
    let failNextCommit = true
    workspaceRepository.commit = vi.fn(async (snapshot) => {
      if (failNextCommit) {
        failNextCommit = false
        throw new Error('tenant-private-token')
      }
      await commit(snapshot)
    })
    createNote('新增下一步')
    expect(await screen.findByText('board-save-failed')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Retry save' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveAttribute('data-save-status', 'saved'))

    expect(screen.queryByText('board-save-failed')).not.toBeInTheDocument()
    expect(screen.getByText('independent-error.weird: attachment-missing')).toBeInTheDocument()
  })

  it('waits for rollback reconciliation before Retry submits the authoritative state', async () => {
    const workspaceRepository = new MemoryWorkspaceRepository()
    await renderApp(
      <App
        storage={new Map<string, string>()}
        attachmentRepository={new MemoryAttachmentRepository()}
        workspaceRepository={workspaceRepository}
      />,
    )
    const commit = workspaceRepository.commit.bind(workspaceRepository)
    let attempts = 0
    workspaceRepository.commit = vi.fn(async (snapshot) => {
      attempts += 1
      if (attempts === 1) throw new Error('tenant-private-token')
      await commit(snapshot)
    })
    const realDigest = crypto.subtle.digest.bind(crypto.subtle)
    let digestCalls = 0
    let reconciliationStarted!: () => void
    const started = new Promise<void>((resolve) => { reconciliationStarted = resolve })
    let releaseReconciliation!: () => void
    const gate = new Promise<void>((resolve) => { releaseReconciliation = resolve })
    vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (algorithm, data) => {
      digestCalls += 1
      if (digestCalls === 2) {
        reconciliationStarted()
        await gate
      }
      return realDigest(algorithm, data)
    })

    createNote('新增下一步')
    await started
    const retry = await screen.findByRole('button', { name: 'Retry save' })
    fireEvent.click(retry)
    await Promise.resolve()

    expect(workspaceRepository.commit).toHaveBeenCalledOnce()
    releaseReconciliation()
    await waitFor(() => expect(workspaceRepository.commit).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.getByRole('status')).toHaveAttribute('data-save-status', 'saved'))
    expect((await workspaceRepository.readLatest())?.body.boardState.elements).toEqual([])
  })

  it.each(['workspace-save-superseded', 'autosave-controller-disposed'])(
    'consumes the bounded %s rejection at the Retry UI boundary',
    async (rejectionCode) => {
      const workspaceRepository = new MemoryWorkspaceRepository()
      await renderApp(
        <App
          storage={new Map<string, string>()}
          attachmentRepository={new MemoryAttachmentRepository()}
          workspaceRepository={workspaceRepository}
        />,
      )
      workspaceRepository.commit = vi.fn(async () => { throw new Error('tenant-private-token') })
      createNote('新增下一步')
      await screen.findByRole('alert')
      const retry = vi.spyOn(AutosaveController.prototype, 'retry')
        .mockRejectedValueOnce(new Error(rejectionCode))
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)

      fireEvent.click(screen.getByRole('button', { name: 'Retry save' }))
      await waitFor(() => expect(retry).toHaveBeenCalledOnce())
      await Promise.resolve()

      expect(consoleError).not.toHaveBeenCalled()
      expect(document.body).not.toHaveTextContent(rejectionCode)
      expect(screen.getByRole('status')).toHaveAttribute('data-save-status', 'error')
      expect(screen.getByRole('button', { name: 'Retry save' })).toBeInTheDocument()
    },
  )

  it('consumes a Retry rejection that settles after the App unmounts', async () => {
    const secret = 'tenant-private-token'
    const workspaceRepository = new MemoryWorkspaceRepository()
    const view = await renderApp(
      <App
        storage={new Map<string, string>()}
        attachmentRepository={new MemoryAttachmentRepository()}
        workspaceRepository={workspaceRepository}
      />,
    )
    let releaseRetry!: () => void
    const retryGate = new Promise<void>((resolve) => { releaseRetry = resolve })
    let attempts = 0
    workspaceRepository.commit = vi.fn(async () => {
      attempts += 1
      if (attempts === 1) throw new Error(secret)
      await retryGate
      throw new Error(secret)
    })
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const unhandled: unknown[] = []
    const onUnhandled = (event: PromiseRejectionEvent) => {
      event.preventDefault()
      unhandled.push(event.reason)
    }
    window.addEventListener('unhandledrejection', onUnhandled)

    createNote('新增下一步')
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: 'Retry save' }))
    await waitFor(() => expect(workspaceRepository.commit).toHaveBeenCalledTimes(2))
    view.unmount()
    releaseRetry()
    await waitFor(() => expect(attempts).toBe(2))
    await Promise.resolve()

    expect(unhandled).toEqual([])
    expect(consoleError).not.toHaveBeenCalled()
    expect(document.body).not.toHaveTextContent(secret)
    window.removeEventListener('unhandledrejection', onUnhandled)
  })

  it('does not revive attachment metadata after failed import cleanup and Retry save', async () => {
    window.history.replaceState({}, '', '/?diagnostics=1')
    const workspaceRepository = new MemoryWorkspaceRepository()
    const storage = new Map<string, string>()
    const attachmentRepository = new MemoryAttachmentRepository()
    const failedId = '00000000-0000-4000-8000-000000000202'
    let idCall = 0
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
      idCall += 1
      if (idCall === 2) return failedId
      return `00000000-0000-4000-8000-${String(200 + idCall).padStart(12, '0')}`
    })
    const first = await renderApp(
      <App
        storage={storage}
        attachmentRepository={attachmentRepository}
        workspaceRepository={workspaceRepository}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Arm workspace quota failure' }))
    fireEvent.change(sourceInput(), {
      target: { files: [new File(['failed'], 'failed-retry.bin')] },
    })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'failed-retry.bin: workspace-quota-like-failure',
    )
    expect(await attachmentRepository.has(failedId)).toBe(false)
    expect(document.querySelectorAll('[data-source-card-id]')).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'Retry save' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveAttribute('data-save-status', 'saved'))
    const latest = await workspaceRepository.readLatest()
    expect(latest?.body.boardState.attachments).toEqual([])
    expect(latest?.body.boardState.sourceCards).toEqual([])
    expect(await attachmentRepository.has(failedId)).toBe(false)

    first.unmount()
    await renderApp(
      <App
        storage={storage}
        attachmentRepository={attachmentRepository}
        workspaceRepository={workspaceRepository}
      />,
    )
    expect(document.querySelectorAll('[data-source-card-id]')).toHaveLength(0)
  })

  it('rolls back a rejected workspace import without exposing commit details or leaving binary', async () => {
    const secret = 'C:\\Users\\TestUser\\import token=data:text/plain,serialized-content'
    const attachmentRepository = new MemoryAttachmentRepository()
    const workspaceRepository = new MemoryWorkspaceRepository()
    const commit = workspaceRepository.commit.bind(workspaceRepository)
    let rejectCommits = false
    workspaceRepository.commit = async (snapshot) => {
      if (rejectCommits) throw new Error(secret)
      await commit(snapshot)
    }
    let importedId: string | null = null
    const putIfAbsent = attachmentRepository.putIfAbsent.bind(attachmentRepository)
    attachmentRepository.putIfAbsent = async (id, blob) => {
      importedId = id
      return putIfAbsent(id, blob)
    }
    await renderApp(
      <App
        storage={new Map<string, string>()}
        attachmentRepository={attachmentRepository}
        workspaceRepository={workspaceRepository}
      />,
    )
    const latestBefore = await workspaceRepository.readLatest()
    rejectCommits = true

    fireEvent.change(sourceInput(), {
      target: { files: [new File(['secret'], 'private.bin')] },
    })

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'private.bin: attachment-import-failed',
    )
    expect(document.body).not.toHaveTextContent(secret)
    expect(document.querySelectorAll('[data-source-card-id]')).toHaveLength(0)
    expect(importedId).not.toBeNull()
    expect(await attachmentRepository.has(importedId!)).toBe(false)
    expect(await workspaceRepository.readLatest()).toEqual(latestBefore)
  })

  it('routes a PDF dropped onto the canvas to source attachments before native file handling', async () => {
    vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:test-pdf')
    vi.spyOn(URL,'revokeObjectURL').mockImplementation(()=>{})
    const repository=new MemoryAttachmentRepository()
    const workspaceRepository=new MemoryWorkspaceRepository(),storage=new Map<string,string>()
    const put=vi.spyOn(repository,'putIfAbsent')
    const mounted=await renderApp(<App storage={storage} attachmentRepository={repository} workspaceRepository={workspaceRepository}/>)
    const nativeDrop=vi.fn()
    screen.getByTestId('canvas').addEventListener('drop',nativeDrop)
    const pdf=new File(['%PDF-1.7\n'],'dropped.pdf',{type:'application/pdf'})
    fireEvent.drop(screen.getByTestId('canvas'),{dataTransfer:{files:[pdf],types:['Files']}})
    await waitFor(()=>expect(document.querySelectorAll('[data-source-card-id]')).toHaveLength(1))
    expect(nativeDrop).not.toHaveBeenCalled()
    expect(put).toHaveBeenCalledTimes(1)
    expect(await (await repository.get(put.mock.calls[0][0]))!.text()).toBe(await pdf.text())
    await waitFor(()=>expect(excalidrawHarness.addFiles).toHaveBeenCalledTimes(1))
    expect(excalidrawHarness.updateScene).toHaveBeenCalledWith(expect.objectContaining({elements:[expect.objectContaining({type:'image',customData:{whiteboardPdf:{version:1,attachmentId:put.mock.calls[0][0],page:1}}})]}))
    expect(screen.queryByRole('img',{name:'dropped.pdf 第 1 頁'})).not.toBeInTheDocument()
    showPanel('來源')
    fireEvent.click(screen.getByRole('button',{name:'移除 dropped.pdf'}))
    await waitFor(()=>expect(document.querySelectorAll('[data-source-card-id]')).toHaveLength(0))
    expect(await repository.has(put.mock.calls[0][0])).toBe(true)
    mounted.unmount()
  })

  it.each(['docx','pptx'])('places %s directly onto the canvas and keeps its original bytes',async format=>{
    const attachments=new MemoryAttachmentRepository(),put=vi.spyOn(attachments,'putIfAbsent')
    await renderApp(<App storage={new Map()} attachmentRepository={attachments} workspaceRepository={new MemoryWorkspaceRepository()}/> )
    const nativeDrop=vi.fn();screen.getByTestId('canvas').addEventListener('drop',nativeDrop)
    const file=new File(['PK fixture'],`document.${format}`)
    fireEvent.drop(screen.getByTestId('canvas'),{dataTransfer:{files:[file],types:['Files']}})
    await waitFor(()=>expect(excalidrawHarness.updateScene).toHaveBeenCalledWith(expect.objectContaining({elements:[expect.objectContaining({customData:{whiteboardDocument:{version:1,attachmentId:put.mock.calls[0][0],page:1,format}}})]})))
    expect(nativeDrop).not.toHaveBeenCalled()
    expect(await(await attachments.get(put.mock.calls[0][0]))!.text()).toBe('PK fixture')
    expect(screen.queryByText('正在準備文件，完成後會直接顯示在畫布…')).not.toBeInTheDocument()
  })

  it('leaves image-only drops to the native canvas', async () => {
    const repository=new MemoryAttachmentRepository(),put=vi.spyOn(repository,'putIfAbsent')
    await renderApp(<App storage={new Map()} attachmentRepository={repository}/>)
    const nativeDrop=vi.fn()
    screen.getByTestId('canvas').addEventListener('drop',nativeDrop)
    fireEvent.drop(screen.getByTestId('canvas'),{dataTransfer:{files:[new File(['png'],'a.png',{type:'image/png'})],types:['Files']}})
    expect(nativeDrop).toHaveBeenCalledTimes(1)
    expect(put).not.toHaveBeenCalled()
  })

  it('rolls back a rejected final preview commit and disposes its resource without exposing details', async () => {
    const secret = 'C:\\Users\\TestUser\\preview token=data:image/png;base64,serialized-content'
    const attachmentRepository = new MemoryAttachmentRepository()
    const workspaceRepository = new MemoryWorkspaceRepository()
    const commit = workspaceRepository.commit.bind(workspaceRepository)
    workspaceRepository.commit = async (snapshot) => {
      if (snapshot.body.boardState.sourceCards[0]?.preview.status === 'ready') {
        throw new Error(secret)
      }
      await commit(snapshot)
    }
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ close: vi.fn() }))
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:rejected-ready-preview')
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    await renderApp(
      <App
        storage={new Map<string, string>()}
        attachmentRepository={attachmentRepository}
        workspaceRepository={workspaceRepository}
      />,
    )
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0])
    fireEvent.change(sourceInput(), {
      target: { files: [new File([png], 'private.png', { type: 'image/png' })] },
    })
    await screen.findAllByText('private.png')

    fireEvent.click(screen.getByRole('button', { name: '展開 private.png' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'private.png: attachment-preview-failed',
    )
    expect(document.body).not.toHaveTextContent(secret)
    expect(screen.queryByRole('img', { name: '附件預覽 private.png' })).not.toBeInTheDocument()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:rejected-ready-preview')
    expect((await workspaceRepository.readLatest())?.body.boardState.sourceCards[0]?.preview.status)
      .toBe('queued')
  })

  it('renders a discussion canvas with a focused AI key-point action', async () => {
    await renderApp(
      <App
        storage={new Map<string, string>()}
        attachmentRepository={new MemoryAttachmentRepository()}
      />,
    )

    expect(screen.getByRole('heading', { name: '討論白板' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '新增重點卡' })).toBeInTheDocument()
    expect(screen.getByTestId('canvas')).toBeInTheDocument()
  })

  it('renders a fatal state without normal controls when persisted board state is corrupt', async () => {
    const storage = new Map<string, string>([
      ['discussion-whiteboard.board.v2', JSON.stringify({ version: 999, board: {} })],
    ])

    render(<App storage={storage} attachmentRepository={new MemoryAttachmentRepository()} />)

    expect(await screen.findByRole('alert')).toHaveTextContent('unsupported-board-state')
    expect(screen.queryByTestId('canvas')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '新增重點卡' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('拖放任意檔案，或選擇檔案')).not.toBeInTheDocument()
  })

  it('renders a fatal state without normal controls when storage initialization throws', async () => {
    const storage = {
      getItem: vi.fn(() => { throw new Error('storage-read-failed') }),
      setItem: vi.fn(),
    }

    render(<App storage={storage} attachmentRepository={new MemoryAttachmentRepository()} />)

    expect(await screen.findByRole('alert')).toHaveTextContent('storage-read-failed')
    expect(screen.queryByTestId('canvas')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '新增重點卡' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('拖放任意檔案，或選擇檔案')).not.toBeInTheDocument()
  })

  it('normalizes a slug-shaped private workspace recovery error before rendering it', async () => {
    const secret = 'tenant-private-token'
    const workspaceRepository = new MemoryWorkspaceRepository()
    workspaceRepository.readLatest = async () => { throw new Error(secret) }

    render(
      <App
        storage={new Map<string, string>()}
        attachmentRepository={new MemoryAttachmentRepository()}
        workspaceRepository={workspaceRepository}
      />,
    )

    expect(await screen.findByRole('alert')).toHaveTextContent('workspace-recovery-failed')
    expect(document.body).not.toHaveTextContent(secret)
  })

  it('normalizes a slug-shaped private browser storage getter error', () => {
    const secret = 'tenant-private-token'
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new Error(secret)
    })

    render(<App attachmentRepository={new MemoryAttachmentRepository()} />)

    expect(screen.getByRole('alert')).toHaveTextContent('board-load-failed')
    expect(document.body).not.toHaveTextContent(secret)
  })

  it('does not invoke an own DOMException message accessor while normalizing browser storage failure', () => {
    const cause = new DOMException('local-storage-denied', 'SecurityError')
    const messageGetter = vi.fn(() => 'local-storage-denied')
    Object.defineProperty(cause, 'message', { configurable: true, get: messageGetter })
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw cause })

    render(<App attachmentRepository={new MemoryAttachmentRepository()} />)

    expect(screen.getByRole('alert')).toHaveTextContent('board-load-failed')
    expect(messageGetter).not.toHaveBeenCalled()
  })

  it('does not invoke a DOMException subclass message override while normalizing browser storage failure', () => {
    const messageGetter = vi.fn(() => 'local-storage-denied')
    class PrivateDOMException extends DOMException {
      override get message(): string {
        return messageGetter()
      }
    }
    const cause = new PrivateDOMException('local-storage-denied', 'SecurityError')
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw cause })

    render(<App attachmentRepository={new MemoryAttachmentRepository()} />)

    expect(screen.getByRole('alert')).toHaveTextContent('board-load-failed')
    expect(messageGetter).not.toHaveBeenCalled()
  })

  it('preserves the allowlisted code from a native DOMException localStorage failure', async () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('local-storage-denied', 'SecurityError')
    })

    render(<App attachmentRepository={new MemoryAttachmentRepository()} />)

    expect(screen.getByRole('alert')).toHaveTextContent('local-storage-denied')
    expect(screen.queryByTestId('canvas')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '新增重點卡' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('拖放任意檔案，或選擇檔案')).not.toBeInTheDocument()
  })

  it('replaces the visible board when the storage prop changes', async () => {
    const firstStorage = new Map<string, string>()
    const secondStorage = new Map<string, string>()
    const repository = new MemoryAttachmentRepository()
    const view = await renderApp(<App storage={firstStorage} attachmentRepository={repository} />)
    createNote('新增暫定結論')
    expect(await screen.findByText('暫定結論：請在 Codex 討論後替換這張重點卡。')).toBeInTheDocument()

    view.rerender(<App storage={secondStorage} attachmentRepository={repository} />)

    expect(screen.queryByText('暫定結論：請在 Codex 討論後替換這張重點卡。')).not.toBeInTheDocument()
    expect(await screen.findByText('尚未有重點卡。先在畫布整理素材，再把討論結論回寫到這裡。')).toBeInTheDocument()
  })

  it('does not let an import from an old storage instance overwrite the new instance UI', async () => {
    const firstStorage = new Map<string, string>()
    const secondStorage = new Map<string, string>()
    const repository = new MemoryAttachmentRepository()
    const originalPutIfAbsent = repository.putIfAbsent.bind(repository)
    let markPutStarted!: () => void
    let releasePut!: () => void
    const putStarted = new Promise<void>((resolve) => { markPutStarted = resolve })
    const putGate = new Promise<void>((resolve) => { releasePut = resolve })
    repository.putIfAbsent = async (id, blob) => {
      markPutStarted()
      await putGate
      return originalPutIfAbsent(id, blob)
    }
    const view = await renderApp(<App storage={firstStorage} attachmentRepository={repository} />)
    fireEvent.change(sourceInput(), {
      target: { files: [new File(['old'], 'old-instance.weird')] },
    })
    await putStarted

    view.rerender(<App storage={secondStorage} attachmentRepository={repository} />)
    await act(async () => {
      releasePut()
      await putGate
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(screen.queryByText('old-instance.weird')).not.toBeInTheDocument()
    expect(await screen.findByText('尚未有重點卡。先在畫布整理素材，再把討論結論回寫到這裡。')).toBeInTheDocument()
  })

  it('does not let an import from an old repository instance overwrite the new instance UI', async () => {
    const storage = new Map<string, string>()
    const oldRepository = new MemoryAttachmentRepository()
    const newRepository = new MemoryAttachmentRepository()
    const cancelledAttachmentId = '00000000-0000-4000-8000-000000000099'
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(cancelledAttachmentId)
    const originalPutIfAbsent = oldRepository.putIfAbsent.bind(oldRepository)
    let markPutStarted!: () => void
    let releasePut!: () => void
    const putStarted = new Promise<void>((resolve) => { markPutStarted = resolve })
    const putGate = new Promise<void>((resolve) => { releasePut = resolve })
    oldRepository.putIfAbsent = async (id, blob) => {
      markPutStarted()
      await putGate
      return originalPutIfAbsent(id, blob)
    }
    const view = await renderApp(<App storage={storage} attachmentRepository={oldRepository} />)
    fireEvent.change(sourceInput(), {
      target: { files: [new File(['old'], 'old-repository.weird')] },
    })
    await putStarted

    view.rerender(<App storage={storage} attachmentRepository={newRepository} />)
    await act(async () => {
      releasePut()
      await putGate
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(screen.queryByText('old-repository.weird')).not.toBeInTheDocument()
    expect(await screen.findByText('尚未有重點卡。先在畫布整理素材，再把討論結論回寫到這裡。')).toBeInTheDocument()
    expect(storage.size).toBe(0)
    expect(await oldRepository.has(cancelledAttachmentId)).toBe(false)
  })

  it('restores source-card metadata and imports a new file without exposing binary in storage', async () => {
    const storage = new Map<string, string>()
    const repository = new MemoryAttachmentRepository()
    const { unmount } = await renderApp(<App storage={storage} attachmentRepository={repository} />)

    fireEvent.change(sourceInput(), {
      target: {
        files: [new File(['hello'], 'notes.weird', { type: 'application/x-weird' })],
      },
    })

    expect(await screen.findAllByText('notes.weird')).toHaveLength(2)
    expect([...storage.values()].join('')).not.toContain('hello')
    expect([...storage.values()].join('')).not.toContain('data:')
    unmount()

    await renderApp(<App storage={storage} attachmentRepository={repository} />)
    expect(screen.getAllByText('notes.weird')).toHaveLength(2)
  })

  it('reports a missing binary after restore and disables unsafe controls', async () => {
    const storage = new Map<string, string>()
    const originalRepository = new MemoryAttachmentRepository()
    const workspaceRepository = new MemoryWorkspaceRepository()
    const unsafeFileName = 'restored\u202Emissing\u0000.weird'
    const displayFileName = 'restoredmissing.weird'
    const firstRender = await renderApp(
      <App storage={storage} attachmentRepository={originalRepository} workspaceRepository={workspaceRepository} />,
    )
    fireEvent.change(sourceInput(), {
      target: { files: [new File(['saved'], unsafeFileName)] },
    })
    await screen.findAllByText(displayFileName)
    firstRender.unmount()

    await renderApp(
      <App storage={storage} attachmentRepository={new MemoryAttachmentRepository()} workspaceRepository={workspaceRepository} />,
    )

    const missingAlert = await screen.findByText(`attachment-missing: ${displayFileName}`)
    expect(missingAlert).not.toHaveTextContent(/[\u0000-\u001f\u202a-\u202e]/)
    expect(screen.getAllByText(displayFileName)).toHaveLength(2)
    showPanel('來源')
    expect(screen.getByRole('button', { name: `下載 ${displayFileName}` })).toBeDisabled()
    expect(screen.getByRole('button', { name: `展開 ${displayFileName}` })).toBeDisabled()
    expect(screen.getByTestId('canvas')).toBeInTheDocument()
  })

  it('retains every confirmed missing ID when a later reconciliation check fails', async () => {
    const storage = new Map<string, string>()
    const originalRepository = new MemoryAttachmentRepository()
    const workspaceRepository = new MemoryWorkspaceRepository()
    const firstRender = await renderApp(
      <App
        storage={storage}
        attachmentRepository={originalRepository}
        workspaceRepository={workspaceRepository}
      />,
    )
    for (const fileName of ['first-missing.bin', 'check-fails.bin', 'third-missing.bin']) {
      fireEvent.change(sourceInput(), {
        target: { files: [new File([fileName], fileName)] },
      })
      await screen.findAllByText(fileName)
    }
    const attachmentIds = (await workspaceRepository.readLatest())!.body.boardState.attachments
      .map((metadata) => metadata.id)
    firstRender.unmount()

    const restoredRepository = new MemoryAttachmentRepository()
    restoredRepository.has = vi.fn(async (attachmentId: string) => {
      if (attachmentId === attachmentIds[1]) throw new Error('tenant-private-token')
      return false
    })
    await renderApp(
      <App
        storage={storage}
        attachmentRepository={restoredRepository}
        workspaceRepository={workspaceRepository}
      />,
    )

    expect(await screen.findByText('attachment-missing: first-missing.bin'))
      .toBeInTheDocument()
    expect(await screen.findByText('check-fails.bin: attachment-check-failed'))
      .toBeInTheDocument()
    expect(await screen.findByText('attachment-missing: third-missing.bin'))
      .toBeInTheDocument()
    expect(document.body).not.toHaveTextContent('tenant-private-token')
    showPanel('來源')
    expect(screen.getByRole('button', { name: '下載 first-missing.bin' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '下載 third-missing.bin' })).toBeDisabled()
    expect(document.querySelectorAll('[data-source-card-id]')).toHaveLength(3)
    const checkedAttachmentIds = vi.mocked(restoredRepository.has).mock.calls
      .map(([attachmentId]) => attachmentId)
    for (const attachmentId of attachmentIds) {
      expect(checkedAttachmentIds).toContain(attachmentId)
    }
  })

  it('ignores an obsolete StrictMode reconciliation result after the replay succeeds', async () => {
    const storage = new Map<string, string>()
    const workspaceRepository = new MemoryWorkspaceRepository()
    const repository = new MemoryAttachmentRepository()
    const attachmentId = '00000000-0000-4000-8000-000000000401'
    const timestamp = '2026-08-21T00:00:00.000Z'
    saveBoard(storage, {
      elements: [],
      attachments: [{
        id: attachmentId,
        fileName: 'strict-reconciliation.bin',
        mimeType: 'application/octet-stream',
        extension: 'bin',
        size: 1,
        sha256: 'c'.repeat(64),
        importedAt: timestamp,
        writtenAt: timestamp,
        storageRef: `indexeddb:attachments:${attachmentId}`,
      }],
      sourceCards: [{
        id: 'source-card-strict-reconciliation',
        attachmentId,
        collapsed: true,
        position: { x: 10, y: 20 },
        annotationIds: [],
        preview: {
          status: 'unavailable', adapterId: null, adapterVersion: null, errorCode: null,
        },
      }],
      selections: [],
      checkpoints: [{
        id: 'checkpoint-source-card-strict-reconciliation',
        reason: 'source-card-created',
        eventTime: timestamp,
        writeTime: timestamp,
      }],
    })
    let markObsoleteStarted!: () => void
    const obsoleteStarted = new Promise<void>((resolve) => { markObsoleteStarted = resolve })
    let releaseObsolete!: () => void
    const obsoleteGate = new Promise<void>((resolve) => { releaseObsolete = resolve })
    let markReplayCompleted!: () => void
    const replayCompleted = new Promise<void>((resolve) => { markReplayCompleted = resolve })
    let appInstanceChecks = 0
    repository.has = vi.fn(async () => {
      if (!document.querySelector('[data-testid="canvas"]')) return true
      appInstanceChecks += 1
      if (appInstanceChecks === 1) {
        markObsoleteStarted()
        await obsoleteGate
        return false
      }
      markReplayCompleted()
      return true
    })

    await renderApp(
      <StrictMode>
        <App
          storage={storage}
          attachmentRepository={repository}
          workspaceRepository={workspaceRepository}
        />
      </StrictMode>,
    )
    await obsoleteStarted
    await replayCompleted
    expect(screen.queryByText('attachment-missing: strict-reconciliation.bin'))
      .not.toBeInTheDocument()
    showPanel('來源')
    expect(screen.getByRole('button', { name: '下載 strict-reconciliation.bin' })).toBeEnabled()

    await act(async () => {
      releaseObsolete()
      await obsoleteGate
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(screen.queryByText('attachment-missing: strict-reconciliation.bin'))
      .not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '下載 strict-reconciliation.bin' })).toBeEnabled()
  })

  it('shows only sanitized basenames in missing-binary reconciliation warnings', async () => {
    const storage = new Map<string, string>()
    const workspaceRepository = new MemoryWorkspaceRepository()
    const timestamp = '2026-08-21T00:00:00.000Z'
    const posixAttachmentId = '00000000-0000-4000-8000-000000000202'
    const seededBoard: BoardState = {
      elements: [],
      attachments: [
        {
          id: posixAttachmentId,
          fileName: '/home/private-user/secret-posix.bin',
          mimeType: 'application/octet-stream',
          extension: 'bin',
          size: 1,
          sha256: 'b'.repeat(64),
          importedAt: timestamp,
          writtenAt: timestamp,
          storageRef: `indexeddb:attachments:${posixAttachmentId}`,
        },
      ],
      sourceCards: [
        {
          id: 'source-card-posix-path',
          attachmentId: posixAttachmentId,
          collapsed: true,
          position: { x: 30, y: 40 },
          annotationIds: [],
          preview: {
            status: 'unavailable', adapterId: null, adapterVersion: null, errorCode: null,
          },
        },
      ],
      selections: [],
      checkpoints: [
        {
          id: 'checkpoint-source-card-posix-path',
          reason: 'source-card-created',
          eventTime: timestamp,
          writeTime: timestamp,
        },
      ],
    }
    saveBoard(storage, seededBoard)

    await renderApp(
      <App
        storage={storage}
        attachmentRepository={new MemoryAttachmentRepository()}
        workspaceRepository={workspaceRepository}
      />,
    )

    expect(await screen.findByText('attachment-missing: secret-posix.bin'))
      .toBeInTheDocument()
    expect(document.body).not.toHaveTextContent('/home/private-user')
  })

  it('keeps actual missing binary controls disabled after a simulation is turned on and off', async () => {
    window.history.replaceState({}, '', '/?diagnostics=1')
    const storage = new Map<string, string>()
    const originalRepository = new MemoryAttachmentRepository()
    const workspaceRepository = new MemoryWorkspaceRepository()
    const firstRender = await renderApp(
      <App
        storage={storage}
        attachmentRepository={originalRepository}
        workspaceRepository={workspaceRepository}
      />,
    )
    fireEvent.change(sourceInput(), {
      target: { files: [new File(['saved'], 'actual-missing.weird')] },
    })
    await screen.findAllByText('actual-missing.weird')
    firstRender.unmount()

    await renderApp(
      <App
        storage={storage}
        attachmentRepository={new MemoryAttachmentRepository()}
        workspaceRepository={workspaceRepository}
      />,
    )

    expect(await screen.findByText('attachment-missing: actual-missing.weird'))
      .toBeInTheDocument()
    const toggle = screen.getByRole('button', {
      name: '模擬附件遺失 actual-missing.weird',
    })
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(toggle)

    await waitFor(() => expect(toggle).toHaveAttribute('aria-pressed', 'false'))
    expect(screen.getByText('attachment-missing: actual-missing.weird')).toBeInTheDocument()
    showPanel('來源')
    expect(screen.getByRole('button', { name: '下載 actual-missing.weird' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '展開 actual-missing.weird' })).toBeDisabled()
    expect(document.querySelectorAll('[data-source-card-id]')).toHaveLength(1)
  })

  it('reports a repository reconciliation error with the restored file name', async () => {
    const storage = new Map<string, string>()
    const originalRepository = new MemoryAttachmentRepository()
    const workspaceRepository = new MemoryWorkspaceRepository()
    const firstRender = await renderApp(
      <App storage={storage} attachmentRepository={originalRepository} workspaceRepository={workspaceRepository} />,
    )
    fireEvent.change(sourceInput(), {
      target: { files: [new File(['saved'], 'reconcile-error.weird')] },
    })
    await screen.findAllByText('reconcile-error.weird')
    firstRender.unmount()
    const failingRepository = new MemoryAttachmentRepository()
    failingRepository.has = vi.fn().mockRejectedValue(new Error('indexeddb-read-failed'))

    await renderApp(<App storage={storage} attachmentRepository={failingRepository} workspaceRepository={workspaceRepository} />)

    expect(await screen.findByText('reconcile-error.weird: indexeddb-read-failed')).toBeInTheDocument()
    expect(screen.getAllByText('reconcile-error.weird')).toHaveLength(2)
    showPanel('來源')
    expect(screen.getByRole('button', { name: '下載 reconcile-error.weird' })).toBeInTheDocument()
  })

  it('normalizes a slug-shaped private attachment reconciliation error', async () => {
    const storage = new Map<string, string>()
    const originalRepository = new MemoryAttachmentRepository()
    const workspaceRepository = new MemoryWorkspaceRepository()
    const firstRender = await renderApp(
      <App storage={storage} attachmentRepository={originalRepository} workspaceRepository={workspaceRepository} />,
    )
    fireEvent.change(sourceInput(), {
      target: { files: [new File(['saved'], 'private-reconcile.weird')] },
    })
    await screen.findAllByText('private-reconcile.weird')
    firstRender.unmount()
    const failingRepository = new MemoryAttachmentRepository()
    failingRepository.has = vi.fn().mockRejectedValue(new Error('tenant-private-token'))

    await renderApp(
      <App storage={storage} attachmentRepository={failingRepository} workspaceRepository={workspaceRepository} />,
    )

    expect(await screen.findByText('private-reconcile.weird: attachment-check-failed'))
      .toBeInTheDocument()
    expect(document.body).not.toHaveTextContent('tenant-private-token')
    expect(screen.getAllByText('private-reconcile.weird')).toHaveLength(2)
  })

  it('downloads the exact original blob with its original file name and revokes the object URL', async () => {
    const storage = new Map<string, string>()
    const repository = new MemoryAttachmentRepository()
    const bytes = new Uint8Array([1, 2, 3, 4])
    const objectUrl = 'blob:source-card-download'
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue(objectUrl)
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    let clickedDownload: { href: string; fileName: string } | undefined
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clickedDownload = { href: this.href, fileName: this.download }
    })
    await renderApp(<App storage={storage} attachmentRepository={repository} />)

    fireEvent.change(sourceInput(), {
      target: { files: [new File([bytes], 'original.weird', { type: 'application/x-weird' })] },
    })
    await screen.findAllByText('original.weird')
    const digestHex = '9f64a747e1b97f131fabb6b447296c9b6f0201e79fb3c5356e6c77e89b6a806a'
    const digestBytes = Uint8Array.from(
      digestHex.match(/../g)!,
      (pair) => Number.parseInt(pair, 16),
    )
    vi.spyOn(crypto.subtle, 'digest').mockResolvedValue(digestBytes.buffer)
    vi.useFakeTimers()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '下載 original.weird' }))
      for (let index = 0; index < 6; index += 1) await Promise.resolve()
    })

    expect(createObjectURL).toHaveBeenCalledTimes(1)
    const downloadedBlob = createObjectURL.mock.calls[0][0]
    expect(downloadedBlob).toBeInstanceOf(Blob)
    if (!(downloadedBlob instanceof Blob)) throw new Error('download-is-not-a-blob')
    expect(new Uint8Array(await downloadedBlob.arrayBuffer())).toEqual(bytes)
    expect(downloadedBlob.type).toBe('application/x-weird')
    expect(clickedDownload).toEqual({ href: objectUrl, fileName: 'original.weird' })
    expect(revokeObjectURL).not.toHaveBeenCalled()
    await act(async () => vi.runOnlyPendingTimers())
    expect(revokeObjectURL).toHaveBeenCalledWith(objectUrl)
  })

  it.each([
    ['SHA-256 differs', new Blob([new Uint8Array([4, 3, 2, 1])], { type: 'application/x-weird' })],
    ['size differs', new Blob([new Uint8Array([1, 2])], { type: 'application/x-weird' })],
    ['MIME type differs', new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'text/plain' })],
  ])('rejects a download before creating an object URL when %s', async (_case, replacement) => {
    const storage = new Map<string, string>()
    const repository = new MemoryAttachmentRepository()
    const createObjectURL = vi.spyOn(URL, 'createObjectURL')
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    await renderApp(<App storage={storage} attachmentRepository={repository} />)
    fireEvent.change(sourceInput(), {
      target: {
        files: [new File(
          [new Uint8Array([1, 2, 3, 4])],
          'integrity.weird',
          { type: 'application/x-weird' },
        )],
      },
    })
    await screen.findAllByText('integrity.weird')
    repository.get = vi.fn().mockResolvedValue(replacement)

    fireEvent.click(screen.getByRole('button', { name: '下載 integrity.weird' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'integrity.weird: attachment-integrity-mismatch',
    )
    expect(createObjectURL).not.toHaveBeenCalled()
    expect(click).not.toHaveBeenCalled()
  })

  it('reports a missing binary without removing the restored source card', async () => {
    const storage = new Map<string, string>()
    const repository = new MemoryAttachmentRepository()
    repository.get = vi.fn().mockResolvedValue(null)
    await renderApp(<App storage={storage} attachmentRepository={repository} />)

    fireEvent.change(sourceInput(), {
      target: { files: [new File(['kept'], 'kept.weird')] },
    })
    await screen.findAllByText('kept.weird')
    fireEvent.click(screen.getByRole('button', { name: '下載 kept.weird' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('kept.weird: attachment-missing')
    expect(screen.getAllByText('kept.weird')).toHaveLength(2)
    expect(screen.getByText('無可用預覽')).toBeInTheDocument()
  })

  it('persists a key-point card added after source-card state is restored', async () => {
    const storage = new Map<string, string>()
    const repository = new MemoryAttachmentRepository()
    const workspaceRepository = new MemoryWorkspaceRepository()
    const firstRender = await renderApp(<App storage={storage} attachmentRepository={repository} workspaceRepository={workspaceRepository} />)
    fireEvent.change(sourceInput(), {
      target: { files: [new File(['source'], 'restored.weird')] },
    })
    await screen.findAllByText('restored.weird')
    firstRender.unmount()

    const restoredRender = await renderApp(<App storage={storage} attachmentRepository={repository} workspaceRepository={workspaceRepository} />)
    createNote('新增暫定結論')
    expect(await screen.findByText('暫定結論：請在 Codex 討論後替換這張重點卡。')).toBeInTheDocument()
    restoredRender.unmount()

    await renderApp(<App storage={storage} attachmentRepository={repository} workspaceRepository={workspaceRepository} />)
    expect(screen.getAllByText('restored.weird')).toHaveLength(2)
    expect(await screen.findByText('暫定結論：請在 Codex 討論後替換這張重點卡。')).toBeInTheDocument()
  })

  it('rolls back a key-point card when saving fails and reports the error', async () => {
    let serialized: string | null = null
    let failWrites = true
    const storage = {
      getItem: vi.fn(() => serialized),
      setItem: vi.fn((_key: string, value: string) => {
        if (failWrites) throw new Error('metadata-quota-exceeded')
        serialized = value
      }),
    }
    await renderApp(<App storage={storage} attachmentRepository={new MemoryAttachmentRepository()} />)

    createNote('新增暫定結論')

    expect(await screen.findByRole('alert')).toHaveTextContent('board-save-failed')
    expect(screen.queryByText('暫定結論：請在 Codex 討論後替換這張重點卡。')).not.toBeInTheDocument()

    failWrites = false
    createNote('新增暫定結論')

    expect(await screen.findByText('暫定結論：請在 Codex 討論後替換這張重點卡。')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    const envelope = JSON.parse(serialized!) as {
      board: { elements: unknown[]; checkpoints: unknown[] }
    }
    expect(envelope.board.elements).toHaveLength(1)
    expect(envelope.board.checkpoints).toHaveLength(1)
  })

  it('awaits rejected durable key-point commit and rolls back only that session mutation', async () => {
    const existing: BoardState = {
      elements: [{
        id: 'card-1', kind: 'decision', text: 'last committed', sourceIds: [],
        createdAt: '2026-08-13T00:00:00.000Z',
      }],
      attachments: [], sourceCards: [], selections: [],
      checkpoints: [{
        id: 'checkpoint-card-1', reason: 'key-point-card-created',
        eventTime: '2026-08-13T00:00:00.000Z', writeTime: '2026-08-13T00:00:00.000Z',
      }],
    }
    const storage = new Map<string, string>()
    saveBoard(storage, existing)
    const before = [...storage.values()][0]
    const failure = new Error('durable-key-point-failed')
    const durableCommit = vi.fn(async () => { throw failure })
    await renderApp(<App
      storage={storage}
      attachmentRepository={new MemoryAttachmentRepository()}
      persistBoard={durableCommit}
    />)

    createNote('新增暫定結論')

    expect(await screen.findByRole('alert')).toHaveTextContent('board-save-failed')
    expect(screen.getByText('last committed')).toBeInTheDocument()
    expect(screen.queryByText('暫定結論：請在 Codex 討論後替換這張重點卡。')).not.toBeInTheDocument()
    expect([...storage.values()][0]).toBe(before)
    expect(durableCommit).toHaveBeenCalledOnce()
  })

  it('awaits rejected durable selection commit and keeps the last committed board authoritative', async () => {
    const storage = new Map<string, string>()
    const repository = new MemoryAttachmentRepository()
    let rejectDurable = false
    const durableCommit = vi.fn(async (board: BoardState) => {
      if (rejectDurable) throw new Error('durable-selection-failed')
      saveBoard(storage, board)
    })
    await renderApp(<App storage={storage} attachmentRepository={repository} persistBoard={durableCommit} />)
    fireEvent.change(sourceInput(), {
      target: { files: [new File(['prefix approved suffix'], 'durable.txt', { type: 'text/plain' })] },
    })
    await screen.findAllByText('durable.txt')
    fireEvent.click(screen.getByRole('button', { name: '展開 durable.txt' }))
    const textarea = await screen.findByLabelText('附件文字預覽') as HTMLTextAreaElement
    textarea.setSelectionRange(7, 15)
    fireEvent.select(textarea)
    const before = [...storage.values()][0]
    rejectDurable = true

    fireEvent.click(screen.getByRole('button', { name: '確認文字選取' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('board-save-failed')
    expect([...storage.values()][0]).toBe(before)
    expect(JSON.parse(before) as { board: { selections: unknown[] } })
      .toMatchObject({ board: { selections: [] } })
  })
})

it('reports preview failure separately after the original attachment has been saved',async()=>{
 const runtime=await import('./preview/pdfRuntime')
 const fail=vi.spyOn(runtime,'openPdf').mockRejectedValueOnce(new Error('pdf-pages'))
 try{
  await renderApp(<App attachmentRepository={new MemoryAttachmentRepository()}/>)
  fireEvent.change(sourceInput(),{target:{files:[new File(['%PDF-1.7'],'many-pages.pdf',{type:'application/pdf'})]}})
  expect(await screen.findByRole('alert')).toHaveTextContent('附件已保存')
  expect(screen.getByRole('button',{name:'下載 many-pages.pdf'})).toBeEnabled()
  expect(screen.getByRole('alert')).not.toHaveTextContent('attachment-import-failed')
 }finally{fail.mockRestore()}
})
