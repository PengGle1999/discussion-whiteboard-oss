import { afterEach, expect, it, vi } from 'vitest'
import { encodeWorkspaceSnapshot, type WorkspaceDraft } from '../board/workspaceCodec'
import { AutosaveController } from '../board/autosaveController'
import { observeWorkspaceEncoding } from './workspaceEncodingObserver'

function draft(sequence = 1): WorkspaceDraft {
  return {
    boardState: { elements: [], attachments: [], sourceCards: [], selections: [], checkpoints: [] },
    elements: [], files: {}, reason: 'autosave', parentSnapshotId: null, sequence,
    snapshotId: `observer-${sequence}`, now: new Date('2026-08-28T00:00:00Z'),
    appState: {
      viewBackgroundColor: '#ffffff', gridSize: null, gridStep: 5, gridModeEnabled: false,
      zenModeEnabled: false, viewModeEnabled: false, scrollX: sequence, scrollY: 0,
      zoom: { value: 1 }, theme: 'light',
    },
  }
}
const releaseGates: (() => void)[] = []
const controllers: AutosaveController[] = []
let observer: ReturnType<typeof observeWorkspaceEncoding> | undefined

function holdFirstDigest() {
  const real = crypto.subtle.digest.bind(crypto.subtle)
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  releaseGates.push(release)
  let count = 0
  vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (algorithm, data) => {
    if (++count === 1) await gate
    return real(algorithm, data)
  })
  return release
}

afterEach(async () => {
  try {
    controllers.splice(0).forEach((controller) => controller.dispose())
    releaseGates.splice(0).forEach((release) => release())
    await observer?.drain()
  } finally {
    observer = undefined
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
})

it('does not let another digest release a pending snapshot barrier', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  observer = observeWorkspaceEncoding()
  const release = holdFirstDigest()
  const encoded = encodeWorkspaceSnapshot(draft())
  let drained = false
  const waiting = observer.drain().then(() => { drained = true })
  await crypto.subtle.digest('SHA-256', new Uint8Array())
  await vi.advanceTimersByTimeAsync(0)
  expect(drained).toBe(false)
  release()
  await waiting
  await expect(encoded).resolves.toMatchObject({ body: { sequence: 1 } })
})

it('acknowledges a selected snapshot without awaiting a deliberately gated older one', async () => {
  observer = observeWorkspaceEncoding()
  const release = holdFirstDigest()
  const first = encodeWorkspaceSnapshot(draft(1))
  let firstDone = false
  void first.then(() => { firstDone = true })
  const second = encodeWorkspaceSnapshot(draft(2))
  await observer.waitFor('observer-2')
  expect(firstDone).toBe(false)
  await expect(second).resolves.toMatchObject({ body: { sequence: 2 } })
  release()
  await observer.drain()
  expect(firstDone).toBe(true)
})

it('waits through the real controller no-write decision before negative assertions', async () => {
  const initial = await encodeWorkspaceSnapshot(draft())
  observer = observeWorkspaceEncoding()
  const release = holdFirstDigest()
  const commit = vi.fn(async () => undefined)
  const controller = new AutosaveController({
    initialBody: initial.body,
    repository: { readLatest: async () => null, readPreviousKnownGood: async () => null, commit },
  })
  controllers.push(controller)
  controller.markMaterialChange({ ...draft(2), appState: draft(1).appState })
  expect(controller.getState().status).toBe('saving')
  release()
  await observer.waitFor('observer-2')
  expect(controller.getState().status).toBe('saved')
  expect(commit).not.toHaveBeenCalled()
})

it('waits for rejection handling rather than hanging or hiding the observable error state', async () => {
  observer = observeWorkspaceEncoding()
  vi.spyOn(crypto.subtle, 'digest').mockRejectedValue(new Error('test-digest-failure'))
  const controller = new AutosaveController({
    repository: { readLatest: async () => null, readPreviousKnownGood: async () => null, commit: async () => undefined },
  })
  controllers.push(controller)
  controller.markMaterialChange(draft())
  await observer.drain()
  expect(controller.getState().errorCode).toBe('unsupported-workspace-state')
})

it('drains new encoding started by the completion consumer', async () => {
  observer = observeWorkspaceEncoding()
  let downstreamFinished = false
  void encodeWorkspaceSnapshot(draft(1)).then(async () => {
    await encodeWorkspaceSnapshot(draft(2))
    downstreamFinished = true
  })
  await observer.drain()
  expect(downstreamFinished).toBe(true)
})

it('fails closed for a snapshot that was never observed', async () => {
  observer = observeWorkspaceEncoding()
  await expect(observer.waitFor('missing')).rejects.toThrow('unobserved-workspace-encoding')
})
