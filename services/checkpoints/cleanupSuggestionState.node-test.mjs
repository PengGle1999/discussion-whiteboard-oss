import { fixtureRoot } from './test-support/projectPaths.mjs'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import path from 'node:path'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { createCleanupSuggestionState } from './cleanupSuggestionState.mjs'

const ROOT = fixtureRoot('b4-registry-tests')
const projectId = '11111111-1111-4111-8111-111111111111'
const secondProjectId = '22222222-2222-4222-8222-222222222222'
async function fixture() {
  if (process.env.DISCUSSION_WHITEBOARD_B4_TEST_ROOT !== ROOT) throw new Error('explicit-isolated-fixture-root-required')
  await mkdir(ROOT, { recursive: true })
  return mkdtemp(path.join(ROOT, 'suggestions-'))
}

describe('cleanup suggestion state', () => {
  it('persists one canonical timestamp atomically across reopen', async () => {
    const root = await fixture()
    const first = createCleanupSuggestionState({ registryRoot: root })
    assert.equal(await first.read(projectId), null)
    await first.write(projectId, 123)
    const reopened = createCleanupSuggestionState({ registryRoot: root })
    assert.equal(await reopened.read(projectId), 123)
  })

  it('serializes writes across instances without dropping another project', async () => {
    const root = await fixture()
    const first = createCleanupSuggestionState({ registryRoot: root })
    const second = createCleanupSuggestionState({ registryRoot: root })
    await Promise.all([first.write(projectId, 123), second.write(secondProjectId, 456)])
    assert.equal(await first.read(projectId), 123)
    assert.equal(await first.read(secondProjectId), 456)
  })

  it('fails closed for corrupt or inexact state', async () => {
    const root = await fixture()
    await writeFile(path.join(root, 'cleanup-suggestions.json'), JSON.stringify({ format: 1,
      projects: [{ projectId, lastSuggestedAtMs: 1, path: 'E:\\private' }] }))
    await assert.rejects(() => createCleanupSuggestionState({ registryRoot: root }).read(projectId),
      /cleanup-suggestion-state-invalid/)
  })
})
