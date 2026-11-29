import { assertCount, sumCounts } from './historyPolicyTypes.ts'
import { evaluateProjectUsage } from './storagePolicy.ts'

const ALLOCATION_SCOPE = 'file-allocation-excluding-shared-filesystem-metadata'
const INVALID_MESSAGE = '儲存空間統計無法安全顯示。'
const RAW_CATEGORY_KEYS = [
  'blobs',
  'nodes',
  'index',
  'coordinator',
  'staging',
  'other',
] as const
const REPORT_KEYS = [
  'logicalBytes',
  'allocatedLowerBytes',
  'allocatedUpperBytes',
  'allocationPrecisionBytesPerFile',
  'allocationScope',
  'categories',
  'referencedBytes',
  'uniqueReferencedBlobBytes',
  'deduplicatedLogicalBytes',
  'reclaimableBytes',
  'nodeCount',
  'milestoneCount',
  'diskFreeBytes',
  'measuredAt',
] as const

type RawCategoryKey = (typeof RAW_CATEGORY_KEYS)[number]

export interface StorageUsageReport {
  readonly logicalBytes: number
  readonly allocatedLowerBytes: number
  readonly allocatedUpperBytes: number
  readonly allocationPrecisionBytesPerFile: number
  readonly allocationScope: typeof ALLOCATION_SCOPE
  readonly categories: Readonly<Record<RawCategoryKey, number>>
  readonly referencedBytes: number
  readonly uniqueReferencedBlobBytes: number
  readonly deduplicatedLogicalBytes: number
  readonly reclaimableBytes: number | null
  readonly nodeCount: number
  readonly milestoneCount: number
  readonly diskFreeBytes: number
  readonly measuredAt: string
}

interface UsageCategory {
  readonly key: 'attachments' | 'nodes' | 'index' | 'staging' | 'other'
  readonly label: string
  readonly bytes: number
  readonly byteLabel: string
}

export type StorageUsageViewModel = Readonly<{
  state: 'invalid'
  message: typeof INVALID_MESSAGE
}> | Readonly<{
  state: 'ready'
  level: 'normal' | 'notice' | 'warning' | 'at-limit'
  levelLabel: string
  canCreateCheckpoint: boolean
  logical: { readonly bytes: number; readonly label: string }
  allocation: {
    readonly kind: 'exact' | 'range'
    readonly lowerBytes: number
    readonly upperBytes: number
    readonly label: string
  }
  referenced: { readonly bytes: number; readonly label: string }
  uniqueReferenced: { readonly bytes: number; readonly label: string }
  deduplicated: { readonly bytes: number; readonly label: string }
  reclaimable: Readonly<
    { known: false; label: string }
    | { known: true; bytes: number; label: string }
  >
  categories: readonly UsageCategory[]
  nodeCount: number
  milestoneCount: number
  diskFree: { readonly bytes: number; readonly label: string }
  measuredAt: string
}>

function asRecord(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('invalid-storage-usage-report')
  }
  return value as Record<string, unknown>
}

function readCount(value: unknown): number {
  if (typeof value !== 'number') throw new Error('invalid-storage-usage-report')
  assertCount(value)
  return value
}

function readCategories(value: unknown): StorageUsageReport['categories'] {
  const record = asRecord(value)
  const keys = Object.keys(record)
  if (keys.length !== RAW_CATEGORY_KEYS.length
    || keys.some(key => !RAW_CATEGORY_KEYS.includes(key as RawCategoryKey))) {
    throw new Error('invalid-storage-usage-report')
  }
  return {
    blobs: readCount(record.blobs),
    nodes: readCount(record.nodes),
    index: readCount(record.index),
    coordinator: readCount(record.coordinator),
    staging: readCount(record.staging),
    other: readCount(record.other),
  }
}

function readMeasuredAt(value: unknown): string {
  if (typeof value !== 'string') throw new Error('invalid-storage-usage-report')
  const parsed = new Date(value)
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString() !== value) {
    throw new Error('invalid-storage-usage-report')
  }
  return value
}

