import { SharedGenerationRepository } from '../shared/sharedClient'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BoardState } from './boardStore'
import { encodeWorkspaceSnapshot, type WorkspaceDraft } from './workspaceCodec'
import type { WorkspaceRepository } from './workspaceRepository'
import type { StoredWorkspaceSnapshot } from './workspaceTypes'
import { AutosaveController } from './autosaveController'
import { observeWorkspaceEncoding } from '../test/workspaceEncodingObserver'

let encoding: ReturnType<typeof observeWorkspaceEncoding>
const ownedControllers: AutosaveController[] = []
const cleanupReleases: Array<() => void> = []
const repositoryCompletions: Promise<unknown>[] = []

function createController(options: ConstructorParameters<typeof AutosaveController>[0]) {
  const controller = new AutosaveController(options)
  ownedControllers.push(controller)
  return controller
}

const emptyBoard = (): BoardState => ({
  elements: [], attachments: [], sourceCards: [], selections: [], checkpoints: [],
})

it('coalesces viewport encoding and saves the latest position after motion settles',async()=>{
 const repo=repository(),controller=createController({repository:repo}),make=vi.fn(()=>draft(1,240))
 for(let i=0;i<20;i++){controller.markViewportChange(make);await vi.advanceTimersByTimeAsync(10)}
 expect(make).not.toHaveBeenCalled()
 await advance(150);expect(make).toHaveBeenCalledOnce()
 await advance(750);expect(repo.commit).toHaveBeenCalledOnce()
 expect(repo.commit.mock.calls[0][0].body.scene.appState.scrollX).toBe(240)
})

it('cancels deferred viewport work when content is explicitly saved or the controller is disposed',async()=>{
 const controller=createController({repository:repository()}),make=vi.fn(()=>draft(1))
 controller.markViewportChange(make);await controller.commitNow(draft(2));await advance(1200)
 expect(make).not.toHaveBeenCalled()
 controller.markViewportChange(make);controller.dispose();await advance(1200)
 expect(make).not.toHaveBeenCalled()
})

it('bounds continuous viewport deferral to one second and keeps content edits immediate',async()=>{
 const controller=createController({repository:repository()}),make=vi.fn(()=>draft(1))
 for(let i=0;i<10;i++){controller.markViewportChange(make);await advance(100)}
 expect(make).toHaveBeenCalledOnce()
 controller.markViewportChange(make);controller.markMaterialChange(draft(2));await flushEncoding()
 await advance(1200);expect(make).toHaveBeenCalledOnce()
})

function draft(sequence: number, scrollX = sequence, focus = `focus-${sequence}`): WorkspaceDraft {
  return {
    boardState: emptyBoard(), elements: [], files: {}, reason: 'autosave',
    parentSnapshotId: sequence === 1 ? null : `snapshot-${sequence - 1}`,
    sequence, now: new Date(`2026-08-13T00:00:${String(sequence).padStart(2, '0')}.000Z`),
    snapshotId: `snapshot-${sequence}`,
    appState: {
      viewBackgroundColor: '#ffffff', gridSize: null, gridStep: 5,
      gridModeEnabled: false, zenModeEnabled: false, viewModeEnabled: false,
      scrollX, scrollY: 0, zoom: { value: 1 }, theme: 'light',
      selectedElementIds: { [focus]: true },
    },
  }
}

function repository(commit?: (snapshot: StoredWorkspaceSnapshot) => Promise<void>) {
  return {
    readLatest: vi.fn(async () => null),
    readPreviousKnownGood: vi.fn(async () => null),
    commit: vi.fn((snapshot: StoredWorkspaceSnapshot) => {
      const operation = commit ? commit(snapshot) : Promise.resolve()
      repositoryCompletions.push(operation)
      return operation
    }),
  } satisfies WorkspaceRepository
}

async function flushEncoding(snapshotId?: string): Promise<void> {
  if (snapshotId) await encoding.waitFor(snapshotId)
  else await encoding.drain()
  // Drain runnable reactions at the same virtual instant, not a guessed delay.
  await vi.advanceTimersByTimeAsync(0)
}

