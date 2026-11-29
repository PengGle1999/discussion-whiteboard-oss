import { fixtureRoot } from './test-support/projectPaths.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import {
  initializeProjectIdentity,
  readProjectIdentity,
} from './projectIdentity.mjs'

const ROOT = fixtureRoot('b3-a-identity-tests')
const PROJECT = '11111111-1111-4111-8111-111111111111'

async function fixture() {
  await mkdir(ROOT, { recursive: true })
  return mkdtemp(path.join(ROOT, 'run-'))
}

test('initializes once with exact UTF-8 identity and reads it back', async () => {
  const projectRoot = await fixture()
  const result = await initializeProjectIdentity(projectRoot, { randomUUID: () => PROJECT })
  assert.deepEqual(result, { format: 1, projectId: PROJECT })
  assert.deepEqual(await readProjectIdentity(projectRoot), result)
  const bytes = await readFile(path.join(projectRoot, '.runtime', 'discussion-whiteboard-project.json'))
  assert.deepEqual(JSON.parse(bytes.toString('utf8')), result)
  assert.equal(bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), false)
  await assert.rejects(initializeProjectIdentity(projectRoot, { randomUUID: () => PROJECT }), /project-identity-exists/)
})

test('normal read fails closed for a missing identity', async () => {
  await assert.rejects(readProjectIdentity(await fixture()), /project-identity-missing/)
})

test('rejects invalid, extra, oversized and non-UTF8 identity data', async () => {
  for (const content of [
    JSON.stringify({ format: 1, projectId: 'not-a-uuid' }),
    JSON.stringify({ format: 1, projectId: PROJECT, path: 'E:/secret' }),
    JSON.stringify({ format: 2, projectId: PROJECT }),
    'x'.repeat(1_025),
    Buffer.from([0xff]),
  ]) {
    const projectRoot = await fixture()
    await mkdir(path.join(projectRoot, '.runtime'))
    await writeFile(path.join(projectRoot, '.runtime', 'discussion-whiteboard-project.json'), content)
    await assert.rejects(readProjectIdentity(projectRoot), /project-identity-invalid/)
  }
})

test('rejects a project root that is not an existing real directory', async () => {
  const missing = path.join(await fixture(), 'missing')
  await assert.rejects(initializeProjectIdentity(missing, { randomUUID: () => PROJECT }), /project-root-invalid/)
})
