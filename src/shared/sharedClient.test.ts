import { afterEach, describe, expect, it, vi } from 'vitest'
import { SharedGenerationRepository, type SharedBoardInfo } from './sharedClient'
import { installSharedPreferences, preferenceStorage } from './preferenceStorage'
const info: SharedBoardInfo = { id: '11111111-1111-4111-8111-111111111111', name: 'test', revision: 1, preferences: {}, createdAt: '' }
const response = (result: unknown, ok = true) => ({ ok, headers: { get: () => 'application/json' }, json: async () => result })
afterEach(() => { vi.unstubAllGlobals() })
describe('shared browser session', () => {
  it('rescues a conflicted local scene and retries the same new board without changing the source', async () => {
    const sent: any[] = []; let lost = true
    vi.stubGlobal('fetch', vi.fn(async (url: string, options: any) => {
      const body = JSON.parse(options.body); sent.push({ url, body })
      if (body.method === 'getActivePointer') return response({ revision: 1, result: { activeGenerationId: 'old-generation' } })
      if (url.endsWith('/write')) return response({ error: 'shared-revision-conflict' }, false)
      if (lost) { lost = false; throw new Error('lost') }
      return response({ ...info, id: body.id, saved: true })
    }))
    const client = new SharedGenerationRepository(info, () => {})
    await client.getActivePointer()
    const scene = { body: { scene: { attachmentReferences: [] } } } as any
    client.setCurrentSnapshotProvider(async () => scene)
    await expect(client.commitWorkspace('old-generation', scene)).rejects.toThrow('shared-revision-conflict')
    await expect(client.saveBoardAs('rescue', true)).rejects.toThrow('lost')
    expect(client.hasPendingFileOperation()).toBe(true)
    await client.saveBoardAs('rescue', true)
    expect(client.hasPendingFileOperation()).toBe(false)
    expect(sent[3]).toEqual(sent[2])
    expect(sent[2].body.name).toBe('rescue')
    expect(sent.some(item => /\/(discard|save-as)$/.test(item.url))).toBe(false)
  })
  it('flushes the current draft before saving and retries a lost manual save with its original operation', async () => {
    const sent: any[] = []; let fail = true
    vi.stubGlobal('fetch', vi.fn(async (url: string, options: any) => {
      const body = JSON.parse(options.body); sent.push({ url, body })
      if (url.endsWith('/save')) {
        if (fail) { fail = false; throw new Error('lost') }
        return response({ ...info, revision: 3, saved: true, dirty: false })
      }
      return response({ revision: 2, result: null })
    }))
    const client = new SharedGenerationRepository(info, () => {})
    await client.commitWorkspace('generation', { body: {} } as any)
    await expect(client.saveBoard()).rejects.toThrow('lost')
    await client.saveBoard()
    expect(sent[1].url).toContain('/save')
    expect(sent[1].body.expectedRevision).toBe(2)
    expect(sent[2]).toEqual(sent[1])
    expect(client.hasUnsavedChanges()).toBe(false)
  })
  it.each(['putAttachment', 'deleteAttachment'] as const)('reconciles cached bytes after a lost %s response is retried', async method => {
    let value: string | null = 'original'; let revision = 1; let lost = false
    vi.stubGlobal('fetch', vi.fn(async (_url, options) => {
      const body = JSON.parse(options.body)
      if (body.method === 'getAttachment') return response({ revision, result: value === null ? null : { data: btoa(value), type: 'text/plain' } })
      if (body.method === method && !lost) { value = method === 'deleteAttachment' ? null : 'new'; revision = 2; lost = true; throw new Error('lost-response') }
      if (body.method === 'preferences') revision++
      return response({ revision, result: null })
    }))
    const client = new SharedGenerationRepository(info, () => {})
    expect(await (await client.getAttachment('generation', 'a'))?.text()).toBe('original')
    await expect(method === 'deleteAttachment' ? client.deleteAttachment('generation', 'a') : client.putAttachment('generation', 'a', new Blob(['new'], { type: 'text/plain' }))).rejects.toThrow('lost-response')
    await client.retry()
    const read = await client.getAttachment('generation', 'a')
    expect(read === null ? null : await read.text()).toBe(method === 'deleteAttachment' ? null : 'new')
  })
  it('serializes preference changes with monotonically updated CAS and never writes browser auth', async () => {
    const bodies: any[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url, options) => { const body = JSON.parse(options.body); bodies.push(body); return response({ revision: body.expectedRevision + 1, result: null }) }))
    const client = new SharedGenerationRepository(info, () => {})
    await Promise.all([client.savePreferences({ 'discussion-whiteboard.mouse.v1': 'zoom' }), client.savePreferences({ 'discussion-whiteboard.mouse.v1': 'pan' })])
    expect(bodies.map(body => body.expectedRevision)).toEqual([1, 2])
    const save = vi.fn(); const uninstall = installSharedPreferences({}, save)
    expect(() => preferenceStorage.setItem('meeting-token', 'bad')).toThrow('invalid-preference-key')
    preferenceStorage.setItem('discussion-whiteboard.mouse.v1', 'zoom')
    preferenceStorage.setItem('discussion-whiteboard.mouse.v1', 'zoom')
    expect(save).toHaveBeenCalledTimes(1)
    uninstall()
  })
  it('does not adopt a newer revision from reads and retains conflict state', async () => {
    const status = vi.fn()
    const fetch = vi.fn(async (_url: string, options: any) => JSON.parse(options.body).method === 'getActivePointer'
      ? response({ revision: 2, result: {} }) : response({ error: 'shared-revision-conflict' }, false))
    vi.stubGlobal('fetch', fetch)
    const client = new SharedGenerationRepository(info, status)
    await expect(client.getActivePointer()).rejects.toThrow('shared-revision-conflict')
    await expect(client.savePreferences({})).rejects.toThrow('shared-revision-conflict')
    await expect(client.savePreferences({})).rejects.toThrow('shared-revision-conflict')
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(JSON.parse(fetch.mock.calls[1][1].body).expectedRevision).toBe(1)
    expect(status).toHaveBeenLastCalledWith(expect.stringContaining('另存副本'))
  })
  it('retries an uncertain operation with the same operation ID', async () => {
    const sent: any[] = []; let count = 0
    vi.stubGlobal('fetch', vi.fn(async (_url, options) => {
      sent.push(JSON.parse(options.body)); if (++count === 1) throw new Error('connection-lost')
      return response({ revision: count, result: null })
    }))
    const client = new SharedGenerationRepository(info, () => {})
    await expect(client.savePreferences({})).rejects.toThrow('connection-lost')
    await client.retry()
    expect(sent[0]).toEqual(sent[1])
    expect(sent[2].expectedRevision).toBe(2)
  })
  it('copies from its loaded generation after another window restores a different generation', async () => {
    const requests: any[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url, options) => {
      const body = JSON.parse(options.body); requests.push(body)
      if (body.method === 'getActivePointer') return response({ revision: 1, result: { activeGenerationId: 'old-generation' } })
      if (body.method === 'getAttachment') return response({ revision: 9, result: { data: btoa('original'), type: 'text/plain' } })
      throw new Error('unexpected-request')
    }))
    const client = new SharedGenerationRepository(info, () => {})
    await client.getActivePointer()
    client.setCurrentSnapshotProvider(async () => ({ body: { scene: { attachmentReferences: [{ attachmentId: 'a' }] } } }) as any)
    const copy = await client.copyInput()
    expect(copy.attachments).toHaveLength(1)
    expect(requests.at(-1).args).toEqual(['old-generation', 'a'])
    expect(requests.filter(item => item.method === 'getActivePointer')).toHaveLength(1)
  })
  it('does not replace an existing blob when putIfAbsent returns false', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_url, options) => {
      const body = JSON.parse(options.body)
      return body.method === 'getAttachment' ? response({ revision: 2, result: { data: btoa('original'), type: 'text/plain' } }) : response({ revision: 2, result: false })
    }))
    const client = new SharedGenerationRepository(info, () => {})
    await expect(client.putAttachmentIfAbsent('generation', 'a', new Blob(['candidate']))).resolves.toBe(false)
    expect(await (await client.getAttachment('generation', 'a'))?.text()).toBe('original')
  })
})

it('does not save formally when controller flushing fails, and rescue capture stays read-only',async()=>{
 const sent:any[]=[]
 vi.stubGlobal('fetch',vi.fn(async(url:string,options:any)=>{
  const body=JSON.parse(options.body);sent.push({url,body})
  return response({revision:1,result:{activeGenerationId:'generation'}})
 }))
 const client=new SharedGenerationRepository(info,()=>{})
 await client.getActivePointer()
 const capture=vi.fn(async()=>({body:{scene:{attachmentReferences:[]}}}) as any)
 client.setCurrentSnapshotProvider(capture)
 const flush=vi.fn(async()=>{throw Error('workspace-sequence-conflict')})
 client.setCurrentWorkspaceFlusher(flush)
 await expect(client.saveBoard()).rejects.toThrow('workspace-sequence-conflict')
 expect(sent.some(r=>r.url.endsWith('/save'))).toBe(false)
 expect(capture).not.toHaveBeenCalled()
 await client.copyInput()
 expect(capture).toHaveBeenCalledTimes(1)
 expect(flush).toHaveBeenCalledTimes(1)
})
