// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { SharedStore } from './sharedStore.mjs'
import { MemoryGenerationRepository } from '../../src/board/generationRepository'
import { migrateGeneration } from '../../src/board/generationMigration'
import { packArgs } from '../../src/shared/sharedProtocol'

const stores: SharedStore[] = []
afterEach(() => { for (const store of stores.splice(0)) store.close() })
function open(path = join(mkdtempSync(join(tmpdir(), 'whiteboard-shared-')), 'boards.sqlite')) {
  const store = new SharedStore(path); stores.push(store); return { store, path }
}
async function input() {
  const repository = new MemoryGenerationRepository()
  const pointer = await migrateGeneration({ repository, legacyWorkspace: { readLatest: async () => null, readPreviousKnownGood: async () => null, commit: async () => {} },
    legacyAttachments: { get: async () => null, has: async () => false, put: async () => {}, putIfAbsent: async () => true, delete: async () => {} },
    legacyStorage: new Map(), now: () => new Date(), createId: randomUUID })
  return { generationId: pointer.activeGenerationId, workspace: (await repository.readWorkspace(pointer.activeGenerationId, 'latest'))!, attachments: [] }
}
describe('local shared storage', () => {
  it('records formal save time separately and shares pin and sorting without changing board revision', async () => {
    const {store,path}=open(), id=randomUUID()
    await store.create(id,'清單測試',await packArgs('initializeFromLegacy',[await input()]),{},true)
    expect(store.info(id).savedAt).toBeNull()
    const saved=await store.save(id,{operationId:randomUUID(),expectedRevision:1})
    expect(Date.parse(saved.savedAt)).toBeGreaterThan(0)
    const operation={operationId:randomUUID(),expectedRevision:saved.revision}
    const savedAgain=await store.save(id,operation)
    expect((await store.save(id,operation)).savedAt).toBe(savedAgain.savedAt)
    await store.pin(id,{pinned:true,expectedRevision:0})
    expect(store.info(id).revision).toBe(savedAgain.revision)
    expect(store.info(id).savedAt).toBe(savedAgain.savedAt)
    await store.saveLibrary({sortKey:'name',direction:'asc',expectedRevision:1})
    const other=open(path).store
    expect(other.info(id).pinned).toBe(true)
    expect(other.library().sortKey).toBe('name')
    await expect(other.pin(id,{pinned:false,expectedRevision:0})).rejects.toThrow('library-revision-conflict')
    await expect(other.saveLibrary({sortKey:'invalid',direction:'asc',expectedRevision:2})).rejects.toThrow('invalid-library-settings')
    const copy=await store.saveAs(id,{operationId:randomUUID(),expectedRevision:savedAgain.revision,newId:randomUUID(),name:'副本'})
    expect(copy.savedAt).not.toBeNull(); expect(copy.pinned).toBe(false)
  })
  it('leaves unknown legacy save times unknown when adding library metadata',async()=>{
    const {store,path}=open(),id=randomUUID()
    await store.create(id,'舊檔',await packArgs('initializeFromLegacy',[await input()]),{})
    const before=store.info(id)
    const db=new DatabaseSync(path)
    db.exec('DROP TABLE boardLibrary; DROP TABLE librarySettings;');db.close()
    const upgraded=open(path).store
    expect(upgraded.info(id)).toMatchObject({createdAt:before.createdAt,revision:before.revision,saved:true,savedAt:null,pinned:false})
  })
  it('shares a selected personal profile across boards without altering their old preferences or revisions', async () => {
    const { store, path } = open(); const args = await packArgs('initializeFromLegacy', [await input()])
    const first = randomUUID(), second = randomUUID()
    const key = 'discussion-whiteboard.toolbar-layout.v1'
    await store.create(first, 'A', args, { [key]: 'custom-group-A' })
    await store.create(second, 'B', args, { [key]: 'custom-group-B' })
    expect(store.profile()).toBeNull()
    await store.adoptProfile(first)
    const other = open(path).store
    expect(other.profile()).toEqual({ revision: 1, preferences: { [key]: 'custom-group-A' } })
    const operation = { operationId: randomUUID(), expectedRevision: 1, preferences: { [key]: 'reordered-group' } }
    await other.saveProfile(operation)
    expect((await store.saveProfile(operation)).revision).toBe(2)
    await expect(store.saveProfile({ ...operation, operationId: randomUUID() })).rejects.toThrow('profile-revision-conflict')
    expect(store.profile().preferences[key]).toBe('reordered-group')
    expect(store.info(first).preferences[key]).toBe('custom-group-A')
    expect(store.info(second).preferences[key]).toBe('custom-group-B')
    expect(store.info(first).revision).toBe(1)
    await expect(store.adoptProfile(second)).rejects.toThrow('profile-already-exists')
    await expect(store.saveProfile({ ...operation, operationId: randomUUID(), expectedRevision: 2, preferences: { 'meeting-token': 'bad' } })).rejects.toThrow('invalid-preferences')
  })
  it('preserves workspace and preferences after reopening, shared by separate connections', async () => {
    const { store, path } = open(); const original = await input(); const id = randomUUID()
    await store.create(id, '共同白板', await packArgs('initializeFromLegacy', [original]), { 'discussion-whiteboard.ribbon-labels.v1': 'true' })
    const other = open(path).store
    expect(other.info(id).preferences['discussion-whiteboard.ribbon-labels.v1']).toBe('true')
    expect((await other.read(id, 'readWorkspace', [original.generationId, 'latest'])).result).toEqual(original.workspace)
  })
  it('rejects stale writers, leaves persisted state unchanged, and deduplicates lost-response retries', async () => {
    const { store, path } = open(); const id = randomUUID(); const original = await input()
    await store.create(id, '共同白板', await packArgs('initializeFromLegacy', [original]), {})
    const other = open(path).store
    const op = { operationId: randomUUID(), expectedRevision: 1, method: 'preferences', args: [{ 'discussion-whiteboard.mouse.v1': 'zoom' }] }
    expect((await store.write(id, op)).revision).toBe(2)
    expect((await other.write(id, op)).revision).toBe(2)
    await expect(other.write(id, { ...op, operationId: randomUUID() })).rejects.toThrow('shared-revision-conflict')
    await expect(other.write(id, { ...op, args: [{}] })).rejects.toThrow('operation-id-conflict')
    expect(other.info(id).revision).toBe(2)
    expect((await other.read(id, 'readWorkspace', [original.generationId, 'latest'])).result).toEqual(original.workspace)
  })
  it('does not publish damaged imports or share authorization preferences', async () => {
    const { store } = open(); const original = await input()
    const args = await packArgs('initializeFromLegacy', [original])
    await expect(store.create(randomUUID(), 'bad', args, { 'meeting-token': 'not-allowed' })).rejects.toThrow('invalid-preferences')
    original.workspace.body.sequence += 10
    await expect(store.create(randomUUID(), 'bad', await packArgs('initializeFromLegacy', [original]), {})).rejects.toThrow()
    expect(store.list()).toHaveLength(0)
  })
  it('keeps pending attachment bytes across restart and validates conflicting commits without publishing them', async () => {
    const { store, path } = open(); const id = randomUUID(); const original = await input()
    await store.create(id, '附件', await packArgs('initializeFromLegacy', [original]), {})
    await store.write(id, { operationId: randomUUID(), expectedRevision: 1, method: 'putAttachment', args: await packArgs('putAttachment', [original.generationId, 'pending', new Blob(['preserved'], { type: 'text/plain' })]) })
    const other = open(path).store
    const result = await other.read(id, 'getAttachment', [original.generationId, 'pending'])
    expect(result.result).toEqual({ data: btoa('preserved'), type: 'text/plain' })
    const bad = structuredClone(original.workspace); bad.body.sequence += 1
    await expect(other.write(id, { operationId: randomUUID(), expectedRevision: 2, method: 'commitWorkspace', args: [original.generationId, bad] })).rejects.toThrow()
    expect(other.info(id).revision).toBe(2)
    expect((await other.read(id, 'readWorkspace', [original.generationId, 'latest'])).result).toEqual(original.workspace)
  })
})

