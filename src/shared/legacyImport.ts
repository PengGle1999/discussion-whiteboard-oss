import { IndexedDbGenerationRepository } from '../board/indexedDbGenerationRepository'
import { IndexedDbWorkspaceRepository } from '../board/indexedDbWorkspaceRepository'
import { IndexedDbAttachmentRepository } from '../attachments/indexedDbAttachmentRepository'
import { MemoryGenerationRepository, captureData, verifyData } from '../board/generationRepository'
import { migrateGeneration } from '../board/generationMigration'
import { GENERATION_DB_NAME, type LegacyGenerationInput, type GenerationRepository } from '../board/generationTypes'
import { BOARD_STORAGE_KEY } from '../board/boardPersistence'

export async function legacySources(): Promise<string[]> {
  const databases = await indexedDB.databases()
  const sources = [...new Set(databases.map(db => db.name).filter((name): name is string => !!name)
    .filter(name => name.endsWith(GENERATION_DB_NAME) || name === 'discussion-whiteboard-workspace')
    .map(name => name === 'discussion-whiteboard-workspace' ? '' : name.slice(0, -GENERATION_DB_NAME.length)))]
  if (localStorage.getItem(BOARD_STORAGE_KEY) !== null && !sources.includes('')) sources.push('')
  return sources
}
export async function captureLegacy(prefix: string | null): Promise<LegacyGenerationInput> {
  if (prefix !== null && !(await legacySources()).includes(prefix)) throw new Error('legacy-source-not-found')
  let repository: GenerationRepository
  if (prefix === null) {
    repository = new MemoryGenerationRepository()
    await migrateGeneration({ repository, legacyWorkspace: { readLatest: async () => null, readPreviousKnownGood: async () => null, commit: async () => {} },
      legacyAttachments: { get: async () => null, has: async () => false, put: async () => {}, putIfAbsent: async () => true, delete: async () => {} },
      legacyStorage: new Map(), now: () => new Date(), createId: () => crypto.randomUUID() })
  } else {
    const factory = new Proxy(indexedDB, { get(target, property) {
      if (property === 'open') return (name: string, version?: number) => target.open(prefix + name, version)
      if (property === 'deleteDatabase') return () => { throw new Error('legacy-delete-forbidden') }
      const value = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    } })
    const names = (await indexedDB.databases()).map(db => db.name)
    if (names.includes(prefix + GENERATION_DB_NAME)) repository = new IndexedDbGenerationRepository(factory)
    else {
      repository = new MemoryGenerationRepository()
      await migrateGeneration({ repository, legacyWorkspace: new IndexedDbWorkspaceRepository(factory), legacyAttachments: new IndexedDbAttachmentRepository(factory),
        legacyStorage: localStorage, now: () => new Date(), createId: () => crypto.randomUUID() })
    }
  }
  const pointer = await repository.getActivePointer()
  const workspace = await repository.readWorkspace(pointer.activeGenerationId, 'latest')
  const previousKnownGood = await repository.readWorkspace(pointer.activeGenerationId, 'previous-known-good')
  if (!workspace) throw new Error('legacy-snapshot-missing')
  const ids = new Set([workspace, previousKnownGood].flatMap(value => value?.body.scene.attachmentReferences.map(ref => ref.attachmentId) ?? []))
  const attachments = []
  for (const attachmentId of ids) {
    const blob = await repository.getAttachment(pointer.activeGenerationId, attachmentId)
    if (!blob) throw new Error('legacy-attachment-missing')
    attachments.push({ attachmentId, blob })
  }
  const after = await repository.getActivePointer()
  const latestAfter = await repository.readWorkspace(pointer.activeGenerationId, 'latest')
  if (JSON.stringify(after) !== JSON.stringify(pointer) || JSON.stringify(latestAfter) !== JSON.stringify(workspace)) throw new Error('legacy-changed-during-import')
  const input = { generationId: crypto.randomUUID(), workspace, previousKnownGood, attachments }
  await verifyData(captureData(input, true, new Date().toISOString()))
  return input
}
