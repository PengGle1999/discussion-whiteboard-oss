import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { lstat, open, realpath, rename, rm } from 'node:fs/promises'
import { localRoot } from './guardedFiles.mjs'
import { withRegistryLease } from './registryCoordinator.mjs'
import { stableFile } from './diskPrimitives.mjs'

const FILE = 'projects.json'
const MAX_BYTES = 1024 * 1024
const MAX_PROJECTS = 512
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function fail(code = 'project-registry-invalid') { throw new Error(code) }
function exact(value, keys) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail()
  const own = Object.keys(value)
  if (own.length !== keys.length || own.some(key => !keys.includes(key))) fail()
  return value
}
function count(value) {
  if (!Number.isSafeInteger(value) || value < 0) fail()
  return value
}
function instant(value) {
  if (typeof value !== 'string') fail()
  const milliseconds = Date.parse(value)
  if (!Number.isFinite(milliseconds) || new Date(milliseconds).toISOString() !== value) fail()
  return value
}
function label(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 80
    || value !== value.trim() || value !== value.normalize('NFC')
    || /[\u0000-\u001f\u007f]/.test(value)) fail()
  return value
}
function locator(value) {
  if (typeof value !== 'string' || path.win32.normalize(value) !== value) fail()
  try { return localRoot(value) } catch { fail() }
}
function lastKnown(value) {
  if (value === null) return null
  const input = exact(value, ['physicalBytes', 'checkpointCount', 'milestoneCount', 'measuredAt'])
  return Object.freeze({
    physicalBytes: count(input.physicalBytes),
    checkpointCount: count(input.checkpointCount),
    milestoneCount: count(input.milestoneCount),
    measuredAt: instant(input.measuredAt),
  })
}
function project(value) {
  const input = exact(value, ['projectId', 'rootLocator', 'displayLabel', 'observedAt', 'lastKnown'])
  if (typeof input.projectId !== 'string' || !UUID.test(input.projectId)) fail()
  return Object.freeze({
    projectId: input.projectId,
    rootLocator: locator(input.rootLocator),
    displayLabel: label(input.displayLabel),
    observedAt: instant(input.observedAt),
    lastKnown: lastKnown(input.lastKnown),
  })
}
function registry(value) {
  const input = exact(value, ['format', 'revision', 'projects'])
  if (input.format !== 1 || !Array.isArray(input.projects) || input.projects.length > MAX_PROJECTS) fail()
  const projects = input.projects.map(project)
  const ids = new Set(projects.map(item => item.projectId.toLowerCase()))
  const roots = new Set(projects.map(item => item.rootLocator.toLowerCase()))
  if (ids.size !== projects.length || roots.size !== projects.length) fail()
  return Object.freeze({ format: 1, revision: count(input.revision), projects: Object.freeze(projects) })
}
function encode(value) {
  const bytes = Buffer.from(JSON.stringify(value))
  if (bytes.length > MAX_BYTES) fail()
  return bytes
}

export function createProjectRegistry({ registryRoot } = {}) {
  const root = locator(registryRoot)
  const file = path.join(root, FILE)
  let active = false
  let rootPin = null

  async function checkedRoot() {
    let stat
    let resolved
    try {
      stat = await lstat(root, { bigint: true })
      resolved = await realpath(root)
    } catch { fail() }
    if (!stat.isDirectory() || stat.isSymbolicLink()
      || path.win32.normalize(resolved).toLowerCase() !== root.toLowerCase()) fail()
    if (rootPin && (rootPin.dev !== stat.dev || rootPin.ino !== stat.ino || rootPin.mode !== stat.mode)) fail()
    rootPin ??= stat
  }
  async function read() {
    await checkedRoot()
    let stat
    try { stat = await lstat(file, { bigint: true }) }
    catch (error) {
      if (error?.code === 'ENOENT') {
        await checkedRoot()
        return Object.freeze({ format: 1, revision: 0, projects: Object.freeze([]) })
      }
      fail()
    }
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1n || stat.size < 1n || stat.size > BigInt(MAX_BYTES)) fail()
    let bytes
    try {
      const handle = await open(file, 'r')
      try {
        const held = await handle.stat({ bigint: true })
        if (!stableFile(held, stat) || held.nlink !== 1n) fail()
        bytes = await handle.readFile()
        const afterHeld = await handle.stat({ bigint: true })
        const afterPath = await lstat(file, { bigint: true })
        if (!stableFile(afterHeld, held) || !stableFile(afterPath, held)) fail()
      } finally { await handle.close() }
    } catch (error) { if (error?.message === 'project-registry-invalid') throw error; fail() }
    if (bytes.length !== Number(stat.size)) fail()
    let value
    try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) } catch { fail() }
    const result = registry(value)
    await checkedRoot()
    return result
  }
  async function register({ expectedRevision, entry } = {}) {
    if (active) fail('project-registry-conflict')
    active = true
    let temporary = null
    let temporaryStat = null
    try {
      count(expectedRevision)
      const nextEntry = project(entry)
      return await withRegistryLease(root, async () => {
      const expectedDestination = await lstat(file, { bigint: true })
        .catch(error => error?.code === 'ENOENT' ? null : Promise.reject(error))
      const current = await read()
      if (current.revision !== expectedRevision) fail('project-registry-conflict')
      const sameId = current.projects.find(item => item.projectId.toLowerCase() === nextEntry.projectId.toLowerCase())
      const sameRoot = current.projects.find(item => item.rootLocator.toLowerCase() === nextEntry.rootLocator.toLowerCase())
      if ((sameId && sameId.rootLocator.toLowerCase() !== nextEntry.rootLocator.toLowerCase())
        || (sameRoot && sameRoot.projectId.toLowerCase() !== nextEntry.projectId.toLowerCase())) {
        fail('project-registry-collision')
      }
      const projects = current.projects.filter(item => item.projectId.toLowerCase() !== nextEntry.projectId.toLowerCase())
      projects.push(nextEntry)
      projects.sort((a, b) => a.projectId.localeCompare(b.projectId))
      const next = registry({ format: 1, revision: current.revision + 1, projects })
      const bytes = encode(next)
      temporary = path.join(root, `.projects-${randomUUID()}.tmp`)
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
      const published = await read()
      if (JSON.stringify(published) !== JSON.stringify(next)) fail()
      return next
      }, 'project-registry-conflict')
    } catch (error) {
      if (error instanceof Error && /^project-registry-/.test(error.message)) throw error
      fail()
    } finally {
      if (temporary) await rm(temporary, { force: true }).catch(() => {})
      active = false
    }
  }
  async function withRevision(expectedRevision, work) {
    if (active) fail('project-registry-conflict')
    count(expectedRevision)
    if (typeof work !== 'function') fail()
    active = true
    try { return await withRegistryLease(root, async () => {
      const current = await read()
      if (current.revision !== expectedRevision) fail('project-registry-conflict')
      return await work(current)
    }, 'project-registry-conflict') } finally { active = false }
  }
  return Object.freeze({ read, register, withRevision })
}
