function denied(reason) {
  return { allowed: false, reason }
}

function exactRecord(value, allowed, required) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return null
  const keys = Reflect.ownKeys(value)
  if (keys.some(key => typeof key !== 'string' || !allowed.includes(key))) return null
  const descriptors = Object.getOwnPropertyDescriptors(value)
  if (required.some(key => !Object.hasOwn(descriptors, key))) return null
  const result = Object.create(null)
  for (const key of keys) {
    const descriptor = descriptors[key]
    if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) return null
    result[key] = descriptor.value
  }
  return result
}

function identifier(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 256 &&
    value.trim() === value && !/[\u0000-\u001f\u007f-\u009f]/u.test(value)
}

function jsonBytes(value) {
  try {
    const encoded = JSON.stringify(value)
    return typeof encoded === 'string' ? Buffer.byteLength(encoded, 'utf8') : null
  } catch {
    return null
  }
}

function decodeOutcome(value, maxStructuredBytes, maxImageBytes) {
  const outcome = exactRecord(
    value,
    ['kind', 'text', 'structuredContent', 'metadata', 'image'],
    ['kind'],
  )
  if (!outcome || (outcome.kind !== 'success' && outcome.kind !== 'error')) return null
  if (Object.hasOwn(outcome, 'text') && typeof outcome.text !== 'string') return null

  const nonImage = Object.create(null)
  for (const key of ['kind', 'text', 'structuredContent', 'metadata']) {
    if (Object.hasOwn(outcome, key)) nonImage[key] = outcome[key]
  }
  const structuredBytes = jsonBytes(nonImage)
  if (structuredBytes === null) return null
  if (structuredBytes > maxStructuredBytes) return { denied: 'structured-limit' }

  if (Object.hasOwn(outcome, 'image')) {
    const image = exactRecord(outcome.image, ['mimeType', 'base64'], ['mimeType', 'base64'])
    if (!image || image.mimeType !== 'image/png' || typeof image.base64 !== 'string' ||
        image.base64.length === 0 || image.base64.length % 4 !== 0) return null
    const decoded = Buffer.from(image.base64, 'base64')
    if (decoded.toString('base64') !== image.base64) return null
    const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    if (decoded.length < pngSignature.length || !decoded.subarray(0, pngSignature.length).equals(pngSignature)) return null
    if (decoded.length < 33 || decoded.readUInt32BE(8) !== 13 || decoded.toString('ascii', 12, 16) !== 'IHDR') return null
    const width = decoded.readUInt32BE(16)
    const height = decoded.readUInt32BE(20)
    if (width === 0 || height === 0 || width > 2_048 || height > 2_048 || width * height > 4_000_000) return null
    const decodedBytes = decoded.byteLength
    if (decodedBytes > maxImageBytes) return { denied: 'image-limit' }
    outcome.image = Object.freeze(image)
  }
  return { outcome: Object.freeze(outcome), structuredBytes }
}