async function advance(milliseconds: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(milliseconds)
  await flushEncoding()
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  encoding = observeWorkspaceEncoding()
})
afterEach(async () => {
  try {
    ownedControllers.splice(0).forEach((controller) => controller.dispose())
    cleanupReleases.splice(0).forEach((release) => release())
    await encoding.drain()
    await Promise.allSettled(repositoryCompletions.splice(0))
    await vi.advanceTimersByTimeAsync(0)
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
})

function gateDigestCall(callNumber: number) {
  const realDigest = crypto.subtle.digest.bind(crypto.subtle)
  let start!: () => void
  const started = new Promise<void>((resolve) => { start = resolve })
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  cleanupReleases.push(release)
  let finish!: () => void
  const finished = new Promise<void>((resolve) => { finish = resolve })
  let calls = 0
  vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (algorithm, data) => {
    calls += 1
    if (calls === callNumber) {
      start()
      await gate
      const digest = await realDigest(algorithm, data)
      finish()
      return digest
    }
    return realDigest(algorithm, data)
  })
  return { release, finished, started }
}

it('tracks the last committed head across background save, local pending edits and failed commits', async () => {
  const repo = repository();
  const initial = await encodeWorkspaceSnapshot(draft(1));
  const controller = createController({ repository: repo, initialBody: initial.body });
  expect(controller.getLastCommittedSnapshotId()).toBe('snapshot-1');
  controller.markMaterialChange(draft(2)); await flushEncoding(); await advance(750);
  expect(controller.getLastCommittedSnapshotId()).toBe('snapshot-2');
  controller.markMaterialChange(draft(3)); await flushEncoding();
  expect(controller.getLastCommittedSnapshotId()).toBe('snapshot-2');
  repo.commit.mockRejectedValueOnce(new Error('quota'));
  await expect(controller.commitNow(draft(4))).rejects.toThrow('quota');
  expect(controller.getLastCommittedSnapshotId()).toBe('snapshot-2');
});

