import { describe, expect, it } from 'vitest'
import {
  createStorageUsageViewModel,
  type StorageUsageReport,
} from './storageUsageViewModel.ts'

const report = (patch: Partial<StorageUsageReport> = {}): StorageUsageReport => ({
  logicalBytes: 6_000,
  allocatedLowerBytes: 7_000,
  allocatedUpperBytes: 7_600,
  allocationPrecisionBytesPerFile: 512,
  allocationScope: 'file-allocation-excluding-shared-filesystem-metadata',
  categories: {
    blobs: 4_000,
    nodes: 1_000,
    index: 500,
    coordinator: 250,
    staging: 750,
    other: 500,
  },
  referencedBytes: 10_000,
  uniqueReferencedBlobBytes: 8_000,
  deduplicatedLogicalBytes: 2_000,
  reclaimableBytes: null,
  nodeCount: 12,
  milestoneCount: 3,
  diskFreeBytes: 50_000,
  measuredAt: '2026-09-12T04:05:06.000Z',
  ...patch,
})

describe('createStorageUsageViewModel', () => {
  it.each([
    [699, 'normal'],
    [700, 'notice'],
    [900, 'warning'],
    [1_000, 'at-limit'],
  ] as const)('reuses the project usage policy at %s bytes', (bytes, level) => {
    const model = createStorageUsageViewModel(report({
      allocatedLowerBytes: bytes,
      allocatedUpperBytes: bytes,
      categories: { blobs: bytes, nodes: 0, index: 0, coordinator: 0, staging: 0, other: 0 },
    }), 1_000)

    expect(model).toMatchObject({ state: 'ready', level })
  })

  it('keeps allocation meanings distinct and maps six raw sources into five visible categories', () => {
    const model = createStorageUsageViewModel(report(), 10_000)

    expect(model).toMatchObject({
      state: 'ready',
      allocation: {
        kind: 'range',
        lowerBytes: 7_000,
        upperBytes: 7_600,
        label: '7,000 B–7,600 B（實體配置保守估算範圍）',
      },
      referenced: { bytes: 10_000, label: '10,000 B' },
      uniqueReferenced: { bytes: 8_000, label: '8,000 B' },
      deduplicated: { bytes: 2_000, label: '2,000 B' },
      reclaimable: { known: false, label: '尚無安全可回收估算' },
    })
    if (model.state !== 'ready') throw new Error('expected-ready-model')
    expect(model.categories).toEqual([
      { key: 'attachments', label: '附件', bytes: 4_000, byteLabel: '4,000 B' },
      { key: 'nodes', label: '節點', bytes: 1_000, byteLabel: '1,000 B' },
      { key: 'index', label: '索引與控制資料', bytes: 750, byteLabel: '750 B' },
      { key: 'staging', label: '暫存', bytes: 750, byteLabel: '750 B' },
      { key: 'other', label: '其他', bytes: 500, byteLabel: '500 B' },
    ])
  })

  it('labels exact allocation without calling it a range', () => {
    const model = createStorageUsageViewModel(report({ allocatedUpperBytes: 7_000 }), 10_000)
    expect(model).toMatchObject({
      state: 'ready',
      allocation: { kind: 'exact', label: '7,000 B（實體配置量）' },
    })
  })

  it('rejects an extra numeric category instead of letting it repair a mismatched known total', () => {
    const input = report({
      allocatedLowerBytes: 1_000,
      allocatedUpperBytes: 1_000,
      categories: {
        blobs: 400,
        nodes: 200,
        index: 100,
        coordinator: 100,
        staging: 50,
        other: 50,
        extra: 100,
      } as StorageUsageReport['categories'],
    })

    expect(createStorageUsageViewModel(input, 10_000)).toEqual({
      state: 'invalid',
      message: '儲存空間統計無法安全顯示。',
    })
  })

  it('rejects an extra top-level field instead of silently ignoring it', () => {
    expect(createStorageUsageViewModel({ ...report(), privatePath: 'E:\\private' }, 10_000))
      .toEqual({ state: 'invalid', message: '儲存空間統計無法安全顯示。' })
  })

  it.each([
    ['missing category', () => report({ categories: { blobs: 4_000 } as StorageUsageReport['categories'] })],
    ['negative value', () => report({ logicalBytes: -1 })],
    ['non-finite value', () => report({ diskFreeBytes: Number.POSITIVE_INFINITY })],
    ['reversed allocation', () => report({ allocatedLowerBytes: 7_601 })],
    ['category mismatch', () => report({ categories: { ...report().categories, other: 499 } })],
    ['unknown allocation scope', () => ({ ...report(), allocationScope: 'logical-only' })],
    ['zero allocation precision', () => report({ allocationPrecisionBytesPerFile: 0 })],
    ['invalid date', () => report({ measuredAt: '2026-09-12' })],
    ['impossible milestone count', () => report({ milestoneCount: 13 })],
    ['invalid deduplication', () => report({ deduplicatedLogicalBytes: 1_999 })],
    ['reclaimable beyond safe lower bound', () => report({ reclaimableBytes: 7_001 })],
  ])('fails closed for %s', (_name, invalidInput) => {
    expect(createStorageUsageViewModel(invalidInput(), 10_000)).toEqual({
      state: 'invalid',
      message: '儲存空間統計無法安全顯示。',
    })
  })

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    'fails closed for invalid project limit %s',
    (limitBytes) => {
      expect(createStorageUsageViewModel(report(), limitBytes)).toEqual({
        state: 'invalid',
        message: '儲存空間統計無法安全顯示。',
      })
    },
  )
})
