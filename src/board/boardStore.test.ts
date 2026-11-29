import { describe, expect, it } from 'vitest'
import { createAttachmentMetadata, createSourceCard } from '../attachments/attachmentTypes'
import { DEFAULT_PREVIEW_LIMITS } from '../preview/previewTypes'
import { BoardStore, type BoardState } from './boardStore'

describe('BoardStore', () => {
  it('creates a reversible key-point card and records a semantic checkpoint', () => {
    const store = new BoardStore(() => new Date('2026-08-10T02:10:00+08:00'))

    const card = store.createKeyPointCard({
      text: 'MVP 的核心閉環是：選取焦點後，由 AI 回寫重點卡。',
      kind: 'decision',
      sourceIds: ['selected-note'],
    })

    expect(card.kind).toBe('decision')
    expect(store.getBoard().elements).toContainEqual(card)
    expect(store.getBoard().checkpoints).toHaveLength(1)
    expect(store.getBoard().checkpoints[0]).toMatchObject({
      reason: 'key-point-card-created',
      eventTime: '2026-08-09T18:10:00.000Z',
    })

    store.undo()

    expect(store.getBoard().elements).toHaveLength(0)
    expect(store.getBoard().checkpoints).toHaveLength(1)
  })

  it('returns only the user-selected source identifiers as its focus', () => {
    const store = new BoardStore()

    store.setFocus(['image-7', 'note-2'])

    expect(store.getFocus()).toEqual(['image-7', 'note-2'])
  })

  it('clones initial attachment state instead of retaining caller-owned references', () => {
    const metadata = createAttachmentMetadata({
      id: 'attachment-1',
      fileName: 'mystery',
      mimeType: '',
      size: 0,
      sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      importedAt: '2026-08-12T03:00:00.000Z',
      writtenAt: '2026-08-12T03:00:01.000Z',
    })
    const card = createSourceCard('source-1', metadata.id, { x: 10, y: 20 })
    const initialState: BoardState = {
      elements: [],
      attachments: [metadata],
      sourceCards: [card],
      selections: [],
      checkpoints: [],
    }
    const store = new BoardStore(undefined, initialState)

    initialState.attachments[0].fileName = 'mutated-outside-store'
    initialState.sourceCards[0].position.x = 999

    expect(store.getBoard().attachments[0].fileName).toBe('mystery')
    expect(store.getBoard().sourceCards[0].position).toEqual({ x: 10, y: 20 })
  })

  it('continues numeric key-point IDs after restoring an existing board', () => {
    const initialState: BoardState = {
      elements: [{
        id: 'card-1',
        kind: 'decision',
        text: '既有結論',
        sourceIds: [],
        createdAt: '2026-08-12T03:00:00.000Z',
      }],
      attachments: [],
      sourceCards: [],
      selections: [],
      checkpoints: [{
        id: 'checkpoint-card-1',
        reason: 'key-point-card-created',
        eventTime: '2026-08-12T03:00:00.000Z',
        writeTime: '2026-08-12T03:00:00.000Z',
      }],
    }
    const store = new BoardStore(() => new Date('2026-08-12T03:01:00.000Z'), initialState)

    const card = store.createKeyPointCard({
      text: '新結論',
      kind: 'decision',
      sourceIds: [],
    })

    expect(card.id).toBe('card-2')
    expect(store.getBoard().elements.map(({ id }) => id)).toEqual(['card-1', 'card-2'])
    expect(store.getBoard().checkpoints.map(({ id }) => id)).toEqual([
      'checkpoint-card-1',
      'checkpoint-card-2',
    ])
  })

  it('rolls back only a key-point card created in the current store session', () => {
    const restored: BoardState = {
      elements: [{
        id: 'card-1', kind: 'decision', text: '既有結論', sourceIds: [],
        createdAt: '2026-08-12T03:00:00.000Z',
      }],
      attachments: [],
      sourceCards: [],
      selections: [],
      checkpoints: [{
        id: 'checkpoint-card-1', reason: 'key-point-card-created',
        eventTime: '2026-08-12T03:00:00.000Z', writeTime: '2026-08-12T03:00:00.000Z',
      }],
    }
    const store = new BoardStore(undefined, restored)
    const created = store.createKeyPointCard({
      text: '尚未持久化', kind: 'question', sourceIds: [],
    })

    store.rollbackKeyPointCard(created.id)
    store.rollbackKeyPointCard('card-1')
    store.undo()

    expect(store.getBoard()).toEqual(restored)
  })

  it('adds and rolls back attachment metadata, source card, and checkpoint as one unit', () => {
    const store = new BoardStore()
    const metadata = createAttachmentMetadata({
      id: 'attachment-1',
      fileName: 'mystery',
      mimeType: '',
      size: 0,
      sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      importedAt: '2026-08-12T03:00:00.000Z',
      writtenAt: '2026-08-12T03:00:01.000Z',
    })
    const card = createSourceCard('source-1', metadata.id, { x: 10, y: 20 })

    store.addImportedAttachment(metadata, card)
    expect(store.getBoard()).toMatchObject({
      attachments: [{ id: 'attachment-1' }],
      sourceCards: [{ id: 'source-1' }],
      checkpoints: [{
        id: 'checkpoint-source-1',
        reason: 'source-card-created',
        eventTime: '2026-08-12T03:00:00.000Z',
        writeTime: '2026-08-12T03:00:01.000Z',
      }],
    })

    store.rollbackImportedAttachment(metadata.id, card.id)
    expect(store.getBoard()).toEqual({
      elements: [],
      attachments: [],
      sourceCards: [],
      selections: [],
      checkpoints: [],
    })
  })

  it('rejects a duplicate source-card ID before adding its attachment metadata', () => {
    const store = new BoardStore()
    const firstMetadata = createAttachmentMetadata({
      id: 'attachment-1', fileName: 'first', mimeType: '', size: 0, sha256: 'first',
      importedAt: '2026-08-12T03:00:00.000Z', writtenAt: '2026-08-12T03:00:01.000Z',
    })
    const secondMetadata = createAttachmentMetadata({
      id: 'attachment-2', fileName: 'second', mimeType: '', size: 0, sha256: 'second',
      importedAt: '2026-08-12T03:01:00.000Z', writtenAt: '2026-08-12T03:01:01.000Z',
    })
    store.addImportedAttachment(firstMetadata, createSourceCard('source-1', firstMetadata.id, { x: 0, y: 0 }))

    expect(() => store.addImportedAttachment(
      secondMetadata,
      createSourceCard('source-1', secondMetadata.id, { x: 1, y: 1 }),
    )).toThrow('duplicate-source-card-id')
    expect(store.getBoard().attachments.map(({ id }) => id)).toEqual(['attachment-1'])
  })

  it('rejects a source-card checkpoint collision before mutating board state', () => {
    const initialState: BoardState = {
      elements: [],
      attachments: [],
      sourceCards: [],
      selections: [],
      checkpoints: [{
        id: 'checkpoint-source-1',
        reason: 'key-point-card-created',
        eventTime: '2026-08-12T03:00:00.000Z',
        writeTime: '2026-08-12T03:00:00.000Z',
      }],
    }
    const store = new BoardStore(undefined, initialState)
    const metadata = createAttachmentMetadata({
      id: 'attachment-1', fileName: 'new.bin', mimeType: '', size: 1, sha256: 'new',
      importedAt: '2026-08-12T03:01:00.000Z', writtenAt: '2026-08-12T03:01:01.000Z',
    })

    expect(() => store.addImportedAttachment(
      metadata,
      createSourceCard('source-1', metadata.id, { x: 1, y: 1 }),
    )).toThrow('duplicate-source-card-checkpoint-id')
    expect(store.getBoard()).toEqual(initialState)
  })

  it('does not roll back attachment records restored before this store session', () => {
    const metadata = createAttachmentMetadata({
      id: 'attachment-1', fileName: 'existing.bin', mimeType: '', size: 1, sha256: 'existing',
      importedAt: '2026-08-12T03:00:00.000Z', writtenAt: '2026-08-12T03:00:01.000Z',
    })
    const card = createSourceCard('source-1', metadata.id, { x: 1, y: 1 })
    const initialState: BoardState = {
      elements: [],
      attachments: [metadata],
      sourceCards: [card],
      selections: [],
      checkpoints: [{
        id: 'checkpoint-source-1',
        reason: 'source-card-created',
        eventTime: metadata.importedAt,
        writeTime: metadata.writtenAt,
      }],
    }
    const store = new BoardStore(undefined, initialState)

    store.rollbackImportedAttachment(metadata.id, card.id)

    expect(store.getBoard()).toEqual(initialState)
  })

  it('leaves the board unchanged when source-card cloning fails', () => {
    const store = new BoardStore()
    const metadata = createAttachmentMetadata({
      id: 'attachment-1', fileName: 'unsafe.bin', mimeType: '', size: 1, sha256: 'unsafe',
      importedAt: '2026-08-12T03:00:00.000Z', writtenAt: '2026-08-12T03:00:01.000Z',
    })
    const card = createSourceCard('source-1', metadata.id, { x: 1, y: 1 })
    Object.assign(card.position as object, { nonCloneable: () => undefined })
    const before = store.getBoard()

    expect(() => store.addImportedAttachment(metadata, card)).toThrow()

    expect(store.getBoard()).toEqual(before)
  })

  it('updates only the requested source-card preview', () => {
    const firstMetadata = createAttachmentMetadata({
      id: 'attachment-1', fileName: 'first.txt', mimeType: 'text/plain', size: 5, sha256: 'first',
      importedAt: '2026-08-12T03:00:00.000Z', writtenAt: '2026-08-12T03:00:01.000Z',
    })
    const secondMetadata = createAttachmentMetadata({
      id: 'attachment-2', fileName: 'second.txt', mimeType: 'text/plain', size: 6, sha256: 'second',
      importedAt: '2026-08-12T03:01:00.000Z', writtenAt: '2026-08-12T03:01:01.000Z',
    })
    const initialState: BoardState = {
      elements: [{
        id: 'card-1', kind: 'decision', text: 'keep', sourceIds: [],
        createdAt: '2026-08-12T03:00:00.000Z',
      }],
      attachments: [firstMetadata, secondMetadata],
      sourceCards: [
        createSourceCard('source-1', firstMetadata.id, { x: 0, y: 0 }),
        createSourceCard('source-2', secondMetadata.id, { x: 1, y: 1 }),
      ],
      selections: [],
      checkpoints: [],
    }
    const store = new BoardStore(undefined, initialState)
    const before = store.getBoard()

    store.updateSourceCardPreview('source-2', {
      status: 'failed', adapterId: null, adapterVersion: null, errorCode: 'preview-timeout',
    })

    const after = store.getBoard()
    expect(after.sourceCards[0]).toEqual(before.sourceCards[0])
    expect(after.elements).toEqual(before.elements)
    expect(after.sourceCards[1].preview).toEqual({
      status: 'failed', adapterId: null, adapterVersion: null, errorCode: 'preview-timeout',
    })
  })

  it('rejects a preview update for an unknown source card without mutating the board', () => {
    const store = new BoardStore()
    const before = store.getBoard()

    expect(() => store.updateSourceCardPreview('missing', {
      status: 'failed', adapterId: null, adapterVersion: null, errorCode: 'preview-failed',
    })).toThrow('source-card-not-found')
    expect(store.getBoard()).toEqual(before)
  })

  it('leaves the source card unchanged when preview cloning fails', () => {
    const metadata = createAttachmentMetadata({
      id: 'attachment-1', fileName: 'note.txt', mimeType: 'text/plain', size: 2, sha256: 'hash',
      importedAt: '2026-08-12T03:00:00.000Z', writtenAt: '2026-08-12T03:00:01.000Z',
    })
    const store = new BoardStore(undefined, {
      elements: [],
      attachments: [metadata],
      sourceCards: [createSourceCard('source-1', metadata.id, { x: 0, y: 0 })],
      selections: [],
      checkpoints: [],
    })
    const before = store.getBoard()
    const unsafePreview = {
      status: 'failed', adapterId: null, adapterVersion: null, errorCode: () => undefined,
    }

    expect(() => store.updateSourceCardPreview('source-1', unsafePreview as never)).toThrow()
    expect(store.getBoard()).toEqual(before)
  })

  it('stores only an immutable confirmed text selection from a ready source card', () => {
    const metadata = createAttachmentMetadata({
      id: 'attachment-1', fileName: 'note.txt', mimeType: 'text/plain', size: 12, sha256: 'hash',
      importedAt: '2026-08-12T03:00:00.000Z', writtenAt: '2026-08-12T03:00:01.000Z',
    })
    const card = createSourceCard('source-1', metadata.id, { x: 0, y: 0 })
    card.preview = {
      status: 'ready', adapterId: 'native-text', adapterVersion: '1', errorCode: null,
    }
    const store = new BoardStore(() => new Date('2026-08-12T03:10:00.000Z'), {
      elements: [], attachments: [metadata], sourceCards: [card], selections: [], checkpoints: [],
    })

    const selection = store.saveTextSelection('source-1', 'prefix approved suffix', 7, 15)

    expect(selection).toEqual({
      id: expect.stringMatching(/^selection-/),
      sourceCardId: 'source-1',
      start: 7,
      end: 15,
      selectedText: 'approved',
      createdAt: '2026-08-12T03:10:00.000Z',
    })
    selection.selectedText = 'mutated'
    expect(store.getTextSelection(selection.id)?.selectedText).toBe('approved')
  })

  it('rejects a newly selected excerpt above the preview output limit without mutation', () => {
    const metadata = createAttachmentMetadata({
      id: 'attachment-1', fileName: 'note.txt', mimeType: 'text/plain', size: 1, sha256: 'hash',
      importedAt: 'time', writtenAt: 'time',
    })
    const card = createSourceCard('source-1', metadata.id, { x: 0, y: 0 })
    card.preview = { status: 'ready', adapterId: 'native-text', adapterVersion: '1', errorCode: null }
    const store = new BoardStore(undefined, {
      elements: [], attachments: [metadata], sourceCards: [card], selections: [], checkpoints: [],
    })
    const text = 'x'.repeat(DEFAULT_PREVIEW_LIMITS.maxOutputChars + 1)

    expect(() => store.saveTextSelection('source-1', text, 0, text.length))
      .toThrow('selection-output-too-large')
    expect(store.getBoard().selections).toEqual([])
  })

  it('rejects seeded selections above the preview output limit', () => {
    const selectedText = 'x'.repeat(DEFAULT_PREVIEW_LIMITS.maxOutputChars + 1)

    expect(() => new BoardStore(undefined, {
      elements: [], attachments: [], sourceCards: [],
      selections: [{
        id: 'selection-1', sourceCardId: 'source-1', start: 0, end: selectedText.length,
        selectedText, createdAt: 'time',
      }],
      checkpoints: [],
    })).toThrow('selection-output-too-large')
  })

  it('rejects selection before preview readiness and rejects invalid ranges without mutation', () => {
    const metadata = createAttachmentMetadata({
      id: 'attachment-1', fileName: 'note.txt', mimeType: 'text/plain', size: 4, sha256: 'hash',
      importedAt: '2026-08-12T03:00:00.000Z', writtenAt: '2026-08-12T03:00:01.000Z',
    })
    const store = new BoardStore(undefined, {
      elements: [], attachments: [metadata],
      sourceCards: [createSourceCard('source-1', metadata.id, { x: 0, y: 0 })],
      selections: [], checkpoints: [],
    })

    expect(() => store.saveTextSelection('source-1', 'text', 0, 1))
      .toThrow('source-card-preview-not-ready')
    store.updateSourceCardPreview('source-1', {
      status: 'ready', adapterId: 'native-text', adapterVersion: '1', errorCode: null,
    })
    expect(() => store.saveTextSelection('source-1', 'text', 1, 9))
      .toThrow('selection-out-of-range')
    expect(store.getBoard().selections).toEqual([])
  })

  it('updates collapsed state and returns cloned source and attachment records', () => {
    const metadata = createAttachmentMetadata({
      id: 'attachment-1', fileName: 'note.txt', mimeType: 'text/plain', size: 4, sha256: 'hash',
      importedAt: '2026-08-12T03:00:00.000Z', writtenAt: '2026-08-12T03:00:01.000Z',
    })
    const store = new BoardStore(undefined, {
      elements: [], attachments: [metadata],
      sourceCards: [createSourceCard('source-1', metadata.id, { x: 0, y: 0 })],
      selections: [], checkpoints: [],
    })

    store.setSourceCardCollapsed('source-1', false)
    const card = store.getSourceCard('source-1')!
    const attachment = store.getAttachment('attachment-1')!
    card.collapsed = true
    attachment.fileName = 'mutated'

    expect(store.getSourceCard('source-1')?.collapsed).toBe(false)
    expect(store.getAttachment('attachment-1')?.fileName).toBe('note.txt')
    expect(() => store.setSourceCardCollapsed('missing', false)).toThrow('source-card-not-found')
  })
})

it('removes queued source cards and their references with rollback, retaining attachment metadata',()=>{
 const state:BoardState={attachments:[{id:'asset'} as any],sourceCards:[createSourceCard('source','asset',{x:0,y:0})],selections:[{id:'selection',sourceCardId:'source',selectedText:'hello',start:0,end:5,createdAt:'2026-10-20'}],elements:[{id:'note',kind:'todo',text:'hello',sourceIds:['source','selection','other'],createdAt:'2026-10-20'}],checkpoints:[]}
 state.sourceCards[0].preview.status='queued'
 const store=new BoardStore(undefined,state),rollback=store.removeSourceCard('source')
 expect(store.getBoard().sourceCards).toEqual([])
 expect(store.getBoard().selections).toEqual([])
 expect(store.getBoard().elements[0].sourceIds).toEqual(['other'])
 expect(store.getBoard().attachments).toEqual(state.attachments)
 rollback();expect(store.getBoard()).toEqual(state)
})
