import test from 'node:test'
import assert from 'node:assert/strict'
import { parseTrustedArgs } from './startCheckpointSidecar.mjs'

const root = 'C:\\test-project'
const registryRoot = 'C:\\test-project\\.runtime\\registry'

test('accepts only trusted project root and optional initialize flag', () => {
  assert.deepEqual(parseTrustedArgs(['--project-root', root]), {
    projectRoot: root, registryRoot: null, initialize: false,
  })
  assert.deepEqual(parseTrustedArgs(['--project-root', root, '--initialize']), {
    projectRoot: root, registryRoot: null, initialize: true,
  })
  assert.deepEqual(parseTrustedArgs(['--project-root', root, '--registry-root', registryRoot]), {
    projectRoot: root, registryRoot, initialize: false,
  })
  assert.deepEqual(parseTrustedArgs(['--project-root', root, '--registry-root', registryRoot, '--initialize']), {
    projectRoot: root, registryRoot, initialize: true,
  })
})

test('rejects missing, duplicate, relative, extra and browser-like args', () => {
  for (const args of [
    [], ['--project-root'], ['--project-root', '.'], ['--project-root', root, '--project-id', 'x'],
    ['--project-root', root, '--project-root', root], ['--initialize', '--project-root', root],
    ['--project-root', root, '--registry-root'],
    ['--project-root', root, '--registry-root', '.'],
    ['--project-root', root, '--initialize', '--registry-root', registryRoot],
  ]) assert.throws(() => parseTrustedArgs(args), /invalid-sidecar-arguments/)
})
