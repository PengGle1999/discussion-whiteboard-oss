import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createElement, StrictMode, useEffect, type ComponentType } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryAttachmentRepository } from '../attachments/attachmentRepository'
import type { BoardState } from './boardStore'
import { encodeWorkspaceSnapshot } from './workspaceCodec'
import { MemoryWorkspaceRepository } from './workspaceRepository'
import type { WorkspaceRepository } from './workspaceRepository'
import { observeWorkspaceEncoding } from '../test/workspaceEncodingObserver'
import { MemoryGenerationRepository } from './generationRepository'
import type { GenerationRepository } from './generationTypes'
import type { CheckpointClient } from '../checkpoints/checkpointClient'
import { checkpointAttemptMetadata } from '../checkpoints/checkpointEnvelope'
import type { CheckpointEnvelope } from '../checkpoints/checkpointEnvelopeTypes'
import type { CheckpointListRow } from '../checkpoints/checkpointSidecarProtocol'

let encoding: ReturnType<typeof observeWorkspaceEncoding>
beforeEach(() => { encoding = observeWorkspaceEncoding() })

async function advanceAfterEncoding(milliseconds: number) {
  await act(async () => {
    await encoding.drain()
    await vi.advanceTimersByTimeAsync(milliseconds)
    // Advancing the autosave/checkpoint clocks can start a new codec operation.
    // Drain that newly registered work and its already-attached consumer before
    // asserting the resulting UI state.
    await encoding.drain()
  })
}

const excalidrawProps = vi.hoisted(() => vi.fn())
const excalidrawUpdateProbe = vi.hoisted(() => ({ enabled: false, calls: 0 }))
const checkpointExport = vi.hoisted(() => vi.fn())
const diagnosticPanelProps = vi.hoisted(() => vi.fn())
const checkpointPanelProps = vi.hoisted(() => vi.fn())

vi.mock('@excalidraw/excalidraw', () => ({
  Excalidraw: (props: {
    onChange?: (elements: readonly unknown[], appState: unknown, files: unknown) => void
  }) => {
    excalidrawProps(props)
    useEffect(() => {
      if (!excalidrawUpdateProbe.enabled || excalidrawUpdateProbe.calls >= 6) return
      excalidrawUpdateProbe.calls += 1
      props.onChange?.([], {
        selectedElementIds: {}, viewBackgroundColor: '#ffffff', gridSize: null, gridStep: 5,
        gridModeEnabled: false, zenModeEnabled: false, viewModeEnabled: false,
        scrollX: 0, scrollY: 0, zoom: { value: 1 }, theme: 'light',
      }, {})
    }, [props.onChange])
    return createElement('div', { 'data-testid': 'canvas', 'aria-label': 'Excalidraw canvas' },
      createElement('button', null, 'Undo'), createElement('button', null, 'Redo'))
  },
  convertToExcalidrawElements: () => [],
  exportToBlob: checkpointExport,
}))

vi.mock('../diagnostics/DevelopmentDiagnosticsPanel', () => ({
  DevelopmentDiagnosticsPanel: (props: unknown) => {
    diagnosticPanelProps(props)
    return createElement('div', { 'data-testid': 'diagnostics-probe' })
  },
}))

vi.mock('../checkpoints/CheckpointConnectionPanel', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../checkpoints/CheckpointConnectionPanel')>()
  return {
    CheckpointConnectionPanel: (props: Parameters<typeof actual.CheckpointConnectionPanel>[0]) => {
      checkpointPanelProps(props)
      return createElement(actual.CheckpointConnectionPanel, props)
    },
  }
})

import App, { createRuntimeMutationGate, type AppProps } from '../App'

const emptyBoard = (): BoardState => ({
  elements: [], attachments: [], sourceCards: [], selections: [], checkpoints: [],
})

const sceneAppState = () => ({
  viewBackgroundColor: '#ffffff', gridSize: null, gridStep: 5,
  gridModeEnabled: false, zenModeEnabled: false, viewModeEnabled: false,
  scrollX: 12, scrollY: 24, zoom: { value: 1 }, theme: 'light',
})

function rectangle() {
  return {
    id: 'shape-1', type: 'rectangle', x: 1, y: 2,
    strokeColor: '#1b1b1f', backgroundColor: 'transparent', fillStyle: 'solid',
    strokeWidth: 1, strokeStyle: 'solid', roundness: null, roughness: 1,
    opacity: 100, width: 100, height: 50, angle: 0, seed: 1, version: 1,
    versionNonce: 2, index: 'a0', isDeleted: false, groupIds: [], frameId: null,
    boundElements: null, updated: 1, link: null, locked: false,
  }
}

const projectId = '11111111-1111-4111-8111-111111111111'
const targetId = '22222222-2222-4222-8222-222222222222'

