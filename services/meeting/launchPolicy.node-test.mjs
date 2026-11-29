import assert from 'node:assert/strict'
import { request } from 'node:http'
import { connect } from 'node:net'
import { test } from 'node:test'
import { createLoopbackJsonServer } from './launchPolicy.mjs'

function call(port, { method = 'POST', path = '/ok', host = `127.0.0.1:${port}`, origin = 'http://localhost:4173', body = {} } = {}) {
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(JSON.stringify(body))
    const req = request({ host: '127.0.0.1', port, method, path, headers: {
      host, origin, 'content-type': 'application/json', 'content-length': payload.length,
    } }, response => {
      const chunks = []
      response.on('data', chunk => chunks.push(chunk))
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve({ status: response.statusCode, headers: response.headers, body: text ? JSON.parse(text) : null })
      })
    })
    req.on('error', reject)
    req.end(method === 'OPTIONS' ? undefined : payload)
  })
}

test('binds only an OS-assigned IPv4 loopback port and enforces host/origin/json gates', async () => {
  const server = createLoopbackJsonServer({ origin: 'http://localhost:4173', maxBodyBytes: 64, maxConnections: 4,
    handle: async ({ path, body }) => ({ statusCode: 200, body: { path, body } }) })
  const ready = await server.start()
  assert.equal(ready.host, '127.0.0.1')
  assert.ok(Number.isInteger(ready.port) && ready.port > 0)
  assert.deepEqual((await call(ready.port, { body: { ok: true } })).body, { path: '/ok', body: { ok: true } })
  assert.equal((await call(ready.port, { host: `localhost:${ready.port}` })).status, 403)
  assert.equal((await call(ready.port, { origin: 'null' })).status, 403)
  const preflight = await call(ready.port, { method: 'OPTIONS' })
  assert.equal(preflight.status, 204)
  assert.equal(preflight.headers['access-control-allow-origin'], 'http://localhost:4173')
  assert.equal(preflight.headers['access-control-allow-credentials'], undefined)
  await server.close()
  await assert.rejects(call(ready.port), /ECONNREFUSED|socket hang up/u)
})

test('preauth and route body limits run before decode and shutdown closes a half request', async () => {
  const server = createLoopbackJsonServer({
    origin: 'http://localhost:4173', maxBodyBytes: 1024, maxConnections: 2, preauthMaxRequestsPerWindow: 1,
    bodyLimit: path => path === '/control' ? 16 : 1024,
    handle: async () => ({ statusCode: 200, body: { ok: true } }),
  })
  const ready = await server.start()
  assert.equal((await call(ready.port, { path: '/control', body: { value: 'x'.repeat(32) } })).status, 413)
  assert.equal((await call(ready.port, { path: '/ok' })).status, 429)
  const socket = connect(ready.port, '127.0.0.1')
  socket.on('error', () => {})
  const socketClosed = new Promise(resolve => socket.once('close', resolve))
  socket.write(`POST /ok HTTP/1.1\r\nHost: 127.0.0.1:${ready.port}\r\n`)
  await new Promise(resolve => setImmediate(resolve))
  await Promise.race([server.close(), new Promise((_, reject) => setTimeout(() => reject(new Error('close-timeout')), 500))])
  await socketClosed
  assert.equal(socket.destroyed, true)
})

test('rejects oversized bodies and close aborts then settles active handlers', async () => {
  let aborted = false
  let settled = false
  let entered
  const didEnter = new Promise(resolve => { entered = resolve })
  const server = createLoopbackJsonServer({ origin: 'http://localhost:4173', maxBodyBytes: 32, maxConnections: 2,
    handle: ({ signal }) => new Promise(resolve => {
      entered()
      signal.addEventListener('abort', () => {
      aborted = true
      queueMicrotask(() => { settled = true; resolve({ statusCode: 503, body: { status: 'closing' } }) })
      }, { once: true })
    }) })
  const ready = await server.start()
  assert.equal((await call(ready.port, { body: { value: 'x'.repeat(64) } })).status, 413)
  const pending = call(ready.port, { body: { wait: true } }).catch(error => error)
  await didEnter
  await server.close()
  await pending
  assert.equal(aborted, true)
  assert.equal(settled, true)
})
