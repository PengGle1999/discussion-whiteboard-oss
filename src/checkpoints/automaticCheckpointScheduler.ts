import type { StoredWorkspaceSnapshot } from '../board/workspaceTypes'
import {
  checkpointSemanticStatesEqual,
  createCheckpointSemanticState,
  type CheckpointSemanticState,
} from './checkpointSemanticState'

const IDLE_MS = 60_000
const MAX_WAIT_MS = 300_000
const WARNING_MS = 900_000
const RETRY_MS = 60_000

export type AutomaticCheckpointStatus =
  | 'idle' | 'scheduled' | 'saving' | 'pending' | 'warning' | 'blocked'

export interface AutomaticCheckpointViewState {
  readonly status: AutomaticCheckpointStatus
  readonly firstFailureAt: string | null
  readonly lastAttemptAt: string | null
  readonly errorCode: string | null
}

export interface AutomaticCheckpointAttempt {
  readonly workspace: StoredWorkspaceSnapshot
  readonly stateTime: string
  readonly firstAttemptTime: string
  readonly recoveredAfterOffline: boolean
}

export interface AutomaticCheckpointPendingStore {
  read(): { readonly firstAttemptTime: string } | null
  write(value: { readonly firstAttemptTime: string }): void
  clear(): void
}

export interface AutomaticCheckpointScheduler {
  setBaseline(snapshot: StoredWorkspaceSnapshot | null): Promise<void>
  reconcile(snapshot: StoredWorkspaceSnapshot): Promise<void>
  notifyActivity(): void
  retryNow(): Promise<void>
  getState(): AutomaticCheckpointViewState
  subscribe(listener: () => void): () => void
  dispose(): void
}

interface SchedulerOptions {
  readonly captureStableWorkspace: () => Promise<StoredWorkspaceSnapshot>
  readonly attempt: (input: AutomaticCheckpointAttempt) => Promise<void>
  readonly semanticState?: (snapshot: StoredWorkspaceSnapshot) => Promise<CheckpointSemanticState>
  readonly pendingStore?: AutomaticCheckpointPendingStore
  readonly now?: () => Date
  readonly monotonicNow?: () => number
  readonly setTimer?: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>
  readonly clearTimer?: (timer: ReturnType<typeof setTimeout>) => void
}

function safeError(error: unknown): string {
  const code = error instanceof Error ? error.message : ''
  return PUBLIC_ERROR_CODES.has(code)
    ? code
    : 'automatic-checkpoint-failed'
}

const PUBLIC_ERROR_CODES = new Set([
  'sidecar-offline', 'request-timeout', 'operation-timeout', 'storage-full', 'restore-busy',
])

