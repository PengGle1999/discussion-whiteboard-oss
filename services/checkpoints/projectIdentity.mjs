import path from 'node:path'
import { randomUUID as nodeRandomUUID } from 'node:crypto'
import { lstat, mkdir, open, readFile, realpath } from 'node:fs/promises'

const IDENTITY_NAME = 'discussion-whiteboard-project.json'
const MAX_IDENTITY_BYTES = 1_024
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function fail(code) { throw new Error(code) }

async function trustedPaths(projectRoot, createRuntime) {
  const root = path.resolve(projectRoot)
  let rootStat
  let realRoot
  try {
    rootStat = await lstat(root)
    realRoot = await realpath(root)
  } catch { fail('project-root-invalid') }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()
    || path.normalize(realRoot).toLowerCase() !== path.normalize(root).toLowerCase()) {
    fail('project-root-invalid')
  }
  const runtime = path.join(root, '.runtime')
  if (createRuntime) await mkdir(runtime)
  let runtimeStat
  try { runtimeStat = await lstat(runtime) } catch { fail('project-identity-missing') }
  if (!runtimeStat.isDirectory() || runtimeStat.isSymbolicLink()) fail('project-root-invalid')
  const identity = path.join(runtime, IDENTITY_NAME)
  if (path.dirname(identity) !== runtime) fail('project-root-invalid')
  return { identity }
}

function parseIdentity(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0 || bytes.byteLength > MAX_IDENTITY_BYTES) {
    fail('project-identity-invalid')
  }
  let value
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch { fail('project-identity-invalid') }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail('project-identity-invalid')
  const keys = Object.keys(value)
  if (keys.length !== 2 || !keys.includes('format') || !keys.includes('projectId')
    || value.format !== 1 || typeof value.projectId !== 'string' || !UUID.test(value.projectId)) {
    fail('project-identity-invalid')
  }
  return Object.freeze({ format: 1, projectId: value.projectId })
}

export async function initializeProjectIdentity(projectRoot, { randomUUID = nodeRandomUUID } = {}) {
  const runtime = path.join(path.resolve(projectRoot), '.runtime')
  try {
    const stat = await lstat(runtime)
    if (!stat.isDirectory() || stat.isSymbolicLink()) fail('project-root-invalid')
  } catch (error) {
    if (error?.message === 'project-root-invalid') throw error
    const root = path.resolve(projectRoot)
    let rootStat
    try { rootStat = await lstat(root) } catch { fail('project-root-invalid') }
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) fail('project-root-invalid')
    await mkdir(runtime)
  }
  const { identity } = await trustedPaths(projectRoot, false)
  const value = { format: 1, projectId: randomUUID() }
  if (!UUID.test(value.projectId)) fail('project-identity-invalid')
  let handle
  try {
    handle = await open(identity, 'wx')
    await handle.writeFile(JSON.stringify(value), { encoding: 'utf8' })
    await handle.sync()
  } catch (error) {
    if (error?.code === 'EEXIST') fail('project-identity-exists')
    throw error
  } finally {
    await handle?.close()
  }
  return Object.freeze(value)
}

export async function readProjectIdentity(projectRoot) {
  let identity
  try { ({ identity } = await trustedPaths(projectRoot, false)) }
  catch (error) {
    if (error?.message === 'project-identity-missing') throw error
    throw error
  }
  let bytes
  try { bytes = await readFile(identity) }
  catch (error) {
    if (error?.code === 'ENOENT') fail('project-identity-missing')
    throw error
  }
  return parseIdentity(bytes)
}
