import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { MemoryGenerationRepository, uuid, verifyData, capturePointer, attachmentId } from '../../src/board/generationRepository.ts'
import { decodeWorkspaceSnapshot } from '../../src/board/workspaceCodec.ts'
import { packResult, unpackArgs, validatePreferences, readMethods, writeMethods } from '../../src/shared/sharedProtocol.ts'

const digest = value => createHash('sha256').update(value).digest('hex')
export class SharedStore {
  #db; #queue = Promise.resolve(); #pending = 0
  constructor(path) {
    this.#db = new DatabaseSync(path)
    this.#db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS boards(id TEXT PRIMARY KEY,name TEXT NOT NULL,revision INTEGER NOT NULL,preferences TEXT NOT NULL,createdAt TEXT NOT NULL,state TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS blobs(hash TEXT PRIMARY KEY,bytes BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS personalProfile(id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL,preferences TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS profileReceipts(operationId TEXT PRIMARY KEY,digest TEXT NOT NULL,result TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS receipts(boardId TEXT NOT NULL,operationId TEXT NOT NULL,revision INTEGER NOT NULL,digest TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(boardId,operationId));`)
    this.#db.exec(`CREATE TABLE IF NOT EXISTS boardSaves(boardId TEXT PRIMARY KEY,savedState TEXT,savedPreferences TEXT,savedName TEXT,trashedAt TEXT,profileId TEXT);
      CREATE TABLE IF NOT EXISTS settingsProfiles(id TEXT PRIMARY KEY,name TEXT NOT NULL,revision INTEGER NOT NULL,preferences TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS settingsGlobal(id INTEGER PRIMARY KEY CHECK(id=1),shared INTEGER NOT NULL,selectedProfileId TEXT,revision INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS settingsReceipts(operationId TEXT PRIMARY KEY,digest TEXT NOT NULL,result TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS trashTokens(token TEXT PRIMARY KEY,expires INTEGER NOT NULL,boards TEXT NOT NULL);
      INSERT OR IGNORE INTO boardSaves SELECT id,state,preferences,name,NULL,NULL FROM boards;
      INSERT OR IGNORE INTO settingsGlobal VALUES(1,0,NULL,1);`)
    this.#db.exec(`CREATE TABLE IF NOT EXISTS boardLibrary(boardId TEXT PRIMARY KEY,savedAt TEXT,pinned INTEGER NOT NULL DEFAULT 0,revision INTEGER NOT NULL DEFAULT 0);
      INSERT OR IGNORE INTO boardLibrary(boardId) SELECT id FROM boards;
      CREATE TABLE IF NOT EXISTS librarySettings(id INTEGER PRIMARY KEY CHECK(id=1),sortKey TEXT NOT NULL,direction TEXT NOT NULL,revision INTEGER NOT NULL);
      INSERT OR IGNORE INTO librarySettings VALUES(1,'savedAt','desc',1);`)
    const legacy = this.profile()
    if (legacy) this.#transaction(() => {
      const inserted = this.#db.prepare('INSERT OR IGNORE INTO settingsProfiles VALUES(?,?,?,?)').run('legacy-personal-profile', '個人設定', legacy.revision, JSON.stringify(legacy.preferences))
      if (inserted.changes) this.#db.prepare('UPDATE settingsGlobal SET shared=1,selectedProfileId=?,revision=revision+1 WHERE id=1').run('legacy-personal-profile')
    })
  }
  #transaction(work) {
    this.#db.exec('BEGIN IMMEDIATE')
    try { const result = work(); this.#db.exec('COMMIT'); return result }
    catch (error) { this.#db.exec('ROLLBACK'); throw error }
  }
  close() { this.#db.close() }
  library() { return this.#db.prepare('SELECT sortKey,direction,revision FROM librarySettings WHERE id=1').get() }
  saveLibrary(op) {
    return this.#serial(() => this.#transaction(() => {
      if (!['name','createdAt','savedAt'].includes(op.sortKey) || !['asc','desc'].includes(op.direction) || !Number.isSafeInteger(op.expectedRevision)) throw new Error('invalid-library-settings')
      const changed=this.#db.prepare('UPDATE librarySettings SET sortKey=?,direction=?,revision=revision+1 WHERE id=1 AND revision=?').run(op.sortKey,op.direction,op.expectedRevision)
      if(changed.changes!==1) throw new Error('library-revision-conflict')
      return this.library()
    }))
  }
  pin(id,op) {
    return this.#serial(() => this.#transaction(() => {
      this.#row(id)
      if(typeof op.pinned!=='boolean' || !Number.isSafeInteger(op.expectedRevision)) throw new Error('invalid-library-settings')
      const changed=this.#db.prepare('UPDATE boardLibrary SET pinned=?,revision=revision+1 WHERE boardId=? AND revision=?').run(op.pinned?1:0,id,op.expectedRevision)
      if(changed.changes!==1) throw new Error('library-revision-conflict')
      return this.info(id)
    }))
  }
  profile() {
    const row = this.#db.prepare('SELECT revision,preferences FROM personalProfile WHERE id=1').get()
    return row ? { revision: row.revision, preferences: JSON.parse(row.preferences) } : null
  }
  adoptProfile(boardId) {
    return this.#serial(() => {
      const preferences = this.info(boardId).preferences
      const result = this.#db.prepare('INSERT OR IGNORE INTO personalProfile VALUES(1,1,?)').run(JSON.stringify(preferences))
      if (!result.changes) throw new Error('profile-already-exists')
      return this.profile()
    })
  }
  saveProfile(op) {
    return this.#serial(() => {
      uuid(op.operationId)
      if (!Number.isSafeInteger(op.expectedRevision) || op.expectedRevision < 1) throw new Error('invalid-revision')
      const preferences = validatePreferences(op.preferences)
      const fingerprint = digest(JSON.stringify({ expectedRevision: op.expectedRevision, preferences }))
      this.#db.exec('BEGIN IMMEDIATE')
      try {
        const prior = this.#db.prepare('SELECT * FROM profileReceipts WHERE operationId=?').get(op.operationId)
        if (prior) {
          if (prior.digest !== fingerprint) throw new Error('operation-id-conflict')
          this.#db.exec('COMMIT'); return JSON.parse(prior.result)
        }
        const changed = this.#db.prepare('UPDATE personalProfile SET revision=revision+1,preferences=? WHERE id=1 AND revision=?').run(JSON.stringify(preferences), op.expectedRevision)
        if (changed.changes !== 1) throw new Error('profile-revision-conflict')
        const result = this.profile()
        this.#db.prepare('INSERT INTO profileReceipts VALUES(?,?,?)').run(op.operationId, fingerprint, JSON.stringify(result))
        this.#db.exec('COMMIT'); return result
      } catch (error) { this.#db.exec('ROLLBACK'); throw error }
    })
  }
  #serial(work) {
    if (this.#pending >= 16) return Promise.reject(new Error('shared-service-busy'))
    this.#pending++
    const next = this.#queue.then(work).finally(() => { this.#pending-- })
    this.#queue = next.catch(() => undefined)
    return next
  }
  #listing(kind) {
    return this.#db.prepare('SELECT b.id FROM boards b JOIN boardSaves s ON s.boardId=b.id WHERE ' + kind + ' ORDER BY b.createdAt DESC').all().map(row => this.#info(row.id))
  }
  list() { return this.#listing('s.trashedAt IS NULL AND s.savedState IS NOT NULL') }
  drafts() { return this.#listing('s.trashedAt IS NULL AND s.savedState IS NULL') }
  trash() { return this.#listing('s.trashedAt IS NOT NULL') }
  #row(id, allowTrash = false) {
    uuid(id)
    const row = this.#db.prepare('SELECT * FROM boards WHERE id=?').get(id)
    if (!row) throw new Error('board-not-found')
    if (!allowTrash && this.#meta(id)?.trashedAt) throw new Error('board-trashed')
    return row
  }
  #meta(id) { return this.#db.prepare('SELECT * FROM boardSaves WHERE boardId=?').get(id) }
  #info(id) {
    const { state, ...row } = this.#row(id, true); const meta = this.#meta(id)
    const library=this.#db.prepare('SELECT savedAt,pinned,revision FROM boardLibrary WHERE boardId=?').get(id)
    return { ...row, savedAt:library?.savedAt ?? null,pinned:!!library?.pinned,pinRevision:library?.revision ?? 0, preferences: JSON.parse(row.preferences), saved: meta.savedState !== null,
      dirty: meta.savedState === null || state !== meta.savedState || row.preferences !== meta.savedPreferences || row.name !== meta.savedName,
      trashed: meta.trashedAt !== null, profileId: meta.profileId }
  }
  info(id) { this.#row(id); return this.#info(id) }
  async #invoke(repository, method, args) { return repository[method](...unpackArgs(method, args)) }
  async #load(row) {
    const state = JSON.parse(row.state)
    if (state.format !== 1) throw new Error('unsupported-shared-format')
    const generations = state.generations.map(data => ({ ...data, attachments: new Map(data.attachments.map(([id, ref]) => {
      const bytes = this.#db.prepare('SELECT bytes FROM blobs WHERE hash=?').get(ref.hash)?.bytes
      if (!bytes || digest(bytes) !== ref.hash) throw new Error('shared-blob-damaged')
      return [id, new Blob([bytes], { type: ref.type })]
    })) }))
    return MemoryGenerationRepository.restoreState({ pointer: state.pointer, generations })
  }
  async #capture(repository) {
    const state = await repository.captureState()
    const blobs = new Map(); const generations = []
    for (const data of state.generations) {
      await verifyData(data, true)
      const attachments = []; let total = 0
      if (data.attachments.size > 512 || state.generations.length > 256) throw new Error('shared-attachment-limit')
      for (const [id, blob] of data.attachments) {
        total += blob.size
        if (blob.size > 25 * 1024 * 1024 || total > 100 * 1024 * 1024) throw new Error('shared-attachment-limit')
        const bytes = new Uint8Array(await blob.arrayBuffer()); const hash = digest(bytes)
        blobs.set(hash, bytes); attachments.push([id, { hash, type: blob.type }])
      }
      generations.push({ ...data, attachments })
    }
    return { state: JSON.stringify({ format: 1, pointer: state.pointer, generations }), blobs }
  }
  #persistBlobs(blobs) { for (const [hash, bytes] of blobs) this.#db.prepare('INSERT OR IGNORE INTO blobs VALUES(?,?)').run(hash, bytes) }
  create(id, name, input, preferences, draft = false) {
    return this.#serial(async () => {
      uuid(id)
      if (typeof name !== 'string' || !name.trim() || name.length > 100) throw new Error('invalid-name')
      const prefs = validatePreferences(preferences)
      const fingerprint = digest(JSON.stringify({ name, input, preferences: prefs, draft }))
      const prior = this.#db.prepare('SELECT digest FROM receipts WHERE boardId=? AND operationId=?').get(id, id)
      if (prior) { if (prior.digest !== fingerprint) throw new Error('board-id-exists'); return this.info(id) }
      const repository = new MemoryGenerationRepository()
      await this.#invoke(repository, 'initializeFromLegacy', input)
      const captured = await this.#capture(repository)
      this.#db.exec('BEGIN IMMEDIATE')
      try {
        this.#persistBlobs(captured.blobs)
        this.#db.prepare('INSERT INTO boards VALUES(?,?,?,?,?,?)').run(id, name.trim(), 1, JSON.stringify(prefs), new Date().toISOString(), captured.state)
        this.#db.prepare('INSERT INTO boardSaves VALUES(?,?,?,?,NULL,NULL)').run(id, draft ? null : captured.state, draft ? null : JSON.stringify(prefs), draft ? null : name.trim())
        this.#db.prepare('INSERT INTO boardLibrary(boardId,savedAt) VALUES(?,?)').run(id,draft?null:new Date().toISOString())
        this.#db.prepare('INSERT INTO receipts VALUES(?,?,?,?,?)').run(id, id, 1, fingerprint, 'null')
        this.#db.exec('COMMIT')
      } catch (error) { this.#db.exec('ROLLBACK'); throw error }
      return this.info(id)
    })
  }
  read(id, method, args) {
    return this.#serial(async () => {
      if (!readMethods.includes(method)) throw new Error('invalid-method')
      if (!Array.isArray(args)) throw new Error('invalid-arguments')
      const row = this.#row(id); const state = JSON.parse(row.state)
      if (state.format !== 1) throw new Error('unsupported-shared-format')
      if (method === 'getActivePointer') return { revision: row.revision, result: capturePointer(state.pointer) }
      uuid(args[0])
      const data = state.generations.find(item => item.record.generationId === args[0])
      let result = null
      if (method === 'readWorkspace') {
        if (!['latest', 'previous-known-good'].includes(args[1])) throw new Error('invalid-arguments')
        result = (args[1] === 'latest' ? data?.latest : data?.previousKnownGood) ?? null
        if (result) await decodeWorkspaceSnapshot(result)
      } else {
        attachmentId(args[1])
        const ref = data?.attachments.find(([key]) => key === args[1])?.[1]
        if (ref) {
          const bytes = this.#db.prepare('SELECT bytes FROM blobs WHERE hash=?').get(ref.hash)?.bytes
          if (!bytes || digest(bytes) !== ref.hash) throw new Error('shared-blob-damaged')
          result = new Blob([bytes], { type: ref.type })
        }
      }
      return { revision: row.revision, result: await packResult(method, result) }
    })
  }
  write(id, op) {
    return this.#serial(async () => {
      uuid(op.operationId)
      if (!writeMethods.includes(op.method) && op.method !== 'preferences') throw new Error('invalid-method')
      if (!Number.isSafeInteger(op.expectedRevision) || op.expectedRevision < 1) throw new Error('invalid-revision')
      this.#row(id) // A retry must never bypass the trash barrier.
      const fingerprint = digest(JSON.stringify({ method: op.method, args: op.args, expectedRevision: op.expectedRevision }))
      const prior = this.#db.prepare('SELECT * FROM receipts WHERE boardId=? AND operationId=?').get(id, op.operationId)
      if (prior) {
        if (prior.digest !== fingerprint) throw new Error('operation-id-conflict')
        return { revision: prior.revision, result: JSON.parse(prior.result) }
      }
      const row = this.#row(id)
      if (row.revision !== op.expectedRevision) throw new Error('shared-revision-conflict')
      const prefs = op.method === 'preferences' ? validatePreferences(op.args[0]) : null
      let captured; let result = null
      if (!prefs) {
        const repository = await this.#load(row)
        result = await packResult(op.method, await this.#invoke(repository, op.method, op.args))
        captured = await this.#capture(repository)
      }
      this.#db.exec('BEGIN IMMEDIATE')
      try {
        const changed = this.#db.prepare('UPDATE boards SET revision=revision+1,preferences=?,state=? WHERE id=? AND revision=? AND EXISTS(SELECT 1 FROM boardSaves WHERE boardId=boards.id AND trashedAt IS NULL)').run(prefs ? JSON.stringify(prefs) : row.preferences, captured?.state ?? row.state, id, row.revision)
        if (changed.changes !== 1) throw new Error('shared-revision-conflict')
        if (captured) this.#persistBlobs(captured.blobs)
        this.#db.prepare('INSERT INTO receipts VALUES(?,?,?,?,?)').run(id, op.operationId, row.revision + 1, fingerprint, JSON.stringify(result))
        this.#db.exec('COMMIT')
      } catch (error) { this.#db.exec('ROLLBACK'); throw error }
      return { revision: row.revision + 1, result }
    })
  }
  #name(name) {
    if (typeof name !== 'string' || !name.trim() || name.length > 100) throw new Error('invalid-name')
    return name.trim()
  }
  #lifecycle(id, kind, op) {
    return this.#serial(() => this.#transaction(() => {
      uuid(op.operationId)
      if (!Number.isSafeInteger(op.expectedRevision) || op.expectedRevision < 1) throw new Error('invalid-revision')
      const row = this.#row(id, true); const meta = this.#meta(id)
      const fingerprint = digest(JSON.stringify({ kind, ...op }))
      const prior = this.#db.prepare('SELECT * FROM receipts WHERE boardId=? AND operationId=?').get(id, op.operationId)
      if (prior) {
        if (prior.digest !== fingerprint) throw new Error('operation-id-conflict')
        // Only the operation that itself discarded an unsaved source may retry through its tombstone.
        const ownDiscard = meta.savedState === null && prior.revision === row.revision && (kind === 'discard' || (kind === 'save-as' && op.leaveSource))
        if (meta.trashedAt && kind !== 'restore' && !ownDiscard) throw new Error('board-trashed')
        return JSON.parse(prior.result)
      }
      if (meta.trashedAt && kind !== 'restore') throw new Error('board-trashed')
      if (row.revision !== op.expectedRevision) throw new Error('shared-revision-conflict')
      let result
      if (kind === 'save-as') {
        uuid(op.newId); const name = this.#name(op.name)
        this.#db.prepare('INSERT INTO boards VALUES(?,?,?,?,?,?)').run(op.newId, name, 1, row.preferences, new Date().toISOString(), row.state)
        this.#db.prepare('INSERT INTO boardSaves VALUES(?,?,?,?,NULL,?)').run(op.newId, row.state, row.preferences, name, meta.profileId)
        this.#db.prepare('INSERT INTO boardLibrary(boardId,savedAt) VALUES(?,?)').run(op.newId,new Date().toISOString())
        result = this.info(op.newId)
        if (op.leaveSource) this.#discardRow(row, meta)
      } else if (kind === 'save') {
        const name = op.name === undefined ? row.name : this.#name(op.name)
        this.#db.prepare('UPDATE boards SET name=?,revision=revision+1 WHERE id=?').run(name, id)
        this.#db.prepare('UPDATE boardSaves SET savedState=?,savedPreferences=?,savedName=? WHERE boardId=?').run(row.state, row.preferences, name, id)
        this.#db.prepare('UPDATE boardLibrary SET savedAt=? WHERE boardId=?').run(new Date().toISOString(),id)
        result = this.info(id)
      } else if (kind === 'discard') {
        this.#discardRow(row, meta)
        result = meta.savedState === null ? { discarded: true } : this.info(id)
      } else {
        if (!meta.trashedAt) throw new Error('board-not-trashed')
        this.#db.prepare('UPDATE boardSaves SET trashedAt=NULL WHERE boardId=?').run(id)
        this.#db.prepare('UPDATE boards SET revision=revision+1 WHERE id=?').run(id)
        result = this.info(id)
      }
      this.#db.prepare('INSERT INTO receipts VALUES(?,?,?,?,?)').run(id, op.operationId, this.#row(id, true).revision, fingerprint, JSON.stringify(result))
      return result
    }))
  }
  #discardRow(row, meta) {
    if (meta.savedState === null) {
      this.#db.prepare('UPDATE boardSaves SET trashedAt=? WHERE boardId=?').run(new Date().toISOString(), row.id)
      this.#db.prepare('UPDATE boards SET revision=revision+1 WHERE id=?').run(row.id)
    } else this.#db.prepare('UPDATE boards SET state=?,preferences=?,name=?,revision=revision+1 WHERE id=?').run(meta.savedState, meta.savedPreferences, meta.savedName, row.id)
  }
  save(id, op) { return this.#lifecycle(id, 'save', op) }
  saveAs(id, op) { return this.#lifecycle(id, 'save-as', op) }
  discard(id, op) { return this.#lifecycle(id, 'discard', op) }
  restore(id, op) { return this.#lifecycle(id, 'restore', op) }
  prepareTrash(boards) {
    return this.#serial(() => this.#transaction(() => {
      if (!Array.isArray(boards) || !boards.length || boards.length > 100 || new Set(boards.map(b => b.id)).size !== boards.length) throw new Error('invalid-trash-selection')
      const selected = boards.map(({ id, revision }) => {
        const row = this.#row(id)
        if (row.revision !== revision) throw new Error('shared-revision-conflict')
        return { id, revision, name: row.name }
      })
      const token = randomUUID()
      this.#db.prepare('INSERT INTO trashTokens VALUES(?,?,?)').run(token, Date.now() + 120000, JSON.stringify(selected))
      return { token, boards: selected }
    }))
  }
  confirmTrash({ token, confirmationCount }) {
    return this.#serial(() => {
      uuid(token)
      // Consume on every attempt, including rejected confirmations.
      const receipt = this.#transaction(() => {
        const value = this.#db.prepare('SELECT * FROM trashTokens WHERE token=?').get(token)
        this.#db.prepare('DELETE FROM trashTokens WHERE token=?').run(token)
        return value
      })
      if (!receipt || receipt.expires < Date.now() || confirmationCount !== JSON.parse(receipt.boards).length) throw new Error('trash-confirmation-required')
      return this.#transaction(() => {
        const boards = JSON.parse(receipt.boards)
        for (const board of boards) if (this.#row(board.id).revision !== board.revision) throw new Error('shared-revision-conflict')
        for (const board of boards) {
          this.#db.prepare('UPDATE boardSaves SET trashedAt=? WHERE boardId=?').run(new Date().toISOString(), board.id)
          this.#db.prepare('UPDATE boards SET revision=revision+1 WHERE id=?').run(board.id)
        }
        return { boards: boards.map(board => this.#info(board.id)) }
      })
    })
  }
  #profile(id) {
    const row = this.#db.prepare('SELECT * FROM settingsProfiles WHERE id=?').get(id)
    if (!row) throw new Error('profile-not-found')
    return { ...row, preferences: JSON.parse(row.preferences) }
  }
  settings() {
    const row = this.#db.prepare('SELECT shared,selectedProfileId,revision FROM settingsGlobal WHERE id=1').get()
    return { ...row, shared: !!row.shared, profiles: this.#db.prepare('SELECT id FROM settingsProfiles ORDER BY rowid').all().map(p => this.#profile(p.id)) }
  }
  #createProfile({ id, name, preferences }) {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(id)) throw new Error('invalid-profile-id')
    this.#db.prepare('INSERT INTO settingsProfiles VALUES(?,?,1,?)').run(id, this.#name(name), JSON.stringify(validatePreferences(preferences)))
    return this.#profile(id)
  }
  createSettingsProfile(op) { return this.#serial(() => this.#transaction(() => this.#createProfile(op))) }
  #openSettings(id) {
    const board = this.#row(id); const meta = this.#meta(id); const settings = this.settings()
    let profileId = settings.shared ? settings.selectedProfileId : meta.profileId
    if (!profileId) {
      profileId = settings.shared ? settings.selectedProfileId : null
      if (!profileId) profileId = this.#createProfile({ id: randomUUID(), name: board.name.slice(0, 97) + ' 設定', preferences: JSON.parse(board.preferences) }).id
    }
    if (!meta.profileId) this.#db.prepare('UPDATE boardSaves SET profileId=? WHERE boardId=?').run(profileId, id)
    return { settings: this.settings(), profile: this.#profile(profileId) }
  }
  openSettings(id) { return this.#serial(() => this.#transaction(() => this.#openSettings(id))) }
  bindSettings(id, profileId) {
    return this.#serial(() => this.#transaction(() => {
      this.#row(id); this.#profile(profileId)
      this.#db.prepare('UPDATE boardSaves SET profileId=? WHERE boardId=?').run(profileId, id)
      return { settings: this.settings(), profile: this.#profile(profileId) }
    }))
  }
  saveSettings(op) {
    return this.#serial(() => this.#transaction(() => {
      const before = this.settings()
      if (before.revision !== op.expectedRevision) throw new Error('settings-revision-conflict')
      if (typeof op.shared !== 'boolean') throw new Error('invalid-settings')
      if (op.selectedProfileId !== null) this.#profile(op.selectedProfileId)
      if (op.shared && !op.selectedProfileId) throw new Error('profile-required')
      if (op.boardId) {
        const current = this.#openSettings(op.boardId)
        this.#db.prepare('UPDATE boardSaves SET profileId=? WHERE boardId=?').run(op.shared ? op.selectedProfileId : current.profile.id, op.boardId)
      }
      this.#db.prepare('UPDATE settingsGlobal SET shared=?,selectedProfileId=?,revision=revision+1 WHERE id=1').run(op.shared ? 1 : 0, op.selectedProfileId)
      return this.settings()
    }))
  }
  saveSettingsProfile(id, op) {
    return this.#serial(() => this.#transaction(() => {
      uuid(op.operationId); const profile = this.#profile(id)
      const preferences = validatePreferences(op.preferences); const name = op.name === undefined ? profile.name : this.#name(op.name)
      const fingerprint = digest(JSON.stringify({ id, ...op, preferences }))
      const prior = this.#db.prepare('SELECT * FROM settingsReceipts WHERE operationId=?').get(op.operationId)
      if (prior) { if (prior.digest !== fingerprint) throw new Error('operation-id-conflict'); return JSON.parse(prior.result) }
      if (profile.revision !== op.expectedRevision) throw new Error('profile-revision-conflict')
      this.#db.prepare('UPDATE settingsProfiles SET name=?,preferences=?,revision=revision+1 WHERE id=?').run(name, JSON.stringify(preferences), id)
      const result = this.#profile(id)
      this.#db.prepare('INSERT INTO settingsReceipts VALUES(?,?,?)').run(op.operationId, fingerprint, JSON.stringify(result))
      return result
    }))
  }

}