function parseReport(value: unknown): StorageUsageReport {
  const record = asRecord(value)
  const keys = Object.keys(record)
  if (keys.length !== REPORT_KEYS.length || keys.some(key => !REPORT_KEYS.includes(
    key as (typeof REPORT_KEYS)[number],
  ))) {
    throw new Error('invalid-storage-usage-report')
  }
  if (record.allocationScope !== ALLOCATION_SCOPE) {
    throw new Error('invalid-storage-usage-report')
  }
  const report: StorageUsageReport = {
    logicalBytes: readCount(record.logicalBytes),
    allocatedLowerBytes: readCount(record.allocatedLowerBytes),
    allocatedUpperBytes: readCount(record.allocatedUpperBytes),
    allocationPrecisionBytesPerFile: readCount(record.allocationPrecisionBytesPerFile),
    allocationScope: ALLOCATION_SCOPE,
    categories: readCategories(record.categories),
    referencedBytes: readCount(record.referencedBytes),
    uniqueReferencedBlobBytes: readCount(record.uniqueReferencedBlobBytes),
    deduplicatedLogicalBytes: readCount(record.deduplicatedLogicalBytes),
    reclaimableBytes: record.reclaimableBytes === null
      ? null
      : readCount(record.reclaimableBytes),
    nodeCount: readCount(record.nodeCount),
    milestoneCount: readCount(record.milestoneCount),
    diskFreeBytes: readCount(record.diskFreeBytes),
    measuredAt: readMeasuredAt(record.measuredAt),
  }
  if (report.allocationPrecisionBytesPerFile === 0
    || report.allocatedLowerBytes > report.allocatedUpperBytes
    || report.uniqueReferencedBlobBytes > report.referencedBytes
    || report.deduplicatedLogicalBytes
      !== report.referencedBytes - report.uniqueReferencedBlobBytes
    || report.milestoneCount > report.nodeCount
    || (report.reclaimableBytes !== null
      && report.reclaimableBytes > report.allocatedLowerBytes)) {
    throw new Error('invalid-storage-usage-report')
  }
  const categoryTotal = RAW_CATEGORY_KEYS.reduce(
    (total, key) => sumCounts(total, report.categories[key]),
    0,
  )
  if (categoryTotal !== report.allocatedLowerBytes) {
    throw new Error('invalid-storage-usage-report')
  }
  return report
}

function byteLabel(bytes: number): string {
  return `${bytes.toLocaleString('en-US')} B`
}

function levelLabel(level: 'normal' | 'notice' | 'warning' | 'at-limit', percent: number): string {
  if (level === 'at-limit') return '空間用量已達上限'
  return `空間用量已達 ${percent}%`
}

export function createStorageUsageViewModel(
  input: unknown,
  limitBytes: number,
): StorageUsageViewModel {
  try {
    assertCount(limitBytes)
    if (limitBytes === 0) throw new Error('invalid-storage-usage-report')
    const report = parseReport(input)
    const policy = evaluateProjectUsage({
      physicalBytes: report.allocatedLowerBytes,
      incomingBytes: 0,
      limitBytes,
      milestoneCount: report.milestoneCount,
    })
    const allocationKind = report.allocatedLowerBytes === report.allocatedUpperBytes
      ? 'exact'
      : 'range'
    const allocationLabel = allocationKind === 'exact'
      ? `${byteLabel(report.allocatedLowerBytes)}（實體配置量）`
      : `${byteLabel(report.allocatedLowerBytes)}–${byteLabel(report.allocatedUpperBytes)}（實體配置保守估算範圍）`
    const indexBytes = sumCounts(report.categories.index, report.categories.coordinator)
    const percent = Math.floor((report.allocatedLowerBytes / limitBytes) * 100)
    return {
      state: 'ready',
      level: policy.level,
      levelLabel: levelLabel(policy.level, percent),
      canCreateCheckpoint: policy.canCreateCheckpoint,
      logical: { bytes: report.logicalBytes, label: byteLabel(report.logicalBytes) },
      allocation: {
        kind: allocationKind,
        lowerBytes: report.allocatedLowerBytes,
        upperBytes: report.allocatedUpperBytes,
        label: allocationLabel,
      },
      referenced: { bytes: report.referencedBytes, label: byteLabel(report.referencedBytes) },
      uniqueReferenced: {
        bytes: report.uniqueReferencedBlobBytes,
        label: byteLabel(report.uniqueReferencedBlobBytes),
      },
      deduplicated: {
        bytes: report.deduplicatedLogicalBytes,
        label: byteLabel(report.deduplicatedLogicalBytes),
      },
      reclaimable: report.reclaimableBytes === null
        ? { known: false, label: '尚無安全可回收估算' }
        : {
            known: true,
            bytes: report.reclaimableBytes,
            label: byteLabel(report.reclaimableBytes),
          },
      categories: [
        { key: 'attachments', label: '附件', bytes: report.categories.blobs, byteLabel: byteLabel(report.categories.blobs) },
        { key: 'nodes', label: '節點', bytes: report.categories.nodes, byteLabel: byteLabel(report.categories.nodes) },
        { key: 'index', label: '索引與控制資料', bytes: indexBytes, byteLabel: byteLabel(indexBytes) },
        { key: 'staging', label: '暫存', bytes: report.categories.staging, byteLabel: byteLabel(report.categories.staging) },
        { key: 'other', label: '其他', bytes: report.categories.other, byteLabel: byteLabel(report.categories.other) },
      ],
      nodeCount: report.nodeCount,
      milestoneCount: report.milestoneCount,
      diskFree: { bytes: report.diskFreeBytes, label: byteLabel(report.diskFreeBytes) },
      measuredAt: report.measuredAt,
    }
  } catch {
    return { state: 'invalid', message: INVALID_MESSAGE }
  }
}
