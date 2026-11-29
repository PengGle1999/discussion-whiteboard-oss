import test from 'node:test'
import assert from 'node:assert/strict'
import { usageReport, reserveFor, admit } from './diskUsage.mjs'

test('usage separates logical allocation references and unknown reclaimability', () => {
  const inventory = { cluster: 4096, free: 100_000_000, measuredAt: '2026-08-29T00:00:00.000Z',
    files: [
      { relative: '.runtime/checkpoints/blobs/' + 'a'.repeat(64) + '.bin', logical: 9, allocated: 512, upper: 1023 },
      { relative: '.runtime/checkpoints/coordinator.sqlite-journal', logical: 1, allocated: 512, upper: 1023 },
      { relative: '.runtime/checkpoints/staging/a/partial.bin', logical: 2, allocated: 512, upper: 1023 },
    ] }
  const report = usageReport(inventory,
    [{ kind: 'milestone', referenceBytes: 9 }, { kind: 'automatic', referenceBytes: 9 }],
    new Map([['a', { size: 9 }]]))
  assert.equal(report.logicalBytes, 12)
  assert.equal(report.allocatedLowerBytes, 1536)
  assert.equal(report.allocatedUpperBytes, 3069)
  assert.equal(report.referencedBytes, 18)
  assert.equal(report.deduplicatedLogicalBytes, 9)
  assert.equal(report.reclaimableBytes, null)
  assert.equal(report.categories.coordinator, 512)
  assert.equal(report.categories.staging, 512)
  assert.ok(reserveFor(inventory, [1, 4097]) > 12288)
})

test('admission retains 70/90/100 and projected/disk-free bounds', () => {
  const report = { allocatedUpperBytes: 70, diskFreeBytes: 1000, milestoneCount: 101 }
  assert.equal(admit(report, 0, 100).level, 'notice')
  assert.equal(admit({ ...report, allocatedUpperBytes: 90 }, 10, 100).level, 'warning')
  assert.throws(() => admit({ ...report, allocatedUpperBytes: 100 }, 0, 100), /space-unavailable/)
  assert.throws(() => admit(report, 31, 100), /space-unavailable/)
  assert.throws(() => admit({ ...report, diskFreeBytes: 1 }, 2, 100), /space-unavailable/)
  assert.equal(admit(report, 0, 100).milestoneNotice, true)
})
