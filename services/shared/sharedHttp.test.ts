// @vitest-environment node
import { afterEach, expect, it } from 'vitest'
import { createServer } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { MemoryGenerationRepository } from '../../src/board/generationRepository'
import { migrateGeneration } from '../../src/board/generationMigration'
import { packArgs } from '../../src/shared/sharedProtocol'
import { sharedStoragePlugin } from './sharedHttp.mjs'
const servers: ReturnType<typeof createServer>[] = []
afterEach(async () => { for (const server of servers.splice(0)) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) } })
it('accepts same-origin local traffic and rejects foreign origins, missing headers and arbitrary methods', async () => {
  let handler: any
  const server = createServer((req, res) => handler(req, res, () => { res.writeHead(404); res.end() }))
  servers.push(server)
  const plugin: any = sharedStoragePlugin(mkdtempSync(join(tmpdir(), 'whiteboard-http-')))
  plugin.configureServer({ httpServer: server, middlewares: { use: (value: unknown) => { handler = value } } })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as any).port
  const origin = `http://127.0.0.1:${port}`; const url = `${origin}/api/local-whiteboards`
  expect((await fetch(url)).status).toBe(403)
  expect((await fetch(url, { headers: { 'X-Whiteboard-Local': '1', Origin: 'http://evil.example' } })).status).toBe(403)
  expect(await (await fetch(url, { headers: { 'X-Whiteboard-Local': '1' } })).json()).toEqual({ boards: [], drafts: [], trash: [],library:{sortKey:'savedAt',direction:'desc',revision:1} })
  expect((await fetch(url, { method: 'POST', headers: { 'X-Whiteboard-Local': '1', 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(403)
  expect((await fetch(`${url}/11111111-1111-4111-8111-111111111111/read`, { method: 'POST', headers: { 'X-Whiteboard-Local': '1', 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ method: 'constructor', args: [] }) })).status).toBe(400)
})

it('routes drafts, saved boards, profile bindings and recoverable trash without a direct deletion endpoint', async () => {
  let handler: any
  const server = createServer((req, res) => handler(req, res, () => { res.writeHead(404); res.end() }))
  servers.push(server)
  const plugin: any = sharedStoragePlugin(mkdtempSync(join(tmpdir(), 'whiteboard-lifecycle-http-')))
  plugin.configureServer({ httpServer:server, middlewares:{ use:(value:unknown) => { handler=value } } })
  await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve))
  const origin = `http://127.0.0.1:${(server.address() as any).port}`
  const call = async (path:string, body?:unknown) => {
    const response = await fetch(`${origin}/api/local-whiteboards${path}`, { method:body === undefined ? 'GET':'POST',
      headers:{ 'X-Whiteboard-Local':'1', Origin:origin, 'Content-Type':'application/json' }, ...(body === undefined ? {} : { body:JSON.stringify(body) }) })
    return { status:response.status, body:await response.json() }
  }
  const repository = new MemoryGenerationRepository()
  const pointer = await migrateGeneration({ repository, legacyWorkspace:{ readLatest:async()=>null,readPreviousKnownGood:async()=>null,commit:async()=>{} },
    legacyAttachments:{ get:async()=>null,has:async()=>false,put:async()=>{},putIfAbsent:async()=>true,delete:async()=>{} }, legacyStorage:new Map(),now:()=>new Date(),createId:randomUUID })
  const id = randomUUID()
  const input = await packArgs('initializeFromLegacy',[{ generationId:pointer.activeGenerationId, workspace:(await repository.readWorkspace(pointer.activeGenerationId,'latest'))!, attachments:[] }])
  expect((await call('',{id,name:'Draft',input,preferences:{},draft:true})).body.saved).toBe(false)
  expect((await call('')).body.drafts).toHaveLength(1)
  const opened = await call(`/${id}/settings/open`,{})
  expect(opened.body.profile.id).toBeTruthy()
  expect((await call('/settings?boardId='+id)).status).toBe(400)
  const profile = await call('/settings/profiles',{id:randomUUID(),name:'Named',preferences:{}})
  expect(profile.status).toBe(200)
  expect((await call(`/${id}/settings/bind`,{profileId:profile.body.id})).body.profile.name).toBe('Named')
  expect((await call(`/${id}/save`,{operationId:randomUUID(),expectedRevision:1})).body.saved).toBe(true)
  expect((await call(`/${id}/delete`,{})).status).toBe(404)
  const prepared = await call('/trash/prepare',{boards:[{id,revision:2}]})
  expect((await call('/trash/confirm',{token:prepared.body.token,confirmationCount:1})).status).toBe(200)
  expect((await call(`/${id}`)).body.error).toBe('board-trashed')
  expect((await call('')).body.trash).toHaveLength(1)
  expect((await call(`/${id}/restore`,{operationId:randomUUID(),expectedRevision:3})).body.revision).toBe(4)
  expect((await call('')).body.boards).toHaveLength(1)
})
