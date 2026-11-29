import path from 'node:path'
import { lstat, realpath, mkdir, open, rename, opendir, statfs, unlink, rmdir } from 'node:fs/promises'
import { createWindowsProbe } from './windowsMetadataProbe.mjs'
import { fail, count, MAX_SCAN, sameIdentity, stableFile } from './diskPrimitives.mjs'

const win = path.win32
const PREFIX = '.runtime/checkpoints'
const UUID_PART = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}'
const REMOVABLE_FILE = new RegExp(`^(?:${PREFIX}/blobs/[a-f0-9]{64}\\.bin|${PREFIX}/purge-journal(?:\\.next)?\\.json|${PREFIX}/staging/${UUID_PART}/index\\.json|${PREFIX}/(?:nodes|retired/${UUID_PART})/${UUID_PART}/(?:manifest\\.json|commit\\.json|protection/[0-9]{4}\\.json))$`)
const REMOVABLE_DIRECTORY = new RegExp(`^${PREFIX}/(?:nodes/${UUID_PART}(?:/protection)?|staging/${UUID_PART}|retired/${UUID_PART}(?:/${UUID_PART}(?:/protection)?)?)$`)
export function localRoot(value) {
  if (typeof value !== 'string' || value.length > 1024
    || !/^[A-Z]:\\/.test(value) || win.normalize(value) !== value) fail('checkpoint-path-unsafe')
  const parts = value.slice(3).split('\\')
  if (parts.length < 2 || parts.some(part => !part || part === '.' || part === '..'
    || /[<>:"/|?*\u0000-\u001f]/.test(part) || /[. ]$/.test(part) || /~[0-9]/.test(part)
    || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)/i.test(part))) fail('checkpoint-path-unsafe')
  return value
}
export async function withGuard(root, pins, work, { probeFactory = createWindowsProbe, fault = async () => {} } = {}) {
  localRoot(root)
  const probe = probeFactory()
  function absolute(relative) {
    if (relative !== '' && relative !== '.runtime' && relative !== PREFIX
      && !relative.startsWith(PREFIX + '/')) fail('checkpoint-path-unsafe')
    if (relative && relative.split('/').some(part => !/^[a-zA-Z0-9._-]{1,128}$/.test(part)
      || part === '.' || part === '..' || /[. ]$/.test(part)
      || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)/i.test(part))) fail('checkpoint-path-unsafe')
    const result = win.join(root, ...relative.split('/').filter(Boolean))
    if (result.length > 1024) fail('checkpoint-path-unsafe')
    return result
  }
  async function checked(relative, kind, missing = false) {
    const target = absolute(relative)
    const observed = await probe.inspect(root, target)
    const components = target.slice(3).split('\\')
    let cursor = target.slice(0, 3)
    let last = null
    for (let i = -1; i < components.length; i++) {
      if (i >= 0) cursor = win.join(cursor, components[i])
      try { last = await lstat(cursor, { bigint: true }) }
      catch (error) {
        if (error.code === 'ENOENT' && missing && observed === 'missing') return null
        throw error
      }
      const final = i === components.length - 1
      if (last.isSymbolicLink() || (!final && !last.isDirectory())
        || (final && (kind === 'directory' ? !last.isDirectory() : !last.isFile()))
        || (last.isFile() && last.nlink !== 1n)) fail('checkpoint-path-unsafe')
    if (last.isDirectory() || relative === PREFIX + '/coordinator.sqlite'
      || relative === PREFIX + '/purge-coordinator.sqlite') {
        const key = cursor.toLowerCase()
        if (pins.has(key) && !sameIdentity(pins.get(key), last)) fail('checkpoint-root-changed')
        if (!pins.has(key)) pins.set(key, last)
      }
    }
    if (last.isFile()) {
      // Use a real handle: a Windows lstat fallback can report a synthetic link count.
      const handle = await open(target, 'r')
      try {
        const held = await handle.stat({ bigint: true })
        if (!held.isFile() || held.nlink !== 1n || !stableFile(last, held)) fail('checkpoint-path-unsafe')
        last = held
      } finally { await handle.close() }
    }
    if (observed !== kind || (await realpath(target)).toLowerCase() !== target.toLowerCase()) {
      fail('checkpoint-path-unsafe')
    }
    return last
  }
  async function ensure(relative) {
    if (await checked(relative, 'directory', true)) return
    const parent = relative.includes('/') ? relative.slice(0, relative.lastIndexOf('/')) : ''
    await checked(parent, 'directory')
    try { await mkdir(absolute(relative)) }
    catch (error) { if (error.code !== 'EEXIST') throw error }
    await checked(relative, 'directory')
  }
  async function read(relative, maximum) {
    const before = await checked(relative, 'file')
    if (before.size > BigInt(count(maximum))) fail('checkpoint-file-too-large')
    const file = await open(absolute(relative), 'r')
    try {
      if (!stableFile(before, await file.stat({ bigint: true })) || (await file.stat({ bigint: true })).nlink !== 1n) fail('checkpoint-root-changed')
      const size = Number(before.size)
      const result = Buffer.alloc(size)
      let offset = 0
      while (offset < size) {
        const { bytesRead } = await file.read(result, offset, Math.min(65536, size - offset), offset)
        if (!bytesRead) fail('checkpoint-file-changed')
        offset += bytesRead
      }
      const tail = Buffer.alloc(1)
      if ((await file.read(tail, 0, 1, size)).bytesRead !== 0
        || !stableFile(before, await file.stat({ bigint: true }))
        || !stableFile(before, await checked(relative, 'file'))) fail('checkpoint-file-changed')
      return result
    } finally { await file.close() }
  }
  async function write(relative, bytes) {
    if (!(bytes instanceof Uint8Array)) fail()
    if (await checked(relative, 'file', true)) fail('checkpoint-destination-exists')
    await checked(relative.slice(0, relative.lastIndexOf('/')), 'directory')
    const file = await open(absolute(relative), 'wx')
    try {
      let offset = 0
      while (offset < bytes.length) {
        const { bytesWritten } = await file.write(bytes, offset, Math.min(65536, bytes.length - offset), offset)
        if (!bytesWritten) fail('checkpoint-store-unavailable')
        offset += bytesWritten
        await fault('chunk-written')
      }
      await file.sync()
      const stat = await file.stat({ bigint: true })
      if (stat.nlink !== 1n || stat.size !== BigInt(bytes.length)
        || !sameIdentity(stat, await checked(relative, 'file'))) fail('checkpoint-file-changed')
    } finally { await file.close() }
  }
  async function move(source, destination, kind, replace = false) {
    const before = await checked(source, kind)
    const previous = await checked(destination, kind, true)
    if (previous && !replace) fail('checkpoint-destination-exists')
    await checked(destination.slice(0, destination.lastIndexOf('/')), 'directory')
    if (previous && !sameIdentity(previous, await checked(destination, kind))) fail('checkpoint-file-changed')
    await rename(absolute(source), absolute(destination))
    const after = await checked(destination, kind)
    if (!sameIdentity(before, after)) fail('checkpoint-file-changed')
  }
  async function removeFile(relative) {
    if (typeof relative !== 'string' || !REMOVABLE_FILE.test(relative)) fail('checkpoint-path-unsafe')
    const before = await checked(relative, 'file')
    await checked(relative.slice(0, relative.lastIndexOf('/')), 'directory')
    await unlink(absolute(relative))
    if (await checked(relative, 'file', true)) fail('checkpoint-file-changed')
    await checked(relative.slice(0, relative.lastIndexOf('/')), 'directory')
    if (typeof before.blocks !== 'bigint' || before.blocks < 0n) fail('checkpoint-measurement-unavailable')
    const allocatedLower = count(Number(before.blocks * 512n))
    return { logical: count(Number(before.size)), allocatedLower,
      allocatedUpper: count(allocatedLower + 511) }
  }
  async function removeEmptyDirectory(relative) {
    if (typeof relative !== 'string' || !REMOVABLE_DIRECTORY.test(relative)) fail('checkpoint-path-unsafe')
    await checked(relative, 'directory')
    await rmdir(absolute(relative))
    if (await checked(relative, 'directory', true)) fail('checkpoint-file-changed')
  }
  async function inventory() {
    const files = []
    let entries = 0
    async function visit(relative, depth) {
      if (depth > 6) fail('checkpoint-scan-limit')
      await checked(relative, 'directory')
      const directory = await opendir(absolute(relative))
      for await (const item of directory) {
        if (++entries > MAX_SCAN) fail('checkpoint-scan-limit')
        const child = relative + '/' + item.name
        // Validate spelling and all ancestors before opening or following the child.
        if (item.isDirectory()) { await checked(child, 'directory'); await visit(child, depth + 1) }
        else {
          const stat = await checked(child, 'file')
          if (typeof stat.blocks !== 'bigint' || stat.blocks < 0n) fail('checkpoint-measurement-unavailable')
          const allocated = count(Number(stat.blocks * 512n))
          files.push({ relative: child, logical: count(Number(stat.size)), allocated,
            upper: count(allocated + 511), identity: `${stat.dev}:${stat.ino}`,
            mtimeNs: String(stat.mtimeNs) })
        }
      }
    }
    await visit(PREFIX, 0)
    await checked(PREFIX, 'directory')
    const volume = await statfs(absolute(PREFIX), { bigint: true })
    const cluster = count(Number(volume.bsize))
    const free = count(Number(volume.bavail * volume.bsize))
    if (cluster < 512 || cluster > 2 * 1024 * 1024 || !Number.isInteger(Math.log2(cluster))) {
      fail('checkpoint-measurement-unavailable')
    }
    return { files, cluster, free, measuredAt: new Date().toISOString() }
  }
  try {
    await checked('', 'directory')
    return await work({ absolute, checked, ensure, read, write, move, removeFile,
      removeEmptyDirectory, inventory })
  } finally { await probe.close() }
}

