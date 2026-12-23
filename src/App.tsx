import {SavedAttachmentFailure,isSavedAttachmentFailure,savedAttachmentFailureMessage} from './attachments/savedAttachmentFailure'
import {useUiLanguage} from './i18n/language'
import { preferenceStorage } from './shared/preferenceStorage'
import { encodeWorkspaceSnapshot } from './board/workspaceCodec'
import {pdfError} from './preview/pdfLimits'
import {officePreviewAdapter} from './preview/officePreviewAdapter'
import {documentFormat} from './preview/documentFormat'
import {pdfPreviewAdapter} from './preview/pdfPreviewAdapter'
import {pdfPageDataUrl,insertPdfPage,documentSource} from './editor/insertPdfPage'
import { createMeetingModifyRuntime } from './meeting/meetingModifyRuntime'
import { LAYOUT_KEY, readLayout, type Layout } from './editor/layoutPreferences'
import { EditorToolbar } from './editor/EditorToolbar'
import { TableCanvas } from './editor/TableCanvas'
import { PdfCanvasControls } from './editor/PdfCanvasControls'
import {DocumentAnchorControls} from './editor/DocumentAnchorControls'
import {SpreadsheetCanvas} from './editor/SpreadsheetCanvas'
import {insertSpreadsheet,spreadsheetSource} from './editor/spreadsheetElement'
import {isSpreadsheet} from './preview/spreadsheetFormat'
import {spreadsheetImportError} from './preview/spreadsheetError'
import { tableFilesForSnapshot } from './editor/tableFiles'
import { EditorHelp } from './editor/EditorHelp'
import { FontControlLabels } from './editor/FontControlLabels'
import { MouseWheelBehavior } from './editor/MousePreferences'
import { CtrlSelection } from './editor/CtrlSelection'
import { HandPan } from './editor/HandPan'
import { createSceneChangeClassifier } from './editor/sceneChangeKind'
import { createMeetingUndoRuntime } from './meeting/meetingUndoRuntime'
import { createUndoRecorder } from './meeting/meetingUndoRecorder'
import { MeetingUndoPanel } from './meeting/MeetingUndoPanel'
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react'
import { Excalidraw, MainMenu, getCommonBounds, CaptureUpdateAction } from '@excalidraw/excalidraw'
import { Glyph, KeyPoints, Objects, rail, type Dock } from './WorkspacePanels'
import { SharedBoardNameContext, SharedFileMenuContext } from './shared/SharedFileMenu'
import { SourceCardPanel } from './attachments/SourceCardPanel'
import type { AttachmentRepository } from './attachments/attachmentRepository'
import { IndexedDbAttachmentRepository } from './attachments/indexedDbAttachmentRepository'
import { GenerationAttachmentRepository } from './attachments/generationAttachmentRepository'
import { importAttachment } from './attachments/importAttachment'
import { safeDisplayFileName } from './attachments/safeDisplayFileName'
import { AutosaveController, type WorkspaceSaveViewState } from './board/autosaveController'
import { BoardStore, type BoardState, type KeyPointKind } from './board/boardStore'
import { IndexedDbWorkspaceRepository } from './board/indexedDbWorkspaceRepository'
import { IndexedDbGenerationRepository } from './board/indexedDbGenerationRepository'
import { migrateGeneration } from './board/generationMigration'
import { GenerationWorkspaceRepository } from './board/generationWorkspaceRepository'
import type { GenerationPointer, GenerationRepository } from './board/generationTypes'
import type { WorkspaceDraft } from './board/workspaceCodec'
import type { WorkspaceRepository } from './board/workspaceRepository'
import { recoverWorkspace, type WorkspaceRecoveryResult } from './board/workspaceRecovery'
import { DevelopmentDiagnosticsPanel } from './diagnostics/DevelopmentDiagnosticsPanel'
import {
  DevelopmentFaultController,
  prepareVerifiedDownload,
  sha256Hex,
  shouldEnableDevelopmentDiagnostics,
  updateMissingBinarySimulation,
} from './diagnostics/developmentDiagnostics'
import { BoardBridge } from './mcp/boardBridge'
import { CheckpointConnectionPanel } from './checkpoints/CheckpointConnectionPanel'
import { createCheckpointClient, type CheckpointClient } from './checkpoints/checkpointClient'
import { createCheckpointCoordinator } from './checkpoints/checkpointCoordinator'
import { readVerifiedCheckpoint } from './checkpoints/checkpointCoordinator'
import { createCheckpointPreview, type CheckpointPreview } from './checkpoints/checkpointPreview'
import { HistoryPanel, type HistoryPreviewView, type HistoryRowView } from './checkpoints/HistoryPanel'
import {
  createAutomaticCheckpointScheduler,
  type AutomaticCheckpointViewState,
} from './checkpoints/automaticCheckpointScheduler'
import { createAutomaticCheckpointPendingStore } from './checkpoints/automaticCheckpointPendingStore'
import { AutomaticCheckpointStatus } from './checkpoints/AutomaticCheckpointStatus'
import {
  createRestoreCoordinator, type RestoreView, type ReturnAvailability,
} from './checkpoints/restoreCoordinator'
import {
  refreshReturnAvailability,
  RETURN_AVAILABILITY_RETRY_DELAYS_MS,
} from './checkpoints/returnAvailabilityRefresh'
import { imagePreviewAdapter } from './preview/imagePreviewAdapter'
import { PreviewRegistry, type RegistryResult } from './preview/previewRegistry'
import { textPreviewAdapter } from './preview/textPreviewAdapter'
import type { TextRange } from './preview/previewTypes'
import { createEditorHistoryAdapter, type UndoConflictView } from './editor/editorHistoryAdapter'
import type { PublicHistoryApi } from './editor/editorHistoryTypes'
import { UndoConflictDialog } from './editor/UndoConflictDialog'
import { MeetingPanel } from './meeting/MeetingPanel'
import { createMeetingAddRuntime } from './meeting/meetingAddRuntime'
import { createMeetingReadHost, type MeetingConnectionAdapter, type MeetingConnectionState } from './meeting/meetingReadHost'
import { meetingEntryErrorMessage, type MeetingBrowserClient } from './meeting/meetingClient'
import './styles.css'
import './workspace.css'
import '@excalidraw/excalidraw/index.css'

const kindLabels: Record<KeyPointKind, string> = {
  decision: '暫定結論',
  question: '待確認問題',
  todo: '下一步',
  proposal: '新方案',
}

const EXCALIDRAW_UI_OPTIONS = Object.freeze({
  canvasActions: Object.freeze({ loadScene: false, saveAsImage: true }),
})

type BaseExcalidrawApi = Parameters<
  NonNullable<ComponentProps<typeof Excalidraw>['excalidrawAPI']>
>[0]
function isPublicHistoryApi(value: unknown): value is PublicHistoryApi {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<Record<keyof PublicHistoryApi, unknown>>
  return typeof candidate.prepare === 'function'
    && typeof candidate.cancel === 'function'
    && typeof candidate.commit === 'function'
    && typeof candidate.onCommitted === 'function'
    && typeof candidate.onRequest === 'function'
    && typeof candidate.getCursor === 'function'
}

const publicAppErrorCodes = new Set([
  'indexeddb-read-failed',
  'local-storage-denied',
  'storage-read-failed',
  'unsupported-board-state',
])

const nativeDOMExceptionPrototype = DOMException.prototype
const nativeDOMExceptionMessageGetter = Object.getOwnPropertyDescriptor(
  nativeDOMExceptionPrototype,
  'message',
)?.get

export type AppStorage = Pick<Storage, 'getItem' | 'setItem'> | Map<string, string>

export type AppProps = {
  storage?: AppStorage
  attachmentRepository?: AttachmentRepository
  workspaceRepository?: WorkspaceRepository
  persistBoard?: (board: BoardState) => void | Promise<void>
  checkpointClient?: CheckpointClient
  generationRepository?: GenerationRepository
  reload?: () => void
  meetingAdapter?: MeetingConnectionAdapter
  meetingClient?: MeetingBrowserClient
  meetingClientFactory?: (generationId: string) => MeetingBrowserClient
  meetingGrantTtlMs?: number
  meetingWorkspaceId?: string
}

function getBrowserStorage(): Storage {
  return window.localStorage
}

function errorMessage(cause: unknown, fallback: string): string {
  try {
    if ((typeof cause !== 'object' && typeof cause !== 'function') || cause === null) {
      return fallback
    }
    const descriptor = Object.getOwnPropertyDescriptor(cause, 'message')
    if (descriptor && !('value' in descriptor)) return fallback
    const ownMessage = descriptor && 'value' in descriptor ? descriptor.value : undefined
    const message = descriptor
      ? ownMessage
      : Object.getPrototypeOf(cause) === nativeDOMExceptionPrototype
        && nativeDOMExceptionMessageGetter
        ? nativeDOMExceptionMessageGetter.call(cause)
        : undefined
    if (typeof message === 'string' && publicAppErrorCodes.has(message)) return message
  } catch {
    // Unknown errors cannot expand the public UI error-code contract.
  }
  return fallback
}

function createSnapshotId(): string {
  return globalThis.crypto.randomUUID()
}

function sameStringSet(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  return left.size === right.size && [...left].every((value) => right.has(value))
}

export interface RuntimeMutationGate {
  run<T>(operation: () => Promise<T>): Promise<T>
  freezeAndDrain(): Promise<void>
  resume(): void
  quiesce(): void
  isFrozen(): boolean
}

export function createRuntimeMutationGate(): RuntimeMutationGate {
  const inFlight = new Set<Promise<unknown>>()
  let frozen = false
  let quiesced = false
  return Object.freeze({
    run<T>(operation: () => Promise<T>): Promise<T> {
      if (frozen || quiesced) return Promise.reject(new Error('workspace-frozen'))
      let tracked!: Promise<T>
      try { tracked = Promise.resolve(operation()) }
      catch (error) { tracked = Promise.reject(error) }
      inFlight.add(tracked)
      void tracked.finally(() => { inFlight.delete(tracked) }).catch(() => undefined)
      return tracked
    },
    async freezeAndDrain(): Promise<void> {
      frozen = true
      while (inFlight.size > 0) await Promise.allSettled([...inFlight])
    },
    resume(): void { if (!quiesced) frozen = false },
    quiesce(): void { frozen = true; quiesced = true },
    isFrozen(): boolean { return frozen || quiesced },
  })
}

export default function App({
  storage, attachmentRepository, workspaceRepository, persistBoard, checkpointClient,
  generationRepository, reload, meetingAdapter, meetingClient, meetingClientFactory, meetingGrantTtlMs, meetingWorkspaceId,
}: AppProps = {}) {
  let resolvedStorage: AppStorage
  try {
    resolvedStorage = storage ?? getBrowserStorage()
  } catch (cause) {
    return <main className="app-shell"><p role="alert">{errorMessage(cause, 'board-load-failed')}</p></main>
  }

  return (
    <ResolvedApp
      storage={resolvedStorage}
      attachmentRepository={attachmentRepository}
      workspaceRepository={workspaceRepository}
      persistBoard={persistBoard}
      checkpointClient={checkpointClient}
      generationRepository={generationRepository}
      reload={reload}
      meetingAdapter={meetingAdapter}
      meetingClient={meetingClient}
      meetingClientFactory={meetingClientFactory}
      meetingGrantTtlMs={meetingGrantTtlMs}
      meetingWorkspaceId={meetingWorkspaceId}
      diagnosticsEnabled={shouldEnableDevelopmentDiagnostics(
        import.meta.env.DEV,
        window.location.search,
      )}
    />
  )
}

type ResolvedAppProps = {
  storage: AppStorage
  attachmentRepository?: AttachmentRepository
  workspaceRepository?: WorkspaceRepository
  diagnosticsEnabled: boolean
  persistBoard?: (board: BoardState) => void | Promise<void>
  checkpointClient?: CheckpointClient
  generationRepository?: GenerationRepository
  reload?: () => void
  meetingAdapter?: MeetingConnectionAdapter
  meetingClient?: MeetingBrowserClient
  meetingClientFactory?: (generationId: string) => MeetingBrowserClient
  meetingGrantTtlMs?: number
  meetingWorkspaceId?: string
}