describe('AutosaveController scheduling', () => {
  it('reports schema validation separately without exposing raw draft content', async () => {
    const storage = repository()
    const controller = createController({ repository: storage })
    controller.markMaterialChange({ ...draft(1), elements: [{ type: 'invalid-private-value' }] })
    await flushEncoding()
    expect(controller.getState()).toMatchObject({ status: 'error', errorCode: 'unsupported-workspace-state' })
    expect(storage.commit).not.toHaveBeenCalled()
    expect(JSON.stringify(controller.getState())).not.toContain('invalid-private-value')
  })
  it('starts the hard deadline before encoding and flushes immediately when overdue encoding completes', async () => {
    const delayed = gateDigestCall(1)
    const storage = repository()
    const controller = createController({ repository: storage })

    controller.markMaterialChange(draft(1))
    await vi.advanceTimersByTimeAsync(5000)
    expect(storage.commit).not.toHaveBeenCalled()
    delayed.release()
    await delayed.finished
    await flushEncoding()

    expect(storage.commit).toHaveBeenCalledOnce()
    expect(storage.commit.mock.calls[0]![0].body.sequence).toBe(1)
  })

  it('does not let continuously superseded encoding restart the hard deadline', async () => {
    const realDigest = crypto.subtle.digest.bind(crypto.subtle)
    let releaseFirst!: () => void
    let releaseSecond!: () => void
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve })
    cleanupReleases.push(releaseFirst)
    const secondGate = new Promise<void>((resolve) => { releaseSecond = resolve })
    cleanupReleases.push(releaseSecond)
    let finishSecond!: () => void
    const secondFinished = new Promise<void>((resolve) => { finishSecond = resolve })
    let calls = 0
    vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (algorithm, data) => {
      calls += 1
      const call = calls
      if (call === 1) await firstGate
      if (call === 2) await secondGate
      const digest = await realDigest(algorithm, data)
      if (call === 2) finishSecond()
      return digest
    })
    const storage = repository()
    const controller = createController({ repository: storage })

    controller.markMaterialChange(draft(1))
    await vi.advanceTimersByTimeAsync(4000)
    controller.markMaterialChange(draft(2))
    releaseFirst()
    await vi.advanceTimersByTimeAsync(1000)
    expect(storage.commit).not.toHaveBeenCalled()
    releaseSecond()
    await secondFinished
    await flushEncoding()

    expect(storage.commit).toHaveBeenCalledOnce()
    expect(storage.commit.mock.calls[0]![0].body.sequence).toBe(2)
  })

  it('waits 750 ms after encoding is ready at the material-change clock instant', async () => {
    const storage = repository()
    const controller = createController({ repository: storage })

    controller.markMaterialChange(draft(1))
    await flushEncoding()
    await advance(749)
    expect(storage.commit).not.toHaveBeenCalled()
    await advance(1)

    expect(storage.commit).toHaveBeenCalledOnce()
    expect(storage.commit.mock.calls[0]![0].body.sequence).toBe(1)
  })

  it('resets debounce for newer changes but never resets the 5000 ms hard deadline', async () => {
    const storage = repository()
    const controller = createController({ repository: storage })

    for (let sequence = 1; sequence <= 8; sequence += 1) {
      controller.markMaterialChange(draft(sequence))
      await flushEncoding()
      if (sequence < 8) await advance(700)
    }
    expect(storage.commit).not.toHaveBeenCalled()
    await advance(100)

    expect(storage.commit).toHaveBeenCalledOnce()
    expect(storage.commit.mock.calls[0]![0].body.sequence).toBe(8)
  })

  it('ignores focus-only and canonically identical changes', async () => {
    const initial = await encodeWorkspaceSnapshot(draft(1, 10, 'first-focus'))
    const storage = repository()
    const controller = createController({ repository: storage, initialBody: initial.body })

    controller.markMaterialChange(draft(2, 10, 'different-focus'))
    await flushEncoding()
    await advance(5000)

    expect(storage.commit).not.toHaveBeenCalled()
  })

  it('commits only the newest candidate inside the debounce window', async () => {
    const storage = repository()
    const controller = createController({ repository: storage })

    controller.markMaterialChange(draft(1))
    await flushEncoding()
    await advance(500)
    controller.markMaterialChange(draft(2))
    await flushEncoding()
    await advance(750)

    expect(storage.commit).toHaveBeenCalledOnce()
    expect(storage.commit.mock.calls[0]![0].body.sequence).toBe(2)
  })

  it('revokes an older encoded timer while the newer generation is still encoding', async () => {
    const storage = repository()
    const controller = createController({ repository: storage })

    controller.markMaterialChange(draft(1))
    await flushEncoding()
    await advance(700)
    const delayed = gateDigestCall(1)
    controller.markMaterialChange(draft(2))
    await vi.advanceTimersByTimeAsync(50)
    expect(storage.commit).not.toHaveBeenCalled()
    delayed.release()
    await delayed.finished
    await flushEncoding()
    await advance(750)

    expect(storage.commit).toHaveBeenCalledOnce()
    expect(storage.commit.mock.calls[0]![0].body.sequence).toBe(2)
  })

  it('serializes one in-flight commit with one queued newest candidate', async () => {
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve })
    cleanupReleases.push(releaseFirst)
    let releaseSecond!: () => void
    const secondGate = new Promise<void>((resolve) => { releaseSecond = resolve })
    cleanupReleases.push(releaseSecond)
    const storage = repository(async (snapshot) => {
      if (snapshot.body.sequence === 1) await firstGate
      if (snapshot.body.sequence === 3) await secondGate
    })
    const controller = createController({ repository: storage })

    controller.markMaterialChange(draft(1))
    const states: string[] = []
    controller.subscribe((state) => states.push(state.status))
    await flushEncoding()
    await advance(750)
    expect(storage.commit).toHaveBeenCalledOnce()

    controller.markMaterialChange(draft(2))
    await flushEncoding()
    controller.markMaterialChange(draft(3))
    await flushEncoding()
    await advance(750)
    expect(storage.commit).toHaveBeenCalledOnce()
    releaseFirst()
    await flushEncoding()

    expect(storage.commit).toHaveBeenCalledTimes(2)
    expect(storage.commit.mock.calls[1]![0].body.sequence).toBe(3)
    expect(states).not.toEqual(expect.arrayContaining(['saved']))
    releaseSecond()
    await flushEncoding()
    expect(states.at(-1)).toBe('saved')
  })

  it('invalidates a queued autosave when a newer mark matches the in-flight material key', async () => {
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve })
    cleanupReleases.push(releaseFirst)
    const storage = repository(async (snapshot) => {
      if (snapshot.body.sequence === 1) await firstGate
    })
    const controller = createController({ repository: storage })

    controller.markMaterialChange(draft(1, 1))
    await flushEncoding()
    await advance(750)
    controller.markMaterialChange(draft(2, 2))
    await flushEncoding()
    await advance(750)
    expect(storage.commit).toHaveBeenCalledOnce()

    controller.markMaterialChange(draft(3, 1))
    await flushEncoding()
    releaseFirst()
    await flushEncoding()

    expect(storage.commit).toHaveBeenCalledOnce()
    expect(storage.commit.mock.calls[0]![0].body.sequence).toBe(1)
    expect(controller.getState().status).toBe('saved')
  })

  it('rejects an explicitly queued commitNow when a newer explicit commit supersedes it', async () => {
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve })
    cleanupReleases.push(releaseFirst)
    const storage = repository(async (snapshot) => {
      if (snapshot.body.sequence === 1) await firstGate
    })
    const controller = createController({ repository: storage })

    const first = controller.commitNow(draft(1))
    await vi.waitFor(() => expect(storage.commit).toHaveBeenCalledOnce())
    const second = controller.commitNow(draft(2))
    const secondOutcome = second.catch((error: unknown) => error)
    await flushEncoding()
    const third = controller.commitNow(draft(3))
    await flushEncoding()

    await expect(secondOutcome).resolves.toEqual(new Error('workspace-save-superseded'))
    releaseFirst()
    await expect(first).resolves.toMatchObject({ body: { sequence: 1 } })
    await expect(third).resolves.toMatchObject({ body: { sequence: 3 } })
    expect(storage.commit.mock.calls.map(([snapshot]) => snapshot.body.sequence)).toEqual([1, 3])
  })
})

