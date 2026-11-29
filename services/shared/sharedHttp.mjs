import { mkdirSync, lstatSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { SharedStore } from './sharedStore.mjs'
import { SHARED_API } from '../../src/shared/sharedProtocol.ts'

export function sharedStoragePlugin(directory) {
  let store
  let requests = 0
  const middleware = async (request, response, next) => {
    if (!request.url?.startsWith(SHARED_API)) { next(); return }
    const reply = (status, value) => {
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
      response.end(JSON.stringify(value))
    }
    const host = request.headers.host; const origin = request.headers.origin
    const hostCount = request.rawHeaders.filter((_, index) => index % 2 === 0).filter(value => value.toLowerCase() === 'host').length
    if (hostCount !== 1 || !/^(localhost|127\.0\.0\.1):\d{1,5}$/.test(host ?? '')
      || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress)
      || request.headers['x-whiteboard-local'] !== '1'
      || (origin !== undefined && origin !== `http://${host}`)
      || (request.method !== 'GET' && origin !== `http://${host}`)) { reply(403, { error: 'shared-origin-denied' }); return }
    if (requests >= 4) { reply(429, { error: 'shared-service-busy' }); return }
    requests++
    try {
      if (!store) {
        // Refuse observable links/reparse junctions. This is not an OS sandbox against same-user races.
        for (let path = resolve(directory); ; path = dirname(path)) {
          try { const stat = lstatSync(path); if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('shared-storage-path-unsafe') }
          catch (error) { if (error.code !== 'ENOENT') throw error }
          if (dirname(path) === path) break
        }
        mkdirSync(directory, { recursive: true })
        for (const name of ['whiteboards.sqlite', 'whiteboards.sqlite-wal', 'whiteboards.sqlite-shm']) {
          try { const stat = lstatSync(join(directory, name)); if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('shared-storage-path-unsafe') }
          catch (error) { if (error.code !== 'ENOENT') throw error }
        }
        store = new SharedStore(join(directory, 'whiteboards.sqlite'))
      }
      const url = new URL(request.url, `http://${host}`)
      const path = url.pathname.slice(SHARED_API.length).split('/').filter(Boolean)
      if (url.search) throw new Error('invalid-request')
      if (request.method === 'GET' && path.length === 0) { reply(200, { boards: store.list(), drafts: store.drafts(), trash: store.trash(), library: store.library() }); return }
      if (request.method === 'GET' && path.length === 1 && path[0] === 'health') { reply(200, { format: 1 }); return }
      if (request.method === 'GET' && path.length === 1 && path[0] === 'settings') { reply(200, store.settings()); return }
      if (request.method === 'GET' && path.length === 1 && path[0] === 'profile') { reply(200, store.profile()); return }
      if (request.method === 'GET' && path.length === 1) { reply(200, store.info(path[0])); return }
      if (request.method !== 'POST' || request.headers['content-type'] !== 'application/json') { reply(405, { error: 'invalid-request' }); return }
      const chunks = []; let bytes = 0
      const deadline = setTimeout(() => request.destroy(), 30000)
      try {
        for await (const chunk of request) {
          bytes += chunk.length
          if (bytes > 256 * 1024 * 1024) throw new Error('shared-request-too-large')
          chunks.push(chunk)
        }
      } finally { clearTimeout(deadline) }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (path.length === 1 && path[0] === 'library') { reply(200, await store.saveLibrary(body)); return }
      if (path.length === 2 && path[1] === 'pin') { reply(200, await store.pin(path[0],body)); return }
      if (path.length === 1 && path[0] === 'settings') { reply(200, await store.saveSettings(body)); return }
      if (path.length === 2 && path[0] === 'settings' && path[1] === 'profiles') { reply(200, await store.createSettingsProfile(body)); return }
      if (path.length === 3 && path[0] === 'settings' && path[1] === 'profiles') { reply(200, await store.saveSettingsProfile(path[2], body)); return }
      if (path.length === 3 && path[1] === 'settings' && path[2] === 'open') { reply(200, await store.openSettings(path[0])); return }
      if (path.length === 3 && path[1] === 'settings' && path[2] === 'bind') { reply(200, await store.bindSettings(path[0], body.profileId)); return }
      if (path.length === 2 && path[0] === 'trash' && path[1] === 'prepare') { reply(200, await store.prepareTrash(body.boards)); return }
      if (path.length === 2 && path[0] === 'trash' && path[1] === 'confirm') { reply(200, await store.confirmTrash(body)); return }
      if (path.length === 2 && ['save', 'discard', 'save-as', 'restore'].includes(path[1])) {
        const method = path[1] === 'save-as' ? 'saveAs' : path[1]
        reply(200, await store[method](path[0], body)); return
      }
      if (path.length === 2 && path[0] === 'profile'  && path[1] === 'adopt') { reply(200, await store.adoptProfile(body.boardId)); return }
      if (path.length === 1 && path[0] === 'profile') { reply(200, await store.saveProfile(body)); return }
      if (path.length === 0) { reply(200, await store.create(body.id, body.name, body.input, body.preferences, body.draft === true)); return }
      if (path.length === 2 && path[1] === 'read') { reply(200, await store.read(path[0], body.method, body.args)); return }
      if (path.length === 2 && path[1] === 'write') { reply(200, await store.write(path[0], body)); return }
      reply(404, { error: 'invalid-request' })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'shared-storage-failed'
      reply(message.endsWith('-conflict') ? 409 : 400, { error: /^[a-z][a-z0-9-]{1,80}$/.test(message) ? message : 'shared-storage-failed' })
    } finally { requests-- }
  }
  const install = server => {
    server.middlewares.use(middleware)
    server.httpServer?.once('close', () => { store?.close(); store = undefined })
  }
  return { name: 'local-shared-whiteboards', configureServer: install, configurePreviewServer: install }
}
