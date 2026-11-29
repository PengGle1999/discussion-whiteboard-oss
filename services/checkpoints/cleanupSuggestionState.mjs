import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { lstat, open, readFile, realpath, rename, rm } from 'node:fs/promises'
import { localRoot } from './guardedFiles.mjs'
import { withRegistryLease } from './registryCoordinator.mjs'
import { stableFile } from './diskPrimitives.mjs'

const FILE = 'cleanup-suggestions.json'
const MAX_BYTES = 128 * 1024
const MAX_PROJECTS = 512
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
function fail() { throw new Error('cleanup-suggestion-state-invalid') }
function exact(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail()
  const own = Object.keys(value)
  if (own.length !== keys.length || own.some(key => !keys.includes(key))) fail()
  return value
}
function count(value) {
  if (!Number.isSafeInteger(value) || value < 0) fail()
  return value
}
function parse(value) {
  const input = exact(value, ['format', 'projects'])
  if (input.format !== 1 || !Array.isArray(input.projects) || input.projects.length > MAX_PROJECTS) fail()
  const projects = input.projects.map(raw => {
    const item = exact(raw, ['projectId', 'lastSuggestedAtMs'])
    if (typeof item.projectId !== 'string' || !UUID.test(item.projectId)) fail()
    return Object.freeze({ projectId: item.projectId, lastSuggestedAtMs: count(item.lastSuggestedAtMs) })
  })
  if (new Set(projects.map(item => item.projectId)).size !== projects.length) fail()
  return Object.freeze({ format: 1, projects: Object.freeze(projects) })
}

export function createCleanupSuggestionState({ registryRoot } = {}) {
  let root
  try { root = localRoot(registryRoot) } catch { fail() }
  const file = path.join(root, FILE)
  let active = false
  let rootPin = null
  async function checkedRoot() {
    try {
      const stat = await lstat(root, { bigint: true })
      const resolved = await realpath(root)
      if (!stat.isDirectory() || stat.isSymbolicLink()
        || path.win32.normalize(resolved).toLowerCase() !== root.toLowerCase()) fail()
      if (rootPin && (rootPin.dev !== stat.dev || rootPin.ino !== stat.ino || rootPin.mode !== stat.mode)) fail()
      rootPin ??= stat
    } catch (error) {
      if (error?.message === 'cleanup-suggestion-state-invalid') throw error
      fail()
    }
  }
  async function all() {
    await checkedRoot()
    let stat
    try { stat = await lstat(file, { bigint: true }) }
    catch (error) {
      if (error?.code === 'ENOENT') {
        await checkedRoot()
        return Object.freeze({ format: 1, projects: Object.freeze([]) })
      }
      fail()
    }
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1n
      || stat.size < 1n || stat.size > BigInt(MAX_BYTES)) fail()
    try {
      const handle = await open(file, 'r')
      let bytes
      try {
        const held = await handle.stat({ bigint: true })
        if (!stableFile(held, stat) || held.nlink !== 1n) fail()
        bytes = await handle.readFile()
        if (!stableFile(held, await handle.stat({ bigint: true }))
          || !stableFile(held, await lstat(file, { bigint: true }))) fail()
      } finally { await handle.close() }
      if (bytes.length !== Number(stat.size)) fail()
      const result = parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
      await checkedRoot()
      return result
    } catch (error) {
      if (error?.message === 'cleanup-suggestion-state-invalid') throw error
      fail()
    }
  }
  async function read(projectId) {
    if (typeof projectId !== 'string' || !UUID.test(projectId)) fail()
    return (await all()).projects.find(item => item.projectId === projectId)?.lastSuggestedAtMs ?? null
  }
  async function write(projectId, lastSuggestedAtMs) {
    if (active || typeof projectId !== 'string' || !UUID.test(projectId)) fail()
    count(lastSuggestedAtMs)
    active = true
    let temporary = null
    let temporaryStat = null
    try {
      return await withRegistryLease(root, async () => {
      const expectedDestination = await lstat(file, { bigint: true })
        .catch(error => error?.code === 'ENOENT' ? null : Promise.reject(error))
      const current = await all()
      const projects = current.projects.filter(item => item.projectId !== projectId)
      projects.push({ projectId, lastSuggestedAtMs })
      projects.sort((a, b) => a.projectId.localeCompare(b.projectId))
      const bytes = Buffer.from(JSON.stringify(parse({ format: 1, projects })))
      if (bytes.length > MAX_BYTES) fail()
      temporary = path.join(root, `.cleanup-suggestions-${randomUUID()}.tmp`)
      const handle = await open(temporary, 'wx')
      try { await handle.writeFile(bytes); await handle.sync(); temporaryStat = await handle.stat({ bigint: true }) }
      finally { await handle.close() }
      await checkedRoot()
      if (!stableFile(temporaryStat, await lstat(temporary, { bigint: true }))) fail()
      const destination = await lstat(file, { bigint: true })
        .catch(error => error?.code === 'ENOENT' ? null : Promise.reject(error))
      if ((expectedDestination === null) !== (destination === null)
        || (expectedDestination && !stableFile(expectedDestination, destination))) fail()
      await rename(temporary, file)
      temporary = null
      if (!stableFile(temporaryStat, await lstat(file, { bigint: true }))) fail()
      if (await read(projectId) !== lastSuggestedAtMs) fail()
      }, 'cleanup-suggestion-state-invalid')
    } finally {
      if (temporary) await rm(temporary, { force: true }).catch(() => {})
      active = false
    }
  }
  return Object.freeze({ read, write })
}