it('separates drafts, manual saves, discard and save-as; trash prevents stale retries', async () => {
  const { store } = open(); const id = randomUUID(); const args = await packArgs('initializeFromLegacy', [await input()])
  await store.create(id, 'Draft', args, {}, true)
  expect(store.list()).toHaveLength(0)
  expect(store.drafts()).toHaveLength(1)
  const save = { operationId: randomUUID(), expectedRevision: 1 }
  expect((await store.save(id, save)).saved).toBe(true)
  expect((await store.save(id, save)).revision).toBe(2)
  const write = { operationId: randomUUID(), expectedRevision: 2, method: 'preferences', args: [{ 'discussion-whiteboard.mouse.v1': 'zoom' }] }
  await store.write(id, write)
  expect(store.info(id).dirty).toBe(true)
  const copy = await store.saveAs(id, { operationId: randomUUID(), expectedRevision: 3, newId: randomUUID(), name: 'Copy' })
  expect(copy.saved).toBe(true); expect(store.info(id).revision).toBe(3)
  await store.discard(id, { operationId: randomUUID(), expectedRevision: 3 })
  expect(store.info(id).preferences).toEqual({})
  const prepared = await store.prepareTrash([{ id, revision: 4 }])
  await expect(store.confirmTrash({ token: prepared.token, confirmationCount: 0 })).rejects.toThrow()
  const valid = await store.prepareTrash([{ id, revision: 4 }])
  await store.confirmTrash({ token: valid.token, confirmationCount: 1 })
  await expect(store.write(id, write)).rejects.toThrow('board-trashed')
  await expect(store.confirmTrash({ token: valid.token, confirmationCount: 1 })).rejects.toThrow()
  expect(store.trash()).toHaveLength(1)
  await store.restore(id, { operationId: randomUUID(), expectedRevision: 5 })
  expect(store.info(id).saved).toBe(true)
})
it('keeps current binding when sharing turns off, creates separate future bindings, and permits explicit reuse', async () => {
  const { store } = open(); const args = await packArgs('initializeFromLegacy', [await input()]); const a = randomUUID(), b = randomUUID(), c = randomUUID()
  for (const id of [a,b,c]) await store.create(id, id, args, {})
  const first = await store.openSettings(a)
  await store.saveSettings({ expectedRevision: first.settings.revision, shared: true, selectedProfileId: first.profile.id, boardId: a })
  expect((await store.openSettings(b)).profile.id).toBe(first.profile.id)
  const global = store.settings()
  await store.saveSettings({ expectedRevision: global.revision, shared: false, selectedProfileId: first.profile.id, boardId: a })
  expect((await store.openSettings(a)).profile.id).toBe(first.profile.id)
  expect((await store.openSettings(b)).profile.id).toBe(first.profile.id)
  expect((await store.openSettings(c)).profile.id).not.toBe(first.profile.id)
  expect((await store.bindSettings(c, first.profile.id)).profile.id).toBe(first.profile.id)
})

