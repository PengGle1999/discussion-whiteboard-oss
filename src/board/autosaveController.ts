import {
  createMaterialChangeKey,
  encodeWorkspaceSnapshot,
  type WorkspaceDraft,
} from './workspaceCodec'
import type { WorkspaceRepository } from './workspaceRepository'
import type { RecoverySource } from './workspaceRecovery'
import type { StoredWorkspaceSnapshot, WorkspaceSnapshotBody } from './workspaceTypes'

export type WorkspaceSaveStatus = 'saving' | 'saved' | 'error' | 'recovered'

export interface WorkspaceSaveViewState {
  readonly status: WorkspaceSaveStatus
  readonly lastSavedAt: string | null
  readonly errorCode: string | null
  readonly recoveredFrom: RecoverySource | null
}

export interface AutosaveControllerOptions {
  readonly repository: WorkspaceRepository
  readonly initialBody?: WorkspaceSnapshotBody
  readonly recoveredFrom?: RecoverySource
}

type Candidate = {
  readonly snapshot: StoredWorkspaceSnapshot
  readonly materialKey: string
}

type CommitJob = Candidate & {
  readonly origin: 'autosave' | 'explicit'
  readonly resolve?: (snapshot: StoredWorkspaceSnapshot) => void
  readonly reject?: (error: unknown) => void
}

const DEBOUNCE_MS = 750
const MAX_WAIT_MS = 5000

export class AutosaveController {
  private readonly repository: WorkspaceRepository
  private readonly listeners = new Set<(state: WorkspaceSaveViewState) => void>()
  private state: WorkspaceSaveViewState
  private lastCommittedKey: string | null
  private lastCommittedSnapshotId: string | null
  private candidate: Candidate | null = null
  private failedCandidate: CommitJob | null = null
  private queuedJob: CommitJob | null = null
  private inFlightKey: string | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private maxWaitTimer: ReturnType<typeof setTimeout> | null = null
  private dirtySince: number | null = null
  private deadlineExpired = false
  private encodingPending = false
  private generation = 0
  private reconciliationToken = 0
  private reconciliationPending: Promise<void> | null = null
  private running = false
  private disposed = false
  private viewportTimer: ReturnType<typeof setTimeout> | null = null
  private viewportDeadline: ReturnType<typeof setTimeout> | null = null
  private viewportDraft: (() => WorkspaceDraft) | null = null

  constructor(options: AutosaveControllerOptions) {
    this.repository = options.repository
    this.lastCommittedSnapshotId = options.initialBody?.snapshotId ?? null
    this.lastCommittedKey = options.initialBody
      ? createMaterialChangeKey(options.initialBody)
      : null
    this.state = {
      status: options.recoveredFrom ? 'recovered' : 'saved',
      lastSavedAt: options.initialBody?.savedAt ?? null,
      errorCode: null,
      recoveredFrom: options.recoveredFrom ?? null,
    }
  }

  /** Do not encode image bytes on every animation frame of viewport motion. */
  markViewportChange(createDraft: () => WorkspaceDraft): void {
    if (this.disposed) return
    this.viewportDraft = createDraft
    if (this.viewportTimer !== null) clearTimeout(this.viewportTimer)
    const flush = () => {
      const make = this.viewportDraft
      this.clearViewportSchedule()
      if (make && !this.disposed) {
        try { this.markMaterialChange(make()) } catch { this.publishError() }
      }
    }
    this.viewportTimer = setTimeout(flush, 150)
    if (this.viewportDeadline === null) this.viewportDeadline = setTimeout(flush, 1000)
    if (this.failedCandidate?.origin !== 'explicit' && this.state.status !== 'saving') this.publish({ status: 'saving', errorCode: null })
  }

  private clearViewportSchedule(): void {
    if (this.viewportTimer !== null) clearTimeout(this.viewportTimer)
    if (this.viewportDeadline !== null) clearTimeout(this.viewportDeadline)
    this.viewportTimer = null
    this.viewportDeadline = null
    this.viewportDraft = null
  }