async function checkpointFixture(initiallyPaired = false, rejectConcurrentReads = false) {
  const workspace = await encodeWorkspaceSnapshot({
    boardState: emptyBoard(), elements: [], appState: sceneAppState(), files: {},
    reason: 'autosave', parentSnapshotId: null, sequence: 10,
    now: new Date('2026-08-30T00:00:00.000Z'), snapshotId: 'target-snapshot',
  })
  let paired = initiallyPaired
  let draft: CheckpointEnvelope | null = null
  const binaries = new Map<string, Map<string, Blob>>()
  const saved = new Map<string, CheckpointEnvelope>([[targetId, {
    format: 1, projectId, checkpointId: targetId, sequence: 1, kind: 'manual', locked: true,
    unlockedAtMs: null, lockEvents: [], eventAt: '2026-08-30T00:00:00.000Z',
    writtenAt: '2026-08-30T00:00:00.000Z', summaryAt: '2026-08-30T00:00:00.000Z',
    parentIds: [], resume: { topic: 'Target', summary: 'Keep this', questions: [], nextSteps: [], tags: ['target'] },
    workspace, attachmentRefs: [],
  }]])
  const rows = (): CheckpointListRow[] => [...saved.values()].map((item) => ({
    checkpointId: item.checkpointId, sequence: item.sequence, kind: item.kind,
    locked: item.locked, writtenAt: item.writtenAt, eventAt: item.eventAt,
    summaryAt: item.summaryAt, ...checkpointAttemptMetadata(item),
    parentIds: item.parentIds, referenceBytes: 0,
  }))
  const usage = { logicalBytes: 0, allocatedLowerBytes: 0, allocatedUpperBytes: 0,
    allocationPrecisionBytesPerFile: 512,
    allocationScope: 'file-allocation-excluding-shared-filesystem-metadata',
    categories: { blobs: 0, nodes: 0, index: 0, coordinator: 0, staging: 0, other: 0 },
    referencedBytes: 0, uniqueReferencedBlobBytes: 0, deduplicatedLogicalBytes: 0,
    reclaimableBytes: null, nodeCount: 0, milestoneCount: 0, diskFreeBytes: 1,
    measuredAt: '2026-08-30T00:00:00.000Z' }
  let activeRead = false
  const serializeRead = async <T,>(read: () => T): Promise<T> => {
    if (rejectConcurrentReads && activeRead) throw new Error('invalid-request')
    activeRead = true
    try {
      if (rejectConcurrentReads) await new Promise((resolve) => setTimeout(resolve, 10))
      return read()
    } finally {
      activeRead = false
    }
  }
  const client: CheckpointClient = {
    getProjectId: vi.fn(() => { if (!paired) throw new Error('pairing-required'); return projectId }),
    createChallenge: vi.fn(async () => ({ challengeId: '33333333-3333-4333-8333-333333333333', expiresAt: '2026-08-30T01:00:00.000Z' })),
    pair: vi.fn(async () => { paired = true }), claimControl: vi.fn(async () => undefined),
    list: vi.fn(async () => serializeRead(() => { if (!paired) throw new Error('pairing-required'); return rows() })),
    overview: vi.fn(async () => serializeRead(() => {
      if (!paired) throw new Error('pairing-required')
      return { rows: rows(), usage }
    })),
    registerCurrentProject: vi.fn(),
    registeredOverview: vi.fn(async () => ({ revision: 0, projects: [], totals: {
      knownPhysicalBytes: 0, knownCheckpointCount: 0, knownMilestoneCount: 0,
      incompleteProjectIds: [], complete: true, globalMilestoneNotice: false,
    } })), cleanupPreview: vi.fn(), purgeAutomatic: vi.fn(), purgeMilestones: vi.fn(),
    read: vi.fn(async (id) => { const item = saved.get(id); if (!item) throw new Error('checkpoint-unhealthy'); return structuredClone(item) }),
    readAttachment: vi.fn(async (checkpointId, ref) => {
      const blob = binaries.get(checkpointId)?.get(ref.attachmentId)
      if (!blob) throw new Error('attachment-missing')
      return blob
    }),
    beginDraft: vi.fn(async (_requestId, envelope) => { draft = structuredClone(envelope) }),
    uploadAttachment: vi.fn(async (requestId, ref, blob) => {
      const bucket = binaries.get(requestId) ?? new Map<string, Blob>()
      bucket.set(ref.attachmentId, blob)
      binaries.set(requestId, bucket)
    }),
    commitDraft: vi.fn(async () => {
      if (!draft) throw new Error('checkpoint-write-failed')
      const stored = draft.format === 2
        ? { ...draft, writtenAt: new Date().toISOString() }
        : draft
      saved.set(draft.checkpointId, stored)
      return { checkpointId: draft.checkpointId, sequence: draft.sequence }
    }),
  }
  return { client, saved }
}

afterEach(async () => {
  try {
    cleanup()
    if (vi.isFakeTimers()) vi.runAllTicks()
    await encoding.drain()
    if (vi.isFakeTimers()) {
      await vi.advanceTimersByTimeAsync(0)
      expect(vi.getTimerCount()).toBe(0)
    }
  } finally {
    window.history.replaceState({}, '', '/')
    vi.restoreAllMocks()
    excalidrawProps.mockReset()
    excalidrawUpdateProbe.enabled = false
    excalidrawUpdateProbe.calls = 0
    checkpointExport.mockReset()
    diagnosticPanelProps.mockReset()
    checkpointPanelProps.mockReset()
    vi.useRealTimers()
  }
})

