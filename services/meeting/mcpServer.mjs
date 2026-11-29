import { createHash, randomBytes as nodeRandomBytes, timingSafeEqual } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import process from 'node:process'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { MEETING_READ_TOOL_DEFINITIONS } from '../../src/meeting/meetingReadTypes.ts'
import { MEETING_TOOL_DEFINITIONS, parseMeetingToolInput as parseMeetingReadToolInput } from '../../src/meeting/meetingTools.ts'
import { createBrowserChannelBoundary } from './browserChannel.mjs'
import { createLoopbackJsonServer } from './launchPolicy.mjs'
import { createRequestRouter } from './requestRouter.mjs'
import { createSessionRegistry } from './sessionRegistry.mjs'
import { createProfileProofRegistry } from './profileProof.mjs'
import { createConsentRelay, relayThreadFromMetadata } from './consentRelay.mjs'
import { createCodexConsentSender } from './codexConsentRelay.mjs'

const ORIGIN = 'http://localhost:4173'
const MAX_LOCATORS = 64
const MAX_SNAPSHOTS = 128
const MAX_PENDING_CALLS = 64
const MAX_OUTBOUND_GUARDS = 64
const MAX_GRANT_CANCELLATIONS = 128
const STDIO_MAX_BUFFER_BYTES = 256 * 1024
const SNAPSHOT_TTL_MS = 10 * 60_000
const LOCATOR_TTL_MS = 10 * 60_000
const OUTBOUND_GUARD_TTL_MS = 5_000
export { MEETING_READ_TOOL_DEFINITIONS }

const exact = (value, allowed, required = allowed) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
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
const identifier = value => typeof value === 'string' && value.length > 0 && value.length <= 256 && value.trim() === value && !/[\u0000-\u001f\u007f-\u009f]/u.test(value)
const digest = value => createHash('sha256').update(value).digest()
const sameSecret = (value, expected) => {
  if (typeof value !== 'string' || !Buffer.isBuffer(expected)) return false
  const actual = digest(value)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}
const errorResult = reason => ({ isError: true, content: [{ type: 'text', text: reason }] })
const successResult = structuredContent => ({ content: [{ type: 'text', text: JSON.stringify(structuredContent) }], structuredContent })

function outcomeResult(outcome) {
  const content = []
  if (typeof outcome.text === 'string') content.push({ type: 'text', text: outcome.text })
  if (outcome.image) content.push({ type: 'image', data: outcome.image.base64, mimeType: outcome.image.mimeType })
  if (content.length === 0) content.push({ type: 'text', text: JSON.stringify(outcome.structuredContent ?? outcome.metadata ?? {}) })
  return {
    ...(outcome.kind === 'error' ? { isError: true } : {}), content,
    ...(outcome.structuredContent && typeof outcome.structuredContent === 'object' && !Array.isArray(outcome.structuredContent)
      ? { structuredContent: outcome.structuredContent } : {}),
  }
}

