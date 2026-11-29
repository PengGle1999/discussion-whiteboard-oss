import { evaluateProjectUsage, defaultProjectLimitBytes } from '../../src/checkpoints/storagePolicy.ts'
import { count, sum, fail } from './diskPrimitives.mjs'

export const CONTROL_RESERVE = 4 * 1024 * 1024

export function usageReport(inventory, rows, referencedBlobs) {
  const categories = { blobs: 0, nodes: 0, index: 0, coordinator: 0, staging: 0, other: 0 }
  for (const file of inventory.files) {
    const relative = file.relative.slice('.runtime/checkpoints/'.length)
    const kind = relative.startsWith('blobs/') ? 'blobs'
      : relative.startsWith('nodes/') ? 'nodes'
      : relative.startsWith('staging/') ? 'staging'
      : relative === 'index.json' ? 'index'
      : /^coordinator\.sqlite(?:-journal)?$/.test(relative) ? 'coordinator' : 'other'
    categories[kind] = sum(categories[kind], file.allocated)
  }
  const referencedBytes = rows.reduce((total, row) => sum(total, row.referenceBytes), 0)
  const uniqueBytes = [...referencedBlobs.values()].reduce((total, ref) => sum(total, ref.size), 0)
  return {
    logicalBytes: inventory.files.reduce((total, file) => sum(total, file.logical), 0),
    allocatedLowerBytes: inventory.files.reduce((total, file) => sum(total, file.allocated), 0),
    allocatedUpperBytes: inventory.files.reduce((total, file) => sum(total, file.upper), 0),
    allocationPrecisionBytesPerFile: 512,
    allocationScope: 'file-allocation-excluding-shared-filesystem-metadata',
    categories, referencedBytes, uniqueReferencedBlobBytes: uniqueBytes,
    deduplicatedLogicalBytes: Math.max(0, referencedBytes - uniqueBytes),
    reclaimableBytes: null,
    nodeCount: rows.length,
    milestoneCount: rows.filter(row => row.kind !== 'automatic').length,
    diskFreeBytes: inventory.free, measuredAt: inventory.measuredAt,
  }
}

export function reserveFor(inventory, newSizes, extraControlBytes = 0) {
  const round = size => {
    count(size)
    return count(Math.ceil(size / inventory.cluster) * inventory.cluster)
  }
  // Blob promotion is a same-volume rename, not another full data copy.
  // Add per-object directory bookkeeping allowance and a bounded SQL/index margin.
  return sum(CONTROL_RESERVE, count(extraControlBytes),
    ...newSizes.map(size => sum(round(size), inventory.cluster * 2)))
}

export function admit(report, reservedBytes, limitBytes = defaultProjectLimitBytes()) {
  const policy = evaluateProjectUsage({
    physicalBytes: report.allocatedUpperBytes, incomingBytes: reservedBytes,
    limitBytes: count(limitBytes), milestoneCount: report.milestoneCount,
  })
  if (!policy.canCreateCheckpoint || report.diskFreeBytes < reservedBytes) {
    fail('checkpoint-space-unavailable')
  }
  return policy
}