function ResolvedApp({
  storage, attachmentRepository, workspaceRepository, diagnosticsEnabled, persistBoard,
  checkpointClient, generationRepository, reload, meetingAdapter, meetingClient, meetingClientFactory, meetingGrantTtlMs,
  meetingWorkspaceId,
}: ResolvedAppProps) {
  const legacyRepository = useMemo(
    () => attachmentRepository ?? new IndexedDbAttachmentRepository(),
    [attachmentRepository],
  )
  const legacyWorkspace = useMemo(
    () => workspaceRepository ?? new IndexedDbWorkspaceRepository(),
    [workspaceRepository],
  )
  const generations = useMemo(() => generationRepository ?? (
    attachmentRepository === undefined && workspaceRepository === undefined
      ? new IndexedDbGenerationRepository()
      : null
  ), [attachmentRepository, generationRepository, workspaceRepository])
  const checkpoints = useMemo(
    () => checkpointClient ?? createCheckpointClient(),
    [checkpointClient],
  )
  const instance = useRef({ storage, repository: legacyRepository, workspace: legacyWorkspace, generations, key: 0 })
  if (
    instance.current.storage !== storage
    || instance.current.repository !== legacyRepository
    || instance.current.workspace !== legacyWorkspace
    || instance.current.generations !== generations
  ) {
    instance.current = {
      storage,
      repository: legacyRepository,
      workspace: legacyWorkspace,
      generations,
      key: instance.current.key + 1,
    }
  }

  if (generations) return (
    <GenerationBootstrap
      key={instance.current.key}
      storage={storage}
      legacyRepository={legacyRepository}
      legacyWorkspace={legacyWorkspace}
      generations={generations}
      diagnosticsEnabled={diagnosticsEnabled}
      persistBoard={persistBoard}
      checkpointClient={checkpoints}
      reload={reload}
      meetingAdapter={meetingAdapter}
      meetingClient={meetingClient}
      meetingClientFactory={meetingClientFactory}
      meetingGrantTtlMs={meetingGrantTtlMs}
      meetingWorkspaceId={meetingWorkspaceId}
    />
  )
  return (
    <WorkspaceBootstrap
      key={instance.current.key}
      storage={storage}
      repository={legacyRepository}
      workspaceRepository={legacyWorkspace}
      diagnosticsEnabled={diagnosticsEnabled}
      persistBoard={persistBoard}
      checkpointClient={checkpoints}
      reload={reload}
      meetingAdapter={meetingAdapter}
      meetingClient={meetingClient}
      meetingClientFactory={meetingClientFactory}
      meetingGrantTtlMs={meetingGrantTtlMs}
      meetingWorkspaceId={meetingWorkspaceId}
    />
  )
}

type GenerationBootstrapProps = {
  storage: AppStorage
  legacyRepository: AttachmentRepository
  legacyWorkspace: WorkspaceRepository
  generations: GenerationRepository
  diagnosticsEnabled: boolean
  persistBoard?: (board: BoardState) => void | Promise<void>
  checkpointClient: CheckpointClient
  reload?: () => void
  meetingAdapter?: MeetingConnectionAdapter
  meetingClient?: MeetingBrowserClient
  meetingClientFactory?: (generationId: string) => MeetingBrowserClient
  meetingGrantTtlMs?: number
  meetingWorkspaceId?: string
}

function GenerationBootstrap(props: GenerationBootstrapProps) {
  const [pointer, setPointer] = useState<GenerationPointer | null>(null)
  const [fatalError, setFatalError] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    void migrateGeneration({
      repository: props.generations,
      legacyWorkspace: props.legacyWorkspace,
      legacyAttachments: props.legacyRepository,
      legacyStorage: props.storage,
      now: () => new Date(),
      createId: createSnapshotId,
    }).then(
      (value) => { if (active) setPointer(value) },
      () => { if (active) setFatalError('generation-migration-failed') },
    )
    return () => { active = false }
  }, [props.generations, props.legacyRepository, props.legacyWorkspace, props.storage])
  const workspace = useMemo(() => pointer
    ? new GenerationWorkspaceRepository(props.generations, pointer.activeGenerationId)
    : null, [pointer, props.generations])
  const repository = useMemo(() => pointer
    ? new GenerationAttachmentRepository(props.generations, pointer.activeGenerationId)
    : null, [pointer, props.generations])
  if (fatalError) return <main className="app-shell"><p role="alert">{fatalError}</p></main>
  if (!pointer || !workspace || !repository) {
    return <main className="app-shell loading-state"><p role="status">Loading workspace…</p></main>
  }
  return <WorkspaceBootstrap
    storage={props.storage}
    repository={repository}
    workspaceRepository={workspace}
    diagnosticsEnabled={props.diagnosticsEnabled}
    persistBoard={props.persistBoard}
    checkpointClient={props.checkpointClient}
    generationRepository={props.generations}
    reload={props.reload}
    meetingAdapter={props.meetingAdapter}
    meetingClient={props.meetingClient}
    meetingClientFactory={props.meetingClientFactory}
    meetingGrantTtlMs={props.meetingGrantTtlMs}
    meetingWorkspaceId={props.meetingWorkspaceId}
    generationId={pointer.activeGenerationId}
  />
}

type WorkspaceBootstrapProps = {
  storage: AppStorage
  repository: AttachmentRepository
  workspaceRepository: WorkspaceRepository
  diagnosticsEnabled: boolean
  persistBoard?: (board: BoardState) => void | Promise<void>
  checkpointClient: CheckpointClient
  generationRepository?: GenerationRepository
  reload?: () => void
  meetingAdapter?: MeetingConnectionAdapter
  meetingClient?: MeetingBrowserClient
  meetingClientFactory?: (generationId: string) => MeetingBrowserClient
  meetingGrantTtlMs?: number
  meetingWorkspaceId?: string
  generationId?: string
}

function WorkspaceBootstrap(props: WorkspaceBootstrapProps) {
  const [recovery, setRecovery] = useState<WorkspaceRecoveryResult | null>(null)
  const [fatalError, setFatalError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void recoverWorkspace({
      repository: props.workspaceRepository,
      legacyStorage: props.storage,
      attachmentRepository: props.repository,
      now: () => new Date(),
      createId: createSnapshotId,
    }).then(
      (result) => { if (active) setRecovery(result) },
      (cause) => { if (active) setFatalError(errorMessage(cause, 'workspace-recovery-failed')) },
    )
    return () => { active = false }
  }, [props.repository, props.storage, props.workspaceRepository])

  if (fatalError) {
    return <main className="app-shell"><p role="alert">{fatalError}</p></main>
  }
  if (!recovery) {
    return <main className="app-shell loading-state"><p role="status">Loading workspace…</p></main>
  }
  return <AppInstance {...props} recovery={recovery} />
}

type AppInstanceProps = {
  storage: AppStorage
  repository: AttachmentRepository
  workspaceRepository: WorkspaceRepository
  recovery: WorkspaceRecoveryResult
  diagnosticsEnabled: boolean
  persistBoard?: (board: BoardState) => void | Promise<void>
  checkpointClient: CheckpointClient
  generationRepository?: GenerationRepository
  reload?: () => void
  meetingAdapter?: MeetingConnectionAdapter
  meetingClient?: MeetingBrowserClient
  meetingClientFactory?: (generationId: string) => MeetingBrowserClient
  meetingGrantTtlMs?: number
  meetingWorkspaceId?: string
  generationId?: string
}

function canvasSources(elements:readonly unknown[]){
  const ids=new Set<string>()
  for(const item of elements){
    const element=item as {type?:string;isDeleted?:boolean;customData?:Record<string,unknown>}
    if(element?.type!=='image'||element.isDeleted)continue
    const id=(documentSource(element)??spreadsheetSource(element))?.attachmentId
    if(typeof id==='string')ids.add(id)
  }
  return ids
}

