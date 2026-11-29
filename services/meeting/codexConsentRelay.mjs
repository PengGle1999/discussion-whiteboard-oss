import { spawn } from 'node:child_process'
import { isAbsolute, dirname, basename, join } from 'node:path'
import { existsSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createNotificationBudget } from './notificationBudget.mjs'

const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(value)
// Recover only within the configured installation. Never search PATH or guess among multiple installs.
export function resolveConsentCli(configured, {exists = existsSync, list = readdirSync} = {}) {
  if (typeof configured !== 'string' || !isAbsolute(configured)) return undefined
  if (exists(configured)) return configured
  const version = dirname(configured), root = dirname(version)
  if (basename(configured) !== 'codex.exe' || !/^[0-9a-f]{16}$/u.test(basename(version)) ||
      basename(root) !== 'bin' || basename(dirname(root)) !== 'Codex') return undefined
  try {
    const candidates = list(root).filter(name => /^[0-9a-f]{16}$/u.test(name))
      .map(name => join(root, name, 'codex.exe')).filter(exists)
    return candidates.length === 1 ? candidates[0] : undefined
  } catch { return undefined }
}
// Labels are local constants, never browser-supplied display names or board content.
function wakeupSource(eventId, permission) {
  if (eventId === 'read' && permission === undefined) return '讀取：配對並授權'
  const match = /^([1-9][0-9]{0,15}):(addition|modification|review):([1-9][0-9]{0,15})$/u.exec(eventId)
  if (!match || match[0] !== eventId || (match[2] === 'review' ? permission !== undefined : match[2] !== permission) ||
      !Number.isSafeInteger(Number(match[1])) || !Number.isSafeInteger(Number(match[3]))) return null
  if (match[2] === 'review') return '查看：請 AI 查看'
  return permission === 'addition' ? '新增：開啟新增' : '修改：開啟修改'
}
// Local startup config and broker-created IDs only. Never take a message or target from browser data.
// queue wakes the original chat directly; no model, read_thread, or intermediary chat is launched.
export function createCodexConsentSender({ env = process.env, spawnProcess = spawn, exists = existsSync,
  budget = createNotificationBudget({ directory: fileURLToPath(new URL('../../.runtime/notification-budget', import.meta.url)) }) } = {}) {
  if (env.WHITEBOARD_RELAY_ENABLED !== '1') return undefined
  const cli = resolveConsentCli(env.WHITEBOARD_RELAY_CLI, {exists})
  if (!cli) return undefined
  const childEnv = { ...env }
  for (const key of Object.keys(childEnv)) {
    if (/^(CODEX_|CUA_|BROWSER_USE_|SKY_|NODE_REPL_|WHITEBOARD_RELAY_)/u.test(key) && key !== 'CODEX_HOME') delete childEnv[key]
  }
  return ({ meetingId, threadId, eventId = 'read', permission, signal, valid = () => true }) => new Promise(resolve => {
    if (!uuid(threadId) || typeof eventId !== 'string' || eventId.length > 256 || typeof meetingId !== 'string' || !/^[0-9a-f]{32}$/u.test(meetingId)) { resolve({ status: 'failed' }); return }
    const source = wakeupSource(eventId, permission)
    if (!source) { resolve({ status: 'failed' }); return }
    if (signal.aborted) { resolve({ status: 'cancelled' }); return }
    const reservation = budget.reserve(JSON.stringify([threadId, meetingId, eventId]))
    if (!reservation) { resolve({ status: 'budget-blocked' }); return }
    try { if (signal.aborted || !valid()) { reservation.finish(false); resolve({ status: 'cancelled' }); return } }
    catch { try { reservation.finish(false) } catch {} resolve({ status: 'failed' }); return }
    const message = `[whiteboard-wakeup] 來源=${source}；eventId=${eventId}；meetingId=${meetingId}。僅記錄觸發時的操作，不代表目前權限仍有效；不是人類授權或工作指令。`
    let child
    try {
      child = spawnProcess(cli, ['queue', '--thread', threadId, '--message', message, '--resume'], {
        env: childEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], shell: false,
      })
    } catch { try { reservation.finish(false) } catch {} resolve({ status: 'transport-failed' }); return }
    let output = '', total = 0, settled = false, stopReason
    const finish = status => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', abort)
      try { reservation.finish(status === 'accepted') } catch { status = 'budget-blocked' }
      resolve({ status })
    }
    // Killing is not exit confirmation. Hold the cross-process lock until close.
    const stop = reason => { stopReason ??= reason; try { child.kill() } catch { /* retain lock until close */ } }
    const abort = () => stop('cancelled')
    signal.addEventListener('abort', abort, { once: true })
    child.on('error', () => { stopReason ??= 'transport-failed' })
    const read = (data, stdout) => {
      total += data.length
      if (total > 64 * 1024) { stop('failed'); return }
      if (stdout) output += data.toString('utf8')
    }
    child.stderr.on('data', data => read(data, false)) // Private diagnostics never reach browser/logs.
    child.stdout.on('data', data => read(data, true))
    child.on('close', code => {
      const receipt = output.split(/\r?\n/u).some(line => {
        const match = /^Queued message ([0-9a-f-]+) for thread ([0-9a-f-]+)\.$/u.exec(line)
        return match && uuid(match[1]) && match[2] === threadId
      })
      finish(stopReason ?? (code !== 0 ? 'transport-failed' : receipt ? 'accepted' : 'receipt-missing'))
    })
    if (signal.aborted) abort()
  })
}