describe('AutosaveController completion and state', () => {
  it('keeps a newer explicit failure authoritative after an older in-flight success settles', async () => {
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve })
    cleanupReleases.push(releaseFirst)
    const storage = repository(async (snapshot) => {
      if (snapshot.body.sequence === 2) await firstGate
      if (snapshot.body.sequence === 3) throw new Error('newer-save-failed')
    })
    const initial = await encodeWorkspaceSnapshot(draft(1, 1))
    const controller = createController({ repository: storage, initialBody: initial.body })
    const states: string[] = []
    controller.subscribe((state) => states.push(state.status))

    const older = controller.commitNow(draft(2, 2))
    await vi.waitFor(() => expect(storage.commit).toHaveBeenCalledOnce())
    const newer = controller.commitNow(draft(3, 3))
    const newerOutcome = newer.catch((error: unknown) => error)
    releaseFirst()

    await expect(older).resolves.toMatchObject({ body: { sequence: 2 } })
    await expect(newerOutcome).resolves.toEqual(new Error('newer-save-failed'))
    expect(controller.getState()).toEqual({
      status: 'error', lastSavedAt: '2026-08-13T00:00:02.000Z',
      errorCode: 'workspace-save-failed', recoveredFrom: null,
    })
    expect(states.at(-1)).toBe('error')
  })

  it('keeps an explicit failure sticky when a rollback onChange echoes the last committed material state', async () => {
    const initialDraft = draft(1, 1)
    const initial = await encodeWorkspaceSnapshot(initialDraft)
    const failedBoard: BoardState = {
      ...emptyBoard(),
      elements: [{
        id: 'card-failed', kind: 'todo', text: 'rolled back card', sourceIds: [],
        createdAt: '2026-08-13T00:00:02.000Z',
      }],
      checkpoints: [{
        id: 'checkpoint-card-failed', reason: 'key-point-card-created',
        eventTime: '2026-08-13T00:00:02.000Z', writeTime: '2026-08-13T00:00:02.000Z',
      }],
    }
    let attempts = 0
    const storage = repository(async () => {
      attempts += 1
      if (attempts === 1) throw new Error('workspace-quota-like-failure')
    })
    const controller = createController({ repository: storage, initialBody: initial.body })
    const failedDraft = { ...draft(2, 1), boardState: failedBoard }

    await expect(controller.commitNow(failedDraft)).rejects.toThrow('workspace-quota-like-failure')
    expect(controller.getState()).toEqual({
      status: 'error', lastSavedAt: initial.body.savedAt,
      errorCode: 'workspace-save-failed', recoveredFrom: null,
    })

    const rollbackDraft = draft(3, 1)
    await controller.reconcileAfterRollback(() => rollbackDraft)

    expect(storage.commit).toHaveBeenCalledOnce()
    expect(controller.getState()).toEqual({
      status: 'error', lastSavedAt: initial.body.savedAt,
      errorCode: 'workspace-save-failed', recoveredFrom: null,
    })

    await controller.retry()
    expect(storage.commit).toHaveBeenCalledTimes(2)
    expect(storage.commit.mock.calls[1]![0].body.boardState).toEqual(rollbackDraft.boardState)
    expect(storage.commit.mock.calls[1]![0].body.boardState.elements).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'card-failed' })]),
    )
    expect(controller.getState().status).toBe('saved')
  })

  it('does not let a last-committed echo cancel an in-progress rollback reconciliation', async () => {
    const initial = await encodeWorkspaceSnapshot(draft(1, 1))
    const failedBoard: BoardState = {
      ...emptyBoard(),
      elements: [{
        id: 'card-failed-race', kind: 'todo', text: 'must stay rolled back', sourceIds: [],
        createdAt: '2026-08-13T00:00:02.000Z',
      }],
      checkpoints: [{
        id: 'checkpoint-card-failed-race', reason: 'key-point-card-created',
        eventTime: '2026-08-13T00:00:02.000Z', writeTime: '2026-08-13T00:00:02.000Z',
      }],
    }
    let attempts = 0
    const storage = repository(async () => {
      attempts += 1
      if (attempts === 1) throw new Error('workspace-quota-like-failure')
    })
    const controller = createController({ repository: storage, initialBody: initial.body })
    await expect(controller.commitNow({ ...draft(2, 1), boardState: failedBoard }))
      .rejects.toThrow('workspace-quota-like-failure')
    const rollbackDraft = draft(3, 1)
    const delayed = gateDigestCall(1)

    const reconciliation = controller.reconcileAfterRollback(() => rollbackDraft)
    await delayed.started
    controller.markMaterialChange(draft(4, 1))
    await flushEncoding('snapshot-4')
    const retry = controller.retry()
    await flushEncoding('snapshot-4')
    expect(storage.commit).toHaveBeenCalledOnce()
    delayed.release()
    await delayed.finished
    await reconciliation
    await retry

    expect(storage.commit).toHaveBeenCalledTimes(2)
    expect(storage.commit.mock.calls[1]![0].body.boardState).toEqual(rollbackDraft.boardState)
    expect(storage.commit.mock.calls[1]![0].body.boardState.elements).toEqual([])
  })

  it('does not let late rollback reconciliation replace a genuinely newer material change', async () => {
    const initial = await encodeWorkspaceSnapshot(draft(1, 1))
    const failedBoard: BoardState = {
      ...emptyBoard(),
      elements: [{
        id: 'card-failed-old', kind: 'todo', text: 'old failed card', sourceIds: [],
        createdAt: '2026-08-13T00:00:02.000Z',
      }],
      checkpoints: [{
        id: 'checkpoint-card-failed-old', reason: 'key-point-card-created',
        eventTime: '2026-08-13T00:00:02.000Z', writeTime: '2026-08-13T00:00:02.000Z',
      }],
    }
    const newerBoard: BoardState = {
      ...emptyBoard(),
      elements: [{
        id: 'card-new-user', kind: 'todo', text: 'new user card', sourceIds: [],
        createdAt: '2026-08-13T00:00:04.000Z',
      }],
      checkpoints: [{
        id: 'checkpoint-card-new-user', reason: 'key-point-card-created',
        eventTime: '2026-08-13T00:00:04.000Z', writeTime: '2026-08-13T00:00:04.000Z',
      }],
    }
    let attempts = 0
    const storage = repository(async () => {
      attempts += 1
      if (attempts === 1) throw new Error('workspace-quota-like-failure')
    })
    const controller = createController({ repository: storage, initialBody: initial.body })
    await expect(controller.commitNow({ ...draft(2, 1), boardState: failedBoard }))
      .rejects.toThrow('workspace-quota-like-failure')
    const delayed = gateDigestCall(1)
    const reconciliation = controller.reconcileAfterRollback(() => draft(3, 1))
    await delayed.started

    controller.markMaterialChange({ ...draft(4, 1), boardState: newerBoard })
    await flushEncoding('snapshot-4')
    delayed.release()
    await delayed.finished
    await reconciliation
    await controller.retry()
    await advance(750)

    expect(storage.commit).toHaveBeenCalledTimes(2)
    expect(storage.commit.mock.calls[1]![0].body.boardState.elements).toEqual([
      expect.objectContaining({ id: 'card-new-user' }),
    ])
  })

  it.each(['debouncing candidate', 'pending encoding'] as const)(
    'does not publish saved when an in-flight commit completes with %s',
    async (newerWork) => {
      let releaseCommit!: () => void
      const commitGate = new Promise<void>((resolve) => { releaseCommit = resolve })
      cleanupReleases.push(releaseCommit)
      const storage = repository(async (snapshot) => {
        if (snapshot.body.sequence === 1) await commitGate
      })
      const controller = createController({ repository: storage })
      const states: string[] = []
      controller.subscribe((state) => states.push(state.status))

      controller.markMaterialChange(draft(1))
      await flushEncoding()
      await advance(750)
      let delayed: ReturnType<typeof gateDigestCall> | null = null
      if (newerWork === 'pending encoding') delayed = gateDigestCall(1)
      controller.markMaterialChange(draft(2))
      if (newerWork === 'debouncing candidate') await flushEncoding()
      releaseCommit()
      await storage.commit.mock.results[0]!.value
      await vi.advanceTimersByTimeAsync(0)

      expect(controller.getState().status).toBe('saving')
      expect(states).not.toEqual(expect.arrayContaining(['saved']))
      if (delayed) {
        delayed.release()
        await delayed.finished
      }
      await flushEncoding()
      await advance(750)
      expect(controller.getState().status).toBe('saved')
    },
  )

  it('shows error without changing lastSavedAt and retries the same candidate', async () => {
    const initial = await encodeWorkspaceSnapshot(draft(1))
    let attempts = 0
    const storage = repository(async () => {
      attempts += 1
      if (attempts === 1) throw new Error('quota-private-detail')
    })
    const controller = createController({ repository: storage, initialBody: initial.body })

    controller.markMaterialChange(draft(2))
    await flushEncoding()
    await advance(750)
    expect(controller.getState()).toEqual({
      status: 'error', lastSavedAt: initial.body.savedAt,
      errorCode: 'workspace-save-failed', recoveredFrom: null,
    })

    await controller.retry()

    expect(storage.commit).toHaveBeenCalledTimes(2)
    expect(controller.getState()).toEqual({
      status: 'saved', lastSavedAt: '2026-08-13T00:00:02.000Z',
      errorCode: null, recoveredFrom: null,
    })
  })

  it('keeps the authoritative rollback candidate after a retry fails and commits only that state on the next retry', async () => {
    const initial = await encodeWorkspaceSnapshot(draft(1, 1))
    const rejectedBoard: BoardState = {
      ...emptyBoard(),
      elements: [{
        id: 'rejected-card', kind: 'todo', text: 'must stay rolled back', sourceIds: [],
        createdAt: '2026-08-13T00:00:02.000Z',
      }],
      checkpoints: [{
        id: 'checkpoint-rejected-card', reason: 'key-point-card-created',
        eventTime: '2026-08-13T00:00:02.000Z', writeTime: '2026-08-13T00:00:02.000Z',
      }],
    }
    const rollbackDraft = draft(3, 1)
    const firstFailure = new Error('first-private-persistence-reason')
    const retryFailure = new Error('tenant-private-token')
    let attempts = 0
    const storage = repository(async () => {
      attempts += 1
      if (attempts === 1) throw firstFailure
      if (attempts === 2) throw retryFailure
    })
    const controller = createController({ repository: storage, initialBody: initial.body })

    await expect(controller.commitNow({ ...draft(2, 1), boardState: rejectedBoard }))
      .rejects.toBe(firstFailure)
    await controller.reconcileAfterRollback(() => rollbackDraft)
    await expect(controller.retry()).rejects.toBe(retryFailure)

    expect(controller.getState()).toEqual({
      status: 'error', lastSavedAt: initial.body.savedAt,
      errorCode: 'workspace-save-failed', recoveredFrom: null,
    })
    expect(storage.commit).toHaveBeenCalledTimes(2)
    expect(storage.commit.mock.calls[1]![0].body.boardState).toEqual(rollbackDraft.boardState)

    await controller.retry()

    expect(storage.commit).toHaveBeenCalledTimes(3)
    expect(storage.commit.mock.calls[2]![0].body.boardState).toEqual(rollbackDraft.boardState)
    expect(storage.commit.mock.calls[2]![0].body.boardState.elements).toEqual([])
    expect(controller.getState()).toEqual({
      status: 'saved', lastSavedAt: rollbackDraft.now.toISOString(),
      errorCode: null, recoveredFrom: null,
    })
  })

  it('does not retry a stale failed snapshot after a newer authoritative deduplicated mark', async () => {
    const initial = await encodeWorkspaceSnapshot(draft(1, 2))
    const storage = repository(async () => { throw new Error('first-save-failed') })
    const controller = createController({ repository: storage, initialBody: initial.body })

    controller.markMaterialChange(draft(2, 9))
    await flushEncoding()
    await advance(750)
    expect(controller.getState().status).toBe('error')

    controller.markMaterialChange(draft(3, 2))
    await flushEncoding()
    await vi.waitFor(() => expect(controller.getState().status).toBe('saved'))
    await controller.retry()

    expect(storage.commit).toHaveBeenCalledOnce()
    expect(storage.commit.mock.calls[0]![0].body.sequence).toBe(2)
    expect(controller.getState().status).toBe('saved')
  })

  it('commitNow waits for repository completion and returns the committed snapshot', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    cleanupReleases.push(release)
    const storage = repository(async () => gate)
    const controller = createController({ repository: storage })

    const committed = controller.commitNow(draft(1))
    let settled = false
    void committed.finally(() => { settled = true })
    await vi.waitFor(() => expect(storage.commit).toHaveBeenCalledOnce())
    expect(controller.getState().status).toBe('saving')
    expect(settled).toBe(false)
    release()

    await expect(committed).resolves.toMatchObject({ body: { sequence: 1 } })
    expect(controller.getState().status).toBe('saved')
  })

  it('commitNow invalidates an older material change whose encoding finishes late', async () => {
    const realDigest = crypto.subtle.digest.bind(crypto.subtle)
    let releaseOldDigest!: () => void
    const oldDigestGate = new Promise<void>((resolve) => { releaseOldDigest = resolve })
    cleanupReleases.push(releaseOldDigest)
    let finishOldDigest!: () => void
    const oldDigestFinished = new Promise<void>((resolve) => { finishOldDigest = resolve })
    let calls = 0
    vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (algorithm, data) => {
      calls += 1
      if (calls === 1) {
        await oldDigestGate
        const digest = await realDigest(algorithm, data)
        finishOldDigest()
        return digest
      }
      return realDigest(algorithm, data)
    })
    const storage = repository()
    const controller = createController({ repository: storage })

    controller.markMaterialChange(draft(1))
    await controller.commitNow(draft(2))
    releaseOldDigest()
    await oldDigestFinished
    await flushEncoding()
    await advance(5000)

    expect(storage.commit).toHaveBeenCalledOnce()
    expect(storage.commit.mock.calls[0]![0].body.sequence).toBe(2)
  })

  it('dispose clears timers and contains completion notifications from in-flight work', async () => {
    const idleStorage = repository()
    const idle = createController({ repository: idleStorage })
    idle.markMaterialChange(draft(1))
    await flushEncoding()
    idle.dispose()
    await advance(5000)
    expect(idleStorage.commit).not.toHaveBeenCalled()

    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    cleanupReleases.push(release)
    const activeStorage = repository(async () => gate)
    const active = createController({ repository: activeStorage })
    const listener = vi.fn()
    active.subscribe(listener)
    const committed = active.commitNow(draft(2))
    await vi.waitFor(() => {
      expect(listener).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'saving' }))
    })
    const callsBeforeDispose = listener.mock.calls.length
    active.dispose()
    release()
    await committed

    expect(listener).toHaveBeenCalledTimes(callsBeforeDispose)
  })

  it('dispose rejects queued commitNow work instead of leaving its promise pending', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    cleanupReleases.push(release)
    const storage = repository(async (snapshot) => {
      if (snapshot.body.sequence === 1) await gate
    })
    const controller = createController({ repository: storage })
    const first = controller.commitNow(draft(1))
    await flushEncoding()
    const queued = controller.commitNow(draft(2))
    await flushEncoding()

    controller.dispose()
    release()

    await expect(first).resolves.toMatchObject({ body: { sequence: 1 } })
    await expect(queued).rejects.toThrow('autosave-controller-disposed')
    expect(storage.commit).toHaveBeenCalledOnce()
  })

  it('publishes immutable state copies and supports unsubscribe', async () => {
    const storage = repository()
    const controller = createController({ repository: storage, recoveredFrom: 'previous-known-good' })
    const observed: Array<{ status: string }> = []
    const unsubscribe = controller.subscribe((state) => {
      observed.push(state)
      ;(state as { status: string }).status = 'tampered'
    })

    const exposed = controller.getState()
    ;(exposed as { status: string }).status = 'tampered'
    expect(controller.getState().status).toBe('recovered')

    await controller.commitNow(draft(1))
    unsubscribe()
    controller.markMaterialChange(draft(2))
    await flushEncoding()
    await advance(750)

    expect(observed.map((state) => state.status)).toEqual(['tampered', 'tampered'])
  })

  it('isolates a throwing subscriber so commits and later state transitions continue', async () => {
    const storage = repository()
    const controller = createController({ repository: storage })
    const observed: string[] = []
    controller.subscribe(() => { throw new Error('subscriber-private-failure') })
    controller.subscribe((state) => observed.push(state.status))

    await controller.commitNow(draft(1))
    await controller.commitNow(draft(2))

    expect(storage.commit).toHaveBeenCalledTimes(2)
    expect(controller.getState().status).toBe('saved')
    expect(observed).toEqual(['saving', 'saved', 'saving', 'saved'])
  })
})

