import { createServer } from 'node:http'
import { TextDecoder } from 'node:util'

function json(response, statusCode, body, origin) {
  const encoded = Buffer.from(JSON.stringify(body))
  response.writeHead(statusCode, {
    'access-control-allow-origin': origin,
    'content-type': 'application/json; charset=utf-8',
    'content-length': encoded.length,
    'cache-control': 'no-store',
  })
  response.end(encoded)
}

export function createLoopbackJsonServer({ origin, maxBodyBytes, maxConnections, preauthMaxRequestsPerWindow = 1_000, bodyLimit = () => maxBodyBytes, handle }) {
  if (origin !== 'http://localhost:4173' || !Number.isSafeInteger(maxBodyBytes) || maxBodyBytes < 1 ||
      maxBodyBytes > 8 * 1024 * 1024 || !Number.isSafeInteger(maxConnections) || maxConnections < 1 ||
      maxConnections > 64 || !Number.isSafeInteger(preauthMaxRequestsPerWindow) || preauthMaxRequestsPerWindow < 1 ||
      preauthMaxRequestsPerWindow > 10_000 || typeof bodyLimit !== 'function' || typeof handle !== 'function') throw new TypeError('invalid-options')
  let server = null
  let port = null
  let closing = false
  const sockets = new Set()
  const active = new Set()
  const controllers = new Set()
  let preauth = { count: 0, endsAt: 0 }

  async function close() {
    if (!server) return
    closing = true
    for (const controller of controllers) controller.abort()
    const owned = server
    server = null
    owned.closeAllConnections?.()
    for (const socket of sockets) socket.destroy()
    await new Promise(resolve => owned.close(resolve))
    sockets.clear()
    controllers.clear()
  }

  async function start() {
    if (server || closing) throw new Error('server-state-invalid')
    const owned = createServer((request, response) => {
      const task = (async () => {
        const controller = new AbortController()
        controllers.add(controller)
        const abortRequest = () => {
          if (!controller.signal.aborted) controller.abort()
          controllers.delete(controller)
        }
        response.once('close', abortRequest)
        request.once('aborted', abortRequest)
        const expectedHost = `127.0.0.1:${port}`
        if (request.socket.remoteAddress !== '127.0.0.1' || request.headers.host !== expectedHost || request.headers.origin !== origin) {
          return json(response, 403, { status: 'denied', reason: 'origin-or-host' }, origin)
        }
        if (request.method === 'OPTIONS') {
          response.writeHead(204, {
            'access-control-allow-origin': origin,
            'access-control-allow-methods': 'POST, OPTIONS',
            'access-control-allow-headers': 'Content-Type, Authorization',
            'access-control-max-age': '60',
          })
          return response.end()
        }
        if (request.method !== 'POST' || request.headers['content-type'] !== 'application/json') {
          return json(response, 415, { status: 'denied', reason: 'content-type' }, origin)
        }
        const current = Date.now()
        if (current >= preauth.endsAt) preauth = { count: 0, endsAt: current + 60_000 }
        if (preauth.count >= preauthMaxRequestsPerWindow) return json(response, 429, { status: 'denied', reason: 'preauth-rate-limit' }, origin)
        preauth.count += 1
        let routeLimit
        try { routeLimit = bodyLimit(request.url) } catch { routeLimit = 0 }
        if (!Number.isSafeInteger(routeLimit) || routeLimit < 1 || routeLimit > maxBodyBytes) return json(response, 404, { status: 'denied', reason: 'route' }, origin)
        const declared = Number(request.headers['content-length'])
        if (Number.isFinite(declared) && declared > routeLimit) {
          request.resume()
          return json(response, 413, { status: 'denied', reason: 'body-limit' }, origin)
        }
        const chunks = []
        let size = 0
        for await (const chunk of request) {
          size += chunk.length
          if (size > routeLimit) {
            request.destroy()
            return
          }
          chunks.push(chunk)
        }
        let body
        try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))) } catch {
          return json(response, 400, { status: 'denied', reason: 'invalid-json' }, origin)
        }
        try {
          const result = await handle({
            method: request.method, path: request.url, headers: request.headers,
            remoteAddress: request.socket.remoteAddress, rawBody: Buffer.concat(chunks), body,
            signal: controller.signal,
          })
          if (!closing && !controller.signal.aborted && !response.writableEnded && !response.destroyed) {
            json(response, result?.statusCode ?? 200, result?.body ?? result, origin)
          }
        } finally { controllers.delete(controller) }
      })().catch(() => {
        if (!response.writableEnded) json(response, 500, { status: 'denied', reason: 'internal-error' }, origin)
      }).finally(() => active.delete(task))
      active.add(task)
    })
    server = owned
    owned.maxConnections = maxConnections
    owned.headersTimeout = 5_000
    owned.requestTimeout = 5_000
    owned.keepAliveTimeout = 1_000
    owned.on('connection', socket => {
      sockets.add(socket)
      socket.on('close', () => sockets.delete(socket))
    })
    await new Promise((resolve, reject) => {
      owned.once('error', reject)
      owned.listen({ host: '127.0.0.1', port: 0, exclusive: true }, resolve)
    })
    const address = owned.address()
    if (!address || typeof address === 'string' || address.address !== '127.0.0.1') {
      await close()
      throw new Error('loopback-bind-failed')
    }
    port = address.port
    return Object.freeze({ host: '127.0.0.1', port, origin: `http://127.0.0.1:${port}` })
  }
  return Object.freeze({ start, close, get port() { return port } })
}