it('preserves saved attachment bytes while discarding later draft generations and supports save-as leaveSource', async () => {
  const { store, path } = open(); const original = await input(); const id = randomUUID()
  await store.create(id, 'Original', await packArgs('initializeFromLegacy', [original]), {})
  await store.write(id, { operationId: randomUUID(), expectedRevision: 1, method: 'putAttachment', args: await packArgs('putAttachment', [original.generationId, 'saved', new Blob(['saved'])]) })
  await store.save(id, { operationId: randomUUID(), expectedRevision: 2 })
  await store.write(id, { operationId: randomUUID(), expectedRevision: 3, method: 'putAttachment', args: await packArgs('putAttachment', [original.generationId, 'draft', new Blob(['draft'])]) })
  const op = { operationId: randomUUID(), expectedRevision: 4, newId: randomUUID(), name: 'Copy', leaveSource: true }
  const copy = await store.saveAs(id, op)
  expect(await store.saveAs(id, op)).toEqual(copy)
  const reopened = open(path).store
  expect(reopened.info(id).dirty).toBe(false)
  expect((await reopened.read(id, 'getAttachment', [original.generationId, 'saved'])).result).not.toBeNull()
  expect((await reopened.read(id, 'getAttachment', [original.generationId, 'draft'])).result).toBeNull()
  expect((await reopened.read(copy.id, 'getAttachment', [original.generationId, 'draft'])).result).not.toBeNull()
})
it('validates the whole trash batch atomically and rejects expired tokens', async () => {
  const { store } = open(); const args = await packArgs('initializeFromLegacy', [await input()]); const a = randomUUID(), b = randomUUID()
  for (const id of [a,b]) await store.create(id, id, args, {})
  const prepare = await store.prepareTrash([{ id:a,revision:1 },{ id:b,revision:1 }])
  await store.save(b, { operationId: randomUUID(), expectedRevision: 1 })
  await expect(store.confirmTrash({ token: prepare.token, confirmationCount: 2 })).rejects.toThrow('shared-revision-conflict')
  expect(store.trash()).toHaveLength(0); expect(store.list()).toHaveLength(2)
  await expect(store.confirmTrash({ token: prepare.token, confirmationCount: 2 })).rejects.toThrow('trash-confirmation-required')
  const expired = await store.prepareTrash([{ id:a, revision:1 }])
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120001)
  try { await expect(store.confirmTrash({ token:expired.token, confirmationCount:2 })).rejects.toThrow('trash-confirmation-required') } finally { clock.mockRestore() }
  expect(store.trash()).toHaveLength(0)
})
it('uses independent profile CAS receipts without changing board revisions and preserves bindings after reopening', async () => {
  const { store,path } = open(); const id = randomUUID(); await store.create(id, 'Board', await packArgs('initializeFromLegacy', [await input()]), {})
  const first = await store.openSettings(id)
  const op = { operationId:randomUUID(), expectedRevision:1, name:'Named', preferences:{ 'discussion-whiteboard.mouse.v1':'zoom' } }
  expect((await store.saveSettingsProfile(first.profile.id, op)).revision).toBe(2)
  expect((await store.saveSettingsProfile(first.profile.id, op)).revision).toBe(2)
  await expect(store.saveSettingsProfile(first.profile.id, { ...op, operationId:randomUUID() })).rejects.toThrow('profile-revision-conflict')
  expect(store.info(id).revision).toBe(1)
  expect((await open(path).store.openSettings(id)).profile.name).toBe('Named')
  await store.saveSettings({ expectedRevision:first.settings.revision, shared:false, selectedProfileId:first.profile.id })
  await expect(store.saveSettings({ expectedRevision:first.settings.revision, shared:true, selectedProfileId:first.profile.id })).rejects.toThrow('settings-revision-conflict')
})
it('migrates legacy rows as official and personal settings once without replacing newer bindings or drafts', async () => {
  const source = open(); const id = randomUUID(); const args = await packArgs('initializeFromLegacy', [await input()])
  await source.store.create(id, 'Legacy', args, {})
  const sourceDb = new DatabaseSync(source.path)
  const row = sourceDb.prepare('SELECT * FROM boards WHERE id=?').get(id) as any; sourceDb.close()
  const path = join(mkdtempSync(join(tmpdir(), 'whiteboard-migration-')), 'legacy.sqlite')
  const db = new DatabaseSync(path)
  db.exec('CREATE TABLE boards(id TEXT PRIMARY KEY,name TEXT NOT NULL,revision INTEGER NOT NULL,preferences TEXT NOT NULL,createdAt TEXT NOT NULL,state TEXT NOT NULL); CREATE TABLE personalProfile(id INTEGER PRIMARY KEY,revision INTEGER NOT NULL,preferences TEXT NOT NULL);')
  db.prepare('INSERT INTO boards VALUES(?,?,?,?,?,?)').run(row.id,row.name,row.revision,row.preferences,row.createdAt,row.state)
  db.prepare('INSERT INTO personalProfile VALUES(1,7,?)').run(JSON.stringify({ 'discussion-whiteboard.mouse.v1':'legacy' })); db.close()
  const { store } = open(path)
  expect(store.list()[0].saved).toBe(true)
  expect(store.settings().profiles[0].revision).toBe(7)
  expect((await store.openSettings(id)).profile.preferences['discussion-whiteboard.mouse.v1']).toBe('legacy')
  const draft = randomUUID(); await store.create(draft, 'Draft', args, {}, true)
  const settings = store.settings(); await store.saveSettings({ expectedRevision:settings.revision, shared:false, selectedProfileId:settings.selectedProfileId, boardId:id })
  const reopened = open(path).store
  expect(reopened.settings().shared).toBe(false); expect(reopened.drafts()[0].id).toBe(draft)
  expect(reopened.list()).toHaveLength(1)
})

