import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CleanupSuggestionPanel } from './CleanupSuggestionPanel'

const projectId = '11111111-1111-4111-8111-111111111111'
afterEach(() => cleanup())

describe('CleanupSuggestionPanel', () => {
  it('loads an explicit preview and never presents logical bytes as reclaimed bytes', async () => {
    const cleanupPreview = vi.fn(async () => ({ projectId, displayLabel: '<Alpha>', suggestionDue: true,
      generatedAt: '2026-09-13T00:00:00.000Z', snapshotId: null,
      expiresAt: null, policyVersion: 'phase-b1-retention-v1' as const,
      confirmationPhrase: null, complete: true, incompleteReason: null,
      triggers: { projectUsage70: true, projectUsage90: false,
        projectMilestones100: false, globalMilestones500: false },
      automaticCandidates: [{ checkpointId: '33333333-3333-4333-8333-333333333333',
        sequence: 3, kind: 'automatic' as const, locked: false as const,
        writtenAt: '2026-09-12T00:00:00.000Z', protectionRevision: 0, parentCount: 0,
        logicalReferenceBytes: 30, blocked: false }], milestoneCandidates: [],
      impact: { logicalReferenceBytes: 30, reclaimableLowerBytes: 0, reclaimableUpperBytes: 20 },
      automaticImpact: { logicalReferenceBytes: 30, reclaimableLowerBytes: 0,
        reclaimableUpperBytes: 20, complete: true, incompleteReason: null },
      milestoneImpact: { logicalReferenceBytes: 0, reclaimableLowerBytes: 0,
        reclaimableUpperBytes: 0, complete: true, incompleteReason: null } }))
    render(<CleanupSuggestionPanel client={{ cleanupPreview, purgeAutomatic: vi.fn(),
      purgeMilestones: vi.fn() }} projectId={projectId} />)
    expect(cleanupPreview).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '建立清理影響預覽' }))
    expect(await screen.findByText('整理建議已到期')).toBeInTheDocument()
    expect(screen.getByText('候選引用總量：30 B')).toBeInTheDocument()
    expect(screen.getByText('自動輪替可能回收範圍：0 B–20 B')).toBeInTheDocument()
    expect(screen.getByText(/引用總量不是實體可回收量/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /永久清除|purge/i })).not.toBeInTheDocument()
  })

  it('requires the exact visible phrase before one milestone purge', async () => {
    const order: string[] = []
    const preview = { projectId, displayLabel: 'Alpha', suggestionDue: true,
      generatedAt: '2026-09-13T00:00:00.000Z', snapshotId: '22222222-2222-4222-8222-222222222222',
      expiresAt: '2026-09-13T00:05:00.000Z', policyVersion: 'phase-b1-retention-v1' as const,
      confirmationPhrase: '永久清除 1 個里程碑', complete: true, incompleteReason: null,
      triggers: { projectUsage70: false, projectUsage90: false,
        projectMilestones100: false, globalMilestones500: false }, automaticCandidates: [],
      milestoneCandidates: [{ checkpointId: '33333333-3333-4333-8333-333333333333',
        sequence: 3, kind: 'milestone' as const, locked: false as const,
        writtenAt: '2025-01-01T00:00:00.000Z', protectionRevision: 1, parentCount: 0,
        logicalReferenceBytes: 3, blocked: false }],
      impact: { logicalReferenceBytes: 3, reclaimableLowerBytes: 0, reclaimableUpperBytes: 3 },
      automaticImpact: { logicalReferenceBytes: 0, reclaimableLowerBytes: 0,
        reclaimableUpperBytes: 0, complete: true, incompleteReason: null },
      milestoneImpact: { logicalReferenceBytes: 3, reclaimableLowerBytes: 0,
        reclaimableUpperBytes: 3, complete: true, incompleteReason: null } }
    const cleanupPreview = vi.fn(async () => { order.push('preview'); return preview })
    const purgeMilestones = vi.fn(async () => { order.push('purge'); return ({ projectId, mode: 'milestone' as const,
      removedNodeCount: 1, removedBlobCount: 1, reclaimedLogicalBytes: 3,
      reclaimedAllocatedLowerBytes: 512, reclaimedAllocatedUpperBytes: 1023,
      completedAt: '2026-09-13T00:01:00.000Z' }) })
    render(<CleanupSuggestionPanel client={{ cleanupPreview, purgeAutomatic: vi.fn(), purgeMilestones }}
      projectId={projectId} onCompleted={async () => { order.push('current-global') }}
      onRefreshed={() => { order.push('history') }} />)
    fireEvent.click(screen.getByRole('button', { name: '建立清理影響預覽' }))
    const purge = await screen.findByRole('button', { name: '永久清除已列里程碑' })
    expect(purge).toBeDisabled()
    fireEvent.change(screen.getByLabelText('里程碑永久清除確認'), {
      target: { value: '永久清除 1 個里程碑' },
    })
    fireEvent.click(purge)
    expect(await screen.findByRole('status')).toHaveTextContent('已移除 1 個節點')
    expect(purgeMilestones).toHaveBeenCalledOnce()
    expect(purgeMilestones).toHaveBeenCalledWith(projectId, preview.snapshotId,
      '永久清除 1 個里程碑', expect.any(String))
    expect(order.slice(-4)).toEqual(['purge', 'current-global', 'preview', 'history'])
  })

  it('treats a purge transport failure as unknown and clears stale authority before reconciliation', async () => {
    const order: string[] = []
    const preview = { projectId, displayLabel: 'Alpha', suggestionDue: true,
      generatedAt: '2026-09-13T00:00:00.000Z', snapshotId: '22222222-2222-4222-8222-222222222222',
      expiresAt: '2026-09-13T00:05:00.000Z', policyVersion: 'phase-b1-retention-v1' as const,
      confirmationPhrase: '永久清除 1 個里程碑', complete: true, incompleteReason: null,
      triggers: { projectUsage70: false, projectUsage90: false,
        projectMilestones100: false, globalMilestones500: false }, automaticCandidates: [],
      milestoneCandidates: [{ checkpointId: '33333333-3333-4333-8333-333333333333',
        sequence: 3, kind: 'milestone' as const, locked: false as const,
        writtenAt: '2025-01-01T00:00:00.000Z', protectionRevision: 1, parentCount: 0,
        logicalReferenceBytes: 3, blocked: false }],
      impact: { logicalReferenceBytes: 3, reclaimableLowerBytes: 0, reclaimableUpperBytes: 3 },
      automaticImpact: { logicalReferenceBytes: 0, reclaimableLowerBytes: 0,
        reclaimableUpperBytes: 0, complete: true, incompleteReason: null },
      milestoneImpact: { logicalReferenceBytes: 3, reclaimableLowerBytes: 0,
        reclaimableUpperBytes: 3, complete: true, incompleteReason: null } }
    const cleanupPreview = vi.fn(async () => { order.push('preview'); return preview })
    const purgeMilestones = vi.fn(async (_projectId: string, _snapshotId: string,
      _confirmation: string, _requestId?: string) => {
      order.push('purge'); throw new Error('sidecar-offline')
    })
    render(<CleanupSuggestionPanel client={{ cleanupPreview, purgeAutomatic: vi.fn(), purgeMilestones }}
      projectId={projectId} onCompleted={async () => { order.push('current-global') }}
      onRefreshed={() => { order.push('history') }} />)
    fireEvent.click(screen.getByRole('button', { name: '建立清理影響預覽' }))
    const purge = await screen.findByRole('button', { name: '永久清除已列里程碑' })
    fireEvent.change(screen.getByLabelText('里程碑永久清除確認'), {
      target: { value: preview.confirmationPhrase },
    })
    fireEvent.click(purge)
    expect(await screen.findByRole('alert')).toHaveTextContent('清理結果尚未確認')
    expect(screen.queryByLabelText('里程碑永久清除確認')).not.toBeInTheDocument()
    expect(screen.queryByText(/未執行/)).not.toBeInTheDocument()
    await waitFor(() => expect(order.slice(-4)).toEqual(['purge', 'current-global', 'preview', 'history']))
    expect(purgeMilestones).toHaveBeenCalledOnce()
    const requestId = purgeMilestones.mock.calls[0][3]
    expect(typeof requestId).toBe('string')
    expect(screen.getByText(`操作編號：${requestId}`)).toBeInTheDocument()
  })
})
