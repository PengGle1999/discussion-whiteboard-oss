import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { initializeProjectIdentity, readProjectIdentity } from './projectIdentity.mjs'
import { createDiskCheckpointStore } from './diskCheckpointStore.mjs'
import { createWindowsProbe } from './windowsMetadataProbe.mjs'
import { createCheckpointSessions } from './checkpointSessions.mjs'
import { createCheckpointDrafts } from './checkpointDrafts.mjs'
import { createCheckpointSidecar } from './checkpointSidecar.mjs'
import { createProjectRegistry } from './projectRegistry.mjs'
import { createRegisteredProjectOverview } from './registeredProjectOverview.mjs'
import { createCleanupSuggestions } from './cleanupSuggestions.mjs'
import { createCleanupSuggestionState } from './cleanupSuggestionState.mjs'

function invalidArgs() { throw new Error('invalid-sidecar-arguments') }

export function parseTrustedArgs(args) {
  if (!Array.isArray(args) || ![2, 3, 4, 5].includes(args.length)
    || args[0] !== '--project-root' || typeof args[1] !== 'string'
    || !path.win32.isAbsolute(args[1]) || path.win32.normalize(args[1]) !== args[1]) invalidArgs()
  let registryRoot = null
  let initialize = false
  if (args.length === 3) {
    if (args[2] !== '--initialize') invalidArgs()
    initialize = true
  } else if (args.length >= 4) {
    if (args[2] !== '--registry-root' || typeof args[3] !== 'string'
      || !path.win32.isAbsolute(args[3]) || path.win32.normalize(args[3]) !== args[3]) invalidArgs()
    registryRoot = args[3]
    if (args.length === 5) {
      if (args[4] !== '--initialize') invalidArgs()
      initialize = true
    }
  }
  return { projectRoot: args[1], registryRoot, initialize }
}

export async function startCheckpointSidecar(args = process.argv.slice(2)) {
  const { projectRoot, registryRoot, initialize } = parseTrustedArgs(args)
  const identity = initialize
    ? await initializeProjectIdentity(projectRoot)
    : await readProjectIdentity(projectRoot)
  const powershellExe = process.env.DISCUSSION_WHITEBOARD_POWERSHELL_EXE
  if (!powershellExe) throw new Error('checkpoint-probe-unavailable')
  const store = await createDiskCheckpointStore({
    projectRoot,
    projectId: identity.projectId,
    initialize,
  }, {
    probeFactory: () => createWindowsProbe({ powershellExe }),
  })
  const sessions = createCheckpointSessions({
    onPairingCode: ({ pairingCode, expiresAt }) => {
      process.stdout.write(`${JSON.stringify({ event: 'pairing-code', pairingCode, expiresAt })}\n`)
    },
  })
  const drafts = createCheckpointDrafts({ projectId: identity.projectId })
  const registry = registryRoot ? createProjectRegistry({ registryRoot }) : null
  const openRegisteredStore = async ({ rootLocator, projectId, readOnly = false }) => {
    if (!readOnly && rootLocator.toLowerCase() === projectRoot.toLowerCase()) {
      return { list: () => store.list(), cleanupProjection: () => store.cleanupProjection(),
        purgeAutomatic: clock => store.purgeAutomatic(clock),
        purgeMilestones: input => store.purgeMilestones(input), close() {} }
    }
    return createDiskCheckpointStore({ projectRoot: rootLocator, projectId, readOnly }, {
      probeFactory: () => createWindowsProbe({ powershellExe }),
    })
  }
  const projects = registry ? createRegisteredProjectOverview({
    registry,
    currentProject: { projectId: identity.projectId, rootLocator: projectRoot, store },
    readIdentity: readProjectIdentity,
    openStore: openRegisteredStore,
  }) : undefined
  const cleanups = registry ? createCleanupSuggestions({ registry, readIdentity: readProjectIdentity,
    openStore: openRegisteredStore,
    suggestionState: createCleanupSuggestionState({ registryRoot }) }) : undefined
  const sidecar = createCheckpointSidecar({ projectId: identity.projectId, store, sessions, drafts,
    projects, cleanups })
  const address = await sidecar.listen()
  process.stdout.write(`${JSON.stringify({ event: 'sidecar-ready', host: address.host, port: address.port })}\n`)
  const shutdown = async () => {
    try { await sidecar.close() }
    finally { process.exitCode = 0 }
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
  return sidecar
}

const invokedAsScript = process.argv[1]
  && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (invokedAsScript) {
  startCheckpointSidecar().catch(error => {
    const allowed = new Set([
      'invalid-sidecar-arguments', 'project-root-invalid', 'project-identity-missing',
      'project-identity-invalid', 'project-identity-exists', 'checkpoint-probe-unavailable',
      'checkpoint-store-missing', 'checkpoint-initialization-incomplete',
      'checkpoint-coordinator-invalid', 'checkpoint-project-mismatch', 'invalid-sidecar-host',
      'project-registry-invalid',
    ])
    const code = allowed.has(error?.message) ? error.message : 'sidecar-start-failed'
    process.stderr.write(`${JSON.stringify({ error: { code } })}\n`)
    process.exitCode = 1
  })
}
