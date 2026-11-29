import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { StorageUsagePanel } from './StorageUsagePanel.tsx'
import {
  createStorageUsageViewModel,
  type StorageUsageReport,
} from './storageUsageViewModel.ts'

const usage: StorageUsageReport = {
  logicalBytes: 6_000,
  allocatedLowerBytes: 7_000,
  allocatedUpperBytes: 7_600,
  allocationPrecisionBytesPerFile: 512,
  allocationScope: 'file-allocation-excluding-shared-filesystem-metadata',
  categories: { blobs: 4_000, nodes: 1_000, index: 500, coordinator: 250, staging: 750, other: 500 },
  referencedBytes: 10_000,
  uniqueReferencedBlobBytes: 8_000,
  deduplicatedLogicalBytes: 2_000,
  reclaimableBytes: null,
  nodeCount: 12,
  milestoneCount: 3,
  diskFreeBytes: 50_000,
  measuredAt: '2026-09-12T04:05:06.000Z',
}

afterEach(cleanup)

describe('StorageUsagePanel', () => {
  it('renders a semantic read-only summary with five categories and distinct storage meanings', () => {
    render(
      <StorageUsagePanel
        projectLabel="白板 A"
        model={createStorageUsageViewModel(usage, 10_000)}
      />,
    )

    const panel = screen.getByRole('region', { name: '專案儲存空間' })
    expect(within(panel).getByText('空間用量已達 70%')).toBeInTheDocument()
    expect(within(panel).getByText('6,000 B')).toBeInTheDocument()
    expect(within(panel).getByText('7,000 B–7,600 B（實體配置保守估算範圍）')).toBeInTheDocument()
    expect(within(panel).getByText('10,000 B')).toBeInTheDocument()
    expect(within(panel).getByText('8,000 B')).toBeInTheDocument()
    expect(within(panel).getByText('2,000 B')).toBeInTheDocument()
    expect(within(panel).getByText('尚無安全可回收估算')).toBeInTheDocument()
    expect(within(panel).getByText('節點 12 筆')).toBeInTheDocument()
    expect(within(panel).getByText('里程碑 3 筆')).toBeInTheDocument()
    expect(within(panel).getByText('50,000 B')).toBeInTheDocument()
    expect(within(panel).getByText('2026-09-12T04:05:06.000Z')).toHaveAttribute(
      'dateTime',
      '2026-09-12T04:05:06.000Z',
    )

    const categories = within(panel).getByRole('list', { name: '空間占用分類' })
    expect(within(categories).getAllByRole('listitem')).toHaveLength(5)
    for (const label of [
      '附件：4,000 B',
      '節點：1,000 B',
      '索引與控制資料：750 B',
      '暫存：750 B',
      '其他：500 B',
    ]) {
      expect(within(categories).getByText(label)).toBeInTheDocument()
    }
    expect(within(panel).queryAllByRole('button')).toHaveLength(0)
    expect(within(panel).queryByText(/刪除|purge|清理|掃描磁碟|修改上限/i)).not.toBeInTheDocument()
  })

  it('keeps an external project label inert', () => {
    const projectLabel = '<img src=x onerror=alert(1)>'
    render(
      <StorageUsagePanel
        projectLabel={projectLabel}
        model={createStorageUsageViewModel(usage, 10_000)}
      />,
    )

    expect(screen.getByText(projectLabel)).toBeInTheDocument()
    expect(document.querySelector('img[src="x"]')).not.toBeInTheDocument()
  })

  it('shows only a bounded error for invalid data', () => {
    render(
      <StorageUsagePanel
        projectLabel="白板 A"
        model={{ state: 'invalid', message: '儲存空間統計無法安全顯示。' }}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent('儲存空間統計無法安全顯示。')
    expect(screen.queryByRole('list', { name: '空間占用分類' })).not.toBeInTheDocument()
  })
})
