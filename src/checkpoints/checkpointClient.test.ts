import { describe, expect, it, vi } from 'vitest'
import { createCheckpointClient, MemorySessionStateStore } from './checkpointClient'

const projectId = '11111111-1111-4111-8111-111111111111'
const challengeId = '22222222-2222-4222-8222-222222222222'
const clientId = '33333333-3333-4333-8333-333333333333'
const requestId = '44444444-4444-4444-8444-444444444444'
const checkpointId = '55555555-5555-4555-8555-555555555555'
const stamp = '2026-08-30T00:00:00.000Z'
const row = { checkpointId, sequence: 1, kind: 'manual' as const, locked: true,
  writtenAt: stamp, eventAt: null, summaryAt: null, firstAttemptAt: null,
  recoveredAfterOffline: false, parentIds: [], referenceBytes: 3 }
const usage = { measuredAt: stamp, logicalBytes: 3 }

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

describe('browser checkpoint client', () => {
  it('pairs into session state and sends only exact IDs and payloads', async () => {
    const responses = [
      json({ challengeId, expiresAt: stamp }),
      json({ token: 'session-token', projectId, idleExpiresAt: stamp, absoluteExpiresAt: stamp }),
      json({ clientId }),
      json({ status: 'ready' }),
      json({ status: 'stored', attachmentId: 'a1' }),
      json({ status: 'stored', attachmentId: 'unknown' }),
      json({ checkpointId, sequence: 1 }),
      json({ rows: [{ checkpointId, sequence: 1, kind: 'manual', locked: true,
        writtenAt: stamp, eventAt: null, summaryAt: null,
        firstAttemptAt: null, recoveredAfterOffline: false,
        parentIds: [], referenceBytes: 3 }] }),
    ]
    const calls: { input: RequestInfo | URL; init?: RequestInit }[] = []
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ input, init })
      return responses.shift()!
    })
    const sessions = new MemorySessionStateStore()
    const client = createCheckpointClient({ fetcher, sessions, randomUUID: () => requestId })
    expect(await client.createChallenge()).toEqual({ challengeId, expiresAt: stamp })
    await client.pair({ challengeId, pairingCode: '123456', clientId })
    expect(sessions.read()).toEqual({ token: 'session-token', projectId })
    await client.claimControl(false)
    await client.beginDraft(requestId, { format: 1 } as never)
    await client.uploadAttachment(requestId, { attachmentId: 'a1', size: 3,
      mimeType: 'application/octet-stream', sha256: 'a'.repeat(64) }, new Blob(['raw'], { type: 'application/octet-stream' }))
    const emptyRef = { attachmentId: 'unknown', size: 3, mimeType: '', sha256: 'b'.repeat(64) }
    await client.uploadAttachment(requestId, emptyRef, new Blob(['raw'], { type: '' }))
    expect((calls.at(-1)!.init!.headers as Record<string, string>)['Content-Type'])
      .toBe('application/octet-stream')
    expect(await client.commitDraft(requestId)).toEqual({ checkpointId, sequence: 1 })
    expect((await client.list())[0].checkpointId).toBe(checkpointId)
    expect(calls.every(call => String(call.input).startsWith('http://127.0.0.1:38474/v1/'))).toBe(true)
    expect(JSON.stringify(calls)).not.toMatch(/[A-Z]:\\|\.\.\//)
    expect((calls[2].init?.headers as Record<string, string>).Authorization).toBe('Bearer session-token')
  })

  it('returns binary with the validated MIME type', async () => {
    const sessions = new MemorySessionStateStore({ token: 'token', projectId })
    const fetcher = vi.fn(async () => new Response('raw', {
      status: 200, headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': '3' },
    }))
    const client = createCheckpointClient({ fetcher, sessions })
    const blob = await client.readAttachment(checkpointId, {
      attachmentId: 'a1', size: 3, mimeType: 'application/octet-stream', sha256: 'a'.repeat(64),
    })
    expect(blob.size).toBe(3)
    expect(blob.type).toBe('application/octet-stream')
  })

  it('reads an exact authenticated checkpoint overview', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      json({ rows: [row], usage }))
    const client = createCheckpointClient({
      fetcher,
      sessions: new MemorySessionStateStore({ token: 'token', projectId }),
    })

    expect(await client.overview()).toEqual({ rows: [row], usage })
    expect(fetcher).toHaveBeenCalledOnce()
    expect(String(fetcher.mock.calls[0][0])).toBe('http://127.0.0.1:38474/v1/checkpoints/overview')
    expect((fetcher.mock.calls[0][1]?.headers as Record<string, string>).Authorization)
      .toBe('Bearer token')
  })

  it('registers only a label and reads the exact global project overview', async () => {
    const global = { revision: 1, projects: [{ projectId, displayLabel: '<Alpha>',
      physicalBytes: 6, checkpointCount: 1, milestoneCount: 1, measuredAt: stamp,
      fresh: true, errorCode: null }], totals: { knownPhysicalBytes: 6,
      knownCheckpointCount: 1, knownMilestoneCount: 1, incompleteProjectIds: [],
      complete: true, globalMilestoneNotice: false } }
    const responses = [json({ revision: 1, projectId, displayLabel: '<Alpha>' }), json(global)]
    const calls: { input: RequestInfo | URL; init?: RequestInit }[] = []
    const client = createCheckpointClient({
      sessions: new MemorySessionStateStore({ token: 'token', projectId }),
      randomUUID: () => requestId,
      fetcher: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ input, init }); return responses.shift()!
      }),
    })
    await expect(client.registerCurrentProject(0, '<Alpha>')).resolves.toEqual({
      revision: 1, projectId, displayLabel: '<Alpha>',
    })
    await expect(client.registeredOverview()).resolves.toEqual(global)
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      expectedRevision: 0, displayLabel: '<Alpha>',
    })
    expect(calls[1].init?.cache).toBe('no-store')
    expect(JSON.stringify(calls)).not.toMatch(/rootLocator|[A-Z]:\\/)
  })

  it('shares only the same-session in-flight registered overview and clears it after settlement', async () => {
    const global = { revision: 1, projects: [], totals: { knownPhysicalBytes: 0,
      knownCheckpointCount: 0, knownMilestoneCount: 0, incompleteProjectIds: [],
      complete: true, globalMilestoneNotice: false } }
    const first = deferred<Response>()
    const fetcher = vi.fn()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(async () => json(global))
    const client = createCheckpointClient({ fetcher,
      sessions: new MemorySessionStateStore({ token: 'token', projectId }) })

    const one = client.registeredOverview()
    const two = client.registeredOverview()
    expect(fetcher).toHaveBeenCalledOnce()
    first.resolve(json(global))
    await expect(Promise.all([one, two])).resolves.toEqual([global, global])
    await expect(client.registeredOverview()).resolves.toEqual(global)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('retries a failed registered overview and isolates a replacement session from the old flight', async () => {
    const global = { revision: 1, projects: [], totals: { knownPhysicalBytes: 0,
      knownCheckpointCount: 0, knownMilestoneCount: 0, incompleteProjectIds: [],
      complete: true, globalMilestoneNotice: false } }
    const failed = deferred<Response>()
    const oldSession = deferred<Response>()
    const newSession = deferred<Response>()
    const sessions = new MemorySessionStateStore({ token: 'token-a', projectId })
    const fetcher = vi.fn()
      .mockImplementationOnce(() => failed.promise)
      .mockImplementationOnce(() => oldSession.promise)
      .mockImplementationOnce(() => newSession.promise)
    const client = createCheckpointClient({ fetcher, sessions })

    const failure = client.registeredOverview()
    failed.reject(new Error('network'))
    await expect(failure).rejects.toThrow('sidecar-offline')
    const oldRequest = client.registeredOverview()
    sessions.write({ token: 'token-b', projectId })
    const newRequest = client.registeredOverview()
    expect(fetcher).toHaveBeenCalledTimes(3)
    oldSession.resolve(json(global))
    await expect(oldRequest).resolves.toEqual(global)
    const sharedNewRequest = client.registeredOverview()
    expect(fetcher).toHaveBeenCalledTimes(3)
    newSession.resolve(json(global))
    await expect(Promise.all([newRequest, sharedNewRequest])).resolves.toEqual([global, global])
    expect((fetcher.mock.calls[1][1]?.headers as Record<string, string>).Authorization).toBe('Bearer token-a')
    expect((fetcher.mock.calls[2][1]?.headers as Record<string, string>).Authorization).toBe('Bearer token-b')
  })

  it('does not reuse a registered overview flight across registry, commit, or purge mutations', async () => {
    const global = { revision: 1, projects: [], totals: { knownPhysicalBytes: 0,
      knownCheckpointCount: 0, knownMilestoneCount: 0, incompleteProjectIds: [],
      complete: true, globalMilestoneNotice: false } }
    const reads = [deferred<Response>(), deferred<Response>(), deferred<Response>(),
      deferred<Response>(), deferred<Response>()]
    let readIndex = 0
    const purge = { projectId, removedNodeCount: 0, removedBlobCount: 0,
      reclaimedLogicalBytes: 0, reclaimedAllocatedLowerBytes: 0,
      reclaimedAllocatedUpperBytes: 0, completedAt: stamp }
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/projects/overview')) return reads[readIndex++].promise
      if (url.endsWith('/commit')) return json({ checkpointId, sequence: 17 })
      if (url.endsWith('/projects/register')) return json({ revision: 2, projectId, displayLabel: 'Alpha' })
      return json({ ...purge, mode: url.endsWith('/automatic') ? 'automatic' : 'milestone' })
    })
    const client = createCheckpointClient({ fetcher, randomUUID: () => requestId,
      sessions: new MemorySessionStateStore({ token: 'token', projectId }) })

    const before = client.registeredOverview()
    await client.commitDraft(requestId)
    const afterCommit = client.registeredOverview()
    await client.registerCurrentProject(1, 'Alpha')
    const afterRegister = client.registeredOverview()
    await client.purgeAutomatic(projectId)
    const afterAutomatic = client.registeredOverview()
    await client.purgeMilestones(projectId, challengeId, '永久清除 1 個里程碑')
    const afterMilestone = client.registeredOverview()
    expect(readIndex).toBe(5)
    for (const read of reads) read.resolve(json(global))
    await expect(Promise.all([before, afterCommit, afterRegister, afterAutomatic, afterMilestone]))
      .resolves.toEqual([global, global, global, global, global])
  })

  it('invalidates an overview flight after a failed mutation', async () => {
    const global = { revision: 1, projects: [], totals: { knownPhysicalBytes: 0,
      knownCheckpointCount: 0, knownMilestoneCount: 0, incompleteProjectIds: [],
      complete: true, globalMilestoneNotice: false } }
    const reads = [deferred<Response>(), deferred<Response>(), deferred<Response>()]
    const mutation = deferred<Response>()
    let readIndex = 0
    const fetcher = vi.fn((input: RequestInfo | URL) => String(input).endsWith('/projects/overview')
      ? reads[readIndex++].promise : mutation.promise)
    const client = createCheckpointClient({ fetcher, randomUUID: () => requestId,
      sessions: new MemorySessionStateStore({ token: 'token', projectId }) })

    const before = client.registeredOverview()
    const failedMutation = client.purgeAutomatic(projectId)
    const during = client.registeredOverview()
    mutation.reject(new Error('network'))
    await expect(failedMutation).rejects.toThrow('sidecar-offline')
    const after = client.registeredOverview()
    expect(readIndex).toBe(3)
    for (const read of reads) read.resolve(json(global))
    await expect(Promise.all([before, during, after])).resolves.toEqual([global, global, global])
  })

  it('rejects an unauthenticated registered overview asynchronously', async () => {
    const client = createCheckpointClient({ sessions: new MemorySessionStateStore() })
    const result = client.registeredOverview()
    await expect(result).rejects.toThrow('pairing-required')
  })

  it('reads a cleanup preview for an exact registered project id', async () => {
    const preview = { projectId, displayLabel: 'Alpha', suggestionDue: true,
      generatedAt: stamp, snapshotId: null, expiresAt: null,
      policyVersion: 'phase-b1-retention-v1' as const, confirmationPhrase: null,
      complete: true, incompleteReason: null,
      triggers: { projectUsage70: false, projectUsage90: false,
        projectMilestones100: false, globalMilestones500: false },
      automaticCandidates: [], milestoneCandidates: [],
      impact: { logicalReferenceBytes: 0, reclaimableLowerBytes: 0, reclaimableUpperBytes: 0 },
      automaticImpact: { logicalReferenceBytes: 0, reclaimableLowerBytes: 0,
        reclaimableUpperBytes: 0, complete: true, incompleteReason: null },
      milestoneImpact: { logicalReferenceBytes: 0, reclaimableLowerBytes: 0,
        reclaimableUpperBytes: 0, complete: true, incompleteReason: null } }
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => json(preview))
    const client = createCheckpointClient({ fetcher,
      sessions: new MemorySessionStateStore({ token: 'token', projectId }) })
    await expect(client.cleanupPreview(projectId)).resolves.toEqual(preview)
    expect(String(fetcher.mock.calls[0][0])).toBe(
      `http://127.0.0.1:38474/v1/projects/${projectId}/cleanup-preview`)
    await expect(client.cleanupPreview('../private')).rejects.toThrow('invalid-request')
    expect(fetcher).toHaveBeenCalledOnce()
  })

  it('sends no candidate ids or paths when invoking either purge authority', async () => {
    const result = { projectId, mode: 'automatic', removedNodeCount: 2, removedBlobCount: 1,
      reclaimedLogicalBytes: 12, reclaimedAllocatedLowerBytes: 512,
      reclaimedAllocatedUpperBytes: 1023, completedAt: stamp }
    const calls: { input: RequestInfo | URL; init?: RequestInit }[] = []
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ input, init }); return json({ ...result,
        mode: calls.length === 1 ? 'automatic' : 'milestone' })
    })
    const client = createCheckpointClient({ fetcher, randomUUID: () => requestId,
      sessions: new MemorySessionStateStore({ token: 'token', projectId }) })
    await client.purgeAutomatic(projectId)
    await client.purgeMilestones(projectId, challengeId, '永久清除 1 個里程碑')
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({})
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({ snapshotId: challengeId,
      confirmation: '永久清除 1 個里程碑' })
    expect(JSON.stringify(calls)).not.toMatch(/candidateIds|rootLocator|[A-Z]:\\/)
  })

  it.each([
    { rows: [row] },
    { rows: [row], usage, invalidIds: [] },
    { rows: [{ ...row, sequence: 0 }], usage },
  ])('rejects malformed checkpoint overview payload %#', async payload => {
    const client = createCheckpointClient({
      fetcher: vi.fn(async () => json(payload)),
      sessions: new MemorySessionStateStore({ token: 'token', projectId }),
    })
    await expect(client.overview()).rejects.toThrow('invalid-response')
  })

  it('rejects an oversized checkpoint overview before consuming it', async () => {
    const client = createCheckpointClient({
      fetcher: vi.fn(async () => new Response('{}', {
        headers: { 'Content-Type': 'application/json', 'Content-Length': String(64 * 1024 + 1) },
      })),
      sessions: new MemorySessionStateStore({ token: 'token', projectId }),
    })
    await expect(client.overview()).rejects.toThrow('invalid-response')
  })

  it('returns empty logical MIME after validating generic binary transport', async () => {
    const ref = { attachmentId: 'a1', size: 3, mimeType: '', sha256: 'a'.repeat(64) }
    const client = createCheckpointClient({
      sessions: new MemorySessionStateStore({ token: 'token', projectId }),
      fetcher: vi.fn(async () => new Response('raw', { status: 200, headers: {
        'Content-Type': 'application/octet-stream', 'Content-Length': '3',
      } })),
    })
    const blob = await client.readAttachment(checkpointId, ref)
    expect(blob.size).toBe(3)
    expect(blob.type).toBe('')
  })

  it.each([undefined, 'text/plain'])(
    'rejects transport MIME %s for an empty logical MIME', async (contentType) => {
      const headers: Record<string, string> = { 'Content-Length': '3' }
      if (contentType) headers['Content-Type'] = contentType
      const client = createCheckpointClient({
        sessions: new MemorySessionStateStore({ token: 'token', projectId }),
        fetcher: vi.fn(async () => new Response(new TextEncoder().encode('raw'), {
          status: 200, headers,
        })),
      })
      await expect(client.readAttachment(checkpointId, {
        attachmentId: 'a1', size: 3, mimeType: '', sha256: 'a'.repeat(64),
      })).rejects.toThrow('invalid-response')
    },
  )

  it('rejects generic binary transport for a non-empty logical MIME', async () => {
    const client = createCheckpointClient({
      sessions: new MemorySessionStateStore({ token: 'token', projectId }),
      fetcher: vi.fn(async () => new Response('raw', { status: 200, headers: {
        'Content-Type': 'application/octet-stream', 'Content-Length': '3',
      } })),
    })
    await expect(client.readAttachment(checkpointId, {
      attachmentId: 'a1', size: 3, mimeType: 'image/png', sha256: 'a'.repeat(64),
    })).rejects.toThrow('invalid-response')
  })

  it('maps safe server errors and abort timeout without exposing response details', async () => {
    const sessions = new MemorySessionStateStore({ token: 'token', projectId })
    const rejected = createCheckpointClient({
      sessions,
      fetcher: vi.fn(async () => json({ error: { code: 'session-expired', stack: 'secret' } }, 401)),
    })
    await expect(rejected.overview()).rejects.toThrow('session-expired')

    const timedOut = createCheckpointClient({
      sessions: new MemorySessionStateStore({ token: 'token', projectId }), timeoutMs: 1,
      fetcher: vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })),
    })
    await expect(timedOut.list()).rejects.toThrow('operation-timeout')
  })

  it('keeps the timeout active while a response body is still streaming', async () => {
    const sessions = new MemorySessionStateStore({ token: 'token', projectId })
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      let controller: ReadableStreamDefaultController<Uint8Array>
      const body = new ReadableStream<Uint8Array>({ start(value) { controller = value } })
      init?.signal?.addEventListener('abort', () => {
        controller.error(new DOMException('aborted', 'AbortError'))
      })
      return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } })
    })
    const client = createCheckpointClient({ fetcher, sessions, timeoutMs: 1 })

    const result = await Promise.race([
      client.overview().then(() => 'unexpected-success', error => error instanceof Error ? error.message : 'unknown'),
      new Promise<string>(resolve => setTimeout(() => resolve('still-pending'), 50)),
    ])
    expect(result).toBe('operation-timeout')
  })
})
