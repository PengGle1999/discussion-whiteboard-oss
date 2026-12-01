import { afterEach, expect, it, vi } from 'vitest'
import { checkRelease, compareVersions, createReleaseSession, RELEASE_API } from './releases'
afterEach(()=>vi.useRealTimers())
it('shares an in-flight manual check with startup and remembers the latest retry',async()=>{
  let fail!:(error:Error)=>void
  const fetcher=vi.fn().mockImplementationOnce(()=>new Promise((_resolve,reject)=>{fail=reject}))
    .mockResolvedValue({kind:'available',version:'0.2.0',url:'release'})
  const session=createReleaseSession(fetcher)
  const manual=session(false),startup=session(true)
  expect(startup).toBe(manual);expect(fetcher).toHaveBeenCalledTimes(1)
  const rejected=expect(manual).rejects.toThrow('offline');fail(new Error('offline'));await rejected
  await expect(session(false)).resolves.toMatchObject({kind:'available'})
  await expect(session(true)).resolves.toMatchObject({kind:'available'})
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it('compares numeric versions and rejects unsupported tags', () => {
  expect(compareVersions('0.10.0', '0.9.9')).toBe(1)
  expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
  expect(() => compareVersions('v1.0.0-rc.1', '1.0.0')).toThrow()
})
it('aborts a slow check without retrying',async()=>{
  vi.useFakeTimers()
  const fetcher=vi.fn((_url,options)=>new Promise<Response>((_resolve,reject)=>options.signal.addEventListener('abort',()=>reject(new Error('aborted')))))
  const pending=expect(checkRelease('0.1.0',fetcher)).rejects.toThrow('aborted')
  await vi.advanceTimersByTimeAsync(8000);await pending
  expect(fetcher).toHaveBeenCalledTimes(1)
})
it('only fetches the fixed public endpoint without credentials or referrer', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({tag_name:'v0.2.0',draft:false,prerelease:false})))
  expect(await checkRelease('0.1.0',fetcher)).toEqual({kind:'available',version:'0.2.0',url:'https://github.com/PengGle1999/discussion-whiteboard-oss/releases/tag/v0.2.0'})
  expect(fetcher).toHaveBeenCalledWith(RELEASE_API,expect.objectContaining({credentials:'omit',referrerPolicy:'no-referrer',redirect:'error'}))
})
it('distinguishes no release, current, errors and untrusted payloads', async () => {
  expect(await checkRelease('0.1.0',vi.fn().mockResolvedValue(new Response('',{status:404})))).toEqual({kind:'none'})
  for(const version of ['v0.1.0','v0.0.9']) expect((await checkRelease('0.1.0',vi.fn().mockResolvedValue(new Response(JSON.stringify({tag_name:version,draft:false,prerelease:false}))))).kind).toBe('current')
  for(const payload of [{tag_name:'javascript:alert(1)'},{tag_name:'v0.2.0',draft:true},{tag_name:'v0.2.0',prerelease:true}]) await expect(checkRelease('0.1.0',vi.fn().mockResolvedValue(new Response(JSON.stringify(payload))))).rejects.toThrow()
  await expect(checkRelease('0.1.0',vi.fn().mockResolvedValue(new Response('',{status:403})))).rejects.toThrow('rate-limit')
})
