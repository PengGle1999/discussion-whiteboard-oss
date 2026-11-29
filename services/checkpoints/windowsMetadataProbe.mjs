import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { exact, fail, DiskError } from './diskPrimitives.mjs'

const EXE = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
const SCRIPT = fileURLToPath(new URL('./windowsMetadataProbe.ps1', import.meta.url))
function trustedPowerShellExecutable(value) {
  const parts = typeof value === 'string' ? value.slice(3).split('\\') : []
  if (typeof value !== 'string' || !/^[A-Za-z]:\\/.test(value) || value.includes('/')
    || value.slice(2).includes(':') || /[\x00-\x1f]/.test(value)
    || parts.some(part => !part || part.endsWith('.') || part.endsWith(' ') || /~[0-9]/.test(part)
      || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)/i.test(part))
    || !['powershell.exe', 'pwsh.exe'].includes(path.win32.basename(value).toLowerCase())) {
    fail('checkpoint-probe-unavailable')
  }
  return value
}
export function createWindowsProbe({ spawnProcess = spawn, timeoutMs = 5000, powershellExe = EXE } = {}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 5000) fail('checkpoint-probe-unavailable')
  if (process.platform !== 'win32') fail('checkpoint-filesystem-unsupported')
  const child = spawnProcess(trustedPowerShellExecutable(powershellExe), ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', SCRIPT], {
    shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
  })
  let done = false
  let broken = false
  let pending = null
  let buffer = ''
  let totalError = 0
  let resolveExit
  const exited = new Promise(resolve => { resolveExit = resolve })
  function stop() {
    broken = true
    if (pending) {
      pending.reject(new DiskError('checkpoint-probe-unavailable'))
      pending = null
    }
    if (!done) child.kill()
  }
  child.on('error', stop)
  child.stdin.on('error', stop)
  child.stdout.on('error', stop)
  child.stderr.on('error', stop)
  child.on('close', () => {
    done = true
    stop()
    resolveExit()
  })
  child.stderr.on('data', chunk => {
    totalError += chunk.length
    if (totalError > 8192) stop()
  })
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', chunk => {
    buffer += chunk
    if (buffer.length > 8192) { stop(); return }
    const end = buffer.indexOf('\n')
    if (end < 0) return
    const line = buffer.slice(0, end).trim()
    buffer = buffer.slice(end + 1)
    if (!pending || buffer.length !== 0) { stop(); return }
    const current = pending
    pending = null
    try {
      const result = JSON.parse(line)
      exact(result, ['ok', 'kind', 'format'])
      if (result.ok !== true || result.format !== 'NTFS'
        || !['file', 'directory', 'missing'].includes(result.kind)) fail()
      current.resolve(result.kind)
    } catch {
      current.reject(new DiskError('checkpoint-path-unsafe'))
      stop()
    }
  })
  return {
    async inspect(root, target) {
      if (broken || done || pending) fail('checkpoint-probe-unavailable')
      const message = JSON.stringify({ root, target }) + '\n'
      if (Buffer.byteLength(message) > 8192) fail('checkpoint-path-unsafe')
      let timer
      try {
        return await new Promise((resolve, reject) => {
          pending = { resolve, reject }
          timer = setTimeout(stop, timeoutMs)
          child.stdin.write(message)
        })
      } finally { clearTimeout(timer) }
    },
    async close() {
      if (done) return
      if (pending) stop()
      else child.stdin.end()
      const timer = setTimeout(stop, 1000)
      try { await exited }
      finally { clearTimeout(timer) }
    },
  }
}
