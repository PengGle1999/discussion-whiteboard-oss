import {StrictMode} from 'react'
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {UpdateNotice,UPDATE_CHECK_KEY} from './UpdateNotice'
import {installSharedPreferences} from '../shared/preferenceStorage'
afterEach(()=>{cleanup();localStorage.clear();vi.unstubAllGlobals()})
it('does not connect by default, supports manual checks and reports no release',async()=>{
  const fetcher=vi.fn().mockResolvedValue(new Response('',{status:404}));vi.stubGlobal('fetch',fetcher)
  render(<UpdateNotice/>);expect(fetcher).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('更新'))
  fireEvent.click(screen.getByRole('button',{name:'檢查更新'}))
  await screen.findByText('尚無正式發布版本。');expect(fetcher).toHaveBeenCalledTimes(1)
})
it('keeps remote HTML out of UI and builds the release link locally',async()=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({tag_name:'v99.0.0',draft:false,prerelease:false,body:'<script>bad()</script>',html_url:'https://evil.example'}))))
  render(<UpdateNotice en/>);fireEvent.click(screen.getByText('Updates'))
  fireEvent.click(screen.getByRole('button',{name:'Check for updates'}))
  await screen.findByText('Version 99.0.0 is available')
  expect(screen.getByRole('link').getAttribute('href')).toBe('https://github.com/PengGle1999/discussion-whiteboard-oss/releases/tag/v99.0.0')
  expect(document.body.textContent).not.toContain('bad()')
})
it('reports network failure without retrying automatically',async()=>{
  const fetcher=vi.fn().mockRejectedValue(new Error('offline'));vi.stubGlobal('fetch',fetcher)
  render(<UpdateNotice/>);fireEvent.click(screen.getByText('更新'));fireEvent.click(screen.getByRole('button',{name:'檢查更新'}))
  await screen.findByText(/無法檢查更新/);expect(fetcher).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button',{name:'檢查更新'})).toBeEnabled()
})
it('coalesces manual/startup requests and preserves a newer retry across toggles and remounts',async()=>{
  const save=vi.fn(),uninstall=installSharedPreferences({},save)
  let fail!:(error:Error)=>void
  const fetcher=vi.fn().mockImplementationOnce(()=>new Promise((_resolve,reject)=>{fail=reject}))
    .mockImplementation(()=>Promise.resolve(new Response(JSON.stringify({tag_name:'v99.0.0',draft:false,prerelease:false}))))
  vi.stubGlobal('fetch',fetcher)
  try {
    const view=render(<StrictMode><UpdateNotice/></StrictMode>);fireEvent.click(screen.getByText('更新'))
    fireEvent.click(screen.getByRole('button',{name:'檢查更新'}))
    fireEvent.click(screen.getByRole('checkbox'))
    expect(fetcher).toHaveBeenCalledTimes(1)
    fail(new Error('offline'));await screen.findByText(/無法檢查更新/)
    expect(save).toHaveBeenCalledWith({[UPDATE_CHECK_KEY]:'true'})
    fireEvent.click(screen.getByRole('button',{name:'檢查更新'}))
    await screen.findByText('有新版本 99.0.0')
    fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(screen.getByRole('checkbox'))
    await screen.findByText('有新版本 99.0.0')
    view.unmount();render(<StrictMode><UpdateNotice/></StrictMode>)
    await waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('有新版本 99.0.0')).toBeInTheDocument()
  } finally {uninstall()}
})