export function createBrowserChannelBoundary({ port, origin, now, authenticate, authenticateCleanup, limits } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65_535 ||
      typeof origin !== 'string' || typeof now !== 'function' ||
      typeof authenticate !== 'function' || typeof authenticateCleanup !== 'function' ||
      !limits) throw new TypeError('dependency-invalid')
  const bounded = (name, maximum) => {
    const value = limits[name]
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new TypeError(`${name}-invalid`)
    return value
  }
  const maxBodyBytes = bounded('maxBodyBytes', 8 * 1_024 * 1_024)
  const maxStructuredBytes = bounded('maxStructuredBytes', 256 * 1_024)
  const maxImageBytes = bounded('maxImageBytes', 4 * 1_024 * 1_024)
  const rateWindowMs = bounded('rateWindowMs', 60_000)
  const maxRequestsPerWindow = bounded('maxRequestsPerWindow', 1_000)
  const maxPreauthRequestsPerWindow = bounded('maxPreauthRequestsPerWindow', 10_000)
  const maxRateBuckets = bounded('maxRateBuckets', 256)
  const expectedHost = `127.0.0.1:${port}`
  const buckets = new Map()
  let preauthBucket = { count: 0, windowEndsAt: -Infinity }
  let lastNow = -Infinity
  let clockFailed = false

  function currentTime() {
    if (clockFailed) return null
    try {
      const value = now()
      if (!Number.isFinite(value) || value < lastNow) {
        clockFailed = true
        return null
      }
      lastNow = value
      return value
    } catch {
      clockFailed = true
      return null
    }
  }

  function decodeEnvelope(value) {
    const base = exactRecord(
      value,
      ['type', 'meetingId', 'workspaceId', 'dispatchId', 'outcome'],
      ['type', 'meetingId', 'workspaceId'],
    )
    if (!base || !identifier(base.meetingId) || !identifier(base.workspaceId)) return null
    if (base.type === 'poll' || base.type === 'heartbeat') {
      const exact = exactRecord(value, ['type', 'meetingId', 'workspaceId'], ['type', 'meetingId', 'workspaceId'])
      return exact ? Object.freeze(exact) : null
    }
    if (base.type === 'cancel-ack') {
      const exact = exactRecord(
        value,
        ['type', 'meetingId', 'workspaceId', 'dispatchId'],
        ['type', 'meetingId', 'workspaceId', 'dispatchId'],
      )
      return exact && identifier(exact.dispatchId) ? Object.freeze(exact) : null
    }
    if (base.type === 'result') {
      const exact = exactRecord(
        value,
        ['type', 'meetingId', 'workspaceId', 'dispatchId', 'outcome'],
        ['type', 'meetingId', 'workspaceId', 'dispatchId', 'outcome'],
      )
      if (!exact || !identifier(exact.dispatchId)) return null
      const decoded = decodeOutcome(exact.outcome, maxStructuredBytes, maxImageBytes)
      if (!decoded) return null
      if (decoded.denied) return decoded
      exact.outcome = decoded.outcome
      return { envelope: Object.freeze(exact), structuredBytes: decoded.structuredBytes }
    }
    return null
  }

  function purgeBuckets(current) {
    for (const [key, bucket] of buckets) {
      if (current >= bucket.windowEndsAt) buckets.delete(key)
    }
  }

  function rateLimit(key, current) {
    purgeBuckets(current)
    let bucket = buckets.get(key)
    if (!bucket) {
      if (buckets.size >= maxRateBuckets) return denied('rate-bucket-capacity')
      bucket = { count: 0, windowEndsAt: current + rateWindowMs }
      buckets.set(key, bucket)
    }
    if (bucket.count >= maxRequestsPerWindow) return denied('rate-limit')
    bucket.count += 1
    return null
  }

  function preauthRateLimit(current) {
    if (current >= preauthBucket.windowEndsAt) {
      preauthBucket = { count: 0, windowEndsAt: current + rateWindowMs }
    }
    if (preauthBucket.count >= maxPreauthRequestsPerWindow) return denied('preauth-rate-limit')
    preauthBucket.count += 1
    return null
  }

  function admit(input) {
    const current = currentTime()
    if (current === null) return denied('clock-invalid')
    const request = exactRecord(
      input,
      ['remoteAddress', 'host', 'origin', 'contentType', 'credential', 'body'],
      ['remoteAddress', 'host', 'origin', 'contentType', 'credential', 'body'],
    )
    if (!request) return denied('invalid-request')
    if (request.remoteAddress !== '127.0.0.1') return denied('remote-address')
    if (request.host !== expectedHost) return denied('host')
    if (request.origin !== origin) return denied('origin')
    if (request.contentType !== 'application/json') return denied('content-type')
    if (!identifier(request.credential) || request.credential.length > 512) return denied('credential')
    if (!Buffer.isBuffer(request.body)) return denied('invalid-body')
    if (request.body.byteLength > maxBodyBytes) return denied('body-limit')
    const preauthDenied = preauthRateLimit(current)
    if (preauthDenied) return preauthDenied
    let decoded
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(request.body)
      decoded = JSON.parse(text)
    } catch { return denied('invalid-json') }
    const decodedEnvelope = decodeEnvelope(decoded)
    if (!decodedEnvelope) return denied('invalid-envelope')
    if (decodedEnvelope.denied) return denied(decodedEnvelope.denied)
    const envelope = decodedEnvelope.envelope ?? decodedEnvelope

    let authenticated
    try {
      authenticated = authenticate({
        meetingId: envelope.meetingId,
        workspaceId: envelope.workspaceId,
        credential: request.credential,
      })
    } catch {
      return denied('authentication-failed')
    }
    let cleanupOnly = false
    if (!authenticated?.allowed && (envelope.type === 'result' || envelope.type === 'cancel-ack')) {
      try {
        authenticated = authenticateCleanup({
          meetingId: envelope.meetingId,
          workspaceId: envelope.workspaceId,
          dispatchId: envelope.dispatchId,
          credential: request.credential,
        })
        cleanupOnly = authenticated?.allowed === true
      } catch {
        return denied('authentication-failed')
      }
    }
    if (!authenticated?.allowed) return denied(authenticated?.reason ?? 'authentication-failed')
    const rateDenied = rateLimit(`${envelope.workspaceId}\u0000${envelope.meetingId}`, current)
    if (rateDenied) return rateDenied

    const structuredBytes = decodedEnvelope.structuredBytes ?? 0
    return {
      allowed: true,
      envelope,
      auth: Object.freeze({
        actorId: authenticated.actorId,
        grantEpoch: authenticated.grantEpoch,
        leaseEpoch: authenticated.leaseEpoch,
        cleanupOnly,
      }),
      wireBytes: request.body.byteLength,
      structuredBytes,
    }
  }

  return Object.freeze({ admit })
}