function AppInstance({
  storage, repository, workspaceRepository, recovery, diagnosticsEnabled,
  persistBoard: persistBoardOverride, checkpointClient, generationRepository, reload,
  meetingAdapter: meetingAdapterOverride, meetingClient: meetingClientOverride, meetingClientFactory, meetingGrantTtlMs,
  meetingWorkspaceId, generationId,
}: AppInstanceProps) {
  const sharedFileMenu = useContext(SharedFileMenuContext)
  // Preserve tunnel children across unrelated editor/status updates.
  const mainMenu = useMemo(() => (sharedFileMenu && <MainMenu>
              <MainMenu.ItemCustom>{sharedFileMenu}</MainMenu.ItemCustom>
              <MainMenu.Separator />
              <MainMenu.DefaultItems.LoadScene />
              <MainMenu.DefaultItems.SaveToActiveFile />
              <MainMenu.DefaultItems.Export />
              <MainMenu.DefaultItems.SaveAsImage />
              <MainMenu.DefaultItems.SearchMenu />
              <MainMenu.DefaultItems.Help />
              <MainMenu.DefaultItems.ClearCanvas />
              <MainMenu.Separator />
              <MainMenu.Group title="Excalidraw links"><MainMenu.DefaultItems.Socials /></MainMenu.Group>
              <MainMenu.Separator />
              <MainMenu.DefaultItems.ToggleTheme />
              <MainMenu.DefaultItems.ChangeCanvasBackground />
            </MainMenu>), [sharedFileMenu])
  type ReadyPreview = Extract<RegistryResult, { status: 'ready' }>
  const [dock, setDock] = useState<Dock>(
    meetingAdapterOverride || meetingClientOverride || meetingClientFactory ? 'ai' : 'notes')
  const boardName = useContext(SharedBoardNameContext)
  const [historySlot, setHistorySlot] = useState<HTMLDivElement | null>(null)
  const layoutRoot = useRef<HTMLElement>(null)
  const documentImports=useRef(new Set<AbortController>())
  const canvasImportBusy = useRef(false)
  const [documentImporting,setDocumentImporting]=useState(false)
  const [canvasImportError, setCanvasImportError] = useState<string | null>(null)
  const {language:canvasLanguage,setLanguage:setCanvasLanguage,t}=useUiLanguage()
  const [layout, setLayout] = useState<Layout>(() => {
    try {
      const initial = readLayout(preferenceStorage)
      if (dock === 'ai') initial.collapsed = false
      else if (window.matchMedia?.('(max-width: 620px)')?.matches) initial.collapsed = true
      return initial
    } catch { return { collapsed: false, position: null, pinned: true } }
  })
  // A phone or meeting launch can override presentation without changing the desktop preference.
  const initialLayout = useRef(layout)
  useEffect(() => {
    if (layout === initialLayout.current || window.matchMedia?.('(max-width: 620px)')?.matches) return
    try { preferenceStorage.setItem(LAYOUT_KEY, JSON.stringify(layout)) } catch { /* Layout remains usable without storage. */ }
  }, [layout])
  const active = useRef(true)
  const meetingGenerationId = generationId ?? recovery.body.snapshotId
  const [factoryMeetingClient, setFactoryMeetingClient] = useState<Readonly<{
    factory: NonNullable<AppInstanceProps['meetingClientFactory']>
    generationId: string
    client: MeetingBrowserClient
  }> | null>(null)
  useEffect(() => {
    if (meetingClientOverride || !meetingClientFactory) return
    let client: MeetingBrowserClient
    try {
      client = meetingClientFactory(meetingGenerationId)
    } catch {
      setFactoryMeetingClient(null)
      return
    }
    setFactoryMeetingClient({ factory: meetingClientFactory, generationId: meetingGenerationId, client })
    return () => {
      let cancellation: Promise<void> | undefined
      try { cancellation = client.cancelPendingGrant?.() } catch { cancellation = undefined }
      if (!cancellation) { client.dispose(); return }
      void cancellation.catch(() => undefined).finally(() => { client.dispose() })
    }
  }, [meetingClientFactory, meetingClientOverride, meetingGenerationId])
  const meetingClient = meetingClientOverride ?? (
    factoryMeetingClient?.factory === meetingClientFactory && factoryMeetingClient?.generationId === meetingGenerationId
      ? factoryMeetingClient.client : undefined
  )
  const [meetingClientRevision, setMeetingClientRevision] = useState(0)
  const meetingClientRef = useRef(meetingClient)
  const meetingAdapter = useMemo(() => meetingAdapterOverride ?? meetingClient?.getAdapter() ?? undefined,
    [meetingAdapterOverride, meetingClient, meetingClientRevision])
  const meetingClientGrantEpoch = useRef(0)
  const pendingClientGrant = useRef<Readonly<{
    client: MeetingBrowserClient
    adapter: MeetingConnectionAdapter
    epoch: number
  }> | null>(null)
  const clientGrantAttempt = useRef<Readonly<{ client: MeetingBrowserClient; epoch: number }> | null>(null)
  const meetingClientLifecycle = useRef(0)
  const meetingAutoPausedForDisconnect = useRef(false)
  if (meetingClientRef.current !== meetingClient) {
    meetingClientRef.current = meetingClient
    meetingClientGrantEpoch.current += 1
    pendingClientGrant.current = null
  }
  const [mutationGate] = useState(createRuntimeMutationGate)
  const [runtimeFrozen, setRuntimeFrozen] = useState(false)
  const [historyApi, setHistoryApi] = useState<PublicHistoryApi | null>(null)
  const historyAdapterRef = useRef<ReturnType<typeof createEditorHistoryAdapter> | null>(null)
  const modificationRuntimeRef = useRef<ReturnType<typeof createMeetingModifyRuntime> | null>(null)
  const additionRuntimeRef = useRef<ReturnType<typeof createMeetingAddRuntime> | null>(null)
  const undoRuntimeRef = useRef<ReturnType<typeof createMeetingUndoRuntime> | null>(null)
  const excalidrawApiRef = useRef<BaseExcalidrawApi | null>(null)
  const [undoConflictView, setUndoConflictView] = useState<UndoConflictView | null>(null)
  const [store] = useState(() => new BoardStore(undefined, recovery.body.boardState))
  const [bridge] = useState(() => new BoardBridge(store))
  const [board, setBoard] = useState(store.getBoard())
  const [diagnosticFaults] = useState(
    () => diagnosticsEnabled ? new DevelopmentFaultController() : null,
  )
  const [autosave] = useState(() => new AutosaveController({
    repository: diagnosticFaults ? {
      readLatest: () => workspaceRepository.readLatest(),
      readPreviousKnownGood: () => workspaceRepository.readPreviousKnownGood(),
      commit: async (snapshot) => {
        if (diagnosticFaults.consumeWorkspaceQuotaFailure()) {
          throw new Error('workspace-quota-like-failure')
        }
        await workspaceRepository.commit(snapshot)
      },
    } : workspaceRepository,
    initialBody: recovery.body,
    ...(recovery.recovered ? { recoveredFrom: recovery.source } : {}),
  }))
  const autosaveLifecycle = useRef(0)
  const automaticCheckpointLifecycle = useRef(0)
  const [saveState, setSaveState] = useState<WorkspaceSaveViewState>(autosave.getState())
  const [recoveryNotice, setRecoveryNotice] = useState(
    recovery.recovered ? recovery.source : null,
  )
  const sequence = useRef(recovery.body.sequence)
  const parentSnapshotId = useRef<string | null>(recovery.body.snapshotId)
  const scene = useRef({
    elements: recovery.body.scene.elements as readonly unknown[],
    appState: recovery.body.scene.appState as unknown,
    files: recovery.body.scene.files as unknown,
  })
  const [canvasIds,setCanvasIds]=useState(()=>canvasSources(scene.current.elements))
  const initialMeetingState = useMemo<MeetingConnectionState>(() => meetingAdapter?.getState() ?? {
    connection: 'disconnected', permission: 'none',
  }, [meetingAdapter])
  const [meetingConnectionState, setMeetingConnectionState] = useState(initialMeetingState)
  const meetingConnectionStateRef = useRef(initialMeetingState)
  meetingConnectionStateRef.current = meetingConnectionState
  const meetingAdapterRef = useRef(meetingAdapter)
  meetingAdapterRef.current = meetingAdapter
  const meetingAdapterLifecycle = useRef(0)
  const [meetingRevision, setMeetingRevision] = useState(0)
  const [meetingRemoteAckPending, setMeetingRemoteAckPending] = useState(false)
  const [meetingControlError, setMeetingControlError] = useState<string | null>(null)
  const meetingOperationEpoch = useRef(0)
  const meetingLifecycle = useRef(0)
  const meetingHost = useMemo(() => meetingAdapter ? createMeetingReadHost({
    workspaceId: meetingAdapter.identity.workspaceId,
    meetingId: meetingAdapter.identity.meetingId,
    generationId: generationId ?? recovery.body.snapshotId,
    ownerInstanceId: createSnapshotId(),
    now: () => Date.now(),
    createId: createSnapshotId,
    repositoryForGeneration: () => repository,
    captureCommitted: () => {
      const currentSaveState = autosave.getState()
      if (currentSaveState.status === 'saving' || currentSaveState.status === 'error') throw new Error('workspace-busy')
      const elementBounds: Record<string, readonly [number, number, number, number]> = Object.create(null)
      for (const element of scene.current.elements as readonly { id: string; isDeleted?: boolean }[]) {
        if (element.isDeleted) continue
        const [x1, y1, x2, y2] = getCommonBounds([element] as never)
        elementBounds[element.id] = Object.freeze([x1, y1, x2, y2])
      }
      return { draft: { boardState: store.getBoard(), elements: scene.current.elements,
        appState: scene.current.appState, files: scene.current.files }, elementBounds: Object.freeze(elementBounds) }
    },
  }) : null, [autosave, generationId, meetingAdapter, recovery.body.snapshotId, repository, store])
  const meetingHostRef = useRef(meetingHost)
  meetingHostRef.current = meetingHost
  const initialData = useMemo(() => ({
    elements: recovery.body.scene.elements,
    appState: recovery.body.scene.appState,
    files: recovery.body.scene.files,
  } as NonNullable<ComponentProps<typeof Excalidraw>['initialData']>), [recovery.body.scene])
  const [focusHint, setFocusHint] = useState('尚未選取；目前焦點只作為注意提示，不代表讀取授權。')
  const [error, setError] = useState<string | null>(null)
  const [reconciliationError, setReconciliationError] = useState<string | null>(null)
  const [actualMissingAttachmentIds, setActualMissingAttachmentIds]
    = useState<ReadonlySet<string>>(() => new Set())
  const [simulatedMissingAttachmentIds, setSimulatedMissingAttachmentIds]
    = useState<ReadonlySet<string>>(() => new Set())
  const simulatedMissingAttachmentIdsRef = useRef(simulatedMissingAttachmentIds)
  simulatedMissingAttachmentIdsRef.current = simulatedMissingAttachmentIds
  const unavailableAttachmentIds = useMemo(
    () => new Set([...actualMissingAttachmentIds, ...simulatedMissingAttachmentIds]),
    [actualMissingAttachmentIds, simulatedMissingAttachmentIds],
  )
  const registry = useMemo(
    () => new PreviewRegistry([imagePreviewAdapter, textPreviewAdapter, pdfPreviewAdapter, officePreviewAdapter]),
    [],
  )
  const [previews, setPreviews] = useState<Record<string, ReadyPreview>>({})
  const previewsRef = useRef(previews)
  previewsRef.current = previews
  const previewGeneration = useRef(new Map<string, number>())
  const [historyRows, setHistoryRows] = useState<readonly HistoryRowView[]>([])
  const [historyPreview, setHistoryPreview] = useState<HistoryPreviewView | null>(null)
  const historyPreviewRef = useRef<CheckpointPreview | null>(null)
  const historyRequest = useRef(0)
  const [restoreView, setRestoreView] = useState<RestoreView>({ state: 'idle', error: null })
  const [historyRevision, setHistoryRevision] = useState(0)
  const [checkpointPanelRevision, setCheckpointPanelRevision] = useState(0)
  const [automaticCheckpointView, setAutomaticCheckpointView]
    = useState<AutomaticCheckpointViewState>({
      status: 'blocked', firstFailureAt: null, lastAttemptAt: null, errorCode: null,
    })
  const [returnAvailability, setReturnAvailability] = useState<ReturnAvailability>({
    available: false, error: 'safety-return-unavailable',
  })
  const refreshHistory = useCallback(() => {
    if (active.current) setHistoryRevision((value) => value + 1)
  }, [])

  const createDraft = useCallback((nextBoard: BoardState): WorkspaceDraft => ({
    boardState: nextBoard,
    elements: scene.current.elements,
    appState: scene.current.appState,
    files: tableFilesForSnapshot(scene.current.elements,scene.current.files),
    reason: 'autosave',
    parentSnapshotId: parentSnapshotId.current,
    sequence: ++sequence.current,
    now: new Date(),
    snapshotId: createSnapshotId(),
  }), [])

  const commitCurrentWorkspace = useCallback(async () => {
    const saved = await autosave.commitNow(createDraft(store.getBoard()))
    parentSnapshotId.current = saved.body.snapshotId
    return saved
  }, [autosave, createDraft, store])

  useEffect(() => generationRepository?.setCurrentWorkspaceFlusher?.(commitCurrentWorkspace), [generationRepository, commitCurrentWorkspace])

  useEffect(() => generationRepository?.setCurrentSnapshotProvider?.(
    () => encodeWorkspaceSnapshot(createDraft(store.getBoard())),
  ), [generationRepository, createDraft, store])

  useEffect(() => {
    if (!meetingHost || !meetingAdapter) return
    const available = () => {
      const api = excalidrawApiRef.current
      if (!active.current || mutationGate.isFrozen() || !api || !historyAdapterRef.current) return false
      const state = api.getAppState()
      return !state.newElement && !state.resizingElement && !state.multiElement && !state.editingTextElement &&
        !state.editingLinearElement && !state.croppingElementId && !state.selectedElementsAreBeingDragged
    }
    const runtimeOptions: Parameters<typeof createMeetingAddRuntime>[0] = {
      ownerToken: crypto.randomUUID(),
      workspaceId: meetingAdapter.identity.workspaceId, generationId: generationId ?? recovery.body.snapshotId,
      store, repository, storage: window.localStorage, locks: navigator.locks,
      api: () => excalidrawApiRef.current, history: () => historyAdapterRef.current, available,
      captureGuard: () => {
        const before = scene.current
        const boardKey = JSON.stringify(store.getBoard())
        const cursor = historyAdapterRef.current?.getAiWriteExpectation()
        return () => available() && before === scene.current && boardKey === JSON.stringify(store.getBoard()) &&
          JSON.stringify(cursor) === JSON.stringify(historyAdapterRef.current?.getAiWriteExpectation())
      },
      verifyLatest: async () => {
        if (autosave.getState().status === 'error') return false
        const latest = await workspaceRepository.readLatest()
        if (!latest) return true
        // Pending local edits are validated against read dependencies below. Only
        // an unfamiliar persisted head indicates another writer here.
        return latest.body.snapshotId === autosave.getLastCommittedSnapshotId()
      },
      save: async () => (await commitCurrentWorkspace()).body.snapshotId,
      run: operation => mutationGate.run(operation),
      changed: () => {
        const api = excalidrawApiRef.current
        if (api) scene.current = {elements:api.getSceneElementsIncludingDeleted(),appState:api.getAppState(),files:api.getFiles()}
        if (active.current) { setBoard(store.getBoard()); setMeetingRevision(value => value + 1) }
      },
    }
    const undoRuntime = createMeetingUndoRuntime({...runtimeOptions, ownerToken:runtimeOptions.ownerToken!,
      available:()=>available() && meetingHost.permission().permission === 'active'})
    undoRuntimeRef.current = undoRuntime
    const undoRecorder = createUndoRecorder(undoRuntime.journal,()=>{
      const api=excalidrawApiRef.current
      if(!api)throw Error('editor-unavailable')
      return {elements:api.getSceneElementsIncludingDeleted(),board:store.getBoard(),files:api.getFiles()}
    })
    const runtime = createMeetingAddRuntime({...runtimeOptions,undoRecorder})
    const modification = createMeetingModifyRuntime({...runtimeOptions,undoRecorder, available: () => active.current && !mutationGate.isFrozen() && !!excalidrawApiRef.current && !!historyAdapterRef.current})
    modificationRuntimeRef.current = modification
    const unregisterModification = meetingHost.registerModification(modification.handler)
    additionRuntimeRef.current = runtime
    const unregister = meetingHost.registerAddition(runtime.handler)
    return () => { undoRuntime.dispose();if(undoRuntimeRef.current===undoRuntime)undoRuntimeRef.current=null;unregisterModification(); modification.dispose(); if (modificationRuntimeRef.current === modification) modificationRuntimeRef.current = null; unregister(); runtime.dispose(); if (additionRuntimeRef.current === runtime) additionRuntimeRef.current = null }
  }, [meetingHost, meetingAdapter, generationId, recovery.body.snapshotId, store, repository, autosave, workspaceRepository, mutationGate, createDraft, commitCurrentWorkspace])

  const checkpointCoordinator = useMemo(() => createCheckpointCoordinator({
    commitCurrent: commitCurrentWorkspace,
    attachments: repository,
    client: checkpointClient,
  }), [checkpointClient, commitCurrentWorkspace, repository])

  const automaticCheckpointPendingStore = useMemo(
    () => createAutomaticCheckpointPendingStore(storage, () => checkpointClient.getProjectId()),
    [checkpointClient, storage],
  )

  const automaticCheckpointScheduler = useMemo(() => generationRepository
    ? createAutomaticCheckpointScheduler({
        captureStableWorkspace: () => mutationGate.run(commitCurrentWorkspace),
        attempt: (input) => mutationGate.run(async () => {
          const diagnosticFailure = diagnosticFaults?.readAutomaticCheckpointFailure()
          if (diagnosticFailure) throw new Error(diagnosticFailure)
          await checkpointCoordinator.createAutomatic(input)
          if (active.current) setCheckpointPanelRevision((value) => value + 1)
        }),
        pendingStore: automaticCheckpointPendingStore,
        monotonicNow: diagnosticFaults
          ? () => performance.now() + diagnosticFaults.automaticCheckpointWarningOffsetMs()
          : undefined,
      })
    : null, [automaticCheckpointPendingStore, checkpointCoordinator, commitCurrentWorkspace,
      diagnosticFaults, generationRepository, mutationGate])

  const connectionCheckpointClient = useMemo<CheckpointClient>(() => ({
    getProjectId: () => checkpointClient.getProjectId(),
    createChallenge: () => checkpointClient.createChallenge(),
    pair: (input) => checkpointClient.pair(input),
    claimControl: (takeover) => checkpointClient.claimControl(takeover),
    beginDraft: (requestId, envelope) => checkpointClient.beginDraft(requestId, envelope),
    uploadAttachment: (requestId, ref, blob) => checkpointClient.uploadAttachment(requestId, ref, blob),
    commitDraft: (requestId) => checkpointClient.commitDraft(requestId),
    list: () => checkpointClient.list(),
    overview: () => checkpointClient.overview(),
    registerCurrentProject: (expectedRevision, displayLabel) => checkpointClient.registerCurrentProject(
      expectedRevision, displayLabel,
    ),
    registeredOverview: () => checkpointClient.registeredOverview(),
    cleanupPreview: (projectId) => checkpointClient.cleanupPreview(projectId),
    purgeAutomatic: (projectId, requestId) => checkpointClient.purgeAutomatic(projectId, requestId),
    purgeMilestones: (projectId, snapshotId, confirmation, requestId) => checkpointClient.purgeMilestones(
      projectId, snapshotId, confirmation, requestId,
    ),
    read: (checkpointId) => checkpointClient.read(checkpointId),
    readAttachment: (checkpointId, ref) => checkpointClient.readAttachment(checkpointId, ref),
  }), [checkpointClient])

  const connectionCheckpointCoordinator = useMemo(() => ({
    createManual: (input: Parameters<typeof checkpointCoordinator.createManual>[0]) =>
      mutationGate.run(() => checkpointCoordinator.createManual(input)),
    createSafety: () => mutationGate.run(() => checkpointCoordinator.createSafety()),
  }), [checkpointCoordinator, mutationGate])

  const restoreCoordinator = useMemo(() => generationRepository ? createRestoreCoordinator({
    client: checkpointClient,
    generations: generationRepository,
    checkpoints: checkpointCoordinator,
    confirm: () => true,
    runtime: {
      freezeAndDrain: async () => {
        setRuntimeFrozen(true)
        meetingOperationEpoch.current += 1
        meetingHost?.invalidateForRestore()
        const drain = mutationGate.freezeAndDrain()
        historyAdapterRef.current?.invalidateForFreeze()
        await drain
      },
      resume: () => {
        mutationGate.resume()
        if (active.current) setRuntimeFrozen(false)
      },
      quiesce: async () => {
        mutationGate.quiesce()
        autosave.dispose()
      },
      reload: reload ?? (() => window.location.reload()),
    },
  }) : null, [autosave, checkpointClient, checkpointCoordinator, generationRepository, meetingHost, mutationGate, reload])

  useEffect(() => {
    if (!meetingClient) return
    const update = () => {
      if (!active.current) return
      setMeetingClientRevision((value) => value + 1)
      if (meetingClient.getAdapter()) return
      const next = meetingClient.getState()
      const permission = next.status === 'paused' ? 'paused'
        : next.status === 'revoked' ? 'revoked'
          : next.status === 'expired' ? 'expired' : 'none'
      setMeetingConnectionState({ connection: next.connection, permission, remoteAckPending: next.remoteAckPending })
    }
    update()
    const unsubscribe = meetingClient.subscribe(update)
    return unsubscribe
  }, [meetingClient])

  useEffect(() => {
    if (!meetingClient) return
    const lifecycle = ++meetingClientLifecycle.current
    return () => {
      queueMicrotask(() => {
        const attempt = clientGrantAttempt.current
        if ((meetingClientLifecycle.current === lifecycle || meetingClientRef.current !== meetingClient) &&
            attempt?.client === meetingClient) {
          meetingClientGrantEpoch.current += 1
          pendingClientGrant.current = null
          clientGrantAttempt.current = null
          void meetingClient.cancelPendingGrant?.().catch(() => undefined)
        }
      })
    }
  }, [meetingClient])

  useEffect(() => {
    if (!meetingAdapter) return
    const lifecycle = ++meetingAdapterLifecycle.current
    setMeetingConnectionState(meetingAdapter.getState())
    const unsubscribe = meetingAdapter.subscribe(() => {
      if (!active.current) return
      const next = meetingAdapter.getState()
      const hostPermission = meetingHost?.permission().permission
      if ((next.permission === 'revoked' || next.permission === 'expired') &&
          (hostPermission === 'active' || hostPermission === 'paused')) {
        meetingHost?.revoke()
      } else if ((next.permission === 'paused' || next.connection === 'disconnected') && hostPermission === 'active') {
        if (next.connection === 'disconnected' && next.permission === 'active') meetingAutoPausedForDisconnect.current = true
        meetingHost?.pause()
      } else if (meetingConnectionStateRef.current.connection === 'disconnected' && next.connection === 'connected' &&
          next.permission === 'active' && hostPermission === 'paused' && meetingAutoPausedForDisconnect.current) {
        meetingHost?.resume(); meetingAutoPausedForDisconnect.current = false
      }
      if (meetingConnectionStateRef.current.connection === 'connected' && next.connection === 'disconnected') {
        meetingOperationEpoch.current += 1
        setMeetingRemoteAckPending(false)
      }
      meetingConnectionStateRef.current = next
      setMeetingConnectionState(next)
    })
    if (!meetingHost) return unsubscribe
    const unsubscribeHost = meetingHost.subscribe(() => {
      if (active.current) setMeetingRevision((value) => value + 1)
    })
    const disconnectHost = meetingAdapter.connectHost?.(meetingHost)
    return () => {
      unsubscribe(); unsubscribeHost(); disconnectHost?.()
      queueMicrotask(() => {
        if (meetingAdapterLifecycle.current === lifecycle || meetingAdapterRef.current !== meetingAdapter) {
          meetingOperationEpoch.current += 1
        }
      })
    }
  }, [meetingAdapter, meetingHost])

  useEffect(() => {
    if (!meetingHost) return
    const lifecycle = ++meetingLifecycle.current
    return () => { queueMicrotask(() => {
      if (meetingLifecycle.current === lifecycle || meetingHostRef.current !== meetingHost) meetingHost.dispose()
    }) }
  }, [meetingHost])

  useEffect(() => {
    if (!restoreCoordinator) return
    setRestoreView(restoreCoordinator.getState())
    return restoreCoordinator.subscribe(() => {
      if (active.current) setRestoreView(restoreCoordinator.getState())
    })
  }, [restoreCoordinator])

  useEffect(() => {
    if (!automaticCheckpointScheduler) return
    setAutomaticCheckpointView(automaticCheckpointScheduler.getState())
    return automaticCheckpointScheduler.subscribe(() => {
      if (active.current) setAutomaticCheckpointView(automaticCheckpointScheduler.getState())
    })
  }, [automaticCheckpointScheduler])

  useEffect(() => {
    if (!automaticCheckpointScheduler) return
    const lifecycle = ++automaticCheckpointLifecycle.current
    return () => {
      queueMicrotask(() => {
        if (automaticCheckpointLifecycle.current === lifecycle) automaticCheckpointScheduler.dispose()
      })
    }
  }, [automaticCheckpointScheduler])

  useEffect(() => {
    if (!generationRepository || !restoreCoordinator) return
    if (historyRevision === 0) return
    setReturnAvailability({ available: false, error: 'safety-return-unavailable' })
    let cancelled = false
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    let releaseWait: (() => void) | null = null
    const isActive = () => !cancelled && active.current
    const wait = (milliseconds: number) => new Promise<void>((resolve) => {
      releaseWait = resolve
      retryTimer = setTimeout(() => {
        retryTimer = null
        releaseWait = null
        resolve()
      }, milliseconds)
    })
    try { checkpointClient.getProjectId() } catch {
      setHistoryRows([])
      setReturnAvailability({ available: false, error: 'pairing-required' })
      return
    }
    void (async () => {
      try {
        const rows = await checkpointClient.list()
        if (!isActive()) return
        const mappedRows = rows.map((row) => ({
          checkpointId: row.checkpointId,
          sequence: row.sequence,
          kind: row.kind,
          locked: row.locked,
          writtenAt: row.writtenAt,
          eventAt: row.eventAt,
          firstAttemptAt: row.firstAttemptAt,
          recoveredAfterOffline: row.recoveredAfterOffline,
          note: '',
          tags: [],
          validity: 'valid' as const,
        }))
        setHistoryRows(mappedRows)
        if (automaticCheckpointScheduler) {
          if (rows.length === 0) {
            try {
              const current = await mutationGate.run(commitCurrentWorkspace)
              if (!isActive()) return
              await automaticCheckpointScheduler.setBaseline(current)
            } catch {
              if (isActive()) await automaticCheckpointScheduler.setBaseline(null)
            }
          } else {
            const latest = rows.reduce((current, row) => (
              row.sequence > current.sequence ? row : current
            ))
            let baselineVerified = false
            const projectId = checkpointClient.getProjectId()
            let verified: Awaited<ReturnType<typeof readVerifiedCheckpoint>> | null = null
            for (let attempt = 0; attempt <= RETURN_AVAILABILITY_RETRY_DELAYS_MS.length; attempt += 1) {
              try {
                verified = await readVerifiedCheckpoint(
                  checkpointClient, projectId, latest.checkpointId,
                )
                break
              } catch {
                if (attempt === RETURN_AVAILABILITY_RETRY_DELAYS_MS.length) break
                await wait(RETURN_AVAILABILITY_RETRY_DELAYS_MS[attempt]!)
                if (!isActive()) return
              }
            }
            try {
              if (!verified) throw new Error('checkpoint-unhealthy')
              if (!isActive()) return
              await automaticCheckpointScheduler.setBaseline(verified.envelope.workspace)
              baselineVerified = true
            } catch {
              if (!isActive()) return
              await automaticCheckpointScheduler.setBaseline(null)
              setHistoryRows((current) => current.map((row) => (
                row.checkpointId === latest.checkpointId
                  ? { ...row, validity: 'invalid' as const }
                  : row
              )))
            }
            if (baselineVerified) {
              try {
                const current = await mutationGate.run(commitCurrentWorkspace)
                if (!isActive()) return
                await automaticCheckpointScheduler.reconcile(current)
              } catch {
                // Phase A owns and reports its save failure. A verified checkpoint
                // remains a valid baseline and must not be relabelled as corrupt.
              }
            }
          }
        }
        const availability = await refreshReturnAvailability({
          check: () => restoreCoordinator.getReturnAvailability(),
          wait,
          isActive,
        })
        if (!isActive()) return
        setReturnAvailability(availability)
      } catch {
        if (isActive()) {
          setHistoryRows([])
          setReturnAvailability({ available: false, error: 'pairing-required' })
        }
      }
    })()
    return () => {
      cancelled = true
      if (retryTimer !== null) clearTimeout(retryTimer)
      releaseWait?.()
      retryTimer = null
      releaseWait = null
    }
  }, [
    automaticCheckpointScheduler, checkpointClient, commitCurrentWorkspace,
    generationRepository, historyRevision, mutationGate, restoreCoordinator,
  ])

  const selectCheckpoint = useCallback((checkpointId: string) => {
    if (!generationRepository) return
    const row = historyRows.find((item) => item.checkpointId === checkpointId)
    if (!row) return
    const token = ++historyRequest.current
    historyPreviewRef.current?.dispose()
    historyPreviewRef.current = null
    setHistoryPreview({ row, preview: null, error: null })
    let projectId: string
    try { projectId = checkpointClient.getProjectId() } catch {
      setHistoryPreview({ row: { ...row, validity: 'invalid' }, preview: null, error: 'checkpoint-unhealthy' })
      return
    }
    void (async () => {
      let verified: Awaited<ReturnType<typeof readVerifiedCheckpoint>>
      try {
        verified = await readVerifiedCheckpoint(checkpointClient, projectId, checkpointId)
      } catch {
        if (!active.current || historyRequest.current !== token) return
        const invalidRow = { ...row, validity: 'invalid' as const }
        setHistoryRows((current) => current.map((item) => (
          item.checkpointId === checkpointId ? invalidRow : item
        )))
        setHistoryPreview({
          row: invalidRow, preview: null, error: 'checkpoint-unhealthy',
        })
        return
      }

      if (!active.current || historyRequest.current !== token) return
      const detailed = {
        ...row,
        note: verified.envelope.resume.summary,
        tags: verified.envelope.resume.tags,
        validity: 'valid' as const,
      }
      setHistoryRows((current) => current.map((item) => (
        item.checkpointId === checkpointId ? detailed : item
      )))
      setHistoryPreview({ row: detailed, preview: null, error: null })

      try {
        const preview = await createCheckpointPreview(verified.envelope.workspace)
        if (!active.current || historyRequest.current !== token) {
          preview.dispose()
          return
        }
        historyPreviewRef.current = preview
        setHistoryPreview({ row: detailed, preview, error: null })
      } catch {
        if (!active.current || historyRequest.current !== token) return
        setHistoryPreview({
          row: detailed, preview: null, error: 'checkpoint-preview-failed',
        })
      }
    })()
  }, [checkpointClient, generationRepository, historyRows])

  useEffect(() => () => {
    historyRequest.current += 1
    historyPreviewRef.current?.dispose()
    historyPreviewRef.current = null
  }, [])

  const classifySceneChange = useRef(createSceneChangeClassifier())
  const wasDraggingScene = useRef(false)
  const viewportTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(viewportTimer.current), [])
  const handleSceneChange = useCallback<NonNullable<ComponentProps<typeof Excalidraw>['onChange']>>(
    (elements, appState, files) => {
      if (mutationGate.isFrozen()) return
      historyAdapterRef.current?.markSceneChanged()
      const busyElementIds = new Set([
        appState.newElement?.id,
        appState.resizingElement?.id,
        appState.multiElement?.id,
        appState.editingTextElement?.id,
        appState.editingLinearElement?.elementId,
        appState.croppingElementId,
        ...(appState.selectedElementsAreBeingDragged ? Object.keys(appState.selectedElementIds) : []),
      ].filter((id): id is string => typeof id === 'string' && id.length > 0))
      historyAdapterRef.current?.setBusyElementIds([...busyElementIds])
      store.setFocus(Object.keys(appState.selectedElementIds))
      scene.current = { elements, appState, files }
      queueMicrotask(() => {
        modificationRuntimeRef.current?.signal()
        layoutRoot.current?.dispatchEvent(new Event('whiteboard-pdf-scene'))
      })
      const change = classifySceneChange.current(elements, appState, files)
      const dragging = Boolean(appState.selectedElementsAreBeingDragged)
      const released = wasDraggingScene.current && !dragging
      wasDraggingScene.current = dragging
      if (change === 'viewport' && layoutRoot.current?.querySelector('.object-list')) {
        clearTimeout(viewportTimer.current)
        viewportTimer.current = setTimeout(() =>
          layoutRoot.current?.dispatchEvent(new Event('whiteboard-view-settled')), 140)
      }
      if(!dragging && (change==='content'||released)){
        layoutRoot.current?.toggleAttribute('data-empty-canvas',
          appState.viewBackgroundColor === '#ffffff' && !appState.gridModeEnabled && !elements.some(item => !item.isDeleted))
        layoutRoot.current?.dispatchEvent(new Event('whiteboard-objects-changed'))
        const next=canvasSources(elements)
        setCanvasIds(old=>old.size===next.size&&[...next].every(id=>old.has(id))?old:next)
      }
      // Reuse bounded deferred capture while moving; release captures the exact
      // final scene even if only the interaction flag changed on that frame.
      if (dragging && change === 'content') autosave.markViewportChange(() => createDraft(store.getBoard()))
      else if (change === 'content' || released) autosave.markMaterialChange(createDraft(store.getBoard()))
      else if (change === 'viewport') autosave.markViewportChange(() => createDraft(store.getBoard()))
      automaticCheckpointScheduler?.notifyActivity()
    },
    [automaticCheckpointScheduler, autosave, createDraft, mutationGate, store],
  )

  const attachExcalidrawApi = useCallback((api: BaseExcalidrawApi) => {
    excalidrawApiRef.current = api
    const candidate: unknown = api.history
    setHistoryApi(isPublicHistoryApi(candidate) ? candidate : null)
  }, [])

  useEffect(() => {
    if (!historyApi) {
      historyAdapterRef.current = null
      setUndoConflictView(null)
      return
    }
    const adapter = createEditorHistoryAdapter(historyApi, setUndoConflictView, {
      maxAiEvents: 128,
      canMutate: () => !mutationGate.isFrozen(),
    })
    historyAdapterRef.current = adapter
    return () => {
      adapter.dispose()
      if (historyAdapterRef.current === adapter) historyAdapterRef.current = null
    }
  }, [historyApi, mutationGate])

  const persistBoard = async (nextBoard: BoardState) => {
    if (persistBoardOverride) {
      await persistBoardOverride(nextBoard)
      automaticCheckpointScheduler?.notifyActivity()
      return
    }
    const saved = await autosave.commitNow(createDraft(nextBoard))
    parentSnapshotId.current = saved.body.snapshotId
    automaticCheckpointScheduler?.notifyActivity()
  }

  const reconcileRollback = async () => {
    await autosave.reconcileAfterRollback(() => createDraft(store.getBoard()))
  }

  const retrySave = async () => {
    if (mutationGate.isFrozen()) return
    try {
      await mutationGate.run(() => autosave.retry())
      if (active.current && autosave.getState().status === 'saved') {
        setError((current) => current === 'board-save-failed' ? null : current)
      }
    } catch {
      // Autosave publishes the bounded workspace-save-failed state. The UI owns
      // this fire-and-forget boundary and must not expose repository details.
    }
  }

  useEffect(() => autosave.subscribe(setSaveState), [autosave])
  useEffect(() => {
    const lifecycle = ++autosaveLifecycle.current
    return () => {
      queueMicrotask(() => {
        if (autosaveLifecycle.current === lifecycle) autosave.dispose()
      })
    }
  }, [autosave])
  useEffect(() => {
    if (
      recoveryNotice
      && saveState.status === 'saved'
      && saveState.lastSavedAt !== recovery.body.savedAt
    ) setRecoveryNotice(null)
  }, [recovery.body.savedAt, recoveryNotice, saveState.lastSavedAt, saveState.status])

  useEffect(() => {
    let cancelled = false
    active.current = true
    void (async () => {
      const missingAttachmentIds = new Set<string>()
      let firstReconciliationError: string | null = null
      for (const metadata of store.getBoard().attachments) {
        try {
          const exists = await repository.has(metadata.id)
          if (cancelled || !active.current) return
          if (!exists) missingAttachmentIds.add(metadata.id)
        } catch (cause) {
          if (cancelled || !active.current) return
          firstReconciliationError ??=
            `${safeDisplayFileName(metadata.fileName)}: ${errorMessage(cause, 'attachment-check-failed')}`
        }
      }
      if (cancelled || !active.current) return
      setReconciliationError(firstReconciliationError)
      setActualMissingAttachmentIds((current) => (
        sameStringSet(current, missingAttachmentIds) ? current : missingAttachmentIds
      ))
    })()
    return () => {
      cancelled = true
      active.current = false
      for(const controller of documentImports.current)controller.abort()
      documentImports.current.clear()
    }
  }, [repository, store])

  useEffect(() => () => {
    previewGeneration.current.clear()
    Object.values(previewsRef.current).forEach((preview) => registry.dispose(preview))
  }, [registry])

  const setMissingBinarySimulation = useCallback((
    attachmentId: string,
    simulatedMissing: boolean,
  ) => {
    if (mutationGate.isFrozen()) return
    const next = updateMissingBinarySimulation(
      store.getBoard(),
      simulatedMissingAttachmentIdsRef.current,
      attachmentId,
      simulatedMissing,
    )
    if (simulatedMissing) {
      const cards = store.getBoard().sourceCards.filter(
        (item) => item.attachmentId === attachmentId,
      )
      let updatedPreviews = previewsRef.current
      let previewsChanged = false
      for (const card of cards) {
        previewGeneration.current.set(
          card.id,
          (previewGeneration.current.get(card.id) ?? 0) + 1,
        )
        const preview = updatedPreviews[card.id]
        if (preview) registry.dispose(preview)
        if (card.id in updatedPreviews) {
          if (!previewsChanged) {
            updatedPreviews = { ...updatedPreviews }
            previewsChanged = true
          }
          delete updatedPreviews[card.id]
        }
      }
      if (previewsChanged) {
        previewsRef.current = updatedPreviews
        setPreviews(updatedPreviews)
      }
    }
    simulatedMissingAttachmentIdsRef.current = next
    setSimulatedMissingAttachmentIds(next)
  }, [mutationGate, registry, store])

  const settleUiMutation = useCallback((operation: Promise<unknown>) => {
    void operation.catch((cause) => {
      if (cause instanceof Error && cause.message === 'workspace-frozen') return
      if (active.current) setError('board-save-failed')
    })
  }, [])

  const runBoardMutation = useCallback(<T,>(operation: () => Promise<T>) => (
    meetingHost ? meetingHost.runBoardMutation(() => mutationGate.run(operation)) : mutationGate.run(operation)
  ), [meetingHost, mutationGate])

  const requestMeetingGrant = useCallback(() => {
    if (!meetingAdapter || !meetingHost) return
    const epoch = ++meetingOperationEpoch.current
    setMeetingRemoteAckPending(true); setMeetingControlError(null)
    void Promise.resolve().then(() => meetingAdapter.requestGrant()).then((grant) => {
      if (!active.current || epoch !== meetingOperationEpoch.current) return
      let granted = false
      try {
        const ttlMs = grant.expiresAt === undefined ? grant.ttlMs : grant.expiresAt - Date.now()
        if (!(ttlMs > 0)) throw new Error('meeting-grant-expired')
        meetingHost.grant({ actorId: grant.actorId, ttlMs }); granted = true; meetingAdapter.confirmLocalGrant?.()
        setMeetingRemoteAckPending(false); setMeetingRevision((value) => value + 1)
      } catch {
        if (granted) meetingHost.revoke()
        setMeetingRemoteAckPending(false); setMeetingControlError('授權未完成，請重試。')
      }
    }, () => {
      if (!active.current || epoch !== meetingOperationEpoch.current) return
      setMeetingRemoteAckPending(false); setMeetingControlError('授權未完成，請重試。')
    })
  }, [meetingAdapter, meetingHost])
  const requestClientMeetingGrant = useCallback(() => {
    if (!meetingClient || !Number.isSafeInteger(meetingGrantTtlMs) || !(meetingGrantTtlMs! > 0)) return
    const clientGrantEpoch = ++meetingClientGrantEpoch.current
    clientGrantAttempt.current = { client: meetingClient, epoch: clientGrantEpoch }
    setMeetingRemoteAckPending(true); setMeetingControlError(null)
    void meetingClient.requestGrant({ ttlMs: meetingGrantTtlMs! }).then((nextAdapter) => {
      if (!active.current || meetingClientRef.current !== meetingClient ||
          clientGrantEpoch !== meetingClientGrantEpoch.current) return
      if (!nextAdapter) {
        if (clientGrantAttempt.current?.client === meetingClient && clientGrantAttempt.current.epoch === clientGrantEpoch) {
          clientGrantAttempt.current = null
        }
        setMeetingRemoteAckPending(false); setMeetingControlError('需要完成本機配對後才能授權。'); return
      }
      pendingClientGrant.current = { client: meetingClient, adapter: nextAdapter, epoch: clientGrantEpoch }
      setMeetingClientRevision((value) => value + 1)
    }, () => {
      if (!active.current || meetingClientRef.current !== meetingClient ||
          clientGrantEpoch !== meetingClientGrantEpoch.current) return
      if (!meetingClient.getState().remoteAckPending && clientGrantAttempt.current?.client === meetingClient &&
          clientGrantAttempt.current.epoch === clientGrantEpoch) clientGrantAttempt.current = null
      setMeetingRemoteAckPending(false); setMeetingControlError('授權未完成，請重試。')
    })
  }, [meetingClient, meetingGrantTtlMs])
  const queueClientAdapter = useCallback((client: MeetingBrowserClient, nextAdapter: MeetingConnectionAdapter) => {
    const clientGrantEpoch = ++meetingClientGrantEpoch.current
    pendingClientGrant.current = { client, adapter: nextAdapter, epoch: clientGrantEpoch }
    setMeetingClientRevision((value) => value + 1)
  }, [])
  useEffect(() => {
    if (!meetingClient?.resumeStoredGrant || meetingClient.getState().status !== 'awaiting-consent') return
    const client = meetingClient
    const resumeStoredGrant = client.resumeStoredGrant!
    void resumeStoredGrant().then((nextAdapter) => {
      if (!active.current || meetingClientRef.current !== client || !nextAdapter) return
      queueClientAdapter(client, nextAdapter)
    }, () => {
      if (active.current && meetingClientRef.current === client) setMeetingControlError('既有授權無法接回；請重新開啟會議。')
    })
  }, [meetingClient, queueClientAdapter])
  const activateStandby = useCallback(() => {
    if (!meetingClient?.activateStandby || meetingClient.getState().status !== 'standby') return
    const client = meetingClient
    const activate = client.activateStandby!
    setMeetingControlError(null)
    void activate().then((nextAdapter) => {
      if (!active.current || meetingClientRef.current !== client || !nextAdapter) return
      queueClientAdapter(client, nextAdapter)
    }, () => {
      if (active.current && meetingClientRef.current === client) setMeetingControlError('分頁接管未完成，仍保持待命。')
    })
  }, [meetingClient, queueClientAdapter])
  useEffect(() => {
    const pending = pendingClientGrant.current
    if (!meetingAdapter || !meetingHost || !pending || pending.adapter !== meetingAdapter ||
        pending.client !== meetingClient || pending.epoch !== meetingClientGrantEpoch.current) return
    pendingClientGrant.current = null
    const host = meetingHost
    const cancelRejectedClientGrant = () => {
      const cancellation = pending.client.cancelPendingGrant?.()
      if (!cancellation) {
        if (clientGrantAttempt.current?.client === pending.client &&
            clientGrantAttempt.current.epoch === pending.epoch) clientGrantAttempt.current = null
        setMeetingRemoteAckPending(false); setMeetingControlError('授權未完成，請重試。')
        return
      }
      setMeetingRemoteAckPending(true)
      void cancellation.then(() => {
        if (!active.current || meetingClientRef.current !== pending.client) return
        if (clientGrantAttempt.current?.client === pending.client &&
            clientGrantAttempt.current.epoch === pending.epoch) clientGrantAttempt.current = null
        setMeetingRemoteAckPending(false); setMeetingControlError('授權未完成，請重試。')
      }, () => {
        if (!active.current || meetingClientRef.current !== pending.client) return
        setMeetingRemoteAckPending(true); setMeetingControlError('本機授權未完成；遠端取消仍待確認。')
      })
    }
    void Promise.resolve().then(() => meetingAdapter.requestGrant()).then((grant) => {
      if (!active.current || meetingClientRef.current !== pending.client ||
          meetingAdapterRef.current !== meetingAdapter || meetingHostRef.current !== host ||
          pending.epoch !== meetingClientGrantEpoch.current) {
        if (clientGrantAttempt.current?.client === pending.client &&
            clientGrantAttempt.current.epoch === pending.epoch) cancelRejectedClientGrant()
        return
      }
      let granted = false
      try {
        const ttlMs = grant.expiresAt === undefined ? grant.ttlMs : grant.expiresAt - Date.now()
        if (!(ttlMs > 0)) throw new Error('meeting-grant-expired')
        host.grant({ actorId: grant.actorId, ttlMs }); granted = true
        if (meetingAdapter.getState().permission === 'paused') host.pause()
        meetingAdapter.confirmLocalGrant?.()
        if (clientGrantAttempt.current?.client === pending.client &&
            clientGrantAttempt.current.epoch === pending.epoch) clientGrantAttempt.current = null
        setMeetingRemoteAckPending(false); setMeetingRevision((value) => value + 1)
      } catch {
        if (granted) host.revoke()
        cancelRejectedClientGrant()
      }
    }, () => {
      if (!active.current || pending.epoch !== meetingClientGrantEpoch.current) return
      cancelRejectedClientGrant()
    })
  }, [meetingAdapter, meetingClient, meetingClientRevision, meetingHost])
  const pauseMeeting = useCallback(() => {
    const epoch = ++meetingOperationEpoch.current
    meetingAutoPausedForDisconnect.current = false
    meetingHost?.pause(); setMeetingRevision((value) => value + 1); setMeetingRemoteAckPending(true); setMeetingControlError(null)
    void Promise.resolve().then(() => meetingAdapter?.requestPause()).then(() => {
      if (active.current && epoch === meetingOperationEpoch.current) setMeetingRemoteAckPending(false)
    }, () => {
      if (!active.current || epoch !== meetingOperationEpoch.current) return
      setMeetingControlError('已在本機暫停；遠端確認失敗。')
    })
  }, [meetingAdapter, meetingHost])
  const resumeMeeting = useCallback(() => {
    if (!meetingAdapter || !meetingHost) return
    const epoch = ++meetingOperationEpoch.current
    setMeetingRemoteAckPending(true); setMeetingControlError(null)
    void Promise.resolve().then(() => meetingAdapter.requestResume()).then(() => {
      if (!active.current || epoch !== meetingOperationEpoch.current) return
      meetingHost.resume(); setMeetingRemoteAckPending(false); setMeetingRevision((value) => value + 1)
    }, () => {
      if (!active.current || epoch !== meetingOperationEpoch.current) return
      setMeetingRemoteAckPending(false); setMeetingControlError('仍保持暫停；遠端未確認恢復。')
    })
  }, [meetingAdapter, meetingHost])
  const revokeMeeting = useCallback(() => {
    const epoch = ++meetingOperationEpoch.current
    const cancellingClientGrant = !meetingAdapter && meetingClient !== undefined
    meetingClientGrantEpoch.current += 1
    meetingAutoPausedForDisconnect.current = false
    pendingClientGrant.current = null
    meetingHost?.revoke(); setMeetingRevision((value) => value + 1); setMeetingRemoteAckPending(true); setMeetingControlError(null)
    void Promise.resolve().then(() => meetingAdapter?.requestRevoke() ?? meetingClient?.cancelPendingGrant?.()).then(() => {
      if (clientGrantAttempt.current?.client === meetingClient) clientGrantAttempt.current = null
      if (active.current && epoch === meetingOperationEpoch.current) setMeetingRemoteAckPending(false)
    }, () => {
      if (!active.current || epoch !== meetingOperationEpoch.current) return
      setMeetingControlError(cancellingClientGrant
        ? '本機授權請求已取消；遠端確認失敗。'
        : '本機授權已撤銷；遠端確認失敗。')
    })
  }, [meetingAdapter, meetingClient, meetingHost])
  const acceptMeetingLocate = async () => {
    const anchor = meetingHost?.peekLocate()
    if (!anchor) return
    const isStillCurrent = () => active.current && JSON.stringify(meetingHost?.peekLocate()) === JSON.stringify(anchor)
    if (anchor.kind === 'element' || (anchor.kind === 'text-range' && 'elementId' in anchor)) {
      const wanted = new Set(anchor.kind === 'element' ? anchor.elementIds : [anchor.elementId])
      const elements = scene.current.elements.filter((element) => (
        typeof element === 'object' && element !== null && wanted.has((element as { id?: string }).id ?? '')
      ))
      if (elements.length === 0 || !excalidrawApiRef.current) return
      excalidrawApiRef.current.scrollToContent(elements as never, { fitToContent: true })
    } else if (anchor.kind === 'board-region') {
      if (!excalidrawApiRef.current) return
      const { x, y, width, height } = anchor.region
      excalidrawApiRef.current.scrollToContent([{
        id: 'meeting-read-region', type: 'rectangle', x, y, width, height, angle: 0,
        strokeColor: 'transparent', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 1,
        strokeStyle: 'solid', roughness: 0, opacity: 0, roundness: null, seed: 1, version: 1,
        versionNonce: 1, index: 'a0', isDeleted: false, groupIds: [], frameId: null,
        boundElements: null, updated: 0, link: null, locked: true,
      }] as never, { fitToContent: true })
    } else if (anchor.kind === 'text-range' || anchor.kind === 'image-region') {
      const metadata = store.getAttachment(anchor.assetId)
      if (!metadata || metadata.sha256 !== anchor.assetVersion) return
      const sourceCardId = store.getBoard().sourceCards.find((card) => card.attachmentId === anchor.assetId)?.id
      const target = sourceCardId ? [...document.querySelectorAll<HTMLElement>('[data-source-card-id]')]
        .find((element) => element.dataset.sourceCardId === sourceCardId) : undefined
      if (!target) return
      const result = await expandSourceCard(sourceCardId!)
      if (!isStillCurrent()) return
      setDock('files')
      setLayout(value => ({ ...value, collapsed: false }))
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      if (!isStillCurrent()) return
      target.scrollIntoView({ block: 'nearest' })
      if (anchor.kind === 'image-region') return
      if (!result || result.status !== 'ready' || result.preview.kind !== 'text' || anchor.endUtf16 > result.preview.text.length) return
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      if (!isStillCurrent()) return
      const textarea = target.querySelector<HTMLTextAreaElement>('textarea[aria-label="附件文字預覽"]')
      if (!textarea) return
      textarea.setSelectionRange(anchor.startUtf16, anchor.endUtf16)
      textarea.focus({ preventScroll: true })
    } else return
    if (!meetingHost?.consumeLocate(anchor)) return
    setMeetingRevision((value) => value + 1)
  }

  const loadCanvasPdf = useCallback(async (id: string) => {
    const metadata = store.getBoard().attachments.find(a => a.id === id)
    const blob = await repository.get(id)
    if (!metadata || !blob) throw new Error('attachment-missing')
    if (blob.size !== metadata.size || blob.type !== metadata.mimeType || await sha256Hex(blob) !== metadata.sha256) throw new Error('attachment-integrity-mismatch')
    return blob
  }, [store, repository])

  const removeSourceCard = (id: string) => runBoardMutation(async () => {
    const rollback = store.removeSourceCard(id)
    try { await persistBoard(store.getBoard()) }
    catch (error) { rollback(); await reconcileRollback(); throw error }
    previewGeneration.current.set(id, (previewGeneration.current.get(id) ?? 0) + 1)
    const previous = previewsRef.current[id]
    if (previous) registry.dispose(previous)
    const next = {...previewsRef.current}; delete next[id]
    previewsRef.current = next; setPreviews(next); setBoard(store.getBoard())
  })

  const importFile = (file: File) => runBoardMutation(async () => {
    let cardId: string
    try {
      const imported = await importAttachment(
        file,
        { x: 32, y: 32 + store.getBoard().sourceCards.length * 24 },
        store,
        repository,
        async (nextBoard) => {
          if (!active.current) throw new Error('attachment-import-cancelled')
          const attachmentId = nextBoard.attachments.at(-1)?.id
          if (attachmentId && diagnosticFaults?.consume(attachmentId)) {
            throw new Error('diagnostic-persistence-failure')
          }
          const pending = persistBoard(nextBoard)
          if (pending) await pending
        },
      )
      cardId = imported.card.id
    } catch (cause) {
      await reconcileRollback()
      throw cause
    }
    if (active.current) setBoard(store.getBoard())
    return cardId
  }).then(async cardId => {
    let stage:'preview'|'canvas'='preview'
    try {
    if(active.current&&isSpreadsheet(file)){
      const card=store.getSourceCard(cardId);if(!card)return
      setDocumentImporting(true)
      const controller=new AbortController();documentImports.current.add(controller)
      try{
        const {openSpreadsheet}=await import('./preview/spreadsheetRuntime')
        const workbook=await openSpreadsheet(await loadCanvasPdf(card.attachmentId),controller.signal)
        stage='canvas'
        await runBoardMutation(async()=>{
          if(!active.current||!store.getSourceCard(cardId)||!excalidrawApiRef.current)throw new Error('attachment-import-cancelled')
          insertSpreadsheet(excalidrawApiRef.current,card.attachmentId,workbook.sheets[0])
        })
      }catch(cause){throw spreadsheetImportError(cause)}
      finally{documentImports.current.delete(controller);if(active.current)setDocumentImporting(documentImports.current.size>0)}
      return
    }
    const format=documentFormat(file)
    if (active.current && format) {
      const card = store.getSourceCard(cardId)
      if (!card) return
      setDocumentImporting(true)
      const controller=new AbortController();documentImports.current.add(controller)
      let session:import('./preview/documentRuntime').DocumentSession|undefined
      try {
      const {openDocument} = await import('./preview/documentRuntime')
      session = await openDocument(await loadCanvasPdf(card.attachmentId), format, controller.signal)
        const page = await session.render(1), url = await pdfPageDataUrl(page)
        stage='canvas'
        await runBoardMutation(async () => {
          if (!active.current || !store.getSourceCard(cardId) || !excalidrawApiRef.current) throw new Error('attachment-import-cancelled')
          insertPdfPage(excalidrawApiRef.current, page, url, card.attachmentId, format)
        })
      } finally { session?.close(); documentImports.current.delete(controller); if(active.current)setDocumentImporting(documentImports.current.size>0) }
    }
    } catch(cause) {
      if (active.current && store.getSourceCard(cardId)) throw new SavedAttachmentFailure(stage,cause)
      throw cause
    }
  })

  const downloadSourceCard = async (cardId: string) => {
    const { blob, fileName } = await prepareVerifiedDownload(
      store.getBoard(),
      repository,
      cardId,
    )

    const objectUrl = URL.createObjectURL(blob)
    try {
      const anchor = document.createElement('a')
      anchor.href = objectUrl
      anchor.download = fileName
      anchor.click()
    } finally {
      setTimeout(() => URL.revokeObjectURL(objectUrl), 0)
    }
  }

  function expandSourceCard(cardId: string) { return runBoardMutation(async () => {
    const card = store.getSourceCard(cardId)
    if (!card) throw new Error('source-card-not-found')
    const generation = (previewGeneration.current.get(cardId) ?? 0) + 1
    previewGeneration.current.set(cardId, generation)

    const previousPreview = previewsRef.current[cardId]
    if (previousPreview) registry.dispose(previousPreview)
    setPreviews((current) => {
      if (!(cardId in current)) return current
      const next = { ...current }
      delete next[cardId]
      return next
    })

    store.setSourceCardCollapsed(cardId, false)
    store.updateSourceCardPreview(cardId, {
      status: 'queued', adapterId: null, adapterVersion: null, errorCode: null,
    })
    try {
      const queuedBoard = store.getBoard()
      const pending = persistBoard(queuedBoard)
      if (pending) await pending
      setBoard(queuedBoard)
    } catch (cause) {
      store.setSourceCardCollapsed(cardId, card.collapsed)
      store.updateSourceCardPreview(cardId, card.preview)
      await reconcileRollback()
      throw cause
    }

    let result: RegistryResult
    const metadata = store.getAttachment(card.attachmentId)
    if (!metadata) {
      result = { status: 'failed', errorCode: 'attachment-metadata-not-found' }
    } else {
      try {
        const blob = await repository.get(card.attachmentId)
        result = blob
          ? await registry.create(metadata, blob)
          : { status: 'failed', errorCode: 'attachment-missing' }
      } catch {
        result = { status: 'failed', errorCode: 'attachment-read-failed' }
      }
    }

    if (!active.current || previewGeneration.current.get(cardId) !== generation) {
      registry.dispose(result)
      return
    }

    const persistedPreview = result.status === 'ready'
      ? {
          status: 'ready' as const,
          adapterId: result.adapterId,
          adapterVersion: result.adapterVersion,
          errorCode: null,
        }
      : {
          status: result.status,
          adapterId: null,
          adapterVersion: null,
          errorCode: result.status === 'failed' ? result.errorCode : null,
        }
    store.updateSourceCardPreview(cardId, persistedPreview)
    try {
      const nextBoard = store.getBoard()
      const pending = persistBoard(nextBoard)
      if (pending) await pending
      if (!active.current || previewGeneration.current.get(cardId) !== generation) {
        registry.dispose(result)
        return
      }
      setBoard(nextBoard)
    } catch (cause) {
      if (!active.current || previewGeneration.current.get(cardId) !== generation) {
        registry.dispose(result)
        return
      }
      store.updateSourceCardPreview(cardId, {
        status: 'queued', adapterId: null, adapterVersion: null, errorCode: null,
      })
      registry.dispose(result)
      await reconcileRollback()
      throw cause
    }
    if (result.status === 'ready') {
      setPreviews((current) => ({ ...current, [cardId]: result }))
    }
    return result
  }) }

  const collapseSourceCard = (cardId: string) => runBoardMutation(async () => {
    const card = store.getSourceCard(cardId)
    if (!card) {
      setError('source-card-not-found')
      return
    }
    const preview = previewsRef.current[cardId]
    store.setSourceCardCollapsed(cardId, true)
    try {
      const nextBoard = store.getBoard()
      const pending = persistBoard(nextBoard)
      if (pending) await pending
      setBoard(nextBoard)
    } catch (cause) {
      store.setSourceCardCollapsed(cardId, card.collapsed)
      await reconcileRollback()
      setBoard(store.getBoard())
      setError('board-save-failed')
      return
    }
    previewGeneration.current.set(cardId, (previewGeneration.current.get(cardId) ?? 0) + 1)
    if (previewsRef.current[cardId] !== preview) return
    if (preview) registry.dispose(preview)
    if (cardId in previewsRef.current) {
      const next = { ...previewsRef.current }
      delete next[cardId]
      previewsRef.current = next
      setPreviews(next)
    }
  })

  const saveSelection = (cardId: string, text: string, range: TextRange) => runBoardMutation(async () => {
    const selection = store.saveTextSelection(cardId, text, range.start, range.end)
    try {
      const nextBoard = store.getBoard()
      const pending = persistBoard(nextBoard)
      if (pending) await pending
      setBoard(nextBoard)
    } catch (cause) {
      store.rollbackTextSelection(selection.id)
      await reconcileRollback()
      setBoard(store.getBoard())
      setError('board-save-failed')
    }
  })

  const updateCard = async (id: string, text: string) => {
    try {
      return await runBoardMutation(async () => {
        const rollback = store.editKeyPoint(id,text)
        try {
          const next = store.getBoard()
          await persistBoard(next)
          setBoard(next)
          setError(null)
          return true
        } catch {
          rollback()
          await reconcileRollback()
          setBoard(store.getBoard())
          setError('board-save-failed')
          return false
        }
      })
    } catch {
      setError('board-save-failed')
      return false
    }
  }

  const addCard = (kind: KeyPointKind, text: string) => runBoardMutation(async () => {
    setError(null)
    const card = bridge.createKeyPointCard({
      kind,
      text: text.trim() || (canvasLanguage === 'en' ? `${t(kindLabels[kind])}: Replace this card after discussing it in Codex.` : `${kindLabels[kind]}：請在 Codex 討論後替換這張重點卡。`),
    })
    try {
      const next = store.getBoard()
      const pending = persistBoard(next)
      if (pending) await pending
      setBoard(next)
    } catch (cause) {
      store.rollbackKeyPointCard(card.id)
      await reconcileRollback()
      setBoard(store.getBoard())
      setError('board-save-failed')
      return
    }
    setFocusHint(card.sourceIds.length ? `已連結目前焦點：${card.sourceIds.join('、')}` : '此卡尚未連結來源；可在畫布選取後再更新。')
  })

  const sourceViews = board.sourceCards.map((card) => {
    const metadata = board.attachments.find((item) => item.id === card.attachmentId)
    return {
      card,
      onCanvas: canvasIds.has(card.attachmentId),
      fileName: metadata?.fileName ?? '遺失附件 metadata',
      size: metadata?.size ?? 0,
      preview: previews[card.id]?.preview ?? null,
      unavailable: unavailableAttachmentIds.has(card.attachmentId),
    }
  })
  const pendingMeetingLocate = meetingHost?.peekLocate() ?? null
  const pendingMeetingLocateLabel = pendingMeetingLocate?.kind === 'element'
    ? `畫布物件（${pendingMeetingLocate.elementIds.length} 個）`
    : pendingMeetingLocate?.kind === 'board-region' ? '畫布區域'
      : pendingMeetingLocate?.kind === 'text-range' ? '文字範圍' : pendingMeetingLocate ? '圖片區域（可展開預覽，目前無法精準標示區域）' : null
  const meetingPermission = meetingHost?.permission()
  const meetingPanelState: MeetingConnectionState = {
    ...meetingConnectionState,
    permission: meetingPermission?.permission ?? meetingConnectionState.permission,
    remoteAckPending: meetingRemoteAckPending,
  }
  const aiStatus = meetingClient?.getState().status === 'standby' ? t('待命')
    : meetingPanelState.permission === 'expired' ? t('已到期')
    : meetingPanelState.permission === 'paused' ? t('已暫停')
    : meetingPanelState.permission !== 'active' ? t('未授權')
    : meetingPanelState.connection === 'connected' ? t('可讀取') : t('未連線')
  const openDock = (next: Dock) => {
    setDock(next)
    setLayout(value => value.collapsed ? { ...value, collapsed: false } : value)
    layoutRoot.current?.querySelector('.summary-content')?.scrollTo?.(0, 0)
  }
  const toggleDock = () => setLayout(value => ({ ...value, collapsed: !value.collapsed }))
  const heading = { objects: '物件', files: '來源', notes: '目前重點', history: '歷史', ai: 'AI 協作' }[dock]
  void meetingRevision

  return (
    <main ref={layoutRoot} className={`app-shell b-workspace${layout.collapsed ? ' summary-collapsed' : ''}`}>
      <FontControlLabels root={layoutRoot} language={canvasLanguage}/>
      <MouseWheelBehavior root={layoutRoot} disabled={runtimeFrozen}/>
      <CtrlSelection root={layoutRoot} api={excalidrawApiRef} disabled={runtimeFrozen}/>
      <HandPan root={layoutRoot} api={excalidrawApiRef} disabled={runtimeFrozen}/>
      <header className="toolbar">
        {/* Keep native outside-pointer dismissal from closing before this proxy toggles. */}
        <button type="button" className="header-menu" data-prevent-outside-click aria-label={t("主選單")} title={t("主選單")} onClick={event => { layoutRoot.current?.style.setProperty('--main-menu-top', `${event.currentTarget.getBoundingClientRect().bottom + 8}px`); layoutRoot.current?.querySelector<HTMLButtonElement>('.excalidraw .main-menu-trigger')?.click() }}><Glyph name="menu"/></button>
        <h1>{t('討論白板')}</h1>
        {boardName && <div className="board-crumb"><Glyph name="arrow"/><strong title={boardName}>{boardName}</strong></div>}
        <div className="workspace-save-state">
          <output aria-live="polite" role="status" data-save-status={saveState.status}>
            {recoveryNotice && `Recovered from ${recoveryNotice} · `}
            {saveState.status === 'saving' && t('保存中')}
            {saveState.status === 'saved' && t('草稿已保存')}
            {saveState.status === 'error' && t('保存失敗')}
            {saveState.status === 'recovered' && t('已就緒')}
            {saveState.lastSavedAt && <time dateTime={saveState.lastSavedAt} title={saveState.lastSavedAt}> · {new Date(saveState.lastSavedAt).toLocaleTimeString(canvasLanguage)}</time>}
          </output>
          {saveState.status === 'error' && (
            <>
              <p>{saveState.errorCode === 'unsupported-workspace-state'
                ? '畫布含有目前無法保存的資料格式。請先將白板另存為本機檔案，以保留目前內容。'
                : saveState.errorCode === 'workspace-too-large'
                  ? '畫布超過保存容量限制。請先將白板另存為本機檔案。'
                  : '保存未完成。請先備份目前白板，再重試保存。'}</p>
              <button type="button" disabled={runtimeFrozen} onClick={() => { void retrySave() }}>Retry save</button>
            </>
          )}
        </div>
        <div className="toolbar-actions">
          <div className="workspace-history" ref={setHistorySlot}/>
          <button className="workspace-search" title={t('搜尋物件')} aria-label={t('搜尋物件')} onClick={() => {
            openDock('objects')
            requestAnimationFrame(() => layoutRoot.current?.querySelector<HTMLInputElement>('.object-list input')?.focus())
          }}><Glyph name="search"/></button>
          <EditorHelp onOpenHelp={() => excalidrawApiRef.current?.updateScene({ appState: { openDialog: { name: 'help' } }, captureUpdate: CaptureUpdateAction.NEVER })} root={layoutRoot} language={canvasLanguage} onLanguage={setCanvasLanguage} />
          <button type="button" className="ai-entry" data-active={meetingPanelState.permission === 'active'} aria-controls="collaboration-content"
            aria-label={t('AI 協作')} aria-pressed={!layout.collapsed && dock === 'ai'} title={aiStatus}
            onClick={() => openDock('ai')}>
            {meetingPanelState.permission !== 'active' && <Glyph name="lock"/>}AI {aiStatus}
          </button>
          {meetingPanelState.permission === 'active' && (layout.collapsed || dock !== 'ai') &&
            <button type="button" onPointerDown={e => e.preventDefault()} onClick={pauseMeeting}>{t("暫停 AI")}</button>}
          {layout.collapsed && <button className="summary-toggle" aria-label={t('展開協作')} aria-expanded="false"
            aria-controls="collaboration-content" onClick={toggleDock}><Glyph name="panel"/></button>}
        </div>
      </header>
      <nav className="workspace-rail" aria-label={t('協作導覽')}>
        {(Object.keys(rail) as (keyof typeof rail)[]).map(key =>
          <button key={key} type="button" aria-pressed={!layout.collapsed && dock === key}
            aria-controls="collaboration-content" onClick={() => openDock(key)}>
            <Glyph name={key}/>{t(rail[key])}
          </button>)}
      </nav>
      <section className="canvas-panel" aria-label={t("討論白板畫布")}
        onDragOverCapture={event => {
          if (Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault()
        }}
        onDropCapture={event => {
          const files=Array.from(event.dataTransfer.files)
          if (!files.some(file => documentFormat(file) || isSpreadsheet(file) || /\.(?:doc|ppt|docm|pptm|xls|xlsm)$/i.test(file.name))) return
          // Native Excalidraw treats PDFs as scene files. Route the entire mixed
          // batch to source cards so neither files nor existing canvas are lost.
          event.preventDefault()
          event.stopPropagation()
          if (runtimeFrozen || canvasImportBusy.current) return
          canvasImportBusy.current=true
          setCanvasImportError(null)
          void (async()=>{
            try {
              for (const file of files) await importFile(file)
            } catch (cause) {
              if (active.current) setCanvasImportError(isSavedAttachmentFailure(cause) ? savedAttachmentFailureMessage(cause,t) : pdfError(cause))
            } finally { canvasImportBusy.current=false }
          })()
        }}>
        {documentImporting && <p role="status" className="document-import-status">正在準備文件，完成後會直接顯示在畫布…</p>}
        {canvasImportError && <p role="alert">{t(canvasImportError)}</p>}
        <EditorToolbar onOpenPanel={openDock} historySlot={historySlot} root={layoutRoot} api={excalidrawApiRef} disabled={runtimeFrozen} language={canvasLanguage} />
        <TableCanvas root={layoutRoot} api={excalidrawApiRef} disabled={runtimeFrozen} en={canvasLanguage==='en'} />
        <PdfCanvasControls root={layoutRoot} api={excalidrawApiRef} load={loadCanvasPdf} mutate={runBoardMutation} disabled={runtimeFrozen} />
        <DocumentAnchorControls root={layoutRoot} api={excalidrawApiRef} load={loadCanvasPdf} mutate={runBoardMutation} disabled={runtimeFrozen}/>
        <SpreadsheetCanvas root={layoutRoot} api={excalidrawApiRef} load={loadCanvasPdf} mutate={runBoardMutation} disabled={runtimeFrozen}/>
        <div className="canvas-wrap">
          <Excalidraw
            langCode={canvasLanguage}
            initialData={initialData}
            onChange={handleSceneChange}
            excalidrawAPI={attachExcalidrawApi}
            UIOptions={EXCALIDRAW_UI_OPTIONS}
            viewModeEnabled={runtimeFrozen}
          >
            {mainMenu}
          </Excalidraw>
          {undoConflictView && <UndoConflictDialog
            result={undoConflictView.result}
            preview={{
              token: undoConflictView.preview.token,
              revision: undoConflictView.preview.revision,
              direction: undoConflictView.preview.direction,
            }}
            stale={undoConflictView.stale}
            error={undoConflictView.failure ? '歷史操作未完成，請重新預覽。' : null}
            onCancel={(identity) => { historyAdapterRef.current?.cancel(identity) }}
            onConfirm={(identity) => { historyAdapterRef.current?.confirm(identity) }}
            onRefresh={(identity) => { historyAdapterRef.current?.refresh(identity) }}
          />}
          {runtimeFrozen && <div className="canvas-freeze-overlay" aria-hidden="true" />}
        </div>
      </section>

      <aside className="summary-panel" aria-label={t("AI 重點摘要")}>
        <div id="collaboration-content" className="summary-content" data-panel={dock} hidden={layout.collapsed}
          onKeyDown={e => {
            if (e.key !== 'Escape' || e.defaultPrevented || e.target instanceof HTMLTextAreaElement) return
            toggleDock()
            layoutRoot.current?.querySelector<HTMLButtonElement>('.workspace-rail [aria-pressed=true], .ai-entry[aria-pressed=true]')?.focus()
          }}>
        <div className="dock-heading">
          <h2>{t(heading)}</h2>
          {dock === 'ai' && <span className="connection-badge" data-connected={meetingPanelState.connection === 'connected'}>
            {t(meetingPanelState.connection === 'connected' ? '已連線' : '未連線')}
          </span>}
          <button className="summary-toggle" aria-label={t('收合協作')} aria-expanded="true" aria-controls="collaboration-content" onClick={toggleDock}><Glyph name="close"/></button>
        </div>
        {dock === 'objects' && !layout.collapsed && <Objects root={layoutRoot} api={excalidrawApiRef} disabled={runtimeFrozen}
          onLocate={() => { if (window.matchMedia?.('(max-width: 1060px)')?.matches) toggleDock() }}/>}
        {recovery.warningCodes.map((warningCode) => (
          <p role="alert" key={warningCode}>{warningCode}</p>
        ))}
        {error && <p role="alert">{error}</p>}
        {reconciliationError && <p role="alert">{reconciliationError}</p>}
        {board.attachments
          .filter((metadata) => unavailableAttachmentIds.has(metadata.id))
          .map((metadata) => (
            <p role="alert" key={`missing-${metadata.id}`}>
              {`attachment-missing: ${safeDisplayFileName(metadata.fileName)}`}
            </p>
          ))}
        <div className="collab-section" hidden={dock !== 'ai'}>
        <MeetingPanel embedded
          state={meetingPanelState}
          onRequestReview={meetingClient?.requestReview}
          grantTtlMs={meetingGrantTtlMs}
          expiresAtMs={meetingPermission && 'expiresAtMs' in meetingPermission ? meetingPermission.expiresAtMs : undefined}
          workspaceId={meetingWorkspaceId}
          error={meetingEntryErrorMessage(meetingClient?.getState().error) ?? meetingControlError}
          standby={meetingClient?.getState().status === 'standby'}
          grantLabel={!meetingAdapter && meetingClient ? '配對並授權' : undefined}
          pendingAction={meetingPanelState.permission === 'none'
            ? meetingClient?.getState().status === 'connecting' ? 'grant' : 'cancel'
            : 'control'}
          pendingLocateLabel={pendingMeetingLocateLabel}
          onGrant={meetingAdapter ? meetingConnectionState.connection === 'connected' ? requestMeetingGrant : undefined
            : meetingClient && !meetingEntryErrorMessage(meetingClient.getState().error) && !['standby', 'expired', 'revoked', 'connecting'].includes(meetingClient.getState().status) && Number.isSafeInteger(meetingGrantTtlMs) && meetingGrantTtlMs! > 0
              ? requestClientMeetingGrant : undefined}
          onActivateStandby={activateStandby}
          onPause={pauseMeeting}
          onResume={resumeMeeting}
          onRevoke={revokeMeeting}
          onLocate={pendingMeetingLocate ? acceptMeetingLocate : undefined}
          additionControl={meetingHost && meetingPanelState.permission === 'active' ? (<button type="button" aria-pressed={meetingHost.additionEnabled()} aria-label={meetingHost.additionEnabled() ? t('停止 AI 新增') : t('允許 AI 新增文字、圖形與指定素材')} onClick={() => {
            const enabled = !meetingHost.additionEnabled()
            if (!meetingHost.setAdditionEnabled(enabled)) setMeetingControlError('無法安全啟用新增；請確認儲存空間與分頁狀態。')
            else {
              setMeetingControlError(null)
              void meetingClient?.notifyWriteConsent?.('addition', enabled).catch(() =>
                setMeetingControlError('新增權限已更新，但自動續接通知未送達；請在原對話告知。'))
            }
            setMeetingRevision(value => value + 1)
          }}><span>{t("新增物件")}</span><small>{t(meetingHost.additionEnabled() ? '已開啟' : '未開啟')}</small></button>) : undefined}
          modificationControl={meetingHost && meetingPanelState.permission === 'active' ? (<button type="button" aria-pressed={meetingHost.modificationEnabled()} aria-label={meetingHost.modificationEnabled() ? t('停止 AI 修改並取消等待') : t('允許 AI 修改既有內容')} onPointerDown={event => {
            // Keep the editor occupied until the click cancels pending writes.
            if (meetingHost.modificationEnabled()) event.preventDefault()
          }} onClick={() => {
            const enabled = !meetingHost.modificationEnabled()
            if (!meetingHost.setModificationEnabled(enabled)) setMeetingControlError('無法安全啟用修改；請確認儲存空間與分頁狀態。')
            else {
              setMeetingControlError(null)
              void meetingClient?.notifyWriteConsent?.('modification', enabled).catch(() =>
                setMeetingControlError('修改權限已更新，但自動續接通知未送達；請在原對話告知。'))
            }
            setMeetingRevision(value => value + 1)
          }}><span>{t("修改內容")}</span><small>{t(meetingHost.modificationEnabled() ? '已開啟' : '未開啟')}</small></button>) : undefined}
        >
        {meetingHost && meetingPanelState.permission === 'active' && <section aria-label={t("AI 修改權限")}>

          <p>{t('等待中的修改：')}{(modificationRuntimeRef.current?.status().waiting ?? []).length}{t('；占用最多等待 25 秒，內容變更會重新核對。')}</p>
          <p role="status">{(() => {
            const result = modificationRuntimeRef.current?.status().lastResult
            if (!result) return t('尚無修改結果。')
            const labels = {saved:t('已保存'), 'applied-unsaved':'已套用，尚未保存', unknown:'結果未確認，請查詢收據', rejected:'未套用', prepared:'準備中'}
            return `${t("最近修改：")}${t(labels[result.status])}${canvasLanguage === "en" ? "." : "。"}`
          })()}</p>
        </section>}
        {meetingHost && meetingPanelState.permission === 'active' && <section aria-label={t("AI 新增權限")}>

          {meetingHost.additionEnabled() && <>
            <p>{t('已允許 AI 新增；暫停或撤銷會議會阻止後續新增。')}</p>
            <label>{t('指定可用素材')}<input type="file" multiple onChange={event => {
              try { for (const file of Array.from(event.currentTarget.files ?? [])) additionRuntimeRef.current?.stage(file) }
              catch { setMeetingControlError('素材未全部加入：單檔上限 25 MiB，暫存共 32 MiB、最多 16 份。') }
              event.currentTarget.value = ''
            }} /></label>
            <ul>{((additionRuntimeRef.current?.status() as {materials?:{materialId:string;fileName:string}[]})?.materials ?? []).map(material =>
              <li key={material.materialId}>{safeDisplayFileName(material.fileName)}</li>)}</ul>
          </>}
        </section>}

        </MeetingPanel>
        <p className="focus-hint">{t(focusHint)}</p>

        {meetingHost && undoRuntimeRef.current &&
          <MeetingUndoPanel runtime={undoRuntimeRef.current} enabled={meetingPanelState.permission === 'active'} />}
        </div>
        <section className="collab-section notes-pane" hidden={dock !== 'notes'}>
          <KeyPoints root={layoutRoot} api={excalidrawApiRef} visiblePanel={dock === 'notes' && !layout.collapsed}
            onLocate={() => { if (window.matchMedia?.('(max-width: 1060px)')?.matches) toggleDock() }}
            update={updateCard} cards={board.elements} disabled={runtimeFrozen} add={(kind,text) => settleUiMutation(addCard(kind,text))}/>
        </section>
        <fieldset hidden={dock !== 'files'} className="collab-section runtime-freeze-fieldset" disabled={runtimeFrozen}>
          <h2>{t('來源附件')}</h2>
          <SourceCardPanel
            cards={sourceViews}
            onImport={importFile}
            onRemove={removeSourceCard}
            onInsertPdfPage={async(cardId,page)=>{
              const dataURL=await pdfPageDataUrl(page)
              await runBoardMutation(async()=>{
                const card=store.getSourceCard(cardId),editor=excalidrawApiRef.current
                if(!active.current||!card||!editor)throw new Error('pdf-source-unavailable')
                insertPdfPage(editor,page,dataURL,card.attachmentId,documentFormat(store.getBoard().attachments.find(a=>a.id===card.attachmentId)??{})??'pdf')
              })
            }}
            onDownload={downloadSourceCard}
            onExpand={async (cardId) => { await expandSourceCard(cardId) }}
            onCollapse={(cardId) => settleUiMutation(collapseSourceCard(cardId))}
            onTextSelect={(cardId, text, range) => settleUiMutation(saveSelection(cardId, text, range))}
          />
        </fieldset>
        <div className="collab-section" hidden={dock !== 'history'}>
        <fieldset className="runtime-freeze-fieldset" disabled={runtimeFrozen}>
          <CheckpointConnectionPanel
            client={connectionCheckpointClient}
            coordinator={connectionCheckpointCoordinator}
            refreshRevision={checkpointPanelRevision}
            onRefreshComplete={refreshHistory}
          />
        </fieldset>
        {restoreCoordinator && (
          <>
            <AutomaticCheckpointStatus view={automaticCheckpointView} />
            <HistoryPanel
              rows={historyRows}
              selected={historyPreview}
              restoreState={restoreView}
              returnAvailability={returnAvailability}
              onSelect={selectCheckpoint}
              onRestore={(checkpointId) => restoreCoordinator.restore(checkpointId)}
              onReturn={() => restoreCoordinator.returnToSafety()}
            />
          </>
        )}
        </div>
        {diagnosticFaults && !runtimeFrozen && (
          <DevelopmentDiagnosticsPanel
            storage={storage}
            repository={repository}
            workspaceRepository={workspaceRepository}
            getBoard={() => store.getBoard()}
            faults={diagnosticFaults}
            simulatedMissingAttachmentIds={simulatedMissingAttachmentIds}
            onSetMissingBinarySimulation={setMissingBinarySimulation}
            onRetryAutomaticCheckpoint={() => automaticCheckpointScheduler?.retryNow() ?? Promise.resolve()}
          />
        )}
        </div>
      </aside>
    </main>
  )
}
