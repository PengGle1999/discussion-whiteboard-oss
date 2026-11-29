import { describe, expect, it, vi } from 'vitest'
import { migrateGeneration } from './generationMigration'
import { MemoryGenerationRepository } from './generationRepository'
import { MemoryWorkspaceRepository } from './workspaceRepository'
import { MemoryAttachmentRepository } from '../attachments/attachmentRepository'
import { encodeWorkspaceSnapshot } from './workspaceCodec'
import { BoardStore } from './boardStore'
import { BOARD_STORAGE_KEY, saveBoard } from './boardPersistence'

const id = '11111111-1111-4111-8111-111111111111'
const other = '22222222-2222-4222-8222-222222222222'
const now = () => new Date('2026-08-31T00:00:00.000Z')
async function snapshot(sequence = 1, attachment = false) {
  const board = new BoardStore().getBoard()
  if (attachment) board.attachments.push({ id: 'a', fileName: 'a.bin', extension: 'bin', size: 3,
    mimeType: 'application/octet-stream', sha256: 'd7439bee24773bcbfa2d0a97947ee36227b10d1022b1a55847e928965bb6bfde',
    importedAt: now().toISOString(), writtenAt: now().toISOString(), storageRef: 'indexeddb:attachments:a' })
  return encodeWorkspaceSnapshot({ boardState: board, elements: [], files: {}, appState: {
    viewBackgroundColor: '#ffffff', gridSize: null, gridStep: 5, gridModeEnabled: false,
    zenModeEnabled: false, viewModeEnabled: false, scrollX: 0, scrollY: 0, zoom: { value: 1 }, theme: 'light',
  },
    snapshotId: `s-${sequence}`, parentSnapshotId: null, sequence, reason: 'migration', now: now() })
}
function setup() {
  return { repository: new MemoryGenerationRepository(now), legacyWorkspace: new MemoryWorkspaceRepository(),
    legacyAttachments: new MemoryAttachmentRepository(), legacyStorage: new Map<string, string>(), now, createId: () => id }
}
describe('migrateGeneration', () => {
  it('rejects malformed active pointers without reading legacy data', async () => {
    const input = setup()
    vi.spyOn(input.repository, 'getActivePointer').mockResolvedValue({ format: 1, activeGenerationId: 'bad', previousGenerationId: null, revision: 1, returnTarget: null })
    const read = vi.spyOn(input.legacyWorkspace, 'readLatest')
    await expect(migrateGeneration(input)).rejects.toThrow('generation-migration-failed')
    expect(read).not.toHaveBeenCalled()
  })
  it('retains legacy-v2 board metadata and never rewrites localStorage', async () => {
    const input = setup(); const source = await snapshot(1, true)
    saveBoard(input.legacyStorage, source.body.boardState)
    const serialized = input.legacyStorage.get(BOARD_STORAGE_KEY)
    await input.legacyAttachments.put('a', new Blob(['raw'], { type: 'application/octet-stream' }))
    await migrateGeneration(input)
    expect((await input.repository.readWorkspace(id, 'latest'))?.body.boardState).toEqual(source.body.boardState)
    expect(input.legacyStorage.get(BOARD_STORAGE_KEY)).toBe(serialized)
    expect(await input.legacyWorkspace.readLatest()).toBeNull()
  })
  it('accepts LKG alone and ignores a corrupt optional LKG behind a healthy latest', async () => {
    const input = setup(); const good = await snapshot()
    vi.spyOn(input.legacyWorkspace, 'readPreviousKnownGood').mockResolvedValue(good)
    await migrateGeneration(input)
    expect((await input.repository.readWorkspace(id, 'latest'))?.body.sequence).toBe(1)
    const second = setup(); await second.legacyWorkspace.commit(await snapshot(2))
    vi.spyOn(second.legacyWorkspace, 'readPreviousKnownGood').mockResolvedValue({ ...good, integrity: { ...good.integrity, sha256: '0'.repeat(64) } })
    await migrateGeneration(second)
    expect(await second.repository.readWorkspace(id, 'previous-known-good')).toBeNull()
  })
  it('bootstraps empty storage only into the generation database', async () => {
    const input = setup()
    const commit = vi.spyOn(input.legacyWorkspace, 'commit')
    const pointer = await migrateGeneration(input)
    expect(pointer.activeGenerationId).toBe(id)
    expect(pointer.returnTarget).toBeNull()
    expect(commit).not.toHaveBeenCalled()
    expect(await input.legacyWorkspace.readLatest()).toBeNull()
  })
  it('skips all legacy reads when an active pointer already exists', async () => {
    const input = setup()
    await input.repository.initializeFromLegacy({ generationId: other, workspace: await snapshot(), attachments: [] })
    const read = vi.spyOn(input.legacyWorkspace, 'readLatest').mockRejectedValue(new Error('must-not-read'))
    expect((await migrateGeneration(input)).activeGenerationId).toBe(other)
    expect(read).not.toHaveBeenCalled()
  })
  it('copies healthy latest and healthy LKG without repairing legacy', async () => {
    const input = setup()
    await input.legacyWorkspace.commit(await snapshot(1, true))
    await input.legacyWorkspace.commit(await snapshot(2))
    await input.legacyAttachments.put('a', new Blob(['raw'], { type: 'application/octet-stream' }))
    const commit = vi.spyOn(input.legacyWorkspace, 'commit')
    await migrateGeneration(input)
    expect((await input.repository.readWorkspace(id, 'latest'))?.body.sequence).toBe(2)
    expect((await input.repository.readWorkspace(id, 'previous-known-good'))?.body.sequence).toBe(1)
    expect(await (await input.repository.getAttachment(id, 'a'))?.text()).toBe('raw')
    expect(commit).not.toHaveBeenCalled()
  })
  it('uses healthy LKG when latest is corrupt', async () => {
    const input = setup()
    await input.legacyWorkspace.commit(await snapshot(1))
    const good = await snapshot(2); const bad = { ...good, integrity: { ...good.integrity, sha256: '0'.repeat(64) } }
    await input.legacyWorkspace.commit(bad)
    await migrateGeneration(input)
    expect((await input.repository.readWorkspace(id, 'latest'))?.body.sequence).toBe(1)
    expect(await input.repository.readWorkspace(id, 'previous-known-good')).toBeNull()
  })
  it('does not fall back to empty when an existing snapshot is corrupt', async () => {
    const input = setup(); const good = await snapshot(); const bad = { ...good, integrity: { ...good.integrity, sha256: '0'.repeat(64) } }
    await input.legacyWorkspace.commit(bad)
    await expect(migrateGeneration(input)).rejects.toThrow('generation-migration-failed')
    await expect(input.repository.getActivePointer()).rejects.toThrow('generation-uninitialized')
  })
  it.each([null, new Blob(['bad'], { type: 'application/octet-stream' }), new Blob(['raw'], { type: 'text/plain' })])(
    'rejects missing or invalid referenced binaries', async blob => {
      const input = setup(); await input.legacyWorkspace.commit(await snapshot(1, true))
      if (blob) await input.legacyAttachments.put('a', blob)
      await expect(migrateGeneration(input)).rejects.toThrow('generation-migration-failed')
      await expect(input.repository.getActivePointer()).rejects.toThrow('generation-uninitialized')
    })
  it('sanitizes unexpected legacy errors', async () => {
    const input = setup(); vi.spyOn(input.legacyWorkspace, 'readLatest').mockRejectedValue(new Error('secret-path'))
    await expect(migrateGeneration(input)).rejects.toThrow(/^generation-migration-failed$/)
  })
  it('retains a competing initialization winner', async () => {
    const input = setup(); const original = input.repository.initializeFromLegacy.bind(input.repository)
    vi.spyOn(input.repository, 'initializeFromLegacy').mockImplementation(async candidate => {
      await original({ generationId: other, workspace: await snapshot(), attachments: [] })
      return original(candidate)
    })
    expect((await migrateGeneration(input)).activeGenerationId).toBe(other)
  })
})
