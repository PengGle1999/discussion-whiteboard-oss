import test from 'node:test'
import assert from 'node:assert/strict'
import { createRegisteredProjectOverview } from './registeredProjectOverview.mjs'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const NOW = Date.parse('2026-09-13T12:00:00.000Z')

function usage(physicalBytes, checkpointCount, milestoneCount, measuredAt = '2026-09-13T11:00:00.000Z') {
  return { rows: Array.from({ length: checkpointCount }, (_, index) => ({
    kind: index < milestoneCount ? 'milestone' : 'automatic',
  })), usage: { allocatedLowerBytes: physicalBytes, nodeCount: checkpointCount,
    milestoneCount, measuredAt } }
}
function registryFixture(projects) {
  let state = { format: 1, revision: 4, projects }
  return {
    async read() { return state },
    async register({ expectedRevision, entry }) {
      assert.equal(expectedRevision, state.revision)
      state = { format: 1, revision: state.revision + 1,
        projects: state.projects.map(item => item.projectId === entry.projectId ? entry : item) }
      return state
    },
    state: () => state,
  }
}
function record(projectId, rootLocator, displayLabel, lastKnown) {
  return { projectId, rootLocator, displayLabel, observedAt: '2026-09-12T00:00:00.000Z', lastKnown }
}

test('registers only the already verified current project and saves exact current usage', async () => {
  const registry = registryFixture([])
  registry.register = async input => {
    assert.deepEqual(input, { expectedRevision: 0, entry: { ...record(A, 'E:\\boards\\alpha', '<Alpha>', {
      physicalBytes: 7, checkpointCount: 2, milestoneCount: 1,
      measuredAt: '2026-09-13T11:00:00.000Z',
    }), observedAt: '2026-09-13T12:00:00.000Z' } })
    return { format: 1, revision: 1, projects: [input.entry] }
  }
  registry.read = async () => ({ format: 1, revision: 0, projects: [] })
  const overview = createRegisteredProjectOverview({ registry, currentProject: {
    projectId: A, rootLocator: 'E:\\boards\\alpha', store: { list: async () => usage(7, 2, 1) },
  }, now: () => NOW })
  const result = await overview.registerCurrent({ expectedRevision: 0, displayLabel: '<Alpha>' })
  assert.equal(result.revision, 1)
})

test('measures registered projects sequentially and marks offline last-known values incomplete', async () => {
  const last = { physicalBytes: 5, checkpointCount: 1, milestoneCount: 1,
    measuredAt: '2026-09-12T11:00:00.000Z' }
  const registry = registryFixture([
    record(A, 'E:\\boards\\alpha', 'Alpha', last),
    record(B, 'E:\\boards\\beta', 'Beta', last),
  ])
  let active = 0
  let maximum = 0
  const opened = []
  const overview = createRegisteredProjectOverview({ registry, now: () => NOW,
    readIdentity: async root => ({ projectId: root.endsWith('alpha') ? A : B }),
    openStore: async ({ rootLocator, projectId, readOnly }) => {
      opened.push([rootLocator, projectId, readOnly])
      return { async list() {
        active += 1; maximum = Math.max(maximum, active)
        try {
          if (projectId === B) throw new Error('checkpoint-purge-recovery-required')
          return usage(20, 4, 2)
        } finally { active -= 1 }
      }, close() {} }
    },
  })
  const result = await overview.readGlobal()
  assert.equal(maximum, 1)
  assert.deepEqual(opened, [['E:\\boards\\alpha', A, true], ['E:\\boards\\beta', B, true]])
  assert.deepEqual(result.projects, [
    { projectId: A, displayLabel: 'Alpha', physicalBytes: 20, checkpointCount: 4,
      milestoneCount: 2, measuredAt: '2026-09-13T11:00:00.000Z', fresh: true, errorCode: null },
    { projectId: B, displayLabel: 'Beta', physicalBytes: 5, checkpointCount: 1,
      milestoneCount: 1, measuredAt: '2026-09-12T11:00:00.000Z', fresh: false,
      errorCode: 'checkpoint-purge-recovery-required' },
  ])
  assert.deepEqual(result.totals, { knownPhysicalBytes: 25, knownCheckpointCount: 5,
    knownMilestoneCount: 3, incompleteProjectIds: [B], complete: false,
    globalMilestoneNotice: false })
  assert.equal(JSON.stringify(result).includes('rootLocator'), false)
  assert.equal(registry.state().projects[0].lastKnown.physicalBytes, 20)
})

test('identity mismatch never opens a store or overwrites last-known data', async () => {
  const last = { physicalBytes: 5, checkpointCount: 1, milestoneCount: 1,
    measuredAt: '2026-09-12T11:00:00.000Z' }
  const registry = registryFixture([record(A, 'E:\\boards\\alpha', 'Alpha', last)])
  let opened = false
  const overview = createRegisteredProjectOverview({ registry, now: () => NOW,
    readIdentity: async () => ({ projectId: B }),
    openStore: async () => { opened = true },
  })
  const result = await overview.readGlobal()
  assert.equal(opened, false)
  assert.deepEqual(result.projects[0], { projectId: A, displayLabel: 'Alpha', ...last,
    fresh: false, errorCode: 'project-identity-mismatch' })
  assert.equal(registry.state().revision, 4)
})
