import { createHash, timingSafeEqual } from 'node:crypto'

function rejected(reason, extra = {}) {
  return { status: 'rejected', reason, ...extra }
}

function requireId(value, name) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 256) throw new TypeError(`${name}-invalid`)
}

function credentialDigest(value) {
  return typeof value === 'string' ? createHash('sha256').update(value, 'utf8').digest() : null
}

function matchesCredential(value, expected) {
  const actual = credentialDigest(value)
  return actual !== null && expected !== null && actual.length === expected.length && timingSafeEqual(actual, expected)
}

export function createRequestRouter({
  registry,
  meetingId,
  workspaceId,
  parseToolInput,
  now,
  createDispatchId,
  limits,
} = {}) {
  if (!registry || typeof registry.inspectOwner !== 'function' || typeof registry.inspectRoute !== 'function' ||
      typeof registry.inspectDelivery !== 'function' || typeof registry.beginDelivery !== 'function' ||
      typeof registry.commitDelivery !== 'function' ||
      typeof parseToolInput !== 'function' || typeof now !== 'function' ||
      typeof createDispatchId !== 'function' || !limits) throw new TypeError('dependency-invalid')
  requireId(meetingId, 'meetingId')
  requireId(workspaceId, 'workspaceId')
  const integerLimit = (name, maximum) => {
    const value = limits[name]
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new TypeError(`${name}-invalid`)
    return value
  }
  const maxActive = integerLimit('maxActive', 2)
  const maxRender = integerLimit('maxRender', 1)
  const maxQueued = integerLimit('maxQueued', 4)
  const queueTimeoutMs = integerLimit('queueTimeoutMs', 30_000)
  const readTimeoutMs = integerLimit('readTimeoutMs', 10_000)
  const longTimeoutMs = integerLimit('longTimeoutMs', 30_000)
  const maxTombstones = integerLimit('maxTombstones', 1_024)
  const tombstoneTtlMs = integerLimit('tombstoneTtlMs', 10 * 60_000)
  const maxWireBytes = integerLimit('maxWireBytes', 8 * 1_024 * 1_024)
  const maxStructuredBytes = integerLimit('maxStructuredBytes', 256 * 1_024)

  const queue = []
  const records = new Map()
  const active = new Map()
  const tombstones = new Map()
  const retiredDispatches = new Map()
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

  function purgeTombstones(current) {
    for (const [requestId, state] of tombstones) {
      if (current >= state.expiresAt) tombstones.delete(requestId)
    }
    for (const [dispatchId, expiresAt] of retiredDispatches) {
      if (current >= expiresAt) retiredDispatches.delete(dispatchId)
    }
  }

  function rememberTerminal(requestId, state, current) {
    purgeTombstones(current)
    tombstones.delete(requestId)
    while (tombstones.size >= maxTombstones) tombstones.delete(tombstones.keys().next().value)
    tombstones.set(requestId, { state, expiresAt: current + tombstoneTtlMs })
  }

  function retireDispatch(dispatchId, current) {
    if (!dispatchId) return
    retiredDispatches.delete(dispatchId)
    while (retiredDispatches.size >= maxTombstones) retiredDispatches.delete(retiredDispatches.keys().next().value)
    retiredDispatches.set(dispatchId, current + tombstoneTtlMs)
  }

  function expireQueue(current) {
    for (let index = queue.length - 1; index >= 0; index -= 1) {
      const record = queue[index]
      if (current >= record.queueExpiresAt) {
        queue.splice(index, 1)
        records.delete(record.requestId)
        rememberTerminal(record.requestId, 'queue-timeout', current)
      }
    }
  }

  function sweepAt(current) {
    purgeTombstones(current)
    expireQueue(current)
    for (const record of active.values()) {
      if (record.state === 'running' && current >= record.deadline) record.state = 'timed-out-pending'
    }
  }

  function enqueue({ requestId, toolName, input }) {
    const current = currentTime()
    if (current === null) return rejected('clock-invalid')
    sweepAt(current)
    try {
      requireId(requestId, 'requestId')
      requireId(toolName, 'toolName')
    } catch {
      return rejected('invalid-request')
    }
    if (requestId.length > 128) return rejected('invalid-request')
    if (records.has(requestId)) return rejected('duplicate-request', { state: records.get(requestId).state })
    if (tombstones.has(requestId)) return rejected('duplicate-completed', { state: tombstones.get(requestId).state })
    let parsed
    try {
      parsed = parseToolInput(toolName, input)
    } catch {
      return rejected('invalid-request')
    }
    if (toolName === 'meeting_open' && parsed.workspaceId !== workspaceId) return rejected('wrong-workspace')
    if ((toolName === 'meeting_status' || toolName === 'board_overview' || toolName === 'board_add' || toolName === 'board_add_status' || toolName === 'board_modify' || toolName === 'board_modify_status') && parsed.meetingId !== meetingId) {
      return rejected('wrong-meeting')
    }
    if (toolName === 'meeting_open' || toolName === 'meeting_status') return rejected('broker-control-tool')
    const route = registry.inspectRoute({ meetingId, workspaceId })
    if (!route.allowed) return rejected(route.reason)
    if (queue.length >= maxQueued) return rejected('queue-capacity')
    const record = {
      requestId,
      toolName,
      input: parsed,
      kind: toolName === 'board_render_region' ? 'render' : 'read',
      state: 'queued',
      queueExpiresAt: current + queueTimeoutMs,
      grantEpoch: route.grantEpoch,
      leaseEpoch: route.leaseEpoch,
    }
    records.set(requestId, record)
    queue.push(record)
    return { status: 'queued', requestId, queueExpiresAt: record.queueExpiresAt }
  }

  function authenticate(ownerToken) {
    return registry.inspectOwner({ meetingId, workspaceId, ownerToken })
  }

  function invalidateQueued(current, grant) {
    let invalidated = 0
    for (let index = queue.length - 1; index >= 0; index -= 1) {
      const record = queue[index]
      if (!grant.allowed || record.grantEpoch !== grant.grantEpoch ||
          (Object.hasOwn(grant, 'leaseEpoch') && record.leaseEpoch !== grant.leaseEpoch)) {
        queue.splice(index, 1)
        records.delete(record.requestId)
        rememberTerminal(record.requestId, grant.reason ?? 'authorization-changed', current)
        invalidated += 1
      }
    }
    return invalidated
  }

  function claimNext({ ownerToken }) {
    const current = currentTime()
    if (current === null) return rejected('clock-invalid')
    sweepAt(current)
    const owner = authenticate(ownerToken)
    if (!owner.allowed) return rejected(owner.reason)
    invalidateQueued(current, owner)
    if (active.size >= maxActive) return rejected('no-capacity')
    const activeRenders = [...active.values()].filter(record => record.kind === 'render').length
    const index = queue.findIndex(record => record.kind !== 'render' || activeRenders < maxRender)
    if (index < 0) return rejected(queue.length === 0 ? 'empty-queue' : 'no-capacity')
    const record = queue[index]
    const timeout = record.toolName === 'board_render_region' || record.toolName === 'board_read_asset' || record.toolName === 'board_add' || record.toolName === 'board_modify'
      ? longTimeoutMs : readTimeoutMs
    const deadline = Math.min(current + timeout, owner.expiresAt)
    let dispatchId
    try { dispatchId = createDispatchId() } catch { return rejected('dispatch-source-failed') }
    try { requireId(dispatchId, 'dispatchId') } catch { return rejected('dispatch-source-failed') }
    if (active.has(dispatchId) || retiredDispatches.has(dispatchId)) return rejected('dispatch-collision')
    const delivery = registry.beginDelivery({
      meetingId, workspaceId, ownerToken,
      requestId: record.requestId,
      deadline,
    })
    if (!delivery.allowed) return rejected(delivery.reason)
    queue.splice(index, 1)
    Object.assign(record, {
      state: 'running', dispatchId, deadline,
      deliveryTicket: delivery.ticket,
      grantEpoch: owner.grantEpoch,
      leaseEpoch: owner.leaseEpoch,
      cleanupCredentialHash: credentialDigest(ownerToken),
      cleanupOnly: false,
      authorizationReason: null,
    })
    active.set(dispatchId, record)
    return {
      status: 'dispatch', dispatchId,
      requestId: record.requestId, toolName: record.toolName,
      input: record.input, deadline,
      grantEpoch: record.grantEpoch, leaseEpoch: record.leaseEpoch,
    }
  }

  function finish(record, terminalState, current) {
    active.delete(record.dispatchId)
    records.delete(record.requestId)
    retireDispatch(record.dispatchId, current)
    rememberTerminal(record.requestId, terminalState, current)
  }

  function cancel({ requestId }) {
    const current = currentTime()
    if (current === null) return rejected('clock-invalid')
    sweepAt(current)
    const record = records.get(requestId)
    if (!record) return rejected(tombstones.has(requestId) ? 'already-terminal' : 'unknown-request')
    if (record.state === 'queued') {
      const index = queue.indexOf(record)
      if (index >= 0) queue.splice(index, 1)
      records.delete(requestId)
      rememberTerminal(requestId, 'cancelled', current)
      return { status: 'cancelled' }
    }
    if (record.state === 'running') record.state = 'cancelling'
    return { status: record.state }
  }

  function settle({ ownerToken, dispatchId, outcome, wireBytes, structuredBytes }) {
    const current = currentTime()
    if (current === null) return rejected('clock-invalid')
    sweepAt(current)
    const record = active.get(dispatchId)
    if (!record) return rejected('unknown-dispatch')
    const owner = authenticate(ownerToken)
    const cleanupAuthorized = record.cleanupOnly && matchesCredential(ownerToken, record.cleanupCredentialHash)
    if (!owner.allowed && !cleanupAuthorized) return rejected(owner.reason)
    if (owner.allowed && !cleanupAuthorized &&
        (owner.grantEpoch !== record.grantEpoch || owner.leaseEpoch !== record.leaseEpoch)) {
      return rejected('owner-changed')
    }
    const delivery = registry.commitDelivery(record.deliveryTicket)
    let reason = null
    if (!Number.isSafeInteger(wireBytes) || wireBytes < 0 || wireBytes > maxWireBytes) reason = 'wire-limit'
    else if (!Number.isSafeInteger(structuredBytes) || structuredBytes < 0 || structuredBytes > maxStructuredBytes) reason = 'structured-limit'
    else if (cleanupAuthorized) reason = record.authorizationReason ?? 'authorization-revoked'
    else if (record.state === 'cancelling') reason = 'cancelled'
    else if (record.state === 'timed-out-pending') reason = 'execution-timeout'
    else if (!delivery.allowed) reason = delivery.reason
    finish(record, reason ?? 'completed', current)
    if (reason) return { status: 'discarded', reason }
    return { status: 'deliver', requestId: record.requestId, dispatchId, outcome }
  }

  function ackCancelled({ ownerToken, dispatchId }) {
    const current = currentTime()
    if (current === null) return rejected('clock-invalid')
    sweepAt(current)
    const record = active.get(dispatchId)
    if (!record) return rejected('unknown-dispatch')
    const owner = authenticate(ownerToken)
    const cleanupAuthorized = record.cleanupOnly && matchesCredential(ownerToken, record.cleanupCredentialHash)
    if (!owner.allowed && !cleanupAuthorized) return rejected(owner.reason)
    if (owner.allowed && !cleanupAuthorized &&
        (owner.grantEpoch !== record.grantEpoch || owner.leaseEpoch !== record.leaseEpoch)) {
      return rejected('owner-changed')
    }
    if (!cleanupAuthorized && record.state !== 'cancelling' && record.state !== 'timed-out-pending') {
      return rejected('not-cancelling')
    }
    registry.commitDelivery(record.deliveryTicket)
    const reason = cleanupAuthorized
      ? (record.authorizationReason ?? 'authorization-revoked')
      : record.state === 'timed-out-pending' ? 'execution-timeout' : 'cancelled'
    finish(record, reason, current)
    return { status: 'discarded', reason }
  }

  function sweep() {
    const current = currentTime()
    if (current === null) return rejected('clock-invalid')
    sweepAt(current)
    return { status: 'swept' }
  }

  function reconcileAuthorization() {
    const current = currentTime()
    if (current === null) return rejected('clock-invalid')
    sweepAt(current)
    const route = registry.inspectRoute({ meetingId, workspaceId })
    const queuedInvalidated = invalidateQueued(current, route)
    let marked = 0
    const terminalReasons = new Set(['paused', 'revoked', 'expired', 'owner-changed', 'stale-epoch'])
    for (const record of [...active.values()]) {
      const inspection = registry.inspectDelivery(record.deliveryTicket)
      if (!record.cleanupOnly && !inspection.allowed && terminalReasons.has(inspection.reason)) {
        registry.commitDelivery(record.deliveryTicket)
        record.cleanupOnly = true
        record.authorizationReason = inspection.reason
        record.state = 'authorization-revoked'
        marked += 1
      }
    }
    return { status: 'reconciled', marked, queuedInvalidated }
  }

  function inspectCleanup({ ownerToken, dispatchId }) {
    const current = currentTime()
    if (current === null) return rejected('clock-invalid')
    sweepAt(current)
    const record = active.get(dispatchId)
    if (!record || !record.cleanupOnly) return rejected('cleanup-unavailable')
    if (!matchesCredential(ownerToken, record.cleanupCredentialHash)) return rejected('cleanup-denied')
    return {
      allowed: true,
      actorId: 'cleanup-only',
      grantEpoch: record.grantEpoch,
      leaseEpoch: record.leaseEpoch,
      cleanupOnly: true,
    }
  }

  function status({ requestId }) {
    const current = currentTime()
    if (current === null) return rejected('clock-invalid')
    sweepAt(current)
    const record = records.get(requestId)
    if (record) return { status: 'known', state: record.state, ...(record.dispatchId ? { dispatchId: record.dispatchId } : {}) }
    const terminal = tombstones.get(requestId)
    if (terminal) return { status: 'known', state: terminal.state }
    return rejected('unknown-request')
  }

  return Object.freeze({
    enqueue, claimNext, cancel, settle, ackCancelled, sweep,
    reconcileAuthorization, inspectCleanup, status,
  })
}
