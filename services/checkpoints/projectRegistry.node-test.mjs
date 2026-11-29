import { fixtureRoot } from './test-support/projectPaths.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createProjectRegistry } from './projectRegistry.mjs'

const ROOT = fixtureRoot('b4-registry-tests')
const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const helper = fileURLToPath(new URL('./test-support/registryProcess.mjs', import.meta.url))

async function fixture() {
  if (process.platform !== 'win32' || process.env.DISCUSSION_WHITEBOARD_B4_TEST_ROOT !== ROOT) {
    throw new Error('explicit-isolated-fixture-root-required')
  }
  await mkdir(ROOT, { recursive: true })
  const root = await mkdtemp(path.join(ROOT, 'run-'))
  return { root, registry: createProjectRegistry({ registryRoot: root }) }
}
function entry(projectId = A, rootLocator = 'E:\\whiteboards\\alpha', displayLabel = 'Alpha') {
  return { projectId, rootLocator, displayLabel, observedAt: '2026-09-13T00:00:00.000Z',
    lastKnown: { physicalBytes: 12, checkpointCount: 3, milestoneCount: 1,
      measuredAt: '2026-09-13T00:00:00.000Z' } }
}
function runChild(args) {
  const child = spawn(process.execPath, [helper, ...args], { stdio: ['pipe', 'pipe', 'inherit'] })
  let output = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', chunk => { output += chunk })
  const done = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal, output })))
  return { child, done, waitFor: value => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('child-output-timeout')), 5000)
    const check = () => { if (output.includes(value)) { clearTimeout(timer); resolve() } }
    child.stdout.on('data', check); check()
  }) }
}

test('creates an exact registry and updates the same project/root idempotently', async () => {
  const { root, registry } = await fixture()
  assert.deepEqual(await registry.read(), { format: 1, revision: 0, projects: [] })
  const first = await registry.register({ expectedRevision: 0, entry: entry() })
  assert.equal(first.revision, 1)
  const second = await registry.register({ expectedRevision: 1,
    entry: entry(A, 'E:\\whiteboards\\alpha', 'Alpha renamed') })
  assert.equal(second.revision, 2)
  assert.equal(second.projects.length, 1)
  assert.equal(second.projects[0].displayLabel, 'Alpha renamed')
  assert.deepEqual(Object.keys(second.projects[0]), [
    'projectId', 'rootLocator', 'displayLabel', 'observedAt', 'lastKnown',
  ])
  assert.deepEqual(Object.keys(second.projects[0].lastKnown), [
    'physicalBytes', 'checkpointCount', 'milestoneCount', 'measuredAt',
  ])
  assert.deepEqual(JSON.parse(await readFile(path.join(root, 'projects.json'), 'utf8')), second)
  await assert.rejects(() => registry.withRevision(1, async () => {}), /project-registry-conflict/)
  assert.equal(await registry.withRevision(2, async current => current.projects.length), 1)
})

test('revision and identity collisions fail without replacing the last good file', async () => {
  const { root, registry } = await fixture()
  const good = await registry.register({ expectedRevision: 0, entry: entry() })
  await assert.rejects(registry.register({ expectedRevision: 0, entry: entry(B, 'E:\\whiteboards\\beta', 'Beta') }),
    /project-registry-conflict/)
  await assert.rejects(registry.register({ expectedRevision: 1, entry: entry(A, 'E:\\whiteboards\\beta', 'Moved') }),
    /project-registry-collision/)
  await assert.rejects(registry.register({ expectedRevision: 1, entry: entry(B, 'E:\\whiteboards\\alpha', 'Clone') }),
    /project-registry-collision/)
  assert.deepEqual(JSON.parse(await readFile(path.join(root, 'projects.json'), 'utf8')), good)
})

test('serializes CAS across independent registry instances without a lost update', async () => {
  const { root } = await fixture()
  const first = createProjectRegistry({ registryRoot: root })
  const second = createProjectRegistry({ registryRoot: root })
  const settled = await Promise.allSettled([
    first.register({ expectedRevision: 0, entry: entry(A, 'E:\\whiteboards\\alpha', 'Alpha') }),
    second.register({ expectedRevision: 0, entry: entry(B, 'E:\\whiteboards\\beta', 'Beta') }),
  ])
  assert.equal(settled.filter(item => item.status === 'fulfilled').length, 1)
  assert.equal(settled.filter(item => item.status === 'rejected'
    && /project-registry-conflict/.test(item.reason?.message)).length, 1)
  assert.equal((await first.read()).projects.length, 1)
})

test('serializes CAS across independent processes', async () => {
  const { root, registry } = await fixture()
  const first = runChild(['register', root, '0', A, 'E:\\whiteboards\\alpha', 'Alpha'])
  const second = runChild(['register', root, '0', B, 'E:\\whiteboards\\beta', 'Beta'])
  const settled = await Promise.all([first.done, second.done])
  assert.deepEqual(settled.map(item => item.code).sort(), [0, 1])
  assert.equal((await registry.read()).revision, 1)
})

test('shares the purge revision lease with register and releases it after process termination', async () => {
  const { root, registry } = await fixture()
  await registry.withRevision(0, async () => undefined)
  const holder = runChild(['hold', root, '0'])
  let holder2 = null
  try {
    await holder.waitFor('locked')
    await assert.rejects(() => registry.register({ expectedRevision: 0, entry: entry() }),
      /project-registry-conflict/)
    assert.deepEqual((await registry.read()).projects, [])
    holder.child.stdin.end('release')
    assert.equal((await holder.done).code, 0)
    assert.equal((await registry.register({ expectedRevision: 0, entry: entry() })).revision, 1)

    holder2 = runChild(['hold', root, '1'])
    await holder2.waitFor('locked')
    holder2.child.kill()
    await holder2.done
    assert.equal((await registry.register({ expectedRevision: 1,
      entry: entry(A, 'E:\\whiteboards\\alpha', 'After termination') })).revision, 2)
  } finally {
    if (holder.child.exitCode === null) holder.child.kill()
    if (holder2?.child.exitCode === null) holder2.child.kill()
    await Promise.allSettled([holder.done, holder2?.done])
  }
})

test('rejects malformed fields, extra keys and non-canonical locators', async () => {
  const { registry } = await fixture()
  for (const candidate of [
    { ...entry(), extra: true },
    { ...entry(), projectId: 'bad' },
    { ...entry(), rootLocator: 'E:/whiteboards/alpha' },
    { ...entry(), rootLocator: 'E:\\whiteboards\\..\\alpha' },
    { ...entry(), displayLabel: '' },
    { ...entry(), displayLabel: ' padded ' },
    { ...entry(), displayLabel: 'bad\u0000label' },
    { ...entry(), observedAt: 'not-time' },
    { ...entry(), lastKnown: { ...entry().lastKnown, physicalBytes: -1 } },
  ]) {
    await assert.rejects(registry.register({ expectedRevision: 0, entry: candidate }), /project-registry-invalid/)
  }
})

test('corrupt or oversized persisted data fails closed', async () => {
  const { root, registry } = await fixture()
  await writeFile(path.join(root, 'projects.json'), '{')
  await assert.rejects(registry.read(), /project-registry-invalid/)
  await writeFile(path.join(root, 'projects.json'), Buffer.alloc(1024 * 1024 + 1, 0x20))
  await assert.rejects(registry.read(), /project-registry-invalid/)
})
