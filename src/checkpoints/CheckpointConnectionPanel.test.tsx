import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { StrictMode } from 'react'
import type { CheckpointClient } from './checkpointClient'
import type { CheckpointCoordinator } from './checkpointCoordinator'
import { CheckpointConnectionPanel } from './CheckpointConnectionPanel'

const projectId = '11111111-1111-4111-8111-111111111111'
const challengeId = '22222222-2222-4222-8222-222222222222'
const measuredAt = '2026-09-12T00:00:00.000Z'
const usage = {
  logicalBytes: 5, allocatedLowerBytes: 6, allocatedUpperBytes: 6,
  allocationPrecisionBytesPerFile: 512,
  allocationScope: 'file-allocation-excluding-shared-filesystem-metadata',
  categories: { blobs: 1, nodes: 1, index: 1, coordinator: 1, staging: 1, other: 1 },
  referencedBytes: 3, uniqueReferencedBlobBytes: 2, deduplicatedLogicalBytes: 1,
  reclaimableBytes: null, nodeCount: 1, milestoneCount: 1,
  diskFreeBytes: 1_000, measuredAt,
}

function dependencies() {
  let paired = false
  const client: CheckpointClient = {
    getProjectId: vi.fn(() => { if (!paired) throw new Error('pairing-required'); return projectId }),
    createChallenge: vi.fn(async () => ({ challengeId, expiresAt: '2026-08-30T00:02:00.000Z' })),
    pair: vi.fn(async () => { paired = true }),
    claimControl: vi.fn(async () => undefined),
    list: vi.fn(async () => []),
    overview: vi.fn(async () => ({ rows: [], usage })),
    registerCurrentProject: vi.fn(),
    registeredOverview: vi.fn(async () => ({ revision: 0, projects: [], totals: {
      knownPhysicalBytes: 0, knownCheckpointCount: 0, knownMilestoneCount: 0,
      incompleteProjectIds: [], complete: true, globalMilestoneNotice: false,
    } })), cleanupPreview: vi.fn(), purgeAutomatic: vi.fn(), purgeMilestones: vi.fn(),
    beginDraft: vi.fn(), uploadAttachment: vi.fn(), commitDraft: vi.fn(),
    read: vi.fn(), readAttachment: vi.fn(),
  }
  const coordinator: Pick<CheckpointCoordinator, 'createManual'> = {
    createManual: vi.fn(async () => ({
      checkpointId: challengeId, sequence: 1, kind: 'manual' as const, locked: true as const,
    })),
  }
  return { client, coordinator }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('CheckpointConnectionPanel', () => {
  it('pairs with a six-digit code without exposing secrets', async () => {
    const { client, coordinator } = dependencies()
    render(<CheckpointConnectionPanel client={client} coordinator={coordinator} />)

    expect(screen.getByText('Offline')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '連接本機節點服務' }))
    expect(await screen.findByText('Pairing')).toBeInTheDocument()
    const code = screen.getByLabelText('六位數配對碼')
    fireEvent.change(code, { target: { value: '123456' } })
    fireEvent.click(screen.getByRole('button', { name: '完成配對' }))

    expect(await screen.findByText('Ready')).toBeInTheDocument()
    expect(client.pair).toHaveBeenCalledWith(expect.objectContaining({
      challengeId, pairingCode: '123456', clientId: expect.any(String),
    }))
    expect(client.claimControl).toHaveBeenCalledWith(false)
    expect(screen.getByRole('heading', { name: '專案儲存空間' })).toBeInTheDocument()
    expect(screen.getByText('目前白板專案')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '登錄專案總覽' })).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('Bearer')
    expect(document.body.textContent).not.toContain('E:\\')
  })

  it('creates a manual checkpoint and refreshes the list', async () => {
    const { client, coordinator } = dependencies()
    vi.mocked(client.getProjectId).mockReturnValue(projectId)
    render(<CheckpointConnectionPanel client={client} coordinator={coordinator} />)
    await screen.findByText('Ready')

    fireEvent.change(screen.getByLabelText('節點名稱'), { target: { value: '方案比較' } })
    fireEvent.change(screen.getByLabelText('節點註解'), { target: { value: '保留目前決策' } })
    fireEvent.change(screen.getByLabelText('節點標籤'), { target: { value: '決策, 測試' } })
    fireEvent.click(screen.getByRole('button', { name: '建立手動節點' }))

    expect(await screen.findByText('Ready')).toBeInTheDocument()
    await waitFor(() => expect(coordinator.createManual).toHaveBeenCalledWith({
      title: '方案比較', note: '保留目前決策', tags: ['決策', '測試'],
    }))
    expect(client.overview).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('button', { name: /還原/ })).not.toBeInTheDocument()
  })

  it('refreshes the visible checkpoint count after an external checkpoint write', async () => {
    const { client, coordinator } = dependencies()
    vi.mocked(client.getProjectId).mockReturnValue(projectId)
    vi.mocked(client.overview)
      .mockResolvedValueOnce({ rows: [], usage })
      .mockResolvedValueOnce({ rows: [{
        checkpointId: challengeId,
        sequence: 1,
        kind: 'automatic',
        locked: false,
        eventAt: '2026-09-11T00:01:00.000Z',
        writtenAt: '2026-09-11T00:01:01.000Z',
        summaryAt: '2026-09-11T00:01:01.000Z',
        firstAttemptAt: '2026-09-11T00:01:00.000Z',
        recoveredAfterOffline: false,
        parentIds: [],
        referenceBytes: 0,
      }], usage: { ...usage, measuredAt: '2026-09-12T00:01:00.000Z' } })

    const { rerender } = render(
      <CheckpointConnectionPanel client={client} coordinator={coordinator} refreshRevision={0} />,
    )
    expect(await screen.findByText('已保存節點：0')).toBeInTheDocument()

    rerender(
      <CheckpointConnectionPanel client={client} coordinator={coordinator} refreshRevision={1} />,
    )

    expect(await screen.findByText('已保存節點：1')).toBeInTheDocument()
    expect(client.overview).toHaveBeenCalledTimes(2)
    expect(screen.getByText('2026-09-12T00:01:00.000Z')).toBeInTheDocument()
  })

  it('does not let an older overview response overwrite a newer external refresh', async () => {
    const { client, coordinator } = dependencies()
    vi.mocked(client.getProjectId).mockReturnValue(projectId)
    let resolveInitial!: (value: { rows: readonly never[]; usage: unknown }) => void
    const initial = new Promise<{ rows: readonly never[]; usage: unknown }>((resolve) => { resolveInitial = resolve })
    vi.mocked(client.overview)
      .mockReturnValueOnce(initial)
      .mockResolvedValueOnce({ rows: [{
        checkpointId: challengeId,
        sequence: 1,
        kind: 'automatic',
        locked: false,
        eventAt: '2026-09-11T00:01:00.000Z',
        writtenAt: '2026-09-11T00:01:01.000Z',
        summaryAt: '2026-09-11T00:01:01.000Z',
        firstAttemptAt: '2026-09-11T00:01:00.000Z',
        recoveredAfterOffline: false,
        parentIds: [],
        referenceBytes: 0,
      }], usage: { ...usage, measuredAt: '2026-09-12T00:02:00.000Z' } })

    const { rerender } = render(
      <CheckpointConnectionPanel client={client} coordinator={coordinator} refreshRevision={0} />,
    )
    await waitFor(() => expect(client.overview).toHaveBeenCalledOnce())
    rerender(
      <CheckpointConnectionPanel client={client} coordinator={coordinator} refreshRevision={1} />,
    )
    expect(await screen.findByText('已保存節點：1')).toBeInTheDocument()

    resolveInitial({ rows: [], usage: { ...usage, measuredAt } })
    await waitFor(() => expect(client.overview).toHaveBeenCalledTimes(2))
    expect(screen.getByText('已保存節點：1')).toBeInTheDocument()
    expect(screen.getByText('2026-09-12T00:02:00.000Z')).toBeInTheDocument()
    expect(screen.queryByText(measuredAt)).not.toBeInTheDocument()
  })

  it('finishes the current-project overview before starting the registered-project scan', async () => {
    const { client, coordinator } = dependencies()
    vi.mocked(client.getProjectId).mockReturnValue(projectId)
    let resolveOverview!: (value: { rows: readonly never[]; usage: unknown }) => void
    vi.mocked(client.overview).mockReturnValue(new Promise(resolve => { resolveOverview = resolve }))
    render(<CheckpointConnectionPanel client={client} coordinator={coordinator} />)
    await waitFor(() => expect(client.overview).toHaveBeenCalledOnce())
    expect(client.registeredOverview).not.toHaveBeenCalled()
    resolveOverview({ rows: [], usage })
    await waitFor(() => expect(client.registeredOverview).toHaveBeenCalledOnce())
  })

  it('does not let an older overview failure clear a newer successful refresh', async () => {
    const { client, coordinator } = dependencies()
    vi.mocked(client.getProjectId).mockReturnValue(projectId)
    let rejectInitial!: (cause: Error) => void
    const initial = new Promise<never>((_resolve, reject) => { rejectInitial = reject })
    vi.mocked(client.overview)
      .mockReturnValueOnce(initial)
      .mockResolvedValueOnce({ rows: [], usage })
    const { rerender } = render(
      <CheckpointConnectionPanel client={client} coordinator={coordinator} refreshRevision={0} />,
    )
    await waitFor(() => expect(client.overview).toHaveBeenCalledOnce())
    rerender(<CheckpointConnectionPanel client={client} coordinator={coordinator} refreshRevision={1} />)
    expect(await screen.findByRole('heading', { name: '專案儲存空間' })).toBeInTheDocument()

    rejectInitial(new Error('sidecar-offline'))
    await waitFor(() => expect(client.overview).toHaveBeenCalledTimes(2))
    expect(screen.getByText('Ready')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '專案儲存空間' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows the fixed fail-closed message for malformed usage', async () => {
    const { client, coordinator } = dependencies()
    vi.mocked(client.getProjectId).mockReturnValue(projectId)
    vi.mocked(client.overview).mockResolvedValue({ rows: [], usage: { ...usage, extra: 1 } })

    render(<CheckpointConnectionPanel client={client} coordinator={coordinator} />)

    expect(await screen.findByRole('alert')).toHaveTextContent('儲存空間統計無法安全顯示。')
    expect(screen.getByText('已保存節點：0')).toBeInTheDocument()
  })

  it('clears stale usage when a later refresh goes offline', async () => {
    const { client, coordinator } = dependencies()
    vi.mocked(client.getProjectId).mockReturnValue(projectId)
    vi.mocked(client.overview)
      .mockResolvedValueOnce({ rows: [], usage })
      .mockRejectedValueOnce(new Error('sidecar-offline'))
    const { rerender } = render(
      <CheckpointConnectionPanel client={client} coordinator={coordinator} refreshRevision={0} />,
    )
    expect(await screen.findByRole('heading', { name: '專案儲存空間' })).toBeInTheDocument()

    rerender(<CheckpointConnectionPanel client={client} coordinator={coordinator} refreshRevision={1} />)

    expect(await screen.findByText('Offline')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '專案儲存空間' })).not.toBeInTheDocument()
  })

  it('shows only a bounded public error code', async () => {
    const { client, coordinator } = dependencies()
    vi.mocked(client.createChallenge).mockRejectedValue(new Error('secret-stack-and-path'))
    render(<CheckpointConnectionPanel client={client} coordinator={coordinator} />)
    fireEvent.click(screen.getByRole('button', { name: '連接本機節點服務' }))

    expect(await screen.findByText('Error')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('checkpoint-action-failed')
    expect(document.body.textContent).not.toContain('secret-stack-and-path')
  })

  it('detects an expired persisted session after the StrictMode mount replay', async () => {
    const { client, coordinator } = dependencies()
    vi.mocked(client.getProjectId).mockReturnValue(projectId)
    vi.mocked(client.overview).mockRejectedValue(new Error('session-expired'))

    render(<StrictMode><CheckpointConnectionPanel client={client} coordinator={coordinator} /></StrictMode>)

    expect(await screen.findByText('Error')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('session-expired')
    expect(client.overview).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('heading', { name: '專案儲存空間' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /清理|刪除|清除|purge/i })).not.toBeInTheDocument()
  })
})