export function createMeetingMcpRuntime({
  actorId = 'codex-local', verifyProof, now = Date.now, randomBytes = nodeRandomBytes,
  profileVerifySignature, locatorTtlMs = LOCATOR_TTL_MS,
  stdin = process.stdin, stdout = process.stdout, beforeProtocolSend, outboundGuardTtlMs = OUTBOUND_GUARD_TTL_MS,
  consentSender,
} = {}) {
  if (!identifier(actorId) || typeof now !== 'function' || typeof randomBytes !== 'function' ||
      (profileVerifySignature !== undefined && typeof profileVerifySignature !== 'function') ||
      !Number.isSafeInteger(locatorTtlMs) || locatorTtlMs < 1 || locatorTtlMs > LOCATOR_TTL_MS ||
      !Number.isSafeInteger(outboundGuardTtlMs) || outboundGuardTtlMs < 1 || outboundGuardTtlMs > OUTBOUND_GUARD_TTL_MS) throw new TypeError('invalid-options')
  const legacyProofVerifier = typeof verifyProof === 'function' ? verifyProof : null
  const profileProofs = createProfileProofRegistry({
    origin: ORIGIN, actorId, now, randomBytes, maxProfiles: 64, maxChallenges: 256,
    challengeTtlMs: 60_000, challengeAttempts: 5, verifySignature: profileVerifySignature,
  })
  const profilePurpose = new Map([
    ['pair-owner', 'attach'], ['resume-owner', 'resume'],
    ['reattach-owner', 'reattach'], ['reopen-owner', 'reopen'],
  ])
  const proofVerifier = legacyProofVerifier ?? (async payload => {
    const purpose = profilePurpose.get(payload.purpose)
    if (!purpose) return false
    const context = purpose === 'attach'
      ? { meetingId: payload.meetingId, challenge: payload.challenge }
      : purpose === 'reattach'
        ? { meetingId: payload.meetingId, leaseEpoch: payload.leaseEpoch }
        : { meetingId: payload.meetingId }
    const result = await profileProofs.verifyProfileProof({
      purpose, profileProof: payload.proof, stableWorkspaceId: payload.workspaceId,
      pageInstanceId: payload.pageInstanceId, generationId: payload.generationId, context,
    })
    return result.ok && result.profileId === payload.profileId
  })
  const proofAvailable = true
  const registry = createSessionRegistry({
    actorId, now, randomBytes, verifyProof: proofVerifier, maxMeetings: 64,
    maxGrantTtlMs: 8 * 60 * 60_000, heartbeatIntervalMs: 5_000, disconnectAfterMs: 15_000,
    reconnectWindowMs: 60_000, challengeTtlMs: 60_000, challengeAttempts: 5, resumeTtlMs: 60_000,
    maxStandbysPerMeeting: 4, maxInflightPerMeeting: 2, maxIdGenerationAttempts: 8,
  })
  const locators = new Map()
  const consentRelay = createConsentRelay({ send: consentSender })
  const enrollmentBindings = new Map()
  const meetings = new Map()
  const routers = new Map()
  const controlCaps = new Map()
  const standbyBindings = new Map()
  const grantCancellations = new Map()
  const pending = new Map()
  const activeDispatches = new Map()
  const snapshots = new Map()
  let listener = null
  let channel = null
  let ready = null
  let closed = false
  let sweepTimer = null
  const resultGuards = new WeakMap()
  const outboundGuards = new Map()

  const token = (bytes = 24) => {
    const value = randomBytes(bytes)
    if (!Buffer.isBuffer(value) || value.length !== bytes) throw new Error('random-source-invalid')
    return value.toString('base64url')
  }
  const routeLimits = {
    maxActive: 2, maxRender: 1, maxQueued: 4, queueTimeoutMs: 30_000,
    readTimeoutMs: 10_000, longTimeoutMs: 30_000, maxTombstones: 128, tombstoneTtlMs: 10 * 60_000,
    maxWireBytes: 8 * 1024 * 1024, maxStructuredBytes: 256 * 1024,
  }
  const createRouter = grant => createRequestRouter({
    registry, meetingId: grant.meetingId, workspaceId: grant.workspaceId, parseToolInput: parseMeetingReadToolInput,
    now, createDispatchId: () => token(16), limits: routeLimits,
  })
  const inspectControl = (meetingId, capability) => {
    const state = controlCaps.get(meetingId)
    return state && sameSecret(capability, state.hash) ? state : null
  }
  const purgeGrantCancellations = () => {
    const current = now()
    if (!Number.isSafeInteger(current)) return false
    for (const [requestId, state] of grantCancellations) {
      if (current >= state.expiresAt) grantCancellations.delete(requestId)
    }
    return true
  }
  const cancellationMatches = (state, input) => state &&
    sameSecret(input.cancelCapability, state.cancelHash) &&
    state.locatorId === input.locatorId && state.workspaceId === input.workspaceId &&
    state.pageInstanceId === input.pageInstanceId && state.generationId === input.generationId
  const meetingResponse = (result, pageInstanceId, generationId, requestedMeetingId = result.meetingId) => {
    if (result.status === 'standby') {
      if (identifier(result.standbyId) && identifier(pageInstanceId) && identifier(generationId)) {
        while (standbyBindings.size >= 256) standbyBindings.delete(standbyBindings.keys().next().value)
        standbyBindings.set(result.standbyId, { meetingId: requestedMeetingId, pageInstanceId, generationId })
      }
      return result
    }
    if (result.status !== 'active' && result.status !== 'attached') return result
    const metadata = meetings.get(result.meetingId)
    const hostControlCapability = token()
    controlCaps.set(result.meetingId, {
      hash: digest(hostControlCapability), workspaceId: result.workspaceId,
      pageInstanceId, generationId, leaseEpoch: result.leaseEpoch,
    })
    return {
      status: result.status, permission: result.permission, meetingId: result.meetingId,
      workspaceId: result.workspaceId, actorId: result.actorId,
      ownerCredential: result.ownerToken, resumeTicket: result.resumeTicket,
      grantEpoch: result.grantEpoch, leaseEpoch: result.leaseEpoch,
      grantExpiresAt: metadata.expiresAt, nextHeartbeatInMs: result.heartbeatIntervalMs,
      hostControlCapability,
    }
  }
  const cleanupSnapshots = meetingId => {
    for (const [snapshotId, state] of snapshots) if (state.meetingId === meetingId) snapshots.delete(snapshotId)
  }
  const purgeExpiredSnapshots = () => {
    const current = now()
    if (!Number.isSafeInteger(current)) return
    for (const [snapshotId, state] of snapshots) if (current >= state.expiresAt) snapshots.delete(snapshotId)
  }
  const reconcile = meetingId => {
    const router = routers.get(meetingId)
    if (router) router.reconcileAuthorization()
    cleanupSnapshots(meetingId)
  }

  async function control(path, body, signal) {
    if (closed || signal?.aborted) return { status: 'denied', reason: 'broker-closing' }
    if (path === '/v1/meeting/health') return { status: 'ready', protocol: 'meeting-browser-v1' }
    if (path === '/v1/meeting/profile/enroll/challenge') {
      const input = exact(body, ['locatorId', 'stableWorkspaceId', 'pageInstanceId', 'generationId', 'publicKeyJwk'])
      const locator = input && locators.get(input.locatorId)
      if (!input || !identifier(input.locatorId) || !identifier(input.pageInstanceId) || !identifier(input.generationId)) return { status: 'denied', reason: 'invalid-request' }
      if (!locator || locator.workspaceId !== input.stableWorkspaceId) return { status: 'denied', reason: 'locator-invalid' }
      if (now() >= locator.expiresAt) return { status: 'denied', reason: 'locator-expired' }
      const current = now()
      for (const [challengeId, binding] of enrollmentBindings) {
        if (current >= binding.expiresAt) enrollmentBindings.delete(challengeId)
      }
      if (enrollmentBindings.size >= 256) return { status: 'denied', reason: 'challenge-capacity' }
      try {
        const result = profileProofs.issueEnrollmentChallenge(input)
        if (result.status === 'challenge') enrollmentBindings.set(result.challengeId,
          { locatorId: input.locatorId, locator, expiresAt: result.expiresAt })
        return result
      }
      catch { return { status: 'denied', reason: 'invalid-request' } }
    }
    if (path === '/v1/meeting/profile/enroll/complete') {
      const input = exact(body, ['challengeId', 'profileFingerprint', 'signature', 'consent'])
      if (!input) return { status: 'denied', reason: 'invalid-request' }
      const binding = enrollmentBindings.get(input.challengeId)
      if (!binding) return { status: 'denied', reason: 'challenge-invalid' }
      const result = await profileProofs.completeEnrollment(input, { commitGuard: () => {
        return !closed && !signal?.aborted && locators.get(binding.locatorId) === binding.locator &&
          now() < binding.locator.expiresAt
      } })
      enrollmentBindings.delete(input.challengeId)
      const locator = result.status === 'paired' ? locators.get(result.locatorId) : null
      if (closed || signal?.aborted) return { status: 'denied', reason: 'broker-closing' }
      if (result.status === 'paired' && (!locator || locator.workspaceId !== result.stableWorkspaceId ||
          now() >= locator.expiresAt)) return { status: 'denied', reason: 'locator-expired' }
      return result
    }
    if (path === '/v1/meeting/profile/challenge') {
      const input = exact(body,
        ['purpose', 'profileId', 'stableWorkspaceId', 'pageInstanceId', 'generationId', 'context'])
      if (!input) return { status: 'denied', reason: 'invalid-request' }
      let bound = false
      if (input.purpose === 'grant') {
        const locatorId = exact(input.context, ['locatorId'])?.locatorId
        const locator = locators.get(locatorId)
        if (!identifier(locatorId)) return { status: 'denied', reason: 'invalid-request' }
        if (!locator || locator.workspaceId !== input.stableWorkspaceId) return { status: 'denied', reason: 'locator-invalid' }
        if (locator?.workspaceId === input.stableWorkspaceId && now() >= locator.expiresAt) return { status: 'denied', reason: 'locator-expired' }
        bound = locator?.workspaceId === input.stableWorkspaceId && now() < locator.expiresAt
      } else {
        const context = input.context && typeof input.context === 'object' ? input.context : null
        const metadata = context && meetings.get(context.meetingId)
        bound = metadata?.workspaceId === input.stableWorkspaceId
      }
      if (!bound) return { status: 'denied', reason: 'wrong-workspace' }
      return profileProofs.issueProofChallenge(input)
    }
    if (path === '/v1/meeting/control/cancel-grant') {
      const fields = ['grantRequestId', 'cancelCapability', 'locatorId', 'workspaceId', 'pageInstanceId', 'generationId']
      const input = exact(body, fields)
      if (!input || fields.some(field => !identifier(input[field])) || !purgeGrantCancellations()) {
        return { status: 'denied', reason: 'invalid-request' }
      }
      let state = grantCancellations.get(input.grantRequestId)
      if (state) {
        if (!cancellationMatches(state, input)) return { status: 'denied', reason: 'cancel-denied' }
        if (state.status === 'granted') {
          registry.revoke({ meetingId: state.meetingId })
          consentRelay.cancel(state.meetingId)
          reconcile(state.meetingId)
          controlCaps.delete(state.meetingId)
        }
        state.status = 'cancelled'
        return { status: 'cancelled' }
      }
      const locator = locators.get(input.locatorId)
      if (!locator || locator.workspaceId !== input.workspaceId || now() >= locator.expiresAt) {
        return { status: 'denied', reason: 'cancel-denied' }
      }
      if (grantCancellations.size >= MAX_GRANT_CANCELLATIONS) {
        return { status: 'denied', reason: 'cancel-capacity' }
      }
      state = { status: 'cancelled', cancelHash: digest(input.cancelCapability),
        locatorId: input.locatorId, workspaceId: input.workspaceId,
        pageInstanceId: input.pageInstanceId, generationId: input.generationId,
        expiresAt: locator.expiresAt }
      grantCancellations.set(input.grantRequestId, state)
      return { status: 'cancelled' }
    }
    if (path === '/v1/meeting/control/grant') {
      const legacy = legacyProofVerifier !== null
      const fields = legacy
        ? ['locatorId', 'workspaceId', 'pageInstanceId', 'generationId', 'ttlMs', 'proof', 'consent',
          'grantRequestId', 'cancelCapability']
        : ['locatorId', 'workspaceId', 'pageInstanceId', 'generationId', 'ttlMs', 'profileProof', 'consent',
          'grantRequestId', 'cancelCapability']
      const input = exact(body, fields, legacy ? fields.slice(0, 7) : fields)
      const consent = input && exact(input.consent, legacy ? ['scope'] : ['action', 'scope'])
      const locator = input && locators.get(input.locatorId)
      if (!input || !identifier(input.workspaceId) || !identifier(input.pageInstanceId) || !identifier(input.generationId) ||
          !Number.isSafeInteger(input.ttlMs) || input.ttlMs < 1 || input.ttlMs > 8 * 60 * 60_000 ||
          !consent || consent.scope !== 'whole-board' || (!legacy && consent.action !== 'pair-and-authorize') ||
          !identifier(input.locatorId)) {
        return { status: 'denied', reason: 'invalid-request' }
      }
      if (!locator || locator.workspaceId !== input.workspaceId) return { status: 'denied', reason: 'locator-invalid' }
      if (now() >= locator.expiresAt) return { status: 'denied', reason: 'locator-expired' }
      let cancellation = null
      const cancellationEnabled = !legacy || input.grantRequestId !== undefined || input.cancelCapability !== undefined
      if (cancellationEnabled) {
        if (!identifier(input.grantRequestId) || !identifier(input.cancelCapability) || !purgeGrantCancellations()) {
          return { status: 'denied', reason: 'invalid-request' }
        }
        cancellation = grantCancellations.get(input.grantRequestId)
        if (cancellation) {
          if (!cancellationMatches(cancellation, input)) return { status: 'denied', reason: 'grant-request-conflict' }
          if (cancellation.status === 'cancelled') return { status: 'denied', reason: 'grant-cancelled' }
          return { status: 'denied', reason: 'grant-request-in-use' }
        }
        if (grantCancellations.size >= MAX_GRANT_CANCELLATIONS) return { status: 'denied', reason: 'cancel-capacity' }
        cancellation = { status: 'pending', cancelHash: digest(input.cancelCapability),
          locatorId: input.locatorId, workspaceId: input.workspaceId,
          pageInstanceId: input.pageInstanceId, generationId: input.generationId,
          expiresAt: locator.expiresAt }
        grantCancellations.set(input.grantRequestId, cancellation)
      }
      let verified = false
      let profileId = null
      try {
        if (legacy) verified = await legacyProofVerifier({ purpose: 'grant', proof: input.proof,
          actorId, workspaceId: locator.workspaceId, locatorId: input.locatorId }) === true
        else {
          const proof = exact(input.profileProof, ['profileId', 'challengeId', 'signature'])
          profileId = proof?.profileId ?? null
          const checked = await profileProofs.verifyProfileProof({ purpose: 'grant', profileProof: input.profileProof,
            stableWorkspaceId: locator.workspaceId, pageInstanceId: input.pageInstanceId,
            generationId: input.generationId, context: { locatorId: input.locatorId } })
          verified = checked.ok && checked.profileId === profileId
        }
      } catch {}
      if (closed || signal?.aborted) return { status: 'denied', reason: 'broker-closing' }
      if (locators.get(input.locatorId) !== locator || now() >= locator.expiresAt) {
        if (cancellation?.status === 'pending') grantCancellations.delete(input.grantRequestId)
        return { status: 'denied', reason: 'locator-expired' }
      }
      if (cancellation?.status === 'cancelled') return { status: 'denied', reason: 'grant-cancelled' }
      if (cancellation && grantCancellations.get(input.grantRequestId) !== cancellation) {
        return { status: 'denied', reason: 'grant-request-changed' }
      }
      if (!verified) {
        if (cancellation?.status === 'pending') grantCancellations.delete(input.grantRequestId)
        return { status: 'needs-pairing', reason: 'proof-rejected' }
      }
      const expiresAt = now() + input.ttlMs
      const grant = registry.createGrant({ workspaceId: locator.workspaceId, expiresAt,
        ...(profileId ? { profileId } : {}) })
      const hostControlCapability = token()
      controlCaps.set(grant.meetingId, { hash: digest(hostControlCapability), workspaceId: grant.workspaceId,
        pageInstanceId: input.pageInstanceId, generationId: input.generationId, leaseEpoch: null })
      meetings.set(grant.meetingId, { workspaceId: grant.workspaceId, expiresAt: grant.expiresAt,
        relayThreadId: locator.relayThreadId })
      routers.set(grant.meetingId, createRouter(grant))
      locators.delete(input.locatorId)
      const challenge = registry.issuePairingChallenge({ meetingId: grant.meetingId })
      if (cancellation) {
        cancellation.status = 'granted'
        cancellation.meetingId = grant.meetingId
        cancellation.expiresAt = grant.expiresAt
      }
      let profileChallenge = null
      if (!legacy) profileChallenge = profileProofs.issueProofChallenge({ purpose: 'attach', profileId,
        stableWorkspaceId: grant.workspaceId, pageInstanceId: input.pageInstanceId,
        generationId: input.generationId, context: { meetingId: grant.meetingId, challenge: challenge.challenge } })
      return { status: 'challenge', meetingId: grant.meetingId, workspaceId: grant.workspaceId, actorId,
        grantExpiresAt: grant.expiresAt, challenge: challenge.challenge, challengeExpiresAt: challenge.expiresAt,
        ...(profileChallenge ? { profileChallenge } : {}), hostControlCapability }
    }
    if (path === '/v1/meeting/challenge') {
      if (!legacyProofVerifier) return { status: 'denied', reason: 'legacy-route-disabled' }
      const input = exact(body, ['meetingId', 'hostControlCapability'])
      if (!input || !inspectControl(input.meetingId, input.hostControlCapability)) return { status: 'denied', reason: 'control-denied' }
      const challenge = registry.issuePairingChallenge({ meetingId: input.meetingId })
      return challenge.status === 'denied' ? challenge : { status: 'challenge', meetingId: input.meetingId, challenge: challenge.challenge, challengeExpiresAt: challenge.expiresAt }
    }
    if (path === '/v1/meeting/attach' || path === '/v1/meeting/resume') {
      const resume = path.endsWith('/resume')
      const proofField = legacyProofVerifier ? 'proof' : 'profileProof'
      const fields = resume
        ? ['meetingId', 'workspaceId', 'pageInstanceId', 'generationId', 'resumeTicket', proofField]
        : ['meetingId', 'workspaceId', 'pageInstanceId', 'generationId', 'challenge', proofField]
      const input = exact(body, fields)
      const metadata = input && meetings.get(input.meetingId)
      if (!input || !metadata || metadata.workspaceId !== input.workspaceId) return { status: 'denied', reason: 'wrong-workspace' }
      const profileProof = !legacyProofVerifier && exact(input.profileProof, ['profileId', 'challengeId', 'signature'])
      if (!legacyProofVerifier && !profileProof) return { status: 'denied', reason: 'invalid-request' }
      const request = { ...input, proof: input[proofField], ...(profileProof ? { profileId: profileProof.profileId } : {}) }
      const result = resume ? await registry.resumeOwner(request) : await registry.attachOwner(request)
      if (closed || signal?.aborted) {
        if (result.status === 'active') registry.revoke({ meetingId: input.meetingId })
        return { status: 'denied', reason: 'broker-closing' }
      }
      if (result.status === 'active' || result.status === 'attached') {
        cleanupSnapshots(input.meetingId)
        // Only the first completed consent attach emits an event; resumes do not.
        if (!resume) consentRelay.fire({ meetingId: input.meetingId, threadId: metadata.relayThreadId,
          ttlMs: metadata.expiresAt - now(),
          valid: () => !closed && !signal?.aborted && registry.inspectRoute({ meetingId: input.meetingId, workspaceId: metadata.workspaceId }).allowed })
      }
      return meetingResponse(result, input.pageInstanceId, input.generationId, input.meetingId)
    }
    if (path === '/v1/meeting/reattach') {
      if (legacyProofVerifier) return { status: 'denied', reason: 'production-route-required' }
      const input = exact(body, ['meetingId', 'workspaceId', 'pageInstanceId', 'generationId', 'leaseEpoch',
        'ownerCredential', 'hostControlCapability', 'profileProof'])
      const metadata = input && meetings.get(input.meetingId)
      const controlState = input && inspectControl(input.meetingId, input.hostControlCapability)
      const profileProof = input && exact(input.profileProof, ['profileId', 'challengeId', 'signature'])
      if (!input || !metadata || metadata.workspaceId !== input.workspaceId || !controlState ||
          controlState.workspaceId !== input.workspaceId || controlState.pageInstanceId !== input.pageInstanceId ||
          controlState.generationId !== input.generationId || controlState.leaseEpoch !== input.leaseEpoch || !profileProof) {
        return { status: 'denied', reason: 'control-denied' }
      }
      const result = await registry.reattachOwner({ meetingId: input.meetingId,
        pageInstanceId: input.pageInstanceId, generationId: input.generationId,
        leaseEpoch: input.leaseEpoch, ownerToken: input.ownerCredential,
        proof: input.profileProof, profileId: profileProof.profileId,
        commitGuard: () => !closed && !signal?.aborted && controlCaps.get(input.meetingId) === controlState &&
          inspectControl(input.meetingId, input.hostControlCapability) === controlState })
      if (closed || signal?.aborted) return { status: 'denied', reason: 'broker-closing' }
      if (controlCaps.get(input.meetingId) !== controlState) return { status: 'denied', reason: 'control-changed' }
      if (result.status === 'active' || result.status === 'attached') cleanupSnapshots(input.meetingId)
      return meetingResponse(result, input.pageInstanceId, input.generationId, input.meetingId)
    }
    if (path === '/v1/meeting/reopen') {
      if (legacyProofVerifier) return { status: 'denied', reason: 'production-route-required' }
      const input = exact(body, ['meetingId', 'workspaceId', 'pageInstanceId', 'generationId', 'profileProof'])
      const metadata = input && meetings.get(input.meetingId)
      const profileProof = input && exact(input.profileProof, ['profileId', 'challengeId', 'signature'])
      if (!input || !metadata || metadata.workspaceId !== input.workspaceId || !profileProof) {
        return { status: 'denied', reason: 'wrong-workspace' }
      }
      const result = await registry.reopenOwner({ meetingId: input.meetingId,
        pageInstanceId: input.pageInstanceId, generationId: input.generationId,
        proof: input.profileProof, profileId: profileProof.profileId,
        commitGuard: () => !closed && !signal?.aborted && meetings.get(input.meetingId) === metadata })
      if (closed || signal?.aborted) return { status: 'denied', reason: 'broker-closing' }
      if (result.status === 'active' || result.status === 'attached') cleanupSnapshots(input.meetingId)
      return meetingResponse(result, input.pageInstanceId, input.generationId, input.meetingId)
    }
    if (path === '/v1/meeting/control/request-review') {
      const input = exact(body, ['meetingId', 'hostControlCapability', 'revision'])
      const owner = input && inspectControl(input.meetingId, input.hostControlCapability)
      const metadata = input && meetings.get(input.meetingId)
      if (!owner || !metadata?.relayThreadId || !consentRelay.available ||
          !Number.isSafeInteger(input.revision) || input.revision < 1) return { status: 'denied', reason: 'control-denied' }
      const route = registry.inspectRoute({ meetingId: input.meetingId, workspaceId: metadata.workspaceId })
      if (!route.allowed || route.leaseEpoch !== owner.leaseEpoch) return { status: 'denied', reason: 'inactive-owner' }
      if (input.revision <= (owner.reviewRevision ?? 0)) return { status: 'duplicate' }
      owner.reviewRevision = input.revision
      const queued = consentRelay.fire({ meetingId: input.meetingId, threadId: metadata.relayThreadId,
        eventId: `${owner.leaseEpoch}:review:${input.revision}`, ttlMs: metadata.expiresAt - now(),
        valid: () => !closed && controlCaps.get(input.meetingId) === owner &&
          registry.inspectRoute({ meetingId: input.meetingId, workspaceId: metadata.workspaceId }).allowed })
      return { status: queued ? 'accepted' : 'denied', continuation: queued ? 'queued' : 'not-sent' }
    }
    if (path === '/v1/meeting/control/write-consent') {
      const input = exact(body, ['meetingId', 'hostControlCapability', 'permission', 'enabled', 'revision'])
      const owner = input && inspectControl(input.meetingId, input.hostControlCapability)
      const metadata = input && meetings.get(input.meetingId)
      if (!owner || !metadata || !['addition', 'modification'].includes(input.permission) ||
          typeof input.enabled !== 'boolean' || !Number.isSafeInteger(input.revision) || input.revision < 1) {
        return { status: 'denied', reason: 'control-denied' }
      }
      const route = registry.inspectRoute({ meetingId: input.meetingId, workspaceId: metadata.workspaceId })
      if (!route.allowed || route.leaseEpoch !== owner.leaseEpoch) return { status: 'denied', reason: 'inactive-owner' }
      // Notification only: browser host remains the authority for every actual write.
      owner.writeConsent ??= {}
      const previous = owner.writeConsent[input.permission]
      if (previous && input.revision <= previous.revision) return { status: 'duplicate' }
      const current = { enabled: input.enabled, revision: input.revision }
      owner.writeConsent[input.permission] = current
      if (!input.enabled) consentRelay.cancel(input.meetingId, input.permission)
      let queued = false
      if (input.enabled && !previous?.enabled) queued = consentRelay.fire({ meetingId: input.meetingId,
        eventId: `${owner.leaseEpoch}:${input.permission}:${input.revision}`, permission: input.permission,
        threadId: metadata.relayThreadId, ttlMs: metadata.expiresAt - now(),
        valid: () => !closed && controlCaps.get(input.meetingId) === owner &&
          owner.writeConsent[input.permission] === current && current.enabled &&
          registry.inspectRoute({ meetingId: input.meetingId, workspaceId: metadata.workspaceId }).allowed })
      return { status: 'accepted', continuation: queued ? 'queued' : 'not-sent' }
    }
    const names = new Map([
      ['/v1/meeting/control/pause', 'pause'], ['/v1/meeting/control/resume-grant', 'resumeGrant'],
      ['/v1/meeting/control/revoke', 'revoke'],
    ])
    if (names.has(path)) {
      const input = exact(body, ['meetingId', 'hostControlCapability'])
      if (!input || !inspectControl(input.meetingId, input.hostControlCapability)) return { status: 'denied', reason: 'control-denied' }
      const result = registry[names.get(path)]({ meetingId: input.meetingId })
      if (!path.endsWith('/resume-grant')) consentRelay.cancel(input.meetingId)
      reconcile(input.meetingId)
      if (path.endsWith('/revoke')) controlCaps.delete(input.meetingId)
      return result
    }
    if (path === '/v1/meeting/control/activate-standby') {
      const legacy = legacyProofVerifier !== null
      const input = exact(body, legacy
        ? ['meetingId', 'standbyId', 'hostControlCapability', 'proof']
        : ['meetingId', 'standbyId', 'standbyActivationTicket', 'profileProof'])
      const standby = input && standbyBindings.get(input.standbyId)
      const state = legacy && input ? inspectControl(input.meetingId, input.hostControlCapability) : null
      const metadata = input && meetings.get(input.meetingId)
      const profileProof = !legacy && input && exact(input.profileProof, ['profileId', 'challengeId', 'signature'])
      if (!input || !standby || standby.meetingId !== input.meetingId || !metadata ||
          (legacy && !state) || (!legacy && !profileProof)) return { status: 'denied', reason: 'control-denied' }
      let verified = false
      try {
        if (legacy) verified = await legacyProofVerifier({ purpose: 'activate-standby', proof: input.proof,
          meetingId: input.meetingId, workspaceId: state.workspaceId, actorId }) === true
        else verified = (await profileProofs.verifyProfileProof({ purpose: 'activate-standby',
          profileProof: input.profileProof, stableWorkspaceId: metadata.workspaceId,
          pageInstanceId: standby.pageInstanceId, generationId: standby.generationId,
          context: { meetingId: input.meetingId, standbyId: input.standbyId } })).ok
      } catch {}
      if (closed || signal?.aborted) return { status: 'denied', reason: 'broker-closing' }
      if (legacy && (controlCaps.get(input.meetingId) !== state || inspectControl(input.meetingId, input.hostControlCapability) !== state)) {
        return { status: 'denied', reason: 'control-changed' }
      }
      if (!verified) return { status: 'denied', reason: 'proof-rejected' }
      if (standbyBindings.get(input.standbyId) !== standby) return { status: 'denied', reason: 'standby-binding-changed' }
      const result = registry.activateStandby({ meetingId: input.meetingId, standbyId: input.standbyId,
        ...(legacy ? {} : { standbyActivationTicket: input.standbyActivationTicket, profileId: profileProof.profileId }) })
      if (result.status === 'active' || result.status === 'attached') cleanupSnapshots(input.meetingId)
      if (result.status === 'active' || result.status === 'attached') standbyBindings.delete(input.standbyId)
      return meetingResponse(result, standby.pageInstanceId, standby.generationId)
    }
    return { status: 'denied', reason: 'unknown-route' }
  }

  const commandsFor = meetingId => {
    const commands = []
    for (const state of activeDispatches.values()) {
      if (state.meetingId !== meetingId) continue
      const status = routers.get(meetingId)?.status({ requestId: state.requestId })
      if (status?.state === 'cancelling' || status?.state === 'timed-out-pending' || status?.state === 'authorization-revoked') {
        commands.push({ type: 'cancel', dispatchId: state.dispatchId, reason: status.state })
      }
    }
    return commands
  }

  function finishPending(requestId, result) {
    const state = pending.get(requestId)
    if (!state) return
    pending.delete(requestId)
    clearTimeout(state.timer)
    state.resolve(result)
  }

  async function channelRequest(admitted, credential) {
    const { envelope } = admitted
    const router = routers.get(envelope.meetingId)
    if (!router) return { type: 'denied', reason: 'unknown-meeting' }
    if (envelope.type === 'poll') {
      const commands = commandsFor(envelope.meetingId)
      if (commands.length) return { type: 'idle', retryAfterMs: 250, commands }
      if (activeDispatches.size >= 128) return { type: 'denied', reason: 'dispatch-capacity' }
      const claimed = router.claimNext({ ownerToken: credential })
      if (claimed.status !== 'dispatch') return { type: 'idle', retryAfterMs: 250 }
      activeDispatches.set(claimed.dispatchId, { meetingId: envelope.meetingId, requestId: claimed.requestId,
        dispatchId: claimed.dispatchId, toolName: claimed.toolName, grantEpoch: claimed.grantEpoch,
        leaseEpoch: claimed.leaseEpoch, deadline: claimed.deadline, signal: pending.get(claimed.requestId)?.signal })
      const { dispatchId, requestId, toolName, input, deadline, grantEpoch, leaseEpoch } = claimed
      return { type: 'dispatch', dispatch: { dispatchId, requestId, toolName, input, deadline, grantEpoch, leaseEpoch } }
    }
    if (envelope.type === 'heartbeat') {
      const heartbeat = registry.heartbeat({ meetingId: envelope.meetingId, ownerToken: credential })
      return heartbeat.status === 'active' || heartbeat.status === 'attached'
        ? { type: 'heartbeat-ack', status: heartbeat.status, permission: heartbeat.permission,
          leaseEpoch: heartbeat.leaseEpoch, nextHeartbeatInMs: heartbeat.nextHeartbeatInMs,
          commands: commandsFor(envelope.meetingId) }
        : { type: 'denied', reason: heartbeat.reason }
    }
    const dispatch = activeDispatches.get(envelope.dispatchId)
    if (!dispatch || dispatch.meetingId !== envelope.meetingId) return { type: 'denied', reason: 'unknown-dispatch' }
    if (envelope.type === 'result') {
      let outcome = envelope.outcome
      if (dispatch.toolName === 'board_overview' && outcome.kind === 'success') {
        purgeExpiredSnapshots()
        const snapshotId = outcome.structuredContent?.snapshotId
        const existing = identifier(snapshotId) ? snapshots.get(snapshotId) : null
        const snapshotExpiresAt = outcome.structuredContent?.value?.expiresAtMs
        if (!identifier(snapshotId) || !Number.isSafeInteger(snapshotExpiresAt) || snapshotExpiresAt <= now() ||
            (existing && (existing.meetingId !== dispatch.meetingId || existing.grantEpoch !== dispatch.grantEpoch || existing.leaseEpoch !== dispatch.leaseEpoch)) ||
            (!existing && snapshots.size >= MAX_SNAPSHOTS)) {
          outcome = { kind: 'error', text: 'snapshot-collision' }
        }
      }
      const settled = router.settle({ ownerToken: credential, dispatchId: envelope.dispatchId, outcome,
        wireBytes: admitted.wireBytes, structuredBytes: admitted.structuredBytes })
      if (settled.status === 'deliver' || settled.status === 'discarded') activeDispatches.delete(envelope.dispatchId)
      if (settled.status === 'deliver') {
        if (dispatch.toolName === 'board_overview' && settled.outcome.kind === 'success') {
          const snapshotId = settled.outcome.structuredContent?.snapshotId
          const snapshotExpiresAt = settled.outcome.structuredContent.value.expiresAtMs
          snapshots.set(snapshotId, { meetingId: dispatch.meetingId, workspaceId: meetings.get(dispatch.meetingId).workspaceId,
            grantEpoch: dispatch.grantEpoch, leaseEpoch: dispatch.leaseEpoch,
            expiresAt: Math.min(snapshotExpiresAt, now() + SNAPSHOT_TTL_MS, meetings.get(dispatch.meetingId).expiresAt) })
        }
        if (dispatch.toolName === 'board_release_snapshot') snapshots.delete(pending.get(dispatch.requestId)?.input.snapshotId)
        const result = outcomeResult(settled.outcome)
        resultGuards.set(result, () => {
          const route = registry.inspectRoute({ meetingId: dispatch.meetingId, workspaceId: meetings.get(dispatch.meetingId).workspaceId })
          return !closed && route.allowed && route.grantEpoch === dispatch.grantEpoch && route.leaseEpoch === dispatch.leaseEpoch &&
            now() < dispatch.deadline && !dispatch.signal?.aborted
        })
        finishPending(dispatch.requestId, result)
      } else finishPending(dispatch.requestId, errorResult(settled.reason))
      return { type: 'result-ack', dispatchId: envelope.dispatchId, status: settled.status, ...(settled.reason ? { reason: settled.reason } : {}) }
    }
    const ack = router.ackCancelled({ ownerToken: credential, dispatchId: envelope.dispatchId })
    if (ack.status === 'discarded') {
      activeDispatches.delete(envelope.dispatchId)
      finishPending(dispatch.requestId, errorResult(ack.reason))
    }
    return { type: 'cancel-acknowledged', dispatchId: envelope.dispatchId, status: ack.status, reason: ack.reason }
  }

  async function handleHttp({ path, headers, rawBody, body, remoteAddress, signal }) {
    if (path !== '/v1/meeting/channel') return { statusCode: 200, body: await control(path, body, signal) }
    const authorization = headers.authorization
    const credential = typeof authorization === 'string' && authorization.startsWith('Meeting ') ? authorization.slice(8) : ''
    const admitted = channel.admit({ remoteAddress, host: headers.host, origin: headers.origin,
      contentType: headers['content-type'], credential, body: rawBody })
    if (!admitted.allowed) {
      if (admitted.reason === 'paused' && body?.type === 'heartbeat') {
        const heartbeat = registry.heartbeat({ meetingId: body.meetingId, ownerToken: credential })
        if (heartbeat.status === 'attached') return { statusCode: 200, body: {
          type: 'heartbeat-ack', status: 'attached', permission: 'paused', leaseEpoch: heartbeat.leaseEpoch,
          nextHeartbeatInMs: heartbeat.nextHeartbeatInMs, commands: commandsFor(body.meetingId),
        } }
      }
      if ((admitted.reason === 'paused' || admitted.reason === 'revoked' || admitted.reason === 'expired') &&
          (body?.type === 'poll' || body?.type === 'heartbeat')) {
        const commands = commandsFor(body.meetingId)
        if (commands.length && commands.every(command => routers.get(body.meetingId)?.inspectCleanup({ ownerToken: credential, dispatchId: command.dispatchId }).allowed)) {
          return { statusCode: 200, body: body.type === 'heartbeat'
            ? { type: 'heartbeat-ack', status: 'cleanup-only', nextHeartbeatInMs: 250, commands }
            : { type: 'idle', retryAfterMs: 250, commands } }
        }
      }
      return { statusCode: 403, body: { status: 'denied', reason: admitted.reason } }
    }
    return { statusCode: 200, body: await channelRequest(admitted, credential) }
  }

  async function handleToolCall(name, args, signal, executorMetadata) {
    let input
    try { input = parseMeetingReadToolInput(name, args) } catch { return errorResult('invalid-request') }
    if (name === 'meeting_open') {
      if (!ready) return errorResult('broker-not-ready')
      for (const [meetingId, metadata] of meetings) {
        if (metadata.workspaceId !== input.workspaceId) continue
        const state = registry.status({ meetingId })
        if (!['expired', 'revoked', 'denied'].includes(state.status)) {
          if (metadata.relayThreadId && relayThreadFromMetadata(executorMetadata) !== metadata.relayThreadId) return errorResult('thread-binding-mismatch')
          return successResult({ status: 'existing', meetingId, workspaceId: input.workspaceId,
            connectionStatus: state.status, grantExpiresAt: metadata.expiresAt,
            openUrl: `${ORIGIN}/?meetingId=${encodeURIComponent(meetingId)}&brokerPort=${ready.port}` })
        }
      }
      while (locators.size >= MAX_LOCATORS) locators.delete(locators.keys().next().value)
      const locatorId = token(16)
      locators.set(locatorId, { workspaceId: input.workspaceId, createdAt: now(), expiresAt: now() + locatorTtlMs,
        relayThreadId: relayThreadFromMetadata(executorMetadata) })
      return successResult({ status: 'needs-consent', meetingId: null, workspaceId: input.workspaceId, locatorId,
        openUrl: `${ORIGIN}/?meetingLocator=${encodeURIComponent(locatorId)}&brokerPort=${ready.port}` })
    }
    if (name === 'meeting_status') {
      const metadata = meetings.get(input.meetingId)
      if (!metadata) return successResult({ status: 'unknown-meeting', meetingId: input.meetingId })
      const route = registry.inspectRoute({ meetingId: input.meetingId, workspaceId: metadata.workspaceId })
      const callerThread = relayThreadFromMetadata(executorMetadata)
      return successResult({ meetingId: input.meetingId, workspaceId: metadata.workspaceId, actorId, grantExpiresAt: metadata.expiresAt,
        notificationBinding: !metadata.relayThreadId || !callerThread ? 'unavailable' : metadata.relayThreadId === callerThread ? 'matched' : 'mismatch',
        authorizationSource: 'broker-current-browser-grant',
        status: route.allowed ? 'active' : route.reason, continuationStatus: metadata.relayThreadId ? consentRelay.status(input.meetingId) : 'unbound',
        ...(route.allowed ? { grantEpoch: route.grantEpoch, leaseEpoch: route.leaseEpoch } : {}) })
    }
    let meetingId
    if (name === 'board_overview' || name === 'board_add_status' || name === 'board_modify_status') meetingId = input.meetingId
    else {
      purgeExpiredSnapshots()
      const binding = snapshots.get(input.snapshotId)
      if (!binding || now() >= binding.expiresAt) return errorResult('snapshot-unbound')
      const route = registry.inspectRoute({ meetingId: binding.meetingId, workspaceId: binding.workspaceId })
      if (!route.allowed || route.grantEpoch !== binding.grantEpoch || route.leaseEpoch !== binding.leaseEpoch) {
        snapshots.delete(input.snapshotId)
        return errorResult(route.reason ?? 'snapshot-stale')
      }
      meetingId = binding.meetingId
      if ((name === 'board_add' || name === 'board_modify') && input.meetingId !== meetingId) return errorResult('wrong-meeting')
    }
    const metadata = meetings.get(meetingId)
    const router = routers.get(meetingId)
    if (!metadata || !router) return errorResult('unknown-meeting')
    // A notification is only a hint. Bound meetings cannot be read or written by another chat.
    if (metadata.relayThreadId && relayThreadFromMetadata(executorMetadata) !== metadata.relayThreadId) return errorResult('thread-binding-mismatch')
    if (signal?.aborted) return errorResult('cancelled')
    if (pending.size >= MAX_PENDING_CALLS) return errorResult('broker-capacity')
    const requestId = token(16)
    const queued = router.enqueue({ requestId, toolName: name, input })
    if (queued.status !== 'queued') return errorResult(queued.reason)
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        router.cancel({ requestId })
        finishPending(requestId, errorResult('tool-timeout'))
      }, 65_000)
      timer.unref?.()
      pending.set(requestId, { resolve, timer, input, meetingId, signal })
      signal?.addEventListener('abort', () => {
        router.cancel({ requestId })
        finishPending(requestId, errorResult('cancelled'))
      }, { once: true })
    })
  }

  async function start() {
    if (closed || ready) throw new Error('runtime-state-invalid')
    listener = createLoopbackJsonServer({
      origin: ORIGIN, maxBodyBytes: 8 * 1024 * 1024, maxConnections: 16, preauthMaxRequestsPerWindow: 1_000,
      bodyLimit: path => path === '/v1/meeting/channel' ? 8 * 1024 * 1024 : 64 * 1024,
      handle: handleHttp,
    })
    ready = await listener.start()
    channel = createBrowserChannelBoundary({ port: ready.port, origin: ORIGIN, now,
      authenticate: ({ meetingId, workspaceId, credential }) => registry.inspectOwner({ meetingId, workspaceId, ownerToken: credential }),
      authenticateCleanup: ({ meetingId, dispatchId, credential }) => routers.get(meetingId)?.inspectCleanup({ ownerToken: credential, dispatchId }) ?? { allowed: false, reason: 'unknown-meeting' },
      limits: { maxBodyBytes: 8 * 1024 * 1024, maxStructuredBytes: 256 * 1024, maxImageBytes: 4 * 1024 * 1024,
        rateWindowMs: 60_000, maxRequestsPerWindow: 1_000, maxPreauthRequestsPerWindow: 1_000, maxRateBuckets: 128 },
    })
    sweepTimer = setInterval(() => {
      for (const [requestId, state] of pending) {
        const router = routers.get(state.meetingId)
        router?.sweep()
        const status = router?.status({ requestId })
        if (status?.state === 'queue-timeout' || status?.state === 'timed-out-pending') {
          finishPending(requestId, errorResult(status.state))
        }
      }
    }, 250)
    sweepTimer.unref?.()
    return ready
  }

  async function close() {
    if (closed) return
    closed = true
    consentRelay.close()
    if (sweepTimer) clearInterval(sweepTimer)
    for (const [requestId, state] of pending) {
      routers.get(state.meetingId)?.cancel({ requestId })
      finishPending(requestId, errorResult('broker-closing'))
    }
    for (const state of outboundGuards.values()) {
      clearTimeout(state.timer)
      state.signal?.removeEventListener('abort', state.onAbort)
    }
    outboundGuards.clear()
    await listener?.close()
  }

  const registerOutboundGuard = (requestId, guard, signal) => {
    if (closed || signal?.aborted || outboundGuards.size >= MAX_OUTBOUND_GUARDS) return false
    const onAbort = () => {
      const state = outboundGuards.get(requestId)
      if (state?.guard === guard) {
        clearTimeout(state.timer)
        outboundGuards.delete(requestId)
      }
    }
    const timer = setTimeout(onAbort, outboundGuardTtlMs)
    timer.unref?.()
    signal?.addEventListener('abort', onAbort, { once: true })
    outboundGuards.set(requestId, { guard, signal, onAbort, timer })
    return true
  }

  const takeOutboundGuard = requestId => {
    const state = outboundGuards.get(requestId)
    if (!state) return null
    outboundGuards.delete(requestId)
    clearTimeout(state.timer)
    state.signal?.removeEventListener('abort', state.onAbort)
    return state.guard
  }

  function createSdkServer() {
    const server = new Server({ name: 'discussion-whiteboard-meeting', version: '0.1.0' }, { capabilities: { tools: {} } })
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: MEETING_TOOL_DEFINITIONS }))
    server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      const result = await handleToolCall(request.params.name, request.params.arguments ?? {}, extra.signal, request.params._meta)
      const guard = resultGuards.get(result)
      if (guard && !registerOutboundGuard(extra.requestId, guard, extra.signal)) return errorResult('authorization-changed-before-send')
      return result
    })
    return server
  }

  function wrapTransport(transport) {
    return {
      start: () => transport.start(), close: () => transport.close(),
      set onclose(value) { transport.onclose = value }, get onclose() { return transport.onclose },
      set onerror(value) { transport.onerror = value }, get onerror() { return transport.onerror },
      set onmessage(value) { transport.onmessage = value }, get onmessage() { return transport.onmessage },
      async send(message, options) {
        const resultGuard = message?.result && typeof message.result === 'object' ? resultGuards.get(message.result) : null
        const registeredGuard = Object.hasOwn(message, 'id') ? takeOutboundGuard(message.id) : null
        const guard = registeredGuard ?? resultGuard
        if (typeof beforeProtocolSend === 'function') await beforeProtocolSend(message)
        if ((resultGuard && !guard) || (guard && !guard())) {
          message = { ...message, result: errorResult('authorization-changed-before-send') }
        }
        return transport.send(message, options)
      },
      get sessionId() { return transport.sessionId },
    }
  }

  return Object.freeze({ start, close, handleToolCall, handleHttp, createSdkServer, wrapTransport,
    get address() { return ready }, get proofAvailable() { return proofAvailable } })
}

export async function runMeetingMcpServer() {
  const runtime = createMeetingMcpRuntime({ consentSender: createCodexConsentSender() })
  await runtime.start()
  const server = runtime.createSdkServer()
  const rawTransport = new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: STDIO_MAX_BUFFER_BYTES })
  const transport = runtime.wrapTransport(rawTransport)
  let closing = false
  const close = async () => {
    if (closing) return
    closing = true
    await runtime.close()
    await transport.close()
    await server.close()
  }
  process.stdin.once('end', close)
  process.once('SIGTERM', close)
  process.once('SIGINT', close)
  transport.onerror = () => {
    close().finally(() => {
      process.exitCode = 1
      process.stdin.destroy()
    }).catch(() => {})
  }
  await server.connect(transport)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runMeetingMcpServer().catch(error => {
    process.stderr.write(`meeting broker failed: ${error?.message ?? 'unknown'}\n`)
    process.exitCode = 1
  })
}
