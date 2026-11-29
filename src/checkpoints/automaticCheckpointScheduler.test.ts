import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoredWorkspaceSnapshot } from '../board/workspaceTypes'
import { createAutomaticCheckpointScheduler } from './automaticCheckpointScheduler'

function snapshot(key: string): StoredWorkspaceSnapshot {
  return { body: { snapshotId: key } } as unknown as StoredWorkspaceSnapshot
}

describe('automatic checkpoint scheduler', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  function fixture() {
    let current = snapshot('base')
    let wallTime = Date.now()
    const attempt = vi.fn(async (): Promise<void> => undefined)
    const scheduler = createAutomaticCheckpointScheduler({
      captureStableWorkspace: async () => current,
      attempt,
      semanticState: async (value: StoredWorkspaceSnapshot) => ({ key: value.body.snapshotId, empty: false }),
      now: () => new Date(wallTime),
      monotonicNow: () => Date.now(),
    })
    return {
      scheduler,
      attempt,
      setCurrent: (key: string) => { current = snapshot(key) },
      setWallTime: (value: number) => { wallTime = value },
    }
  }

  it('attempts once after 60 seconds of idle meaningful activity', async () => {
    const f = fixture()
    await f.scheduler.setBaseline(snapshot('base'))
    f.setCurrent('changed')
    f.scheduler.notifyActivity()
    await vi.advanceTimersByTimeAsync(59_999)
    expect(f.attempt).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(f.attempt).toHaveBeenCalledOnce()
    expect(f.scheduler.getState().status).toBe('idle')
  })

  it('keeps the first dirty time and attempts once at the five minute maximum', async () => {
    const f = fixture()
    await f.scheduler.setBaseline(snapshot('base'))
    for (let elapsed = 0; elapsed < 300_000; elapsed += 30_000) {
      f.setCurrent(`changed-${elapsed}`)
      f.scheduler.notifyActivity()
      await vi.advanceTimersByTimeAsync(30_000)
    }
    expect(f.attempt).toHaveBeenCalledOnce()
  })

  it('does not advance baseline on failure and retries only the latest state', async () => {
    const f = fixture()
    f.attempt.mockRejectedValueOnce(new Error('sidecar-offline'))
    await f.scheduler.setBaseline(snapshot('base'))
    f.setCurrent('first')
    f.scheduler.notifyActivity()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(f.scheduler.getState().status).toBe('pending')
    f.setCurrent('latest')
    f.scheduler.notifyActivity()
    await f.scheduler.retryNow()
    expect(f.attempt).toHaveBeenLastCalledWith(expect.objectContaining({
      workspace: snapshot('latest'), recoveredAfterOffline: true,
    }))
    expect(f.attempt).toHaveBeenCalledTimes(2)
  })

  it('schedules a fresh cycle when activity arrives while a checkpoint is being written', async () => {
    const f = fixture()
    let finish!: () => void
    f.attempt.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve }))
    await f.scheduler.setBaseline(snapshot('base'))
    f.setCurrent('first')
    f.scheduler.notifyActivity()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(f.scheduler.getState().status).toBe('saving')

    f.setCurrent('second')
    f.scheduler.notifyActivity()
    finish()
    await vi.advanceTimersByTimeAsync(0)

    expect(f.scheduler.getState().status).toBe('scheduled')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(f.attempt).toHaveBeenCalledTimes(2)
    expect(f.attempt).toHaveBeenLastCalledWith(expect.objectContaining({ workspace: snapshot('second') }))
  })

  it('promotes pending to warning after fifteen minutes without losing first failure', async () => {
    const f = fixture()
    f.attempt.mockRejectedValue(new Error('sidecar-offline'))
    await f.scheduler.setBaseline(snapshot('base'))
    f.setCurrent('changed')
    f.scheduler.notifyActivity()
    await vi.advanceTimersByTimeAsync(60_000)
    const firstFailureAt = f.scheduler.getState().firstFailureAt
    await vi.advanceTimersByTimeAsync(900_000)
    expect(f.scheduler.getState()).toMatchObject({ status: 'warning', firstFailureAt })
  })

  it.each([
    ['sidecar-offline', 'sidecar-offline'],
    ['request-timeout', 'request-timeout'],
    ['operation-timeout', 'operation-timeout'],
    ['storage-full', 'storage-full'],
    ['restore-busy', 'restore-busy'],
    ['private invalid response details', 'automatic-checkpoint-failed'],
  ])('bounds %s failures without advancing the baseline', async (failure, expectedCode) => {
    const f = fixture()
    f.attempt.mockRejectedValueOnce(new Error(failure))
    await f.scheduler.setBaseline(snapshot('base'))
    f.setCurrent('changed')
    f.scheduler.notifyActivity()
    await vi.advanceTimersByTimeAsync(60_000)

    expect(f.scheduler.getState()).toMatchObject({ status: 'pending', errorCode: expectedCode })
    f.setCurrent('base')
    await f.scheduler.retryNow()
    expect(f.attempt).toHaveBeenCalledTimes(1)
  })

  it('uses monotonic scheduling when the wall clock moves backward', async () => {
    const f = fixture()
    await f.scheduler.setBaseline(snapshot('base'))
    f.setCurrent('changed')
    f.scheduler.notifyActivity()
    f.setWallTime(Date.parse('2020-01-01T00:00:00.000Z'))

    await vi.advanceTimersByTimeAsync(60_000)
    expect(f.attempt).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(900_000)
    expect(f.attempt).toHaveBeenCalledOnce()
  })

  it('reconciles identical reload state without creating a duplicate', async () => {
    const f = fixture()
    await f.scheduler.setBaseline(snapshot('same'))
    await f.scheduler.reconcile(snapshot('same'))
    await vi.advanceTimersByTimeAsync(300_000)
    expect(f.attempt).not.toHaveBeenCalled()
  })

  it('stays fail-closed after the latest checkpoint baseline is unavailable', async () => {
    const f = fixture()
    await f.scheduler.setBaseline(null)
    f.setCurrent('changed')
    f.scheduler.notifyActivity()
    await vi.advanceTimersByTimeAsync(900_000)

    expect(f.scheduler.getState()).toMatchObject({
      status: 'blocked', errorCode: 'checkpoint-baseline-unavailable',
    })
    expect(f.attempt).not.toHaveBeenCalled()
  })

  it('disposes all timers and leaves no ghost attempt', async () => {
    const f = fixture()
    await f.scheduler.setBaseline(snapshot('base'))
    f.setCurrent('changed')
    f.scheduler.notifyActivity()
    f.scheduler.dispose()
    await vi.runAllTimersAsync()
    expect(f.attempt).not.toHaveBeenCalled()
  })

  it('preserves the first failed attempt across reload and marks the recovered write', async () => {
    let current = snapshot('changed')
    let stored: { firstAttemptTime: string } | null = null
    const pendingStore = {
      read: () => stored,
      write: (value: { firstAttemptTime: string }) => { stored = value },
      clear: () => { stored = null },
    }
    const firstAttempt = vi.fn(async () => { throw new Error('sidecar-offline') })
    const first = createAutomaticCheckpointScheduler({
      captureStableWorkspace: async () => current,
      attempt: firstAttempt,
      semanticState: async (value: StoredWorkspaceSnapshot) => ({ key: value.body.snapshotId, empty: false }),
      pendingStore,
      now: () => new Date('2026-09-11T00:01:00.000Z'),
      monotonicNow: () => Date.now(),
    } as never)
    await first.setBaseline(snapshot('base'))
    first.notifyActivity()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(stored).toEqual({ firstAttemptTime: '2026-09-11T00:01:00.000Z' })
    first.dispose()

    const recoveredAttempt = vi.fn(async (): Promise<void> => undefined)
    const recovered = createAutomaticCheckpointScheduler({
      captureStableWorkspace: async () => current,
      attempt: recoveredAttempt,
      semanticState: async (value: StoredWorkspaceSnapshot) => ({ key: value.body.snapshotId, empty: false }),
      pendingStore,
      now: () => new Date('2026-09-11T00:03:00.000Z'),
      monotonicNow: () => Date.now(),
    } as never)
    await recovered.setBaseline(snapshot('base'))
    await recovered.reconcile(current)
    await vi.advanceTimersByTimeAsync(60_000)

    expect(recoveredAttempt).toHaveBeenCalledWith(expect.objectContaining({
      firstAttemptTime: '2026-09-11T00:01:00.000Z',
      recoveredAfterOffline: true,
    }))
    expect(stored).toBeNull()
    recovered.dispose()
  })
})
