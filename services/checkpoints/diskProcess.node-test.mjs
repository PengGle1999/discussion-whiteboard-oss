import test from 'node:test'
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createDiskCheckpointStore } from './diskCheckpointStore.mjs'
import { createWindowsProbe } from './windowsMetadataProbe.mjs'
import { fixtureDirectory, envelope, source, PROJECT } from './test-support/diskFixture.mjs'

const probeFactory = () => createWindowsProbe({
  powershellExe: process.env.DISCUSSION_WHITEBOARD_POWERSHELL_EXE,
})

async function checkpointFiles(root, directory = '.runtime/checkpoints') {
  const files = []
  for (const entry of await readdir(path.join(root, directory), { withFileTypes: true })) {
    const relative = path.posix.join(directory.replaceAll('\\', '/'), entry.name)
    if (entry.isDirectory()) files.push(...await checkpointFiles(root, relative))
    else if (entry.isFile()) files.push([relative, (await readFile(path.join(root, relative))).toString('base64')])
  }
  return files.sort(([left], [right]) => left.localeCompare(right))
}

function childAt(root, id, phase) {
  const child = fork(
    fileURLToPath(new URL('./test-support/diskFaultWorker.mjs', import.meta.url)),
    [root, id, phase],
    {
      execPath: process.execPath,
      execArgv: [],
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      env: process.env,
    },
  )
  const exited = new Promise(resolve => {
    child.once('close', (code, signal) => resolve({ code, signal }))
  })
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error('child-phase-timeout'))
    }, 45_000)
    const message = value => {
      if (value?.phase === phase) {
        cleanup()
        resolve()
      } else if (value?.error) {
        cleanup()
        reject(new Error('child-phase-failed'))
      }
    }
    const error = () => {
      cleanup()
      reject(new Error('child-start-failed'))
    }
    const earlyExit = () => {
      cleanup()
      reject(new Error('child-exited-before-phase'))
    }
    const cleanup = () => {
      clearTimeout(timer)
      child.off('message', message)
      child.off('error', error)
      child.off('exit', earlyExit)
    }
    child.on('message', message)
    child.once('error', error)
    child.once('exit', earlyExit)
  })
  return {
    child,
    ready,
    exited,
    async stop() {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
      await exited
    },
  }
}

test('real process termination: disk commit boundary and ordinary competing writer remain consistent', async () => {
  for (const point of ['blob-published', 'marker-written', 'node-published', 'index-published']) {
    const root = await fixtureDirectory()
    const original = await envelope()
    const initial = await createDiskCheckpointStore(
      { projectRoot: root, projectId: PROJECT, initialize: true },
      { probeFactory },
    )
    try {
      await initial.create(JSON.stringify(original), source())
    } finally {
      initial.close()
    }

    let contender = await createDiskCheckpointStore(
      { projectRoot: root, projectId: PROJECT },
      { probeFactory },
    )
    const id = randomUUID()
    const operation = childAt(root, id, point)
    try {
      await operation.ready
      const whileHeld = await checkpointFiles(root)
      await assert.rejects(contender.list(), /checkpoint-read-stale/)
      assert.deepEqual(await checkpointFiles(root), whileHeld)
      const blocked = await envelope({ id: randomUUID(), sequence: 3 })
      await assert.rejects(contender.create(JSON.stringify(blocked), source()), /checkpoint-writer-busy/)
      // Terminate only the ChildProcess handle created above, never a name/PID search.
      await operation.stop()
      const beforeStaleRead = await checkpointFiles(root)
      await assert.rejects(contender.list(), /checkpoint-read-stale/)
      assert.deepEqual(await checkpointFiles(root), beforeStaleRead)
      contender.close()
      contender = await createDiskCheckpointStore(
        { projectRoot: root, projectId: PROJECT },
        { probeFactory },
      )
      const list = await contender.list()
      const committed = ['node-published', 'index-published'].includes(point)
      assert.equal(list.rows.length, committed ? 2 : 1, point)
      assert.deepEqual(await contender.read(original.checkpointId), original)
      if (committed) {
        assert.equal((await contender.read(id)).checkpointId, id)
        assert.deepEqual(
          (await contender.readAttachment(id, 'attachment-1')).bytes,
          Buffer.from('child raw binary'),
        )
      } else {
        await assert.rejects(contender.read(id), /checkpoint-node-invalid/)
      }
    } finally {
      await operation.stop()
      contender?.close()
    }
  }
})
