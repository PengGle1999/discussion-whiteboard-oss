import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import { mkdir, mkdtemp, copyFile } from 'node:fs/promises'
import { join } from 'node:path'

const script = fileURLToPath(new URL('./whiteboard-launcher.mjs', import.meta.url))
function run(...args) {
  const child = spawn(process.execPath, [script, '--no-browser', ...args], { stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', value => { output += value })
  child.stderr.on('data', value => { output += value })
  return { child, output: () => output, done: once(child, 'exit').then(([code]) => ({ code, output })) }
}
async function ready(task) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (task.output().includes('STARTED')) return
    if (task.child.exitCode !== null) throw new Error(task.output())
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error(`startup timeout: ${task.output()}`)
}
async function port() {
  const server = createServer()
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const value = server.address().port
  await new Promise(resolve => server.close(resolve))
  return String(value)
}

test('starts built app, reuses service and stops its own process', async () => {
  const value = await port()
  const status = await run('--status', '--port', value).done
  assert.equal(status.code, 0, status.output)
  assert.match(status.output, /STOPPED/)
  const started = run('--port', value)
  try {
    await ready(started)
    const response = await fetch(`http://127.0.0.1:${value}/`)
    assert.equal(response.status, 200)
    assert.match(await response.text(), /assets\//)
    const reused = await run('--port', value).done
    assert.equal(reused.code, 0, reused.output)
    assert.match(reused.output, /RUNNING/)
    assert.doesNotMatch(reused.output, /STARTED/)
    assert.equal(started.child.exitCode, null)
  } finally { started.child.kill(); await started.done }
  assert.match((await run('--status', '--port', value).done).output, /STOPPED/)
})

test('foreign service is not reused or stopped', async () => {
  const server = createServer((_req, res) => res.end('other app'))
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  try {
    const result = await run('--port', String(server.address().port)).done
    assert.notEqual(result.code, 0)
    assert.match(result.output, /PORT_CONFLICT/)
    assert.equal(server.listening, true)
  } finally { await new Promise(resolve => server.close(resolve)) }
})

test('invalid options fail without starting a service', async () => {
  for (const value of ['0', 'abc', '65536']) {
    const result = await run('--port', value).done
    assert.notEqual(result.code, 0)
    assert.match(result.output, /INVALID_OPTIONS/)
  }
})

test('missing build produces an actionable error without installing or building', async () => {
  const root = fileURLToPath(new URL('../tmp/', import.meta.url))
  await mkdir(root, { recursive: true })
  const fixture = await mkdtemp(join(root, 'manual-launch-missing-build-'))
  await mkdir(join(fixture, 'scripts'))
  const target = join(fixture, 'scripts', 'whiteboard-launcher.mjs')
  await copyFile(script, target)
  const child = spawn(process.execPath, [target, '--no-browser'], { stdio: ['ignore', 'pipe', 'pipe'] })
  let error = ''; child.stderr.on('data', chunk => { error += chunk })
  const [code] = await once(child, 'exit')
  assert.notEqual(code, 0)
  assert.match(error, /BUILD_MISSING/)
  // Keep the tiny fixture for evidence; no automatic filesystem cleanup.
})