describe('workspace acceptance', () => {
  it('retries one transient latest-checkpoint read before blocking automatic history', async () => {
    const fixture = await checkpointFixture(true)
    const originalRead = vi.mocked(fixture.client.read).getMockImplementation()!
    vi.mocked(fixture.client.read)
      .mockRejectedValueOnce(new Error('checkpoint-unhealthy'))
      .mockImplementation(originalRead)

    render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(), attachmentRepository: new MemoryAttachmentRepository(),
      workspaceRepository: new MemoryWorkspaceRepository(),
      generationRepository: new MemoryGenerationRepository(), checkpointClient: fixture.client,
    }))

    await screen.findByRole('heading', { name: '專案儲存空間' }, { timeout: 3_000 })
    const history = await screen.findByRole('list', { name: '節點歷史清單' })
    await waitFor(() => expect(fixture.client.read).toHaveBeenCalledTimes(2))
    expect(vi.mocked(fixture.client.overview).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(fixture.client.list).mock.invocationCallOrder[0]!)
    expect(vi.mocked(fixture.client.list).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(fixture.client.read).mock.invocationCallOrder[0]!)
    expect(history).toHaveTextContent('#1 · 手動')
    expect(screen.queryByText('自動節點暫停')).not.toBeInTheDocument()
  })

  it('refreshes History in the same page after pairing and after a manual checkpoint', async () => {
    const fixture = await checkpointFixture(false)
    render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(), attachmentRepository: new MemoryAttachmentRepository(),
      workspaceRepository: new MemoryWorkspaceRepository(),
      generationRepository: new MemoryGenerationRepository(), checkpointClient: fixture.client,
    }))
    await screen.findByTestId('canvas')
    expect(screen.queryByRole('list', { name: '節點歷史清單' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '連接本機節點服務' }))
    fireEvent.change(await screen.findByLabelText('六位數配對碼'), { target: { value: '123456' } })
    fireEvent.click(screen.getByRole('button', { name: '完成配對' }))
    const history = await screen.findByRole('list', { name: '節點歷史清單' })
    expect(history).toHaveTextContent('#1 · 手動')

    fireEvent.change(screen.getByLabelText('節點名稱'), { target: { value: 'New milestone' } })
    fireEvent.click(screen.getByRole('button', { name: '建立手動節點' }))
    await waitFor(() => expect(history).toHaveTextContent('#2 · 手動'))
  })

  it('finishes the initial overview before refreshing History after pairing', async () => {
    const fixture = await checkpointFixture(false, true)
    render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(), attachmentRepository: new MemoryAttachmentRepository(),
      workspaceRepository: new MemoryWorkspaceRepository(),
      generationRepository: new MemoryGenerationRepository(), checkpointClient: fixture.client,
    }))
    await screen.findByTestId('canvas')

    fireEvent.click(screen.getByRole('button', { name: '連接本機節點服務' }))
    fireEvent.change(await screen.findByLabelText('六位數配對碼'), { target: { value: '123456' } })
    fireEvent.click(screen.getByRole('button', { name: '完成配對' }))

    expect(await screen.findByText('Ready')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    const history = await screen.findByRole('list', { name: '節點歷史清單' })
    expect(history).toHaveTextContent('#1 · 手動')

    fireEvent.change(screen.getByLabelText('節點名稱'), { target: { value: 'Serialized milestone' } })
    fireEvent.click(screen.getByRole('button', { name: '建立手動節點' }))

    await waitFor(() => expect(history).toHaveTextContent('#2 · 手動'))
    expect(screen.getByText('Ready')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('finishes the initial overview before loading History for a persisted session', async () => {
    const fixture = await checkpointFixture(true, true)
    render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(), attachmentRepository: new MemoryAttachmentRepository(),
      workspaceRepository: new MemoryWorkspaceRepository(),
      generationRepository: new MemoryGenerationRepository(), checkpointClient: fixture.client,
    }))

    expect(await screen.findByText('Ready')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: '專案儲存空間' })).toBeInTheDocument()
    expect(await screen.findByRole('list', { name: '節點歷史清單' })).toHaveTextContent('#1 · 手動')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('creates and refreshes one automatic history row after sixty seconds of idle meaningful work', async () => {
    const fixture = await checkpointFixture(true, true)
    const generations = new MemoryGenerationRepository()
    const commitWorkspace = vi.spyOn(generations, 'commitWorkspace')
    render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(), attachmentRepository: new MemoryAttachmentRepository(),
      workspaceRepository: new MemoryWorkspaceRepository(),
      generationRepository: generations, checkpointClient: fixture.client,
    }))
    await screen.findByRole('list', { name: '節點歷史清單' })
    await waitFor(() => expect(fixture.client.read).toHaveBeenCalledWith(targetId))
    await waitFor(() => expect(commitWorkspace).toHaveBeenCalled())
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    await waitFor(() => expect(screen.queryByText('自動節點暫停')).not.toBeInTheDocument())
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-11T00:00:00.000Z'))

    const onChange = excalidrawProps.mock.calls.at(-1)![0].onChange as (
      elements: readonly unknown[], appState: unknown, files: unknown,
    ) => void
    onChange([rectangle()], { ...sceneAppState(), selectedElementIds: {} }, {})
    await advanceAfterEncoding(60_000)

    await vi.waitFor(() => expect(fixture.client.commitDraft).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(
      screen.getByRole('list', { name: '節點歷史清單' }),
    ).toHaveTextContent('#2 · 自動'))
    await vi.waitFor(() => expect(screen.getByText('已保存節點：2')).toBeInTheDocument())
    const automatic = [...fixture.saved.values()].find((item) => item.kind === 'automatic')
    if (!automatic) throw new Error('automatic checkpoint was not created')
    expect(automatic).toMatchObject({
      format: 2, kind: 'automatic', locked: false,
      recoveredAfterOffline: false,
      writtenAt: expect.stringMatching(/^2026-09-11T00:01:00\.\d{3}Z$/),
    })
    expect(automatic.writtenAt >= (automatic.eventAt ?? '')).toBe(true)
  })

  it('keeps Phase A autosave working while an automatic checkpoint remains pending', async () => {
    const fixture = await checkpointFixture(true)
    const workspaceRepository = new MemoryWorkspaceRepository()
    const generations = new MemoryGenerationRepository()
    const commitWorkspace = vi.spyOn(generations, 'commitWorkspace')
    render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(), attachmentRepository: new MemoryAttachmentRepository(),
      workspaceRepository, generationRepository: generations,
      checkpointClient: fixture.client,
    }))
    await screen.findByRole('list', { name: '節點歷史清單' })
    await waitFor(() => expect(commitWorkspace).toHaveBeenCalled())
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    await waitFor(() => expect(screen.queryByText('自動節點暫停')).not.toBeInTheDocument())
    vi.mocked(fixture.client.commitDraft).mockRejectedValue(new Error('storage-full'))
    vi.useFakeTimers()

    const onChange = excalidrawProps.mock.calls.at(-1)![0].onChange as (
      elements: readonly unknown[], appState: unknown, files: unknown,
    ) => void
    onChange([rectangle()], { ...sceneAppState(), selectedElementIds: {} }, {})
    await advanceAfterEncoding(60_000)
    await vi.waitFor(() => expect(screen.getByText('節點待補')).toBeInTheDocument())
    expect(document.querySelector('[data-save-status="saved"]')).toBeInTheDocument()

    onChange([{ ...rectangle(), width: 140, version: 2 }], {
      ...sceneAppState(), selectedElementIds: {},
    }, {})
    await advanceAfterEncoding(750)
    const pointer = await generations.getActivePointer()
    expect((await generations.readWorkspace(
      pointer.activeGenerationId, 'latest',
    ))?.body.scene.elements).toMatchObject([
      { id: 'shape-1', width: 140, version: 2 },
    ])
    expect(screen.getByText('節點待補')).toBeInTheDocument()
  })

  it('wires bounded development-only timeout and storage-full diagnostics into warning state', async () => {
    window.history.replaceState({}, '', '/?diagnostics=1')
    const fixture = await checkpointFixture(true)
    const generations = new MemoryGenerationRepository()
    render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(), attachmentRepository: new MemoryAttachmentRepository(),
      workspaceRepository: new MemoryWorkspaceRepository(),
      generationRepository: generations, checkpointClient: fixture.client,
    }))
    await screen.findByRole('list', { name: '節點歷史清單' })
    await waitFor(() => expect(fixture.client.read).toHaveBeenCalledWith(targetId))
    await waitFor(() => expect(generations.getActivePointer()).resolves.toBeTruthy())
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    await waitFor(() => expect(screen.queryByText('自動節點暫停')).not.toBeInTheDocument())
    const diagnostics = diagnosticPanelProps.mock.calls.at(-1)![0] as {
      faults: {
        armAutomaticCheckpointFailure: (code: 'operation-timeout' | 'storage-full') => void
        advanceAutomaticCheckpointWarningWindow: () => void
      }
      onRetryAutomaticCheckpoint: () => Promise<void>
    }
    vi.useFakeTimers()

    diagnostics.faults.armAutomaticCheckpointFailure('operation-timeout')
    const onChange = excalidrawProps.mock.calls.at(-1)![0].onChange as (
      elements: readonly unknown[], appState: unknown, files: unknown,
    ) => void
    onChange([rectangle()], { ...sceneAppState(), selectedElementIds: {} }, {})
    await advanceAfterEncoding(60_000)
    await vi.waitFor(() => expect(screen.getByText('節點待補')).toBeInTheDocument())
    expect(screen.getByText('operation-timeout')).toBeInTheDocument()

    diagnostics.faults.advanceAutomaticCheckpointWarningWindow()
    await act(async () => { await diagnostics.onRetryAutomaticCheckpoint() })
    expect(screen.getByText('自動節點已等待超過 15 分鐘')).toBeInTheDocument()
    expect(screen.getByText('operation-timeout')).toBeInTheDocument()

    diagnostics.faults.armAutomaticCheckpointFailure('storage-full')
    await act(async () => { await diagnostics.onRetryAutomaticCheckpoint() })
    expect(screen.getByText('storage-full')).toBeInTheDocument()
    expect(fixture.client.beginDraft).not.toHaveBeenCalled()
  })

  it('wires App restore through freeze, drain, stable Safety, activation and reload', async () => {
    const fixture = await checkpointFixture(true)
    const generations = new MemoryGenerationRepository()
    const calls: string[] = []
    for (const method of ['stage', 'verify', 'activate'] as const) {
      const original = generations[method].bind(generations)
      vi.spyOn(generations, method).mockImplementation((async (input: never) => {
        calls.push(method)
        return original(input)
      }) as never)
    }
    const originalBegin = vi.mocked(fixture.client.beginDraft).getMockImplementation()!
    vi.mocked(fixture.client.beginDraft).mockImplementation(async (id, envelope) => {
      calls.push('safety')
      await originalBegin(id, envelope)
    })
    let releaseImport!: () => void
    let importStarted!: () => void
    const started = new Promise<void>((resolve) => { importStarted = resolve })
    const importGate = new Promise<void>((resolve) => { releaseImport = resolve })
    const persistBoard = vi.fn(async () => {
      calls.push('import-started')
      importStarted()
      await importGate
      calls.push('import-complete')
    })
    const reload = vi.fn(() => { calls.push('reload') })
    render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(), attachmentRepository: new MemoryAttachmentRepository(),
      workspaceRepository: new MemoryWorkspaceRepository(), generationRepository: generations,
      checkpointClient: fixture.client, persistBoard, reload,
    }))
    await screen.findByRole('list', { name: '節點歷史清單' })

    fireEvent.change(screen.getByLabelText('拖放任意檔案，或選擇檔案'), {
      target: { files: [new File(['keep'], 'keep.txt', { type: 'text/plain' })] },
    })
    await started
    fireEvent.click(screen.getByRole('button', { name: '還原節點 #1' }))
    fireEvent.click(await screen.findByRole('button', { name: '確認還原節點 #1' }))

    await waitFor(() => expect(document.querySelector('.canvas-freeze-overlay')).toBeInTheDocument())
    expect((excalidrawProps.mock.calls.at(-1)![0] as { viewModeEnabled?: boolean }).viewModeEnabled).toBe(true)
    expect(screen.getByRole('button', { name: '新增暫定結論' })).toBeDisabled()
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(calls).not.toContain('safety')

    releaseImport()
    await waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(calls.indexOf('import-complete')).toBeLessThan(calls.indexOf('safety'))
    expect(calls).toEqual(expect.arrayContaining(['safety', 'stage', 'verify', 'activate', 'reload']))
    expect((await generations.getActivePointer()).returnTarget).toMatchObject({
      projectId,
    })
  })

  it('rechecks the exact Safety return target after App remount when the first verified read is transiently unavailable', async () => {
    const fixture = await checkpointFixture(true)
    const generations = new MemoryGenerationRepository()
    const firstReload = vi.fn()
    const firstView = render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(),
      attachmentRepository: new MemoryAttachmentRepository(),
      workspaceRepository: new MemoryWorkspaceRepository(),
      generationRepository: generations,
      checkpointClient: fixture.client,
      reload: firstReload,
    }))

    await screen.findByRole('list', { name: '節點歷史清單' })
    fireEvent.click(screen.getByRole('button', { name: '還原節點 #1' }))
    fireEvent.click(await screen.findByRole('button', { name: '確認還原節點 #1' }))
    await waitFor(() => expect(firstReload).toHaveBeenCalledOnce())

    const pointer = await generations.getActivePointer()
    expect(pointer.returnTarget).not.toBeNull()
    const safetyId = pointer.returnTarget!.safetyCheckpointId
    const originalRead = vi.mocked(fixture.client.read).getMockImplementation()
    expect(originalRead).toBeDefined()
    let failSafetyOnce = true
    vi.mocked(fixture.client.read).mockImplementation(async (checkpointId) => {
      if (checkpointId === safetyId && failSafetyOnce) {
        failSafetyOnce = false
        throw new Error('sidecar-offline')
      }
      return originalRead!(checkpointId)
    })

    firstView.unmount()
    render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(),
      attachmentRepository: new MemoryAttachmentRepository(),
      workspaceRepository: new MemoryWorkspaceRepository(),
      generationRepository: generations,
      checkpointClient: fixture.client,
      reload: vi.fn(),
    }))

    await screen.findByRole('list', { name: '節點歷史清單' })
    await waitFor(() => expect(screen.getByRole('button', { name: '返回 Safety 節點' })).toBeEnabled())
    expect(failSafetyOnce).toBe(false)
  })

  it('keeps the exact Safety return target available after a no-fault App remount', async () => {
    const fixture = await checkpointFixture(true)
    const generations = new MemoryGenerationRepository()
    const firstView = render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(),
      attachmentRepository: new MemoryAttachmentRepository(),
      workspaceRepository: new MemoryWorkspaceRepository(),
      generationRepository: generations,
      checkpointClient: fixture.client,
      reload: vi.fn(),
    }))

    await screen.findByRole('list', { name: '節點歷史清單' })
    fireEvent.click(screen.getByRole('button', { name: '還原節點 #1' }))
    fireEvent.click(await screen.findByRole('button', { name: '確認還原節點 #1' }))
    const beforeRemount = await waitFor(async () => {
      const pointer = await generations.getActivePointer()
      expect(pointer.returnTarget).not.toBeNull()
      return pointer
    })

    firstView.unmount()
    render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(),
      attachmentRepository: new MemoryAttachmentRepository(),
      workspaceRepository: new MemoryWorkspaceRepository(),
      generationRepository: generations,
      checkpointClient: fixture.client,
      reload: vi.fn(),
    }))

    await screen.findByRole('list', { name: '節點歷史清單' })
    await waitFor(() => expect(screen.getByRole('button', { name: '返回 Safety 節點' })).toBeEnabled())
    expect(await generations.getActivePointer()).toEqual(beforeRemount)
  })

  it('disables Safety return immediately while a history refresh rechecks availability', async () => {
    const fixture = await checkpointFixture(true)
    const generations = new MemoryGenerationRepository()
    const firstView = render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(),
      attachmentRepository: new MemoryAttachmentRepository(),
      workspaceRepository: new MemoryWorkspaceRepository(),
      generationRepository: generations,
      checkpointClient: fixture.client,
      reload: vi.fn(),
    }))

    await screen.findByRole('list', { name: '節點歷史清單' })
    fireEvent.click(screen.getByRole('button', { name: '還原節點 #1' }))
    fireEvent.click(await screen.findByRole('button', { name: '確認還原節點 #1' }))
    await waitFor(async () => expect((await generations.getActivePointer()).returnTarget).not.toBeNull())

    firstView.unmount()
    render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(),
      attachmentRepository: new MemoryAttachmentRepository(),
      workspaceRepository: new MemoryWorkspaceRepository(),
      generationRepository: generations,
      checkpointClient: fixture.client,
      reload: vi.fn(),
    }))
    await screen.findByRole('list', { name: '節點歷史清單' })
    const returnButton = screen.getByRole('button', { name: '返回 Safety 節點' })
    await waitFor(() => expect(returnButton).toBeEnabled())

    const safetyId = (await generations.getActivePointer()).returnTarget!.safetyCheckpointId
    const originalRead = vi.mocked(fixture.client.read).getMockImplementation()!
    let releaseRead!: () => void
    const readGate = new Promise<void>((resolve) => { releaseRead = resolve })
    vi.mocked(fixture.client.read).mockImplementation(async (checkpointId) => {
      if (checkpointId === safetyId) await readGate
      return originalRead(checkpointId)
    })

    fireEvent.change(screen.getByLabelText('節點名稱'), { target: { value: 'Refresh milestone' } })
    fireEvent.click(screen.getByRole('button', { name: '建立手動節點' }))
    await waitFor(() => expect(returnButton).toBeDisabled())

    releaseRead()
    await waitFor(() => expect(returnButton).toBeEnabled())
  })

  it.each(['pre-quiesce', 'post-quiesce'] as const)(
    'keeps App restore lifecycle fail-closed for %s failure',
    async (phase) => {
      const fixture = await checkpointFixture(true)
      const generations = new MemoryGenerationRepository()
      if (phase === 'pre-quiesce') {
        vi.spyOn(generations, 'stage').mockRejectedValue(new Error('private-stage-detail'))
      } else {
        vi.spyOn(generations, 'activate').mockRejectedValue(new Error('private-activate-detail'))
      }
      const reload = vi.fn()
      render(createElement(App as ComponentType<AppProps>, {
        storage: new Map(), attachmentRepository: new MemoryAttachmentRepository(),
        workspaceRepository: new MemoryWorkspaceRepository(), generationRepository: generations,
        checkpointClient: fixture.client, reload,
      }))
      await screen.findByRole('list', { name: '節點歷史清單' })
      fireEvent.click(screen.getByRole('button', { name: '還原節點 #1' }))
      fireEvent.click(await screen.findByRole('button', { name: '確認還原節點 #1' }))
      await screen.findByText('restore-failed')

      if (phase === 'pre-quiesce') {
        expect(reload).not.toHaveBeenCalled()
        await waitFor(() => expect(document.querySelector('.canvas-freeze-overlay')).not.toBeInTheDocument())
        expect((excalidrawProps.mock.calls.at(-1)![0] as { viewModeEnabled?: boolean }).viewModeEnabled).toBe(false)
      } else {
        expect(reload).toHaveBeenCalledOnce()
        expect(document.querySelector('.canvas-freeze-overlay')).toBeInTheDocument()
      }
      expect(document.body).not.toHaveTextContent('private-')
    },
  )

  it('keeps a verified checkpoint restorable when preview export fails', async () => {
    const fixture = await checkpointFixture(true)
    const checkpoint = fixture.saved.get(targetId)!
    const visualWorkspace = await encodeWorkspaceSnapshot({
      boardState: emptyBoard(), elements: [rectangle()], appState: sceneAppState(), files: {},
      reason: 'autosave', parentSnapshotId: null, sequence: 11,
      now: new Date('2026-08-30T00:01:00.000Z'), snapshotId: 'preview-failure-snapshot',
    })
    fixture.saved.set(targetId, { ...checkpoint, workspace: visualWorkspace })
    checkpointExport.mockRejectedValueOnce(new Error('private-preview-detail'))
    render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(), attachmentRepository: new MemoryAttachmentRepository(),
      workspaceRepository: new MemoryWorkspaceRepository(),
      generationRepository: new MemoryGenerationRepository(), checkpointClient: fixture.client,
    }))
    await screen.findByRole('list', { name: '節點歷史清單' })

    fireEvent.click(screen.getByRole('button', { name: '查看節點 #1' }))

    expect(await screen.findByText('checkpoint-preview-failed')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '還原節點 #1' })).toBeEnabled()
    expect(screen.queryByText('此節點驗證失敗，只能查看錯誤資訊。')).not.toBeInTheDocument()
    expect(document.body).not.toHaveTextContent('private-preview-detail')
  })

  it('keeps an unreadable checkpoint invalid and non-restorable', async () => {
    const fixture = await checkpointFixture(true)
    vi.mocked(fixture.client.read).mockRejectedValue(new Error('private-read-detail'))
    render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(), attachmentRepository: new MemoryAttachmentRepository(),
      workspaceRepository: new MemoryWorkspaceRepository(),
      generationRepository: new MemoryGenerationRepository(), checkpointClient: fixture.client,
    }))
    await screen.findByRole('list', { name: '節點歷史清單' })
    expect(await screen.findByText('自動節點暫停', {}, { timeout: 2_000 })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '查看節點 #1' }))

    expect(await screen.findByText('checkpoint-unhealthy')).toBeInTheDocument()
    expect(screen.getByText('此節點驗證失敗，只能查看錯誤資訊。')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '還原節點 #1' })).toBeDisabled()
    expect(checkpointExport).not.toHaveBeenCalled()
    expect(document.body).not.toHaveTextContent('private-read-detail')
  })

  it('disposes switched, late and unmounted checkpoint previews through App wiring', async () => {
    const fixture = await checkpointFixture(true)
    const first = fixture.saved.get(targetId)!
    const visualWorkspace = await encodeWorkspaceSnapshot({
      boardState: emptyBoard(), elements: [rectangle()], appState: sceneAppState(), files: {},
      reason: 'autosave', parentSnapshotId: null, sequence: 11,
      now: new Date('2026-08-30T00:01:00.000Z'), snapshotId: 'visual-snapshot',
    })
    fixture.saved.set(targetId, { ...first, workspace: visualWorkspace })
    const secondId = '44444444-4444-4444-8444-444444444444'
    fixture.saved.set(secondId, {
      ...first, checkpointId: secondId, sequence: 2, workspace: visualWorkspace,
      writtenAt: '2026-08-30T00:02:00.000Z', eventAt: '2026-08-30T00:02:00.000Z',
      summaryAt: '2026-08-30T00:02:00.000Z',
    })
    let releaseLate!: (blob: Blob) => void
    const late = new Promise<Blob>((resolve) => { releaseLate = resolve })
    checkpointExport
      .mockImplementationOnce(() => late)
      .mockResolvedValueOnce(new Blob(['second'], { type: 'image/png' }))
    const createObjectURL = vi.spyOn(URL, 'createObjectURL')
      .mockReturnValueOnce('blob:second')
      .mockReturnValueOnce('blob:late')
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    const view = render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(), attachmentRepository: new MemoryAttachmentRepository(),
      workspaceRepository: new MemoryWorkspaceRepository(),
      generationRepository: new MemoryGenerationRepository(), checkpointClient: fixture.client,
    }))
    await screen.findByRole('list', { name: '節點歷史清單' })

    fireEvent.click(screen.getByRole('button', { name: '查看節點 #1' }))
    await waitFor(() => expect(checkpointExport).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('button', { name: '查看節點 #2' }))
    expect(await screen.findByRole('img', { name: '節點 #2 畫布預覽' })).toHaveAttribute('src', 'blob:second')

    releaseLate(new Blob(['late'], { type: 'image/png' }))
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:late'))
    expect(screen.getByRole('img', { name: '節點 #2 畫布預覽' })).toHaveAttribute('src', 'blob:second')
    view.unmount()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:second')
    expect(createObjectURL).toHaveBeenCalledTimes(2)
  })

  it('bounds stale UI mutation rejections and diagnostics during the immediate freeze window', async () => {
    window.history.replaceState({}, '', '/?diagnostics=1')
    const fixture = await checkpointFixture(true)
    const generations = new MemoryGenerationRepository()
    let rejectStage!: (error: Error) => void
    const stageGate = new Promise<void>((_resolve, reject) => { rejectStage = reject })
    vi.spyOn(generations, 'stage').mockImplementation(async () => stageGate)
    const unhandled = vi.fn()
    window.addEventListener('unhandledrejection', unhandled)
    try {
      render(createElement(App as ComponentType<AppProps>, {
        storage: new Map(), attachmentRepository: new MemoryAttachmentRepository(),
        workspaceRepository: new MemoryWorkspaceRepository(), generationRepository: generations,
        checkpointClient: fixture.client, reload: vi.fn(),
      }))
      await screen.findByRole('list', { name: '節點歷史清單' })
      fireEvent.change(screen.getByLabelText('拖放任意檔案，或選擇檔案'), {
        target: { files: [new File(['select me'], 'freeze.txt', { type: 'text/plain' })] },
      })
      await screen.findAllByText('freeze.txt')
      fireEvent.click(screen.getByRole('button', { name: '展開 freeze.txt' }))
      const textarea = await screen.findByLabelText('附件文字預覽') as HTMLTextAreaElement
      textarea.setSelectionRange(0, 6)
      fireEvent.select(textarea)
      const collapse = screen.getByRole('button', { name: '收合 freeze.txt' })
      const confirmSelection = screen.getByRole('button', { name: '確認文字選取' })
      const add = screen.getByRole('button', { name: '新增暫定結論' })
      const diagnostics = diagnosticPanelProps.mock.calls.at(-1)![0] as {
        onSetMissingBinarySimulation: (id: string, missing: boolean) => void
      }

      fireEvent.click(screen.getByRole('button', { name: '還原節點 #1' }))
      fireEvent.click(await screen.findByRole('button', { name: '確認還原節點 #1' }))
      await waitFor(() => expect(document.querySelector('.canvas-freeze-overlay')).toBeInTheDocument())
      const fieldset = document.querySelector('.runtime-freeze-fieldset') as HTMLFieldSetElement
      fieldset.removeAttribute('disabled')
      add.removeAttribute('disabled')
      fireEvent.click(collapse)
      fireEvent.click(confirmSelection)
      fireEvent.click(add)
      diagnostics.onSetMissingBinarySimulation('not-a-real-attachment', true)
      await act(async () => { await Promise.resolve(); await Promise.resolve() })
      expect(unhandled).not.toHaveBeenCalled()

      await waitFor(() => expect(generations.stage).toHaveBeenCalledOnce())
      rejectStage(new Error('private-stage-detail'))
      await screen.findByText('restore-failed')
      await waitFor(() => expect(document.querySelector('.canvas-freeze-overlay')).not.toBeInTheDocument())
      const pointer = await generations.getActivePointer()
      const latest = await generations.readWorkspace(pointer.activeGenerationId, 'latest')
      expect(latest?.body.boardState.elements).toHaveLength(0)
      expect(latest?.body.boardState.selections).toHaveLength(0)
      expect(latest?.body.boardState.sourceCards[0]?.collapsed).toBe(false)
      await screen.findByTestId('diagnostics-probe')
      const after = diagnosticPanelProps.mock.calls.at(-1)![0] as {
        simulatedMissingAttachmentIds: ReadonlySet<string>
      }
      expect(after.simulatedMissingAttachmentIds.size).toBe(0)
    } finally {
      window.removeEventListener('unhandledrejection', unhandled)
    }
  })

  it('does not leak diagnostics query state into the next ordinary App render', async () => {
    render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(), attachmentRepository: new MemoryAttachmentRepository(),
      workspaceRepository: new MemoryWorkspaceRepository(),
    }))
    await screen.findByTestId('canvas')
    expect(screen.queryByTestId('diagnostics-probe')).not.toBeInTheDocument()
  })

  it('rejects the UI-facing Safety facade while restore has frozen the App runtime', async () => {
    const fixture = await checkpointFixture(true)
    const generations = new MemoryGenerationRepository()
    let rejectStage!: (error: Error) => void
    const stageGate = new Promise<void>((_resolve, reject) => { rejectStage = reject })
    vi.spyOn(generations, 'stage').mockImplementation(async () => stageGate)
    render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(), attachmentRepository: new MemoryAttachmentRepository(),
      workspaceRepository: new MemoryWorkspaceRepository(), generationRepository: generations,
      checkpointClient: fixture.client, reload: vi.fn(),
    }))
    await screen.findByRole('list', { name: '節點歷史清單' })
    fireEvent.click(screen.getByRole('button', { name: '還原節點 #1' }))
    fireEvent.click(await screen.findByRole('button', { name: '確認還原節點 #1' }))
    await waitFor(() => expect(generations.stage).toHaveBeenCalledOnce())
    const before = vi.mocked(fixture.client.beginDraft).mock.calls.length
    const panel = checkpointPanelProps.mock.calls.at(-1)![0] as {
      coordinator: { createSafety: () => Promise<unknown> }
    }
    const outcome = await panel.coordinator.createSafety().then(
      () => 'resolved',
      (cause: unknown) => cause instanceof Error ? cause.message : 'unknown',
    )
    const after = vi.mocked(fixture.client.beginDraft).mock.calls.length
    rejectStage(new Error('finish-test'))
    await screen.findByText('restore-failed')

    expect(outcome).toBe('workspace-frozen')
    expect(after).toBe(before)
  })

  it('freezes new mutations immediately and drains already-started operations', async () => {
    const gate = createRuntimeMutationGate()
    let release!: () => void
    const pending = gate.run(() => new Promise<void>((resolve) => { release = resolve }))
    const draining = gate.freezeAndDrain()

    await expect(gate.run(async () => undefined)).rejects.toThrow('workspace-frozen')
    let drained = false
    void draining.then(() => { drained = true })
    await Promise.resolve()
    expect(drained).toBe(false)

    release()
    await pending
    await draining
    expect(drained).toBe(true)
  })

  it('resumes before quiesce but never reopens a quiesced runtime', async () => {
    const gate = createRuntimeMutationGate()
    await gate.freezeAndDrain()
    gate.resume()
    await expect(gate.run(async () => 'resumed')).resolves.toBe('resumed')

    await gate.freezeAndDrain()
    gate.quiesce()
    gate.resume()
    await expect(gate.run(async () => undefined)).rejects.toThrow('workspace-frozen')
  })

  it('migrates a generation before recovering through active-bound adapters', async () => {
    const generations = new MemoryGenerationRepository(() => new Date('2026-08-30T00:00:00.000Z'))
    const order: string[] = []
    const initialize = generations.initializeFromLegacy.bind(generations)
    generations.initializeFromLegacy = async (input) => {
      order.push('migrate')
      return initialize(input)
    }
    const readWorkspace = generations.readWorkspace.bind(generations)
    generations.readWorkspace = async (generationId, slot) => {
      order.push(`recover:${generationId}:${slot}`)
      return readWorkspace(generationId, slot)
    }

    render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(),
      attachmentRepository: new MemoryAttachmentRepository(),
      workspaceRepository: new MemoryWorkspaceRepository(),
      generationRepository: generations,
    }))

    await screen.findByTestId('canvas')
    expect(order[0]).toBe('migrate')
    expect(order.some((entry) => entry.startsWith('recover:'))).toBe(true)
    expect(await generations.getActivePointer()).toMatchObject({ revision: 1 })
  })

  it('fails closed when native generation migration is unhealthy', async () => {
    const generations: GenerationRepository = {
      initializeFromLegacy: vi.fn(async () => { throw new Error('corrupt') }),
      getActivePointer: vi.fn(async () => { throw new Error('generation-uninitialized') }),
      readWorkspace: vi.fn(), commitWorkspace: vi.fn(), getAttachment: vi.fn(),
      putAttachment: vi.fn(), putAttachmentIfAbsent: vi.fn(), deleteAttachment: vi.fn(),
      stage: vi.fn(), verify: vi.fn(), activate: vi.fn(),
    }
    render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(),
      attachmentRepository: new MemoryAttachmentRepository(),
      workspaceRepository: new MemoryWorkspaceRepository(),
      generationRepository: generations,
    }))

    expect(await screen.findByRole('alert')).toHaveTextContent('generation-migration-failed')
    expect(screen.queryByTestId('canvas')).not.toBeInTheDocument()
  })

  it('keeps Excalidraw callback and UI options stable when its update callback publishes save state', async () => {
    excalidrawUpdateProbe.enabled = true
    render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(),
      attachmentRepository: new MemoryAttachmentRepository(),
      workspaceRepository: new MemoryWorkspaceRepository(),
    }))
    await screen.findByTestId('canvas')
    await act(async () => { await encoding.drain() })

    expect(excalidrawUpdateProbe.calls).toBe(1)
    expect(new Set(excalidrawProps.mock.calls.map(([props]) => props.onChange)).size).toBe(1)
    expect(new Set(excalidrawProps.mock.calls.map(([props]) => props.UIOptions)).size).toBe(1)
  })

  it('hydrates a recovered scene through initialData exactly once without saving it again', async () => {
    const workspaceRepository = new MemoryWorkspaceRepository()
    const snapshot = await encodeWorkspaceSnapshot({
      boardState: emptyBoard(), elements: [rectangle()], appState: sceneAppState(), files: {},
      reason: 'autosave', parentSnapshotId: null, sequence: 1,
      now: new Date('2026-08-14T00:00:00.000Z'), snapshotId: 'snapshot-1',
    })
    await workspaceRepository.commit(snapshot)
    const commit = vi.spyOn(workspaceRepository, 'commit')
    commit.mockClear()

    render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(),
      attachmentRepository: new MemoryAttachmentRepository(),
      workspaceRepository,
    }))

    expect(screen.getByRole('status')).toHaveTextContent(/loading/i)
    await screen.findByTestId('canvas')
    await waitFor(() => expect(excalidrawProps).toHaveBeenCalled())
    const firstProps = excalidrawProps.mock.calls[0]![0] as { initialData?: unknown }
    const expectedInitialData = {
      elements: snapshot.body.scene.elements,
      appState: snapshot.body.scene.appState,
      files: snapshot.body.scene.files,
    }
    expect(firstProps.initialData).toEqual(expectedInitialData)
    expect(excalidrawProps.mock.calls.map(([props]) => (props as { initialData?: unknown }).initialData))
      .toEqual([expectedInitialData])
    expect(commit).not.toHaveBeenCalled()
  })

  it('autosaves material scene changes but ignores selectedElementIds-only changes', async () => {
    const workspaceRepository = new MemoryWorkspaceRepository()
    render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(), attachmentRepository: new MemoryAttachmentRepository(), workspaceRepository,
    }))
    await screen.findByTestId('canvas')
    vi.useFakeTimers()
    const props = excalidrawProps.mock.calls.at(-1)![0] as {
      onChange: (elements: readonly unknown[], appState: unknown, files: unknown) => void
    }
    const appState = { ...sceneAppState(), selectedElementIds: {} }
    act(() => props.onChange([rectangle()], appState, {}))
    await advanceAfterEncoding(750)
    expect((await workspaceRepository.readLatest())?.body.scene.elements).toHaveLength(1)

    act(() => props.onChange([rectangle()], { ...appState, selectedElementIds: { 'shape-1': true } }, {}))
    await advanceAfterEncoding(750)
    expect((await workspaceRepository.readLatest())?.body.sequence).toBe(2)
  })

  it('autosaves after StrictMode replays effect cleanup and setup', async () => {
    const workspaceRepository = new MemoryWorkspaceRepository()
    const commit = vi.spyOn(workspaceRepository, 'commit')
    const view = render(createElement(
      StrictMode,
      null,
      createElement(App as ComponentType<AppProps>, {
        storage: new Map(),
        attachmentRepository: new MemoryAttachmentRepository(),
        workspaceRepository,
      }),
    ))
    await screen.findByTestId('canvas')
    await waitFor(() => expect(excalidrawProps).toHaveBeenCalled())
    vi.useFakeTimers()
    commit.mockClear()
    const props = excalidrawProps.mock.calls.at(-1)![0] as {
      onChange: (elements: readonly unknown[], appState: unknown, files: unknown) => void
    }

    act(() => props.onChange(
      [rectangle()],
      { ...sceneAppState(), selectedElementIds: {} },
      {},
    ))
    await advanceAfterEncoding(750)

    expect(commit).toHaveBeenCalledOnce()
    expect((await workspaceRepository.readLatest())?.body.scene.elements).toHaveLength(1)
    expect(screen.getByRole('status')).toHaveAttribute('data-save-status', 'saved')

    view.unmount()
    await act(async () => { await vi.runAllTicks() })
    commit.mockClear()
    act(() => props.onChange(
      [{ ...rectangle(), x: 99 }],
      { ...sceneAppState(), selectedElementIds: {} },
      {},
    ))
    await act(async () => { await vi.runAllTimersAsync() })
    expect(commit).not.toHaveBeenCalled()
  })

  it('shows save failure until retry succeeds and explicit key-point actions commit a workspace', async () => {
    const workspaceRepository = new MemoryWorkspaceRepository()
    const originalCommit = workspaceRepository.commit.bind(workspaceRepository)
    let fail = false
    workspaceRepository.commit = async (snapshot) => {
      if (fail) throw new Error('quota-exceeded')
      return originalCommit(snapshot)
    }
    render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(), attachmentRepository: new MemoryAttachmentRepository(), workspaceRepository,
    }))
    await screen.findByTestId('canvas')
    fail = true
    fireEvent.click(screen.getByRole('button', { name: '新增暫定結論' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('board-save-failed')
    expect(screen.getByRole('status')).not.toHaveTextContent(/^Saved/)

    fail = false
    fireEvent.click(screen.getByRole('button', { name: '新增暫定結論' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveAttribute('data-save-status', 'saved'))
    expect((await workspaceRepository.readLatest())?.body.boardState.elements).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Redo' })).toBeInTheDocument()
  })

  it('keeps the recovered notice through identical and focus-only changes until a material save succeeds', async () => {
    const previous = await encodeWorkspaceSnapshot({
      boardState: emptyBoard(), elements: [rectangle()], appState: sceneAppState(), files: {},
      reason: 'autosave', parentSnapshotId: null, sequence: 1,
      now: new Date('2026-08-14T00:00:00.000Z'), snapshotId: 'snapshot-1',
    })
    const corrupt = { ...previous, integrity: { ...previous.integrity, sha256: '0'.repeat(64) } }
    const commits: typeof previous[] = []
    const workspaceRepository: WorkspaceRepository = {
      readLatest: async () => structuredClone(corrupt),
      readPreviousKnownGood: async () => structuredClone(previous),
      commit: async (snapshot) => { commits.push(structuredClone(snapshot)) },
    }
    render(createElement(App as ComponentType<AppProps>, {
      storage: new Map(), attachmentRepository: new MemoryAttachmentRepository(), workspaceRepository,
    }))
    await screen.findByTestId('canvas')
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-14T01:00:00.000Z'))
    expect(screen.getByText(/Recovered from previous-known-good/)).toBeInTheDocument()
    const props = excalidrawProps.mock.calls.at(-1)![0] as {
      onChange: (elements: readonly unknown[], appState: unknown, files: unknown) => void
    }

    act(() => props.onChange([rectangle()], { ...sceneAppState(), selectedElementIds: {} }, {}))
    await advanceAfterEncoding(750)
    act(() => props.onChange(
      [rectangle()], { ...sceneAppState(), selectedElementIds: { 'shape-1': true } }, {},
    ))
    await advanceAfterEncoding(750)

    expect(commits).toHaveLength(0)
    expect(screen.getByText(/Recovered from previous-known-good/)).toBeInTheDocument()

    act(() => props.onChange([{ ...rectangle(), x: 20 }], { ...sceneAppState(), selectedElementIds: {} }, {}))
    await advanceAfterEncoding(750)

    expect(commits).toHaveLength(1)
    expect(commits[0]?.body.sequence).toBe(4)
    expect(screen.queryByText(/Recovered from previous-known-good/)).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveAttribute('data-save-status', 'saved')
  })
})
