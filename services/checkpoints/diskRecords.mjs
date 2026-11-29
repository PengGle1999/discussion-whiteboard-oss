import {
  checkpointAttemptMetadata,
  parseCheckpointEnvelope,
} from '../../src/checkpoints/checkpointEnvelope.ts'
import { MAX_ENVELOPE, MAX_BINARY, UUID, HASH, fail, exact, json, encode, digest, checkedBinary, sum } from './diskPrimitives.mjs'

export const ROOT = '.runtime/checkpoints'
export async function prepareEnvelope(serialized, projectId) {
  const envelope = await parseCheckpointEnvelope(serialized, projectId)
  for (const ref of envelope.attachmentRefs) {
    if (!Number.isSafeInteger(ref.size) || ref.size < 0 || ref.size > MAX_BINARY) {
      fail('checkpoint-binary-invalid')
    }
  }
  const bytes = encode(envelope)
  if (bytes.length > MAX_ENVELOPE) fail('checkpoint-envelope-too-large')
  return { envelope, bytes, sha256: digest(bytes) }
}
export function makeCommit(prepared) {
  return { format: 1, projectId: prepared.envelope.projectId,
    checkpointId: prepared.envelope.checkpointId, sequence: prepared.envelope.sequence,
    size: prepared.bytes.length, sha256: prepared.sha256 }
}
export function nodeDirectory(id) {
  if (typeof id !== 'string' || !UUID.test(id)) fail()
  return ROOT + '/nodes/' + id
}
export function blobName(hash) {
  if (typeof hash !== 'string' || !HASH.test(hash)) fail()
  return ROOT + '/blobs/' + hash + '.bin'
}
export async function loadNode(guard, projectId, id, inventory, verified = new Map()) {
  const directory = nodeDirectory(id)
  const marker = json(await guard.read(directory + '/commit.json', 1024))
  exact(marker, ['format', 'projectId', 'checkpointId', 'sequence', 'size', 'sha256'])
  const bytes = await guard.read(directory + '/manifest.json', MAX_ENVELOPE)
  const prepared = await prepareEnvelope(new TextDecoder('utf-8', { fatal: true }).decode(bytes), projectId)
  if (JSON.stringify(marker) !== JSON.stringify(makeCommit(prepared))
    || !bytes.equals(prepared.bytes) || prepared.envelope.checkpointId !== id) fail('checkpoint-node-invalid')
  const original = prepared.envelope
  for (const ref of original.attachmentRefs) {
    const cached = verified.get(ref.sha256)
    if (cached !== undefined && cached !== ref.size) fail('checkpoint-binary-invalid')
    if (cached === undefined) {
      checkedBinary(await guard.read(blobName(ref.sha256), MAX_BINARY), ref)
      verified.set(ref.sha256, ref.size)
    }
  }
  const prefix = directory + '/protection/'
  const records = inventory.files.filter(file => file.relative.startsWith(prefix))
    .map(file => file.relative.slice(prefix.length)).sort()
  let locked = original.locked
  let unlockedAtMs = original.unlockedAtMs
  let previousHash = prepared.sha256
  const events = [...original.lockEvents]
  const updates = []
  const requestIds = new Set()
  for (const name of records) {
    if (!/^[0-9]{4}\.json$/.test(name) || events.length >= 1024
      || name !== String(events.length + 1).padStart(4, '0') + '.json') fail('checkpoint-protection-invalid')
    const raw = await guard.read(prefix + name, 2048)
    const entry = json(raw)
    exact(entry, ['format', 'projectId', 'checkpointId', 'baseHash', 'previousHash',
      'requestId', 'expectedRevision', 'action', 'atMs'])
    if (entry.format !== 1 || entry.projectId !== projectId || entry.checkpointId !== id
      || entry.baseHash !== prepared.sha256 || entry.previousHash !== previousHash
      || !UUID.test(entry.requestId) || requestIds.has(entry.requestId)
      || entry.expectedRevision !== events.length || !['lock', 'unlock'].includes(entry.action)) {
      fail('checkpoint-protection-invalid')
    }
    requestIds.add(entry.requestId)
    locked = entry.action === 'lock'
    unlockedAtMs = locked ? null : entry.atMs
    events.push({ sequence: events.length + 1, action: entry.action, atMs: entry.atMs })
    previousHash = digest(raw)
    updates.push(entry)
  }
  const effective = events.length === original.lockEvents.length ? original
    : await parseCheckpointEnvelope(JSON.stringify({ ...original, lockEvents: events, locked, unlockedAtMs }), projectId)
  return { prepared, envelope: effective, previousHash, updates }
}
export async function scanNodes(guard, projectId, inventory) {
  const ids = new Set()
  for (const file of inventory.files) {
    const relative = file.relative.slice(ROOT.length + 1)
    if (!relative.startsWith('nodes/')) continue
    const id = relative.split('/')[1]
    if (!UUID.test(id)) fail('checkpoint-layout-invalid')
    ids.add(id)
  }
  const rows = []
  const invalidIds = []
  const blobs = new Map()
  const verified = new Map()
  for (const id of [...ids].sort()) {
    try {
      const node = await loadNode(guard, projectId, id, inventory, verified)
      const envelope = node.envelope
      const directory = nodeDirectory(id) + '/'
      const allowed = new Set(['manifest.json', 'commit.json',
        ...node.updates.map(update => 'protection/' + String(update.expectedRevision + 1).padStart(4, '0') + '.json')])
      if (inventory.files.some(file => file.relative.startsWith(directory)
        && !allowed.has(file.relative.slice(directory.length)))) fail('checkpoint-node-invalid')
      rows.push({ checkpointId: id, sequence: envelope.sequence, kind: envelope.kind,
        locked: envelope.locked, unlockedAtMs: envelope.unlockedAtMs,
        protectionRevision: envelope.lockEvents.length, writtenAt: envelope.writtenAt,
        eventAt: envelope.eventAt, summaryAt: envelope.summaryAt,
        ...checkpointAttemptMetadata(envelope), parentIds: envelope.parentIds,
        referenceBytes: envelope.attachmentRefs.reduce((total, ref) => sum(total, ref.size), 0),
        references: envelope.attachmentRefs })
    } catch (error) {
      if (['checkpoint-path-unsafe', 'checkpoint-root-changed', 'checkpoint-probe-unavailable',
        'checkpoint-measurement-unavailable'].includes(error?.message)) throw error
      invalidIds.push(id)
    }
  }
  const sequences = new Map()
  for (const row of rows) sequences.set(row.sequence, (sequences.get(row.sequence) ?? 0) + 1)
  const healthy = []
  const byId = new Map()
  for (const row of rows.sort((a, b) => a.sequence - b.sequence)) {
    if (sequences.get(row.sequence) !== 1
      || row.parentIds.some(id => !byId.has(id) || byId.get(id).sequence >= row.sequence)) {
      invalidIds.push(row.checkpointId)
      continue
    }
    healthy.push(row)
    byId.set(row.checkpointId, row)
    for (const ref of row.references) blobs.set(ref.sha256, ref)
  }
  const unreferencedBlobCount = inventory.files.filter(file =>
    /^\.runtime\/checkpoints\/blobs\/[a-f0-9]{64}\.bin$/.test(file.relative)
    && !blobs.has(file.relative.split('/').at(-1).slice(0, -4))).length
  return { rows: healthy, invalidIds, blobs, unreferencedBlobCount,
    stagedFileCount: inventory.files.filter(file => file.relative.startsWith(ROOT + '/staging/')).length }
}