// Manual file save must invalidate the older debounce candidate through the
// same controller, rather than committing a newer sequence around it.
it('manual shared save does not leave an older autosave to conflict afterwards', async () => {
 let latest=0, revision=1
 const seen:number[]=[]
 const fetcher=vi.spyOn(globalThis,'fetch').mockImplementation(async (_url,options)=>{
  const body=JSON.parse(options!.body as string)
  let result:any=null, ok=true
  if(body.method==='getActivePointer') result={activeGenerationId:'generation'}
  if(body.method==='commitWorkspace') {
   const seq=body.args[1].body.sequence;seen.push(seq)
   if(seq<=latest)ok=false;else {latest=seq;revision++}
  }
  return new Response(JSON.stringify(ok?{revision,result}:{error:'workspace-sequence-conflict'}),{status:ok?200:409,headers:{'Content-Type':'application/json'}})
 })
 try {
  const shared=new SharedGenerationRepository({id:'test',name:'test',revision:1,preferences:{},createdAt:''},()=>{})
  await shared.getActivePointer()
  const controller=createController({repository:{readLatest:async()=>null,readPreviousKnownGood:async()=>null,commit:s=>shared.commitWorkspace('generation',s)}})
  shared.setCurrentSnapshotProvider(()=>encodeWorkspaceSnapshot(draft(2,2)))
  shared.setCurrentWorkspaceFlusher(()=>controller.commitNow(draft(2,2)))
  controller.markMaterialChange(draft(1,1));await flushEncoding()
  await shared.saveBoard();await advance(1000)
  expect(controller.getState().status).toBe('saved')
  expect(seen).toEqual([2])
 } finally {fetcher.mockRestore()}
})