it('makes unsaved discard and leave-source save-as retryable without republishing discarded drafts', async () => {
  const { store } = open(); const args = await packArgs('initializeFromLegacy', [await input()]); const a = randomUUID(), b = randomUUID()
  for (const id of [a,b]) await store.create(id, id, args, {}, true)
  const discard = { operationId:randomUUID(), expectedRevision:1 }
  expect(await store.discard(a,discard)).toEqual({ discarded:true })
  expect(await store.discard(a,discard)).toEqual({ discarded:true })
  const copyOp = { operationId:randomUUID(),expectedRevision:1,newId:randomUUID(),name:'Saved',leaveSource:true }
  const copy = await store.saveAs(b,copyOp)
  expect(await store.saveAs(b,copyOp)).toEqual(copy)
  expect(store.drafts()).toHaveLength(0); expect(store.list()).toHaveLength(1); expect(store.trash()).toHaveLength(2)
  await expect(store.save(b,{ operationId:randomUUID(),expectedRevision:2 })).rejects.toThrow('board-trashed')
})

it('requires the exact selected board count for one and three board trash confirmations', async () => {
  const { store } = open(); const args = await packArgs('initializeFromLegacy', [await input()])
  const ids = [randomUUID(),randomUUID(),randomUUID(),randomUUID()]
  for (const id of ids) await store.create(id,id,args,{})
  const one = await store.prepareTrash([{id:ids[0],revision:1}])
  expect((await store.confirmTrash({token:one.token,confirmationCount:1})).boards).toHaveLength(1)
  const three = await store.prepareTrash(ids.slice(1).map(id => ({id,revision:1})))
  expect((await store.confirmTrash({token:three.token,confirmationCount:3})).boards).toHaveLength(3)
})
it('uses global selected settings while sharing, then preserves current effective profile when switching off', async () => {
  const {store} = open(); const args = await packArgs('initializeFromLegacy',[await input()]); const a=randomUUID(), b=randomUUID()
  for (const id of [a,b]) await store.create(id,id,args,{})
  const ownA = await store.openSettings(a), ownB = await store.openSettings(b)
  await store.saveSettings({expectedRevision:store.settings().revision,shared:true,selectedProfileId:ownA.profile.id,boardId:a})
  expect((await store.openSettings(b)).profile.id).toBe(ownA.profile.id)
  await store.saveSettings({expectedRevision:store.settings().revision,shared:false,selectedProfileId:ownA.profile.id,boardId:b})
  expect((await store.openSettings(b)).profile.id).toBe(ownA.profile.id)
  expect(ownB.profile.id).not.toBe(ownA.profile.id)
})
