import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { createSqliteWriterGate, verifySqliteCoordinator } from './sqliteWriterGate.mjs'
import { withGuard, localRoot } from './guardedFiles.mjs'
import { usageReport, reserveFor, admit, CONTROL_RESERVE } from './diskUsage.mjs'
import { prepareEnvelope, makeCommit, loadNode, scanNodes, ROOT, blobName, nodeDirectory } from './diskRecords.mjs'
import { fail, exposed, UUID, count, exact, encode, checkedBinary, MAX_BINARY } from './diskPrimitives.mjs'
import { analyzeCleanupImpact } from './cleanupImpact.mjs'
import { JOURNAL, JOURNAL_NEXT, PURGE_POLICY_VERSION, createPurgeJournal, readPurgeJournal,
  readPurgeJournalNext, updatePurgeJournal } from './purgeTransaction.mjs'
import { readPurgeGrant, readPurgeGrantReadOnly, createPurgeGrant,
  updatePurgeGrant, clearPurgeGrant } from './purgeGrant.mjs'

const MAX_INDEX = 16 * 1024 * 1024
export async function createDiskCheckpointStore(
  { projectRoot, projectId, initialize = false, readOnly = false, limitBytes = 10_000_000_000 },
  { fault = async () => {}, probeFactory, availableBytes, now = Date.now } = {},
) {
  localRoot(projectRoot)
  if (!UUID.test(projectId) || typeof initialize !== 'boolean' || typeof readOnly !== 'boolean'
    || (readOnly && initialize) || !count(limitBytes) || typeof now !== 'function') fail()
  const pins = new Map()
  let active = false
  let closed = false
  const guardOptions = { fault, ...(probeFactory ? { probeFactory } : {}) }
  async function transact(work, bootstrap = false) {
    return exposed(async () => {
      if (closed) fail('checkpoint-writer-closed')
      if (active) fail('checkpoint-writer-busy')
      active = true
      try {
        return await withGuard(projectRoot, pins, async guard => {
          const existed = await guard.checked(ROOT, 'directory', true)
          if (!existed) {
            if (!bootstrap) fail('checkpoint-store-missing')
            await guard.ensure('.runtime')
            await guard.ensure(ROOT)
          }
          const databaseName = ROOT + '/coordinator.sqlite'
          let databaseStat = await guard.checked(databaseName, 'file', true)
          let created = false
          if (!databaseStat) {
            if (!bootstrap || existed) fail('checkpoint-initialization-incomplete')
            await guard.write(databaseName, Buffer.alloc(0))
            databaseStat = await guard.checked(databaseName, 'file')
            created = true
          } else if (databaseStat.size === 0n || databaseStat.size > 1024n * 1024n) {
            fail('checkpoint-coordinator-invalid')
          }
          for (const suffix of ['-journal', '-wal', '-shm']) {
            const stat = await guard.checked(databaseName + suffix, 'file', true)
            if (stat && (suffix !== '-journal' || stat.size > 2n * 1024n * 1024n)) {
              fail('checkpoint-coordinator-invalid')
            }
          }
          const db = new DatabaseSync(guard.absolute(databaseName), {
            timeout: 0, allowExtension: false, defensive: true,
          })
          let gate
          try {
            await guard.checked(databaseName, 'file')
            gate = await createSqliteWriterGate(db, projectId, { initialize: created })
            return await gate.withWriter(async () => {
              await guard.checked(databaseName, 'file')
              for (const dir of ['blobs', 'nodes', 'staging']) await guard.ensure(ROOT + '/' + dir)
              await recoverPurge(guard)
              return await work(guard)
            })
          } finally {
            try { gate?.close() }
            finally { if (db.isOpen) db.close() }
          }
        }, guardOptions)
      } finally { active = false }
    })
  }
  async function state(guard) {
    const inventory = await guard.inventory()
    if (availableBytes) inventory.free = count(await availableBytes(inventory.free))
    const scan = await scanNodes(guard, projectId, inventory)
    return { inventory, scan, usage: usageReport(inventory, scan.rows, scan.blobs) }
  }
  function writable(current) {
    if (current.scan.invalidIds.length) fail('checkpoint-recovery-required')
    if (current.inventory.files.some(file => {
      const relative = file.relative.slice(ROOT.length + 1)
      return !/^(coordinator\.sqlite(?:-journal)?|index\.json)$/.test(relative)
        && !/^purge-journal(?:\.next)?\.json$/.test(relative)
        && !/^purge-coordinator\.sqlite(?:-journal)?$/.test(relative) && !relative.startsWith('retired/')
        && !relative.startsWith('nodes/') && !relative.startsWith('staging/')
        && !/^blobs\/[a-f0-9]{64}\.bin$/.test(relative)
    })) fail('checkpoint-layout-invalid')
  }
  async function stage(guard) {
    const directory = ROOT + '/staging/' + randomUUID()
    await guard.ensure(directory)
    return directory
  }
  async function publishIndex(guard, current) {
    const rows = current.scan.rows.map(({ references, ...row }) => row)
    const bytes = encode({ format: 1, projectId, rows })
    if (bytes.length > MAX_INDEX) return 'stale'
    try {
      admit(current.usage, reserveFor(current.inventory, [bytes.length]), limitBytes)
      const directory = await stage(guard)
      await guard.write(directory + '/index.json', bytes)
      await fault('index-staged')
      await guard.move(directory + '/index.json', ROOT + '/index.json', 'file', true)
      await fault('index-published')
      return 'current'
    } catch (error) {
      if (['checkpoint-path-unsafe', 'checkpoint-root-changed', 'checkpoint-probe-unavailable'].includes(error?.message)) throw error
      return 'stale'
    }
  }
  async function inspect(work) {
    return exposed(async () => {
      if (closed) fail('checkpoint-writer-closed')
      if (active) fail('checkpoint-writer-busy')
      active = true
      try {
        return await withGuard(projectRoot, pins, async guard => {
          await guard.checked(ROOT, 'directory')
          const databaseName = ROOT + '/coordinator.sqlite'
          const databaseStat = await guard.checked(databaseName, 'file')
          if (databaseStat.size === 0n || databaseStat.size > 1024n * 1024n) fail('checkpoint-coordinator-invalid')
          for (const suffix of ['-journal', '-wal', '-shm']) {
            const stat = await guard.checked(databaseName + suffix, 'file', true)
            if (stat) fail('checkpoint-read-stale')
          }
          if (await guard.checked(JOURNAL, 'file', true)
            || await guard.checked(ROOT + '/purge-journal.next.json', 'file', true)) {
            fail('checkpoint-purge-recovery-required')
          }
          if (await readPurgeGrantReadOnly(guard)) fail('checkpoint-purge-recovery-required')
          const db = new DatabaseSync(guard.absolute(databaseName), {
            readOnly: true, timeout: 0, allowExtension: false, defensive: true,
          })
          try {
            db.enableLoadExtension(false)
            db.exec('PRAGMA query_only = ON; PRAGMA trusted_schema = OFF; PRAGMA busy_timeout = 0')
            verifySqliteCoordinator(db, projectId)
            const revision = db.prepare('SELECT revision FROM coordinator_meta WHERE id = 1').get()?.revision
            if (!Number.isSafeInteger(revision) || revision < 0) fail('checkpoint-coordinator-invalid')
            const beforeFiles = (await guard.inventory()).files
            await guard.checked(databaseName, 'file')
            const result = await work(guard)
            for (const suffix of ['-journal', '-wal', '-shm']) {
              if (await guard.checked(databaseName + suffix, 'file', true)) fail('checkpoint-read-stale')
            }
            if (await guard.checked(JOURNAL, 'file', true)
              || await guard.checked(ROOT + '/purge-journal.next.json', 'file', true)) {
              fail('checkpoint-purge-recovery-required')
            }
            verifySqliteCoordinator(db, projectId)
            const afterRevision = db.prepare('SELECT revision FROM coordinator_meta WHERE id = 1').get()?.revision
            const afterFiles = (await guard.inventory()).files
            if (revision !== afterRevision || JSON.stringify(beforeFiles) !== JSON.stringify(afterFiles)) {
              fail('checkpoint-read-stale')
            }
            return result
          } finally { if (db.isOpen) db.close() }
        }, guardOptions)
      } finally { active = false }
    })
  }
  async function recoverPurge(guard) {
    let journal = await readPurgeJournal(guard)
    const nextJournal = await readPurgeJournalNext(guard)
    let grant = await readPurgeGrant(guard)
    if (!journal && !nextJournal) {
      if (!grant) return null
      if (!['authorized', 'completed'].includes(grant.phase)) fail('checkpoint-purge-recovery-required')
      const result = grant.result
      await clearPurgeGrant(guard, grant)
      return result
    }
    if (!journal || !grant) fail('checkpoint-purge-journal-invalid')
    const matchesGrant = candidate => candidate.transactionId === grant.transactionId
      && candidate.projectId === grant.projectId && candidate.mode === grant.mode
      && candidate.policyVersion === grant.policyVersion
      && JSON.stringify(candidate.candidateIds) === JSON.stringify(grant.candidateIds)
      && candidate.graphDigest === grant.graphDigest
      && candidate.authorizationId === grant.authorizationId
      && candidate.startedAtMs === grant.clockNowMs
    if (!matchesGrant(journal) || (nextJournal && (!matchesGrant(nextJournal)
      || nextJournal.phase === journal.phase))) fail('checkpoint-purge-journal-invalid')
    if (nextJournal) {
      await guard.move(JOURNAL_NEXT, JOURNAL, 'file', true)
      journal = nextJournal
    }
    if (journal.projectId !== projectId) fail('checkpoint-purge-journal-invalid')
    if (grant.phase === 'completed') {
      const result = grant.result
      if (await guard.checked(JOURNAL_NEXT, 'file', true)) await guard.removeFile(JOURNAL_NEXT)
      await guard.removeFile(JOURNAL)
      await clearPurgeGrant(guard, grant)
      return result
    }
    const phasePair = `${grant.phase}:${journal.phase}`
    if (!['authorized:prepared', 'retired:prepared', 'retired:retired',
      'indexed:retired', 'indexed:indexed'].includes(phasePair)) fail('checkpoint-purge-journal-invalid')
    const beforeRecovery = await guard.inventory()
    const retiredRoot = ROOT + '/retired/' + journal.transactionId
    const metricMatches = (file, metric) => file.identity === metric.identity
      && file.mtimeNs === metric.mtimeNs && file.logical === metric.logical
      && file.allocated === metric.allocatedLower && file.upper === metric.allocatedUpper
    const plannedNodes = new Map(grant.removalPlan.nodeFiles.map(file => [
      `${file.checkpointId}/${file.suffix}`, file.metric,
    ]))
    const observedNodes = beforeRecovery.files.filter(file => journal.candidateIds.some(id =>
      file.relative.startsWith(`${nodeDirectory(id)}/`)
      || file.relative.startsWith(`${retiredRoot}/${id}/`)))
    for (const file of observedNodes) {
      const match = file.relative.match(/\/(?:nodes|retired\/[a-f0-9-]{36})\/([a-f0-9-]{36})\/(.+)$/)
      const planned = match && plannedNodes.get(`${match[1]}/${match[2]}`)
      if (!planned || !metricMatches(file, planned)) fail('checkpoint-purge-grant-invalid')
    }
    for (const file of grant.removalPlan.nodeFiles) {
      const activeFile = beforeRecovery.files.find(item => item.relative
        === `${nodeDirectory(file.checkpointId)}/${file.suffix}`)
      const retiredFile = beforeRecovery.files.find(item => item.relative
        === `${retiredRoot}/${file.checkpointId}/${file.suffix}`)
      if (activeFile && retiredFile) fail('checkpoint-purge-journal-invalid')
      if (grant.phase === 'indexed') {
        if (activeFile) fail('checkpoint-purge-journal-invalid')
      } else if (!activeFile && !retiredFile) fail('checkpoint-purge-grant-invalid')
    }
    for (const blob of grant.removalPlan.blobs) {
      const file = beforeRecovery.files.find(item => item.relative === blobName(blob.sha256))
      if (file ? !metricMatches(file, blob.metric) : grant.phase !== 'indexed') {
        fail('checkpoint-purge-grant-invalid')
      }
    }
    for (const file of beforeRecovery.files.filter(item => item.relative.startsWith(ROOT + '/staging/'))) {
      if (!/^\.runtime\/checkpoints\/staging\/[a-f0-9-]{36}\/index\.json$/.test(file.relative)) {
        fail('checkpoint-purge-recovery-required')
      }
      const directory = file.relative.slice(0, file.relative.lastIndexOf('/'))
      await guard.removeFile(file.relative)
      await guard.removeEmptyDirectory(directory)
    }
    await guard.ensure(ROOT + '/retired')
    await guard.ensure(retiredRoot)
    for (const id of journal.candidateIds) {
      const activeNode = nodeDirectory(id)
      const retiredNode = retiredRoot + '/' + id
      const activeStat = await guard.checked(activeNode, 'directory', true)
      const retiredStat = await guard.checked(retiredNode, 'directory', true)
      if (activeStat && retiredStat) fail('checkpoint-purge-journal-invalid')
      if (activeStat) await guard.move(activeNode, retiredNode, 'directory')
      else if (!retiredStat && journal.phase !== 'indexed') fail('checkpoint-purge-journal-invalid')
      await fault('purge-candidate-retired')
    }
    await fault('purge-manifests-retired')
    if (grant.phase === 'authorized') grant = await updatePurgeGrant(guard, grant, 'retired')
    if (journal.phase === 'prepared') journal = await updatePurgeJournal(guard, journal, 'retired', fault)
    let current = await state(guard)
    if (current.scan.invalidIds.length || current.scan.stagedFileCount) fail('checkpoint-purge-recovery-required')
    if (await publishIndex(guard, current) !== 'current') fail('checkpoint-purge-recovery-required')
    await fault('purge-index-published')
    if (grant.phase === 'retired') grant = await updatePurgeGrant(guard, grant, 'indexed')
    if (journal.phase !== 'indexed') journal = await updatePurgeJournal(guard, journal, 'indexed', fault)
    current = await state(guard)
    const referenced = new Set(current.scan.blobs.keys())
    const samePlannedFile = (stat, metric) => `${stat.dev}:${stat.ino}` === metric.identity
      && String(stat.mtimeNs) === metric.mtimeNs && count(Number(stat.size)) === metric.logical
      && count(Number(stat.blocks * 512n)) === metric.allocatedLower
    for (const blob of grant.removalPlan.blobs) {
      if (referenced.has(blob.sha256)) fail('checkpoint-purge-recovery-required')
      const relative = blobName(blob.sha256)
      const stat = await guard.checked(relative, 'file', true)
      if (stat) {
        if (!samePlannedFile(stat, blob.metric)) fail('checkpoint-purge-grant-invalid')
        await guard.removeFile(relative)
        await fault('purge-blob-removed')
      }
    }
    const afterGc = await guard.inventory()
    const planByRelative = new Map(grant.removalPlan.nodeFiles.map(file => [
      `${ROOT}/retired/${journal.transactionId}/${file.checkpointId}/${file.suffix}`, file.metric,
    ]))
    for (const file of afterGc.files.filter(file => file.relative.startsWith(retiredRoot + '/'))) {
      if (!planByRelative.has(file.relative)) fail('checkpoint-purge-journal-invalid')
    }
    for (const id of journal.candidateIds) {
      const retiredNode = retiredRoot + '/' + id
      for (const file of grant.removalPlan.nodeFiles.filter(item => item.checkpointId === id)) {
        const relative = retiredNode + '/' + file.suffix
        const stat = await guard.checked(relative, 'file', true)
        if (stat) {
          if (!samePlannedFile(stat, file.metric)) fail('checkpoint-purge-grant-invalid')
          await guard.removeFile(relative)
          await fault('purge-retired-file-removed')
        }
      }
      if (await guard.checked(retiredNode + '/protection', 'directory', true)) {
        await guard.removeEmptyDirectory(retiredNode + '/protection')
      }
      if (await guard.checked(retiredNode, 'directory', true)) await guard.removeEmptyDirectory(retiredNode)
    }
    if (await guard.checked(retiredRoot, 'directory', true)) await guard.removeEmptyDirectory(retiredRoot)
    await fault('purge-retired-cleaned')
    const plannedMetrics = [...grant.removalPlan.blobs, ...grant.removalPlan.nodeFiles]
      .map(item => item.metric)
    const total = key => plannedMetrics.reduce((value, metric) => count(value + metric[key]), 0)
    const result = Object.freeze({ projectId, mode: journal.mode,
      removedNodeCount: journal.candidateIds.length, removedBlobCount: grant.removalPlan.blobs.length,
      reclaimedLogicalBytes: total('logical'), reclaimedAllocatedLowerBytes: total('allocatedLower'),
      reclaimedAllocatedUpperBytes: total('allocatedUpper'),
      completedAt: new Date().toISOString() })
    grant = await updatePurgeGrant(guard, grant, 'completed', result)
    await fault('purge-grant-completed')
    await guard.removeFile(JOURNAL)
    await fault('purge-journal-removed')
    await clearPurgeGrant(guard, grant)
    return result
  }
  async function beginPurge(guard, mode, candidateIds, snapshotDigest, authorizationId, expiresAtMs, clock) {
    if (!clock || !Number.isSafeInteger(clock.nowMs) || clock.nowMs < 0
      || !Number.isSafeInteger(clock.lastObservedMs) || clock.lastObservedMs < 0) fail('checkpoint-purge-stale')
    if (mode === 'milestone' && (!Number.isSafeInteger(expiresAtMs) || expiresAtMs < 0
      || count(now()) >= expiresAtMs)) fail('cleanup-snapshot-expired')
    const current = await state(guard)
    writable(current)
    const impact = analyzeCleanupImpact({ projectId, rows: current.scan.rows,
      invalidIds: current.scan.invalidIds, stagedFileCount: current.scan.stagedFileCount, clock })
    const currentIds = mode === 'automatic' ? impact.automaticCandidateIds : impact.milestoneCandidateIds
    const modeImpact = mode === 'automatic' ? impact.automaticImpact : impact.milestoneImpact
    if (!modeImpact.complete || currentIds.length < 1
      || (candidateIds && JSON.stringify(candidateIds) !== JSON.stringify(currentIds))
      || (snapshotDigest && snapshotDigest !== impact.snapshotDigest)) fail('checkpoint-purge-stale')
    const transactionId = randomUUID()
    const deleting = new Set(currentIds)
    const retainedHashes = new Set(current.scan.rows.filter(row => !deleting.has(row.checkpointId))
      .flatMap(row => row.references.map(reference => reference.sha256)))
    const removedHashes = new Set(current.scan.rows.filter(row => deleting.has(row.checkpointId))
      .flatMap(row => row.references.map(reference => reference.sha256))
      .filter(hash => !retainedHashes.has(hash)))
    const metric = file => ({ logical: file.logical, allocatedLower: file.allocated,
      allocatedUpper: file.upper, identity: file.identity, mtimeNs: file.mtimeNs })
    const blobs = [...removedHashes].sort().map(sha256 => {
      const file = current.inventory.files.find(item => item.relative === blobName(sha256))
      if (!file) fail('checkpoint-purge-stale')
      return { sha256, metric: metric(file) }
    })
    const nodeFiles = current.inventory.files.filter(file => {
      const match = file.relative.match(/^\.runtime\/checkpoints\/nodes\/([a-f0-9-]{36})\/(.+)$/)
      return match && deleting.has(match[1])
    }).map(file => {
      const match = file.relative.match(/^\.runtime\/checkpoints\/nodes\/([a-f0-9-]{36})\/(.+)$/)
      return { checkpointId: match[1], suffix: match[2], metric: metric(file) }
    }).sort((a, b) => `${a.checkpointId}/${a.suffix}`.localeCompare(`${b.checkpointId}/${b.suffix}`))
    if (mode === 'milestone' && count(now()) >= expiresAtMs) fail('cleanup-snapshot-expired')
    await createPurgeGrant(guard, { transactionId, projectId, mode,
      policyVersion: PURGE_POLICY_VERSION, candidateIds: currentIds,
      graphDigest: impact.snapshotDigest,
      snapshotDigest: mode === 'milestone' ? impact.snapshotDigest : null,
      clockNowMs: clock.nowMs, clockLastObservedMs: clock.lastObservedMs,
      authorizationId: mode === 'milestone' ? authorizationId : null,
      removalPlan: { blobs, nodeFiles } })
    await fault('purge-grant-committed')
    await createPurgeJournal(guard, { transactionId, projectId, mode,
      policyVersion: PURGE_POLICY_VERSION, candidateIds: currentIds,
      graphDigest: impact.snapshotDigest, authorizationId: mode === 'milestone' ? authorizationId : null,
      startedAtMs: clock.nowMs })
    await fault('purge-journal-published')
    return recoverPurge(guard)
  }
  await (readOnly ? inspect : transact)(async guard => {
    const current = await state(guard)
    return current.scan.invalidIds.length
  }, initialize)

  return Object.freeze({
    async create(serializedEnvelope, readAttachment) {
      if (readOnly) fail('checkpoint-read-only')
      return transact(async guard => {
        if (typeof readAttachment !== 'function') fail()
        const prepared = await prepareEnvelope(serializedEnvelope, projectId)
        const envelope = prepared.envelope
        const current = await state(guard)
        writable(current)
        const found = current.scan.rows.find(row => row.checkpointId === envelope.checkpointId)
        if (found) {
          const old = await loadNode(guard, projectId, found.checkpointId, current.inventory)
          if (old.prepared.sha256 !== prepared.sha256) fail('checkpoint-id-conflict')
          return { status: 'already-committed', checkpointId: found.checkpointId,
            sequence: found.sequence, index: await publishIndex(guard, current) }
        }
        const latest = current.scan.rows.at(-1)?.sequence ?? 0
        if (envelope.sequence !== latest + 1) fail('checkpoint-sequence-conflict')
        if (envelope.parentIds.some(id => !current.scan.rows.some(row => row.checkpointId === id))) {
          fail('checkpoint-parent-invalid')
        }
        const distinct = new Map()
        for (const ref of envelope.attachmentRefs) {
          if (distinct.has(ref.sha256) && distinct.get(ref.sha256).size !== ref.size) fail('checkpoint-binary-invalid')
          distinct.set(ref.sha256, ref)
        }
        const missing = []
        for (const ref of distinct.values()) {
          const present = await guard.checked(blobName(ref.sha256), 'file', true)
          if (!present) missing.push(ref.size)
          else checkedBinary(await guard.read(blobName(ref.sha256), MAX_BINARY), ref)
        }
        const indexBound = Math.min(MAX_INDEX, encode(current.scan.rows).length + 65536)
        const reserved = reserveFor(current.inventory,
          [prepared.bytes.length, 1024, ...missing], indexBound + CONTROL_RESERVE)
        admit(current.usage, reserved, limitBytes)
        const directory = await stage(guard)
        await fault('staging-created')
        for (const ref of envelope.attachmentRefs) {
          const supplied = await readAttachment(ref.attachmentId)
          exact(supplied, ['bytes', 'mimeType'])
          if (supplied.mimeType !== ref.mimeType || !(supplied.bytes instanceof Uint8Array)
            || supplied.bytes.byteLength !== ref.size || supplied.bytes.byteLength > MAX_BINARY) {
            fail('checkpoint-binary-invalid')
          }
          const bytes = checkedBinary(Buffer.from(supplied.bytes), ref)
          const destination = blobName(ref.sha256)
          if (await guard.checked(destination, 'file', true)) {
            const previous = checkedBinary(await guard.read(destination, MAX_BINARY), ref)
            if (!previous.equals(bytes)) fail('checkpoint-binary-invalid')
          } else {
            const temporary = directory + '/' + ref.sha256 + '.bin'
            await guard.write(temporary, bytes)
            checkedBinary(await guard.read(temporary, MAX_BINARY), ref)
            await fault('blob-staged')
            await guard.move(temporary, destination, 'file')
            await fault('blob-published')
          }
        }
        await guard.write(directory + '/manifest.json', prepared.bytes)
        await fault('manifest-written')
        const readback = await guard.read(directory + '/manifest.json', prepared.bytes.length)
        if (!readback.equals(prepared.bytes)) fail('checkpoint-node-invalid')
        await prepareEnvelope(new TextDecoder('utf-8', { fatal: true }).decode(readback), projectId)
        await guard.write(directory + '/commit.json', encode(makeCommit(prepared)))
        await fault('marker-written')
        await guard.ensure(directory + '/protection')
        await guard.move(directory, nodeDirectory(envelope.checkpointId), 'directory')
        await fault('node-published')
        const after = await state(guard)
        if (!after.scan.rows.some(row => row.checkpointId === envelope.checkpointId)) fail('checkpoint-node-invalid')
        const index = await publishIndex(guard, after)
        return { status: 'committed', checkpointId: envelope.checkpointId, sequence: envelope.sequence, index }
      })
    },
    async list() {
      return inspect(async guard => {
        const current = await state(guard)
        return { rows: current.scan.rows.map(({ references, ...row }) => row),
          invalidIds: current.scan.invalidIds, usage: current.usage,
          unreferencedBlobCount: current.scan.unreferencedBlobCount,
          stagedFileCount: current.scan.stagedFileCount }
      })
    },
    async cleanupProjection() {
      return inspect(async guard => {
        const current = await state(guard)
        return { projectId, rows: current.scan.rows.map(row => ({ ...row,
          parentIds: [...row.parentIds], references: row.references.map(ref => ({
            sha256: ref.sha256, size: ref.size,
          })) })), invalidIds: [...current.scan.invalidIds],
          stagedFileCount: current.scan.stagedFileCount, usage: current.usage, limitBytes }
      })
    },
    async purgeAutomatic(clock) {
      if (readOnly) fail('checkpoint-read-only')
      return transact(guard => beginPurge(guard, 'automatic', null, null, null, null, clock))
    },
    async purgeMilestones({ candidateIds, snapshotDigest, authorizationId, expiresAtMs, clock } = {}) {
      if (readOnly) fail('checkpoint-read-only')
      if (!Array.isArray(candidateIds) || typeof snapshotDigest !== 'string'
        || typeof authorizationId !== 'string' || !UUID.test(authorizationId)) fail('checkpoint-purge-stale')
      return transact(guard => beginPurge(guard, 'milestone', candidateIds, snapshotDigest,
        authorizationId, expiresAtMs, clock))
    },
    async read(checkpointId) {
      return inspect(async guard => {
        const current = await state(guard)
        if (!current.scan.rows.some(row => row.checkpointId === checkpointId)) fail('checkpoint-node-invalid')
        return (await loadNode(guard, projectId, checkpointId, current.inventory)).envelope
      })
    },
    async readAttachment(checkpointId, attachmentId) {
      return inspect(async guard => {
        const current = await state(guard)
        if (!current.scan.rows.some(row => row.checkpointId === checkpointId)) fail('checkpoint-node-invalid')
        const node = await loadNode(guard, projectId, checkpointId, current.inventory)
        const ref = node.envelope.attachmentRefs.find(item => item.attachmentId === attachmentId)
        if (!ref) fail('checkpoint-binary-invalid')
        return { bytes: checkedBinary(await guard.read(blobName(ref.sha256), MAX_BINARY), ref), mimeType: ref.mimeType }
      })
    },
    async rebuildIndex() {
      if (readOnly) fail('checkpoint-read-only')
      return transact(async guard => {
        const current = await state(guard)
        writable(current)
        return { index: await publishIndex(guard, current) }
      })
    },
    async setProtection(request) {
      if (readOnly) fail('checkpoint-read-only')
      return transact(async guard => {
        exact(request, ['checkpointId', 'requestId', 'expectedRevision', 'action', 'atMs'])
        if (!UUID.test(request.checkpointId) || !UUID.test(request.requestId)
          || !Number.isSafeInteger(request.expectedRevision) || request.expectedRevision < 0
          || !['lock', 'unlock'].includes(request.action)
          || (request.atMs !== null && (!Number.isSafeInteger(request.atMs) || request.atMs < 0
            || !Number.isFinite(new Date(request.atMs).getTime())))) fail('checkpoint-protection-invalid')
        const current = await state(guard)
        writable(current)
        if (!current.scan.rows.some(row => row.checkpointId === request.checkpointId)) fail('checkpoint-node-invalid')
        const node = await loadNode(guard, projectId, request.checkpointId, current.inventory)
        const old = node.updates.find(update => update.requestId === request.requestId)
        if (old) {
          if (old.expectedRevision !== request.expectedRevision || old.action !== request.action || old.atMs !== request.atMs) {
            fail('checkpoint-id-conflict')
          }
          return { status: 'already-committed', protectionRevision: node.envelope.lockEvents.length }
        }
        const length = node.envelope.lockEvents.length
        if (length !== request.expectedRevision || length >= 1024
          || node.envelope.locked === (request.action === 'lock')) fail('checkpoint-protection-conflict')
        const entry = { format: 1, projectId, checkpointId: request.checkpointId,
          baseHash: node.prepared.sha256, previousHash: node.previousHash,
          requestId: request.requestId, expectedRevision: length, action: request.action, atMs: request.atMs }
        const bytes = encode(entry)
        admit(current.usage, reserveFor(current.inventory, [bytes.length]), limitBytes)
        const directory = await stage(guard)
        await guard.write(directory + '/protection.json', bytes)
        await fault('protection-staged')
        const destination = nodeDirectory(request.checkpointId) + '/protection/' + String(length + 1).padStart(4, '0') + '.json'
        await guard.move(directory + '/protection.json', destination, 'file')
        await fault('protection-published')
        const after = await state(guard)
        if (after.scan.invalidIds.includes(request.checkpointId)) fail('checkpoint-protection-invalid')
        return { status: 'committed', protectionRevision: length + 1, index: await publishIndex(guard, after) }
      })
    },
    close() {
      if (active) fail('checkpoint-writer-busy')
      closed = true
    },
  })
}