  markMaterialChange(draft: WorkspaceDraft): void {
    this.clearViewportSchedule()
    if (this.disposed) return
    const generation = ++this.generation
    this.encodingPending = true
    this.candidate = null
    if (this.failedCandidate?.origin !== 'explicit') this.failedCandidate = null
    if (this.queuedJob?.origin === 'autosave') this.queuedJob = null
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    this.startDirtyWindow()
    if (this.failedCandidate?.origin !== 'explicit') {
      this.publish({ status: 'saving', errorCode: null })
    }
    void encodeWorkspaceSnapshot(draft).then(
      (snapshot) => {
        if (this.disposed || generation !== this.generation) return
        this.encodingPending = false
        const materialKey = createMaterialChangeKey(snapshot.body)
        if (
          materialKey === this.lastCommittedKey
          || materialKey === this.candidate?.materialKey
          || materialKey === this.queuedJob?.materialKey
          || materialKey === this.inFlightKey
        ) {
          this.clearSchedule()
          if (
            this.failedCandidate?.origin !== 'explicit'
            && !this.running
            && this.queuedJob === null
            && this.viewportDraft === null
          ) this.publish({ status: 'saved', errorCode: null })
          return
        }
        this.candidate = { snapshot, materialKey }
        this.failedCandidate = null
        this.publish({ status: 'saving', errorCode: null })
        if (this.deadlineExpired) this.flushCandidate()
        else this.scheduleDebounce()
      },
      (error: unknown) => {
        if (!this.disposed && generation === this.generation) {
          this.encodingPending = false
          this.clearSchedule()
          this.publishError(error)
        }
      },
    )
  }

  async commitNow(draft: WorkspaceDraft): Promise<StoredWorkspaceSnapshot> {
    this.clearViewportSchedule()
    this.generation += 1
    this.encodingPending = false
    this.clearSchedule()
    this.candidate = null
    this.failedCandidate = null
    const snapshot = await encodeWorkspaceSnapshot(draft)
    if (this.disposed) throw new Error('autosave-controller-disposed')
    const candidate = { snapshot, materialKey: createMaterialChangeKey(snapshot.body) }
    return new Promise<StoredWorkspaceSnapshot>((resolve, reject) => {
      this.enqueue({ ...candidate, origin: 'explicit', resolve, reject })
    })
  }

  async retry(): Promise<void> {
    const reconciliationPending = this.reconciliationPending
    if (reconciliationPending) await reconciliationPending
    if (!this.failedCandidate || this.disposed) return
    const candidate = this.failedCandidate
    this.failedCandidate = null
    await new Promise<StoredWorkspaceSnapshot>((resolve, reject) => {
      this.enqueue({ ...candidate, origin: 'explicit', resolve, reject })
    })
  }

  async reconcileAfterRollback(createDraft: () => WorkspaceDraft): Promise<void> {
    this.clearViewportSchedule()
    const failedCandidate = this.failedCandidate
    if (this.disposed || failedCandidate?.origin !== 'explicit') return
    const reconciliationToken = ++this.reconciliationToken
    const reconciliation = (async () => {
      try {
        const snapshot = await encodeWorkspaceSnapshot(createDraft())
        if (
          this.disposed
          || reconciliationToken !== this.reconciliationToken
          || this.failedCandidate !== failedCandidate
        ) return
        this.failedCandidate = {
          snapshot,
          materialKey: createMaterialChangeKey(snapshot.body),
          origin: 'explicit',
        }
      } catch {
        if (
          this.disposed
          || reconciliationToken !== this.reconciliationToken
          || this.failedCandidate !== failedCandidate
        ) return
        this.failedCandidate = null
        this.publishError()
      }
    })()
    this.reconciliationPending = reconciliation
    try {
      await reconciliation
    } finally {
      if (this.reconciliationPending === reconciliation) this.reconciliationPending = null
    }
  }

