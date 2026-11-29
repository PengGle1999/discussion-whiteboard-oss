import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { projectRoot, fixtureRoot } from './projectPaths.mjs'

test('fixture roots follow this checkout rather than the shell working directory', () => {
  const expected = fileURLToPath(new URL('../../../', import.meta.url))
  assert.equal(projectRoot, path.resolve(expected))
  assert.equal(fixtureRoot('b2-disk-chain-tests'), path.join(projectRoot, 'tmp', 'b2-disk-chain-tests'))
  assert.equal(fixtureRoot('b2-sqlite-gate-tests'), path.join(projectRoot, 'tmp', 'b2-sqlite-gate-tests'))
})

test('fixture roots reject arbitrary paths and unrelated runtime directories', () => {
  for (const name of ['../shared-whiteboards', '.runtime', '/tmp/other', 'C:\\data', 'unlisted']) {
    assert.throws(() => fixtureRoot(name), /unknown-isolated-fixture/)
  }
})
