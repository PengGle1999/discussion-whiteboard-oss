import { createDiskCheckpointStore } from '../diskCheckpointStore.mjs'
import { createWindowsProbe } from '../windowsMetadataProbe.mjs'
import { envelope, source, PROJECT } from './diskFixture.mjs'

const probeFactory = () => createWindowsProbe({
  powershellExe: process.env.DISCUSSION_WHITEBOARD_POWERSHELL_EXE,
})

const [root, checkpointId, point] = process.argv.slice(2)
let released
const release = new Promise(resolve => { released = resolve })
process.on('message', message => {
  if (message === 'release') released()
})

let store
try {
  store = await createDiskCheckpointStore(
    { projectRoot: root, projectId: PROJECT },
    { probeFactory, fault: async phase => {
      if (phase === point) {
        process.send?.({ phase })
        await release
      }
    } },
  )
  const payload = Buffer.from('child raw binary')
  await store.create(
    JSON.stringify(await envelope({ id: checkpointId, sequence: 2, payload })),
    source(payload),
  )
  process.send?.({ done: true })
} catch (error) {
  process.send?.({ error: error instanceof Error ? error.message : 'child-failed' })
  process.exitCode = 1
} finally {
  store?.close()
  process.disconnect?.()
}