  getState(): WorkspaceSaveViewState {
    return { ...this.state }
  }

  getLastCommittedSnapshotId(): string | null {
    return this.lastCommittedSnapshotId
  }

  subscribe(listener: (state: WorkspaceSaveViewState) => void): () => void {
    if (!this.disposed) this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.clearViewportSchedule()
    this.generation += 1
    this.reconciliationToken += 1
    this.clearSchedule()
    this.candidate = null
    this.encodingPending = false
    this.queuedJob?.reject?.(new Error('autosave-controller-disposed'))
    this.queuedJob = null
    this.listeners.clear()
  }

  private startDirtyWindow(): void {
    if (this.dirtySince === null) {
      this.dirtySince = Date.now()
      this.deadlineExpired = false
      this.maxWaitTimer = setTimeout(() => {
        this.maxWaitTimer = null
        this.deadlineExpired = true
        this.flushCandidate()
      }, MAX_WAIT_MS)
    }
  }

  private scheduleDebounce(): void {
    if (this.debounceTimer !== null) clearTimeout(this.debounceTimer)
    this.debounceTimer = setTimeout(() => this.flushCandidate(), DEBOUNCE_MS)
  }

  private clearSchedule(): void {
    if (this.debounceTimer !== null) clearTimeout(this.debounceTimer)
    if (this.maxWaitTimer !== null) clearTimeout(this.maxWaitTimer)
    this.debounceTimer = null
    this.maxWaitTimer = null
    this.dirtySince = null
    this.deadlineExpired = false
  }

  private flushCandidate(): void {
    if (this.disposed || !this.candidate) return
    const candidate = this.candidate
    this.candidate = null
    this.clearSchedule()
    this.enqueue({ ...candidate, origin: 'autosave' })
  }

  private enqueue(job: CommitJob): void {
    if (this.disposed) {
      job.reject?.(new Error('autosave-controller-disposed'))
      return
    }
    if (this.running) {
      this.queuedJob?.reject?.(new Error('workspace-save-superseded'))
      this.queuedJob = job
      return
    }
    this.queuedJob = job
    void this.runQueue()
  }

  private async runQueue(): Promise<void> {
    if (this.running) return
    this.running = true
    while (this.queuedJob !== null) {
      const job = this.queuedJob
      this.queuedJob = null
      this.inFlightKey = job.materialKey
      this.publish({ status: 'saving', errorCode: null })
      try {
        await this.repository.commit(job.snapshot)
        this.lastCommittedSnapshotId = job.snapshot.body.snapshotId
        this.lastCommittedKey = job.materialKey
        this.failedCandidate = null
        if (!this.disposed && !this.hasPendingWork()) {
          this.publish({
            status: 'saved',
            lastSavedAt: job.snapshot.body.savedAt,
            errorCode: null,
            recoveredFrom: null,
          })
        } else if (!this.disposed) {
          this.publish({
            status: 'saving',
            lastSavedAt: job.snapshot.body.savedAt,
            errorCode: null,
            recoveredFrom: null,
          })
        }
        job.resolve?.(job.snapshot)
      } catch (error) {
        this.failedCandidate = job
        if (!this.disposed) this.publishError()
        job.reject?.(error)
      } finally {
        this.inFlightKey = null
      }
    }
    this.running = false
  }

  private publishError(error?: unknown): void {
    const code = error instanceof Error
      && ['unsupported-workspace-state', 'workspace-too-large'].includes(error.message)
      ? error.message : 'workspace-save-failed'
    this.publish({ status: 'error', errorCode: code })
  }

  private publish(patch: Partial<WorkspaceSaveViewState>): void {
    if (this.disposed) return
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) {
      try {
        listener({ ...this.state })
      } catch {
        // Subscribers observe save state but cannot control persistence progress.
      }
    }
  }

  private hasPendingWork(): boolean {
    return this.viewportDraft !== null
      || this.queuedJob !== null
      || this.candidate !== null
      || this.encodingPending
      || this.dirtySince !== null
  }
}
