import http from 'node:http'
import { createHash } from 'node:crypto'
import { toCheckpointTransportMime } from '../../src/checkpoints/checkpointMime.ts'
import {
  parseCheckpointOverview,
  parseCheckpointListRows,
  parsePairRequest,
  parseRegisterProjectRequest,
  parseRegisterProjectResult,
  parseRegisteredProjectOverview,
  parseCleanupPreview,
  parseMilestonePurgeRequest,
  parseCleanupPurgeResult,
} from '../../src/checkpoints/checkpointSidecarProtocol.ts'

const ORIGIN = 'http://localhost:4173'
const CONTROL_LIMIT = 64 * 1024
const ENVELOPE_LIMIT = 129 * 1024 * 1024 + CONTROL_LIMIT
const ATTACHMENT_LIMIT = 25 * 1024 * 1024
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const ATTACHMENT_ID = /^[A-Za-z0-9._-]{1,200}$/

function fail(code) { throw new Error(code) }
function exact(value, keys) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail('invalid-request')
  const own = Object.keys(value)
  if (own.length !== keys.length || own.some(key => !keys.includes(key))) fail('invalid-request')
  return value
}
function token(request) {
  const header = request.headers.authorization
  if (typeof header !== 'string' || !header.startsWith('Bearer ') || header.length > 512) fail('session-expired')
  return header.slice(7)
}
function requestId(request) {
  const value = request.headers['x-request-id']
  if (typeof value !== 'string' || !UUID.test(value)) fail('invalid-request')
  return value
}
function loopback(address) {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}
function errorCode(error) {
  const known = new Set([
    'pairing-required', 'session-expired', 'request-replayed', 'invalid-request',
    'request-too-large', 'checkpoint-write-failed', 'checkpoint-unhealthy',
    'attachment-missing', 'integrity-mismatch', 'storage-full', 'operation-timeout',
    'project-registry-conflict', 'project-registry-collision',
    'project-registry-invalid', 'project-overview-unavailable',
    'cleanup-project-unregistered', 'cleanup-preview-invalid',
    'cleanup-suggestion-state-invalid',
    'cleanup-snapshot-stale', 'cleanup-snapshot-expired',
    'cleanup-confirmation-invalid', 'checkpoint-purge-stale',
    'checkpoint-purge-journal-invalid', 'checkpoint-purge-recovery-required',
    'checkpoint-read-stale',
    'checkpoint-purge-grant-invalid',
  ])
  if (known.has(error?.message)) return error.message
  if (['controller-claimed', 'controller-required', 'checkpoint-writer-busy'].includes(error?.message)) return 'invalid-request'
  if (error?.message === 'checkpoint-attachments-too-large') return 'request-too-large'
  if (error?.message === 'checkpoint-binary-invalid') return 'integrity-mismatch'
  return 'checkpoint-write-failed'
}
function statusFor(code) {
  if (code === 'pairing-required' || code === 'session-expired') return 401
  if (code === 'request-replayed') return 409
  if (code === 'project-registry-conflict' || code === 'project-registry-collision') return 409
  if (code === 'request-too-large') return 413
  if (code === 'checkpoint-write-failed' || code === 'storage-full') return 500
  return 400
}