export function createAutomaticCheckpointScheduler(options: SchedulerOptions): AutomaticCheckpointScheduler {
  const semanticState = options.semanticState ?? createCheckpointSemanticState
  const now = options.now ?? (() => new Date())
  const monotonicNow = options.monotonicNow ?? (() => performance.now())
  const setTimer = options.setTimer ?? ((callback, delay) => setTimeout(callback, delay))
  const clearTimer = options.clearTimer ?? ((timer) => clearTimeout(timer))
  const listeners = new Set<() => void>()
  let view: AutomaticCheckpointViewState = {
    status: 'idle', firstFailureAt: null, lastAttemptAt: null, errorCode: null,
  }
  let baselineState: CheckpointSemanticState | null = null
  let baselineReady = false
  let dirtySince: number | null = null
  let lastActivity: number | null = null
  let firstAttemptTime: string | null = null
  let firstFailureMono: number | null = null
  let lastAttemptMono: number | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let running = false
  let activityDuringRun = false
  let disposed = false
  let pendingFirstAttemptTime: string | null = null

  const readPending = (): string | null => {
    try {
      const value = options.pendingStore?.read()
      if (!value || typeof value.firstAttemptTime !== 'string') return null
      const milliseconds = Date.parse(value.firstAttemptTime)
      return Number.isFinite(milliseconds)
        && new Date(milliseconds).toISOString() === value.firstAttemptTime
        ? value.firstAttemptTime
        : null
    } catch { return null }
  }

  const clearPending = () => {
    pendingFirstAttemptTime = null
    try { options.pendingStore?.clear() } catch { /* metadata cannot block checkpoint persistence */ }
  }

  const publish = (patch: Partial<AutomaticCheckpointViewState>) => {
    if (disposed) return
    view = { ...view, ...patch }
    for (const listener of listeners) {
      try { listener() } catch { /* observers cannot control persistence */ }
    }
  }

  const cancelTimer = () => {
    if (timer !== null) clearTimer(timer)
    timer = null
  }

  const resetCycle = () => {
    cancelTimer()
    dirtySince = null
    lastActivity = null
    firstAttemptTime = null
    firstFailureMono = null
    lastAttemptMono = null
  }

  const schedule = () => {
    cancelTimer()
    if (disposed || running || !baselineReady || dirtySince === null) return
    const current = monotonicNow()
    const pending = firstFailureMono !== null
    const due = pending
      ? (lastAttemptMono ?? current) + RETRY_MS
      : Math.min((lastActivity ?? dirtySince) + IDLE_MS, dirtySince + MAX_WAIT_MS)
    timer = setTimer(() => { timer = null; void runAttempt() }, Math.max(0, due - current))
  }

  const runAttempt = async () => {
    if (disposed || running || dirtySince === null) return
    running = true
    activityDuringRun = false
    const attemptedAt = now().toISOString()
    const attemptedMono = monotonicNow()
    firstAttemptTime ??= pendingFirstAttemptTime ?? attemptedAt
    lastAttemptMono = attemptedMono
    publish({ status: 'saving', lastAttemptAt: attemptedAt })
    try {
      const workspace = await options.captureStableWorkspace()
      const semantic = await semanticState(workspace)
      if (baselineState && checkpointSemanticStatesEqual(semantic, baselineState)) {
        if (activityDuringRun) {
          firstAttemptTime = null
          firstFailureMono = null
          lastAttemptMono = null
          publish({
            status: 'scheduled', firstFailureAt: null,
            lastAttemptAt: attemptedAt, errorCode: null,
          })
        } else {
          clearPending()
          resetCycle()
          publish({ status: 'idle', firstFailureAt: null, lastAttemptAt: attemptedAt, errorCode: null })
        }
        return
      }
      await options.attempt({
        workspace,
        stateTime: workspace.body.savedAt ?? attemptedAt,
        firstAttemptTime,
        recoveredAfterOffline: firstFailureMono !== null || pendingFirstAttemptTime !== null,
      })
      baselineState = semantic
      clearPending()
      if (activityDuringRun) {
        firstAttemptTime = null
        firstFailureMono = null
        lastAttemptMono = null
        publish({ status: 'scheduled', firstFailureAt: null, lastAttemptAt: attemptedAt, errorCode: null })
      } else {
        resetCycle()
        publish({ status: 'idle', firstFailureAt: null, lastAttemptAt: attemptedAt, errorCode: null })
      }
    } catch (error) {
      pendingFirstAttemptTime ??= firstAttemptTime
      if (pendingFirstAttemptTime) {
        try { options.pendingStore?.write({ firstAttemptTime: pendingFirstAttemptTime }) }
        catch { /* Phase A remains independent when metadata persistence is unavailable */ }
      }
      firstFailureMono ??= attemptedMono
      const firstFailureAt = view.firstFailureAt ?? attemptedAt
      const warning = monotonicNow() - firstFailureMono >= WARNING_MS
      publish({
        status: warning ? 'warning' : 'pending',
        firstFailureAt,
        lastAttemptAt: attemptedAt,
        errorCode: safeError(error),
      })
    } finally {
      running = false
      schedule()
    }
  }

  const notifyActivity = () => {
    if (disposed) return
    if (!baselineReady) {
      publish({ status: 'blocked', errorCode: 'checkpoint-baseline-unavailable' })
      return
    }
    const current = monotonicNow()
    if (running) {
      if (!activityDuringRun) dirtySince = current
      activityDuringRun = true
    } else {
      dirtySince ??= current
    }
    lastActivity = current
    if (!running && firstFailureMono === null) publish({ status: 'scheduled', errorCode: null })
    schedule()
  }

  return Object.freeze<AutomaticCheckpointScheduler>({
    async setBaseline(snapshot) {
      if (disposed) return
      baselineState = snapshot ? await semanticState(snapshot) : null
      baselineReady = snapshot !== null
      resetCycle()
      pendingFirstAttemptTime = readPending()
      firstAttemptTime = pendingFirstAttemptTime
      publish({
        status: baselineReady ? 'idle' : 'blocked',
        firstFailureAt: null,
        errorCode: baselineReady ? null : 'checkpoint-baseline-unavailable',
      })
    },
    async reconcile(snapshot) {
      if (disposed) return
      const semantic = await semanticState(snapshot)
      if (!baselineReady) {
        publish({ status: 'blocked', errorCode: 'checkpoint-baseline-unavailable' })
      } else if (!baselineState || !checkpointSemanticStatesEqual(semantic, baselineState)) {
        notifyActivity()
      } else {
        clearPending()
      }
    },
    notifyActivity,
    async retryNow() {
      cancelTimer()
      await runAttempt()
    },
    getState: () => ({ ...view }),
    subscribe(listener) {
      if (!disposed) listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dispose() {
      if (disposed) return
      disposed = true
      cancelTimer()
      listeners.clear()
    },
  })
}
