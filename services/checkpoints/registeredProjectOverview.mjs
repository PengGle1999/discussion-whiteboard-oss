import { summarizeRegisteredUsage } from '../../src/checkpoints/storagePolicy.ts'

function fail(code = 'registered-overview-invalid') { throw new Error(code) }
function instant(value) {
  if (typeof value !== 'string') fail()
  const milliseconds = Date.parse(value)
  if (!Number.isFinite(milliseconds) || new Date(milliseconds).toISOString() !== value) fail()
  return milliseconds
}
function count(value) {
  if (!Number.isSafeInteger(value) || value < 0) fail()
  return value
}
function readingFromList(result) {
  if (result === null || typeof result !== 'object' || Array.isArray(result)
    || !Array.isArray(result.rows) || result.usage === null
    || typeof result.usage !== 'object' || Array.isArray(result.usage)) fail()
  const physicalBytes = count(result.usage.allocatedLowerBytes)
  const checkpointCount = count(result.usage.nodeCount)
  const milestoneCount = count(result.usage.milestoneCount)
  if (checkpointCount !== result.rows.length || milestoneCount > checkpointCount) fail()
  instant(result.usage.measuredAt)
  return Object.freeze({ physicalBytes, checkpointCount, milestoneCount,
    measuredAt: result.usage.measuredAt })
}
function publicRow(item, known, fresh, errorCode) {
  return Object.freeze({ projectId: item.projectId, displayLabel: item.displayLabel,
    physicalBytes: known?.physicalBytes ?? null,
    checkpointCount: known?.checkpointCount ?? null,
    milestoneCount: known?.milestoneCount ?? null,
    measuredAt: known?.measuredAt ?? null,
    fresh, errorCode })
}
function safeError(error) {
  if (error?.message === 'project-identity-mismatch') return error.message
  if (error?.message === 'checkpoint-purge-recovery-required') return error.message
  if (error?.message === 'checkpoint-read-stale') return error.message
  return 'project-offline'
}

export function createRegisteredProjectOverview({
  registry,
  currentProject = null,
  readIdentity = async () => fail(),
  openStore = async () => fail(),
  now = Date.now,
} = {}) {
  if (!registry || typeof registry.read !== 'function' || typeof registry.register !== 'function'
    || typeof readIdentity !== 'function' || typeof openStore !== 'function' || typeof now !== 'function') fail()
  function clock() {
    const nowMs = now()
    if (!Number.isSafeInteger(nowMs) || nowMs < 0) fail()
    return { nowMs, lastObservedMs: nowMs }
  }
  async function registerCurrent({ expectedRevision, displayLabel } = {}) {
    if (!currentProject || !currentProject.store || typeof currentProject.store.list !== 'function') fail()
    const current = await registry.read()
    if (current.revision !== expectedRevision) throw new Error('project-registry-conflict')
    const known = readingFromList(await currentProject.store.list())
    const result = await registry.register({ expectedRevision, entry: {
      projectId: currentProject.projectId,
      rootLocator: currentProject.rootLocator,
      displayLabel,
      observedAt: new Date(clock().nowMs).toISOString(),
      lastKnown: known,
    } })
    return Object.freeze({ revision: result.revision, projectId: currentProject.projectId, displayLabel })
  }
  async function readGlobal() {
    let current = await registry.read()
    const registeredIds = current.projects.map(item => item.projectId)
    const projects = []
    for (const item of current.projects) {
      let store = null
      try {
        const identity = await readIdentity(item.rootLocator)
        if (identity?.projectId !== item.projectId) throw new Error('project-identity-mismatch')
        store = await openStore({ rootLocator: item.rootLocator, projectId: item.projectId, readOnly: true })
        if (!store || typeof store.list !== 'function') fail()
        const known = readingFromList(await store.list())
        const nowClock = clock()
        if (instant(known.measuredAt) > nowClock.nowMs) fail()
        current = await registry.register({ expectedRevision: current.revision, entry: {
          ...item, observedAt: new Date(nowClock.nowMs).toISOString(), lastKnown: known,
        } })
        projects.push(publicRow(item, known, true, null))
      } catch (error) {
        projects.push(publicRow(item, item.lastKnown, false, safeError(error)))
      } finally { store?.close?.() }
    }
    const nowClock = clock()
    const totals = summarizeRegisteredUsage(registeredIds, projects.map(item => ({
      projectId: item.projectId, physicalBytes: item.physicalBytes,
      milestoneCount: item.milestoneCount,
      measuredAtMs: item.measuredAt === null ? null : instant(item.measuredAt), fresh: item.fresh,
    })), nowClock)
    let knownCheckpointCount = 0
    for (const item of projects) if (item.checkpointCount !== null) {
      knownCheckpointCount += item.checkpointCount
      count(knownCheckpointCount)
    }
    return Object.freeze({ revision: current.revision, projects: Object.freeze(projects),
      totals: Object.freeze({ knownPhysicalBytes: totals.knownPhysicalBytes, knownCheckpointCount,
        knownMilestoneCount: totals.knownMilestoneCount,
        incompleteProjectIds: totals.incompleteProjectIds,
        complete: totals.complete, globalMilestoneNotice: totals.globalMilestoneNotice }) })
  }
  return Object.freeze({ registerCurrent, readGlobal })
}