async function readBody(request, maximum) {
  const declared = request.headers['content-length']
  if (declared !== undefined && (!/^\d+$/.test(String(declared)) || Number(declared) > maximum)) {
    fail('request-too-large')
  }
  const chunks = []
  let total = 0
  for await (const chunk of request) {
    total += chunk.length
    if (total > maximum) fail('request-too-large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, total)
}
function parseJson(bytes) {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
  catch { fail('invalid-request') }
}

export function createCheckpointSidecar({
  port = 38474,
  host = '127.0.0.1',
  projectId,
  store,
  sessions,
  drafts,
  projects,
  cleanups,
} = {}) {
  if (host !== '127.0.0.1' || !Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error('invalid-sidecar-host')
  }
  let expectedHost = null
  let started = false

  function safeHeaders(contentType) {
    return {
      'Access-Control-Allow-Origin': ORIGIN,
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    }
  }
  function json(response, status, value) {
    const bytes = Buffer.from(JSON.stringify(value))
    response.writeHead(status, { ...safeHeaders('application/json; charset=utf-8'), 'Content-Length': bytes.length })
    response.end(bytes)
  }
  function binary(response, status, bytes, logicalMime) {
    response.writeHead(status, {
      ...safeHeaders(toCheckpointTransportMime(logicalMime)),
      'Content-Length': bytes.length,
    })
    response.end(bytes)
  }
  function publicCheckpointRow(row) {
    // The disk row contains internal protection fields that are not browser protocol data.
    const {
      checkpointId, sequence, kind, locked, writtenAt, eventAt,
      summaryAt, parentIds, referenceBytes,
    } = row
    return {
      checkpointId, sequence, kind, locked, writtenAt, eventAt,
      summaryAt,
      firstAttemptAt: Object.hasOwn(row, 'firstAttemptAt') ? row.firstAttemptAt : null,
      recoveredAfterOffline: Object.hasOwn(row, 'recoveredAfterOffline')
        ? row.recoveredAfterOffline : false,
      parentIds, referenceBytes,
    }
  }
  async function mutation(request, operation, payloadHash, work) {
    const sessionToken = token(request)
    const id = requestId(request)
    const authorization = sessions.authorizeMutation(sessionToken, id, operation, payloadHash)
    if (authorization.replayed) return authorization.result
    const result = await work()
    sessions.rememberResult(authorization.reservation, result)
    return result
  }
  async function route(request, response) {
    try {
      if (!loopback(request.socket.remoteAddress)
        || request.headers.host !== expectedHost
        || request.headers.origin !== ORIGIN) {
        json(response, 403, { error: { code: 'invalid-request' } })
        return
      }
      const url = new URL(request.url, `http://${expectedHost}`)
      if (url.search || url.hash) fail('invalid-request')
      if (request.method === 'OPTIONS') {
        response.writeHead(204, { ...safeHeaders('text/plain'),
          'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS',
          'Access-Control-Allow-Headers': 'Authorization,Content-Type,X-Request-Id' })
        response.end()
        return
      }
      if (request.method === 'POST' && url.pathname === '/v1/pair/challenge') {
        exact(parseJson(await readBody(request, CONTROL_LIMIT)), [])
        json(response, 200, sessions.createChallenge())
        return
      }
      if (request.method === 'POST' && url.pathname === '/v1/pair') {
        const paired = sessions.pair(parsePairRequest(parseJson(await readBody(request, CONTROL_LIMIT))))
        json(response, 200, { ...paired, projectId })
        return
      }
      if (request.method === 'POST' && url.pathname === '/v1/control/claim') {
        const body = exact(parseJson(await readBody(request, CONTROL_LIMIT)), ['takeover'])
        if (typeof body.takeover !== 'boolean') fail('invalid-request')
        const sessionToken = token(request)
        const id = requestId(request)
        const payloadHash = createHash('sha256').update(JSON.stringify(body)).digest('hex')
        const authorization = sessions.authorizeClaim(sessionToken, id, payloadHash)
        const result = authorization.replayed
          ? authorization.result
          : sessions.claimController(sessionToken, body.takeover)
        if (!authorization.replayed) sessions.rememberResult(authorization.reservation, result)
        json(response, 200, result)
        return
      }
      if (request.method === 'POST' && url.pathname === '/v1/projects/register') {
        const bytes = await readBody(request, CONTROL_LIMIT)
        const body = parseRegisterProjectRequest(parseJson(bytes))
        if (!projects || typeof projects.registerCurrent !== 'function') fail('project-overview-unavailable')
        const result = await mutation(request, 'projects:register-current',
          createHash('sha256').update(bytes).digest('hex'), async () => projects.registerCurrent(body))
        json(response, 200, parseRegisterProjectResult(result))
        return
      }
      if (request.method === 'GET' && url.pathname === '/v1/projects/overview') {
        sessions.authorizeRead(token(request))
        if (!projects || typeof projects.readGlobal !== 'function') fail('project-overview-unavailable')
        json(response, 200, parseRegisteredProjectOverview(await projects.readGlobal()))
        return
      }
      const cleanupPreview = url.pathname.match(/^\/v1\/projects\/([0-9a-f-]{36})\/cleanup-preview$/i)
      if (request.method === 'GET' && cleanupPreview) {
        if (!UUID.test(cleanupPreview[1])) fail('invalid-request')
        sessions.authorizeRead(token(request))
        if (!cleanups || typeof cleanups.preview !== 'function') fail('project-overview-unavailable')
        json(response, 200, parseCleanupPreview(await cleanups.preview(cleanupPreview[1])))
        return
      }
      const automaticPurge = url.pathname.match(/^\/v1\/projects\/([0-9a-f-]{36})\/cleanup\/automatic$/i)
      if (request.method === 'POST' && automaticPurge) {
        if (!UUID.test(automaticPurge[1])) fail('invalid-request')
        const bytes = await readBody(request, CONTROL_LIMIT)
        exact(parseJson(bytes), [])
        if (!cleanups || typeof cleanups.purgeAutomatic !== 'function') fail('project-overview-unavailable')
        const result = await mutation(request, `projects:${automaticPurge[1]}:cleanup:automatic`,
          createHash('sha256').update(bytes).digest('hex'), () => cleanups.purgeAutomatic(automaticPurge[1]))
        json(response, 200, parseCleanupPurgeResult(result))
        return
      }
      const milestonePurge = url.pathname.match(/^\/v1\/projects\/([0-9a-f-]{36})\/cleanup\/milestones$/i)
      if (request.method === 'POST' && milestonePurge) {
        if (!UUID.test(milestonePurge[1])) fail('invalid-request')
        const bytes = await readBody(request, CONTROL_LIMIT)
        const body = parseMilestonePurgeRequest(parseJson(bytes))
        if (!cleanups || typeof cleanups.purgeMilestones !== 'function') fail('project-overview-unavailable')
        const result = await mutation(request, `projects:${milestonePurge[1]}:cleanup:milestones`,
          createHash('sha256').update(bytes).digest('hex'), () => cleanups.purgeMilestones(
            milestonePurge[1], body.snapshotId, body.confirmation))
        json(response, 200, parseCleanupPurgeResult(result))
        return
      }
      if (request.method === 'POST' && url.pathname === '/v1/drafts') {
        const bytes = await readBody(request, ENVELOPE_LIMIT)
        const body = exact(parseJson(bytes), ['requestId', 'serializedEnvelope'])
        if (!UUID.test(body.requestId) || typeof body.serializedEnvelope !== 'string') fail('invalid-request')
        const result = await mutation(request, 'draft:begin', createHash('sha256').update(bytes).digest('hex'),
          async () => drafts.begin(body))
        json(response, 200, result)
        return
      }
      const upload = url.pathname.match(/^\/v1\/drafts\/([0-9a-f-]{36})\/attachments\/([A-Za-z0-9._-]{1,200})$/i)
      if (request.method === 'PUT' && upload) {
        if (!UUID.test(upload[1]) || !ATTACHMENT_ID.test(upload[2])) fail('invalid-request')
        const bytes = await readBody(request, ATTACHMENT_LIMIT)
        const mimeType = request.headers['content-type']
        if (typeof mimeType !== 'string' || mimeType.length > 200) fail('invalid-request')
        const payloadHash = createHash('sha256').update(bytes).digest('hex')
        const result = await mutation(request, `draft:attachment:${upload[2]}`, payloadHash,
          async () => drafts.putAttachment(upload[1], upload[2], bytes, mimeType))
        json(response, 200, result)
        return
      }
      const commit = url.pathname.match(/^\/v1\/drafts\/([0-9a-f-]{36})\/commit$/i)
      if (request.method === 'POST' && commit) {
        if (!UUID.test(commit[1])) fail('invalid-request')
        exact(parseJson(await readBody(request, CONTROL_LIMIT)), [])
        const result = await mutation(request, `draft:commit:${commit[1]}`, 'empty', async () => drafts.commit(commit[1], store))
        json(response, 200, { checkpointId: result.checkpointId, sequence: result.sequence })
        return
      }
      if (request.method === 'GET' && url.pathname === '/v1/checkpoints/overview') {
        sessions.authorizeRead(token(request))
        const result = await store.list()
        json(response, 200, parseCheckpointOverview({
          rows: result.rows.map(publicCheckpointRow),
          usage: result.usage,
        }))
        return
      }
      if (request.method === 'GET' && url.pathname === '/v1/checkpoints') {
        sessions.authorizeRead(token(request))
        const { rows } = await store.list()
        json(response, 200, { rows: parseCheckpointListRows(rows.map(publicCheckpointRow)) })
        return
      }
      const attachment = url.pathname.match(/^\/v1\/checkpoints\/([0-9a-f-]{36})\/attachments\/([A-Za-z0-9._-]{1,200})$/i)
      if (request.method === 'GET' && attachment) {
        sessions.authorizeRead(token(request))
        if (!UUID.test(attachment[1])) fail('invalid-request')
        const result = await store.readAttachment(attachment[1], attachment[2])
        binary(response, 200, result.bytes, result.mimeType)
        return
      }
      const checkpoint = url.pathname.match(/^\/v1\/checkpoints\/([0-9a-f-]{36})$/i)
      if (request.method === 'GET' && checkpoint) {
        sessions.authorizeRead(token(request))
        if (!UUID.test(checkpoint[1])) fail('invalid-request')
        json(response, 200, await store.read(checkpoint[1]))
        return
      }
      fail('invalid-request')
    } catch (error) {
      if (!response.headersSent) {
        const code = errorCode(error)
        json(response, statusFor(code), { error: { code } })
      } else response.destroy()
    }
  }
  const server = http.createServer((request, response) => void route(request, response))
  server.requestTimeout = 15_000
  server.headersTimeout = 5_000

  function listen() {
    if (started) return Promise.reject(new Error('sidecar-already-started'))
    return new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, host, () => {
        server.off('error', reject)
        started = true
        const address = server.address()
        expectedHost = `${host}:${address.port}`
        resolve({ host, port: address.port })
      })
    })
  }
  async function close() {
    sessions?.close()
    drafts?.close()
    projects?.close?.()
    store?.close()
    if (!started) return
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    started = false
  }
  return Object.freeze({ listen, close })
}
