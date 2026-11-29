import { describe, expect, it } from 'vitest'
import { DEFAULT_PREVIEW_LIMITS } from '../preview/previewTypes'
import { canonicalizeBoardState, loadBoard, saveBoard } from './boardPersistence'

describe('board persistence', () => {
  it('reads early v2 boards without selections without rewriting the original', () => {
    const board = { elements: [], attachments: [], sourceCards: [], checkpoints: [] }
    const serialized = JSON.stringify({ version: 2, board })
    const storage = new Map([['discussion-whiteboard.board.v2', serialized]])
    expect(loadBoard(storage)).toEqual({ ...board, selections: [] })
    expect(storage.get('discussion-whiteboard.board.v2')).toBe(serialized)
    expect(() => canonicalizeBoardState(board)).toThrow('unsupported-board-state')
  })
  it.each([null, {}, 'invalid'])('rejects malformed explicit legacy selections: %s', selections => {
    const board = { elements: [], attachments: [], sourceCards: [], checkpoints: [], selections }
    expect(() => loadBoard(new Map([['discussion-whiteboard.board.v2', JSON.stringify({ version: 2, board })]])))
      .toThrow('unsupported-board-state')
  })
  const emptyBoard = () => ({
    elements: [], attachments: [], sourceCards: [], selections: [], checkpoints: [],
  })
  const previewBoard = (preview: Record<string, unknown>) => ({
    ...emptyBoard(),
    attachments: [{
      id: 'attachment-1', fileName: 'note.txt', mimeType: 'text/plain', extension: 'txt',
      size: 4, sha256: 'hash', importedAt: 'time', writtenAt: 'time',
      storageRef: 'indexeddb:attachments:attachment-1',
    }],
    sourceCards: [{
      id: 'source-1', attachmentId: 'attachment-1', collapsed: true,
      position: { x: 0, y: 0 }, annotationIds: [], preview,
    }],
  })

  describe('canonicalizeBoardState', () => {
    const validBoard = () => ({
      ...emptyBoard(),
      attachments: [{
        id: 'attachment-1', fileName: 'note.txt', mimeType: 'text/plain', extension: 'txt',
        size: 4, sha256: 'hash', importedAt: 'time', writtenAt: 'time',
        storageRef: 'indexeddb:attachments:attachment-1',
      }],
      sourceCards: [{
        id: 'source-1', attachmentId: 'attachment-1', collapsed: false,
        position: { x: 4, y: 8 }, annotationIds: [],
        preview: {
          status: 'ready' as const, adapterId: 'native-text', adapterVersion: '1', errorCode: null,
        },
      }],
      selections: [{
        id: 'selection-1', sourceCardId: 'source-1', start: 0, end: 4,
        selectedText: 'text', createdAt: 'time',
      }],
    })

    it('projects an exact clean clone of a valid board', () => {
      const board = validBoard()

      const canonical = canonicalizeBoardState(board)

      expect(canonical).toEqual(board)
      expect(canonical).not.toBe(board)
      expect(canonical.attachments).not.toBe(board.attachments)
      expect(canonical.sourceCards[0]).not.toBe(board.sourceCards[0])
    })

    it('rejects invalid board relationships with the stable error', () => {
      const board = validBoard()
      board.selections[0].sourceCardId = 'missing-source'

      expect(() => canonicalizeBoardState(board)).toThrow('unsupported-board-state')
    })

    it.each([
      ['connector token', { connectorToken: 'secret' }],
      ['preview object URL', { previewObjectUrl: 'blob:unsafe' }],
    ])('rejects a sensitive runtime-only extra: %s', (_label, extra) => {
      expect(() => canonicalizeBoardState({ ...validBoard(), ...extra }))
        .toThrow('unsupported-board-state')
    })

    it('rejects binary values before projection', () => {
      expect(() => canonicalizeBoardState({ ...validBoard(), bytes: new Uint8Array([1]) }))
        .toThrow('board-state-contains-binary')
    })

    it('is the validation boundary used by saveBoard', () => {
      const storage = new Map<string, string>()

      expect(() => saveBoard(storage, { ...validBoard(), connectorToken: 'secret' } as never))
        .toThrow('unsupported-board-state')
      expect(storage.size).toBe(0)
    })
  })

  it('round-trips a board and returns an empty board for missing storage', () => {
    const storage = new Map<string, string>()
    const board = {
      elements: [{ id: 'card-1', kind: 'todo' as const, text: '驗收 MCP 閉環', sourceIds: [], createdAt: '2026-08-09T18:10:00.000Z' }],
      attachments: [],
      sourceCards: [],
      selections: [],
      checkpoints: [],
    }

    saveBoard(storage, board)

    expect(loadBoard(storage)).toEqual(board)
    expect(loadBoard(new Map())).toEqual({
      elements: [],
      attachments: [],
      sourceCards: [],
      selections: [],
      checkpoints: [],
    })
  })

  it('round-trips v2 source-card state without binary payloads', () => {
    const storage = new Map<string, string>()
    const board = {
      elements: [],
      attachments: [{
        id: 'attachment-1',
        fileName: 'unknown.bin',
        mimeType: '',
        extension: 'bin',
        size: 1,
        sha256: '00',
        importedAt: '2026-08-12T03:00:00.000Z',
        writtenAt: '2026-08-12T03:00:01.000Z',
        storageRef: 'indexeddb:attachments:attachment-1',
      }],
      sourceCards: [{
        id: 'source-1',
        attachmentId: 'attachment-1',
        collapsed: true,
        position: { x: 4, y: 8 },
        annotationIds: [],
        preview: {
          status: 'unavailable' as const,
          adapterId: null,
          adapterVersion: null,
          errorCode: null,
        },
      }],
      selections: [],
      checkpoints: [],
    }

    saveBoard(storage, board)

    const serialized = storage.get('discussion-whiteboard.board.v2')
    expect(serialized).toBeDefined()
    expect(JSON.parse(serialized!)).toMatchObject({ version: 2 })
    expect(loadBoard(storage)).toEqual(board)
    expect(serialized).not.toContain('data:')
  })

  it('persists only canonical preview metadata and explicit selections', () => {
    const storage = new Map<string, string>()
    const board = {
      elements: [],
      attachments: [{
        id: 'attachment-1',
        fileName: 'note.txt',
        mimeType: 'text/plain',
        extension: 'txt',
        size: 16,
        sha256: 'hash',
        importedAt: '2026-08-12T03:00:00.000Z',
        writtenAt: '2026-08-12T03:00:01.000Z',
        storageRef: 'indexeddb:attachments:attachment-1',
      }],
      sourceCards: [{
        id: 'source-1',
        attachmentId: 'attachment-1',
        collapsed: false,
        position: { x: 0, y: 0 },
        annotationIds: [],
        preview: {
          status: 'ready' as const,
          adapterId: 'native-text',
          adapterVersion: '1',
          errorCode: null,
          text: 'alpha beta gamma',
          objectUrl: 'blob:stale-preview',
        },
      }],
      selections: [{
        id: 'selection-1',
        sourceCardId: 'source-1',
        start: 6,
        end: 10,
        selectedText: 'beta',
        createdAt: '2026-08-12T03:10:00.000Z',
      }],
      checkpoints: [],
      fullAttachmentText: 'alpha beta gamma',
    }

    saveBoard(storage, board)

    const serialized = storage.get('discussion-whiteboard.board.v2')
    expect(serialized).toBeDefined()
    expect(serialized).not.toContain('alpha beta gamma')
    expect(serialized).not.toContain('blob:')
    expect(loadBoard(storage)).toEqual({
      elements: board.elements,
      attachments: board.attachments,
      sourceCards: [{
        ...board.sourceCards[0],
        preview: {
          status: 'ready',
          adapterId: 'native-text',
          adapterVersion: '1',
          errorCode: null,
        },
      }],
      selections: board.selections,
      checkpoints: board.checkpoints,
    })
  })

  it.each([
    ['ready adapter', { status: 'ready', adapterId: 'other', adapterVersion: '1', errorCode: null }],
    ['ready version', { status: 'ready', adapterId: 'native-text', adapterVersion: '2', errorCode: null }],
    ['ready error', { status: 'ready', adapterId: 'native-text', adapterVersion: '1', errorCode: 'preview-failed' }],
    ['queued metadata', { status: 'queued', adapterId: 'native-text', adapterVersion: '1', errorCode: null }],
    ['unavailable metadata', { status: 'unavailable', adapterId: null, adapterVersion: null, errorCode: 'preview-failed' }],
    ['failed adapter', { status: 'failed', adapterId: 'native-text', adapterVersion: null, errorCode: 'preview-failed' }],
    ['failed missing error', { status: 'failed', adapterId: null, adapterVersion: null, errorCode: null }],
    ['failed invalid error name', { status: 'failed', adapterId: null, adapterVersion: null, errorCode: 'Private Error!' }],
  ])('rejects invalid preview state invariants: %s', (_label, preview) => {
    const board = previewBoard(preview)
    const storage = new Map<string, string>([[
      'discussion-whiteboard.board.v2', JSON.stringify({ version: 2, board }),
    ]])

    expect(() => loadBoard(storage)).toThrow('unsupported-board-state')
  })

  it.each([
    ['blob URL', 'blob:private-preview'],
    ['data URL', 'data:text/plain,private'],
    ['control', 'preview\u0000failed'],
    ['bidi', 'preview-\u202efailed'],
    ['overlong', `preview-${'x'.repeat(80)}`],
  ])('rejects unsafe preview metadata without overwriting storage: %s', (_label, errorCode) => {
    const storage = new Map<string, string>([['discussion-whiteboard.board.v2', 'sentinel']])

    expect(() => saveBoard(storage, previewBoard({
      status: 'failed', adapterId: null, adapterVersion: null, errorCode,
    }) as never)).toThrow()
    expect(storage.get('discussion-whiteboard.board.v2')).toBe('sentinel')

    storage.set('discussion-whiteboard.board.v2', JSON.stringify({
      version: 2,
      board: previewBoard({ status: 'failed', adapterId: null, adapterVersion: null, errorCode }),
    }))
    expect(() => loadBoard(storage)).toThrow('unsupported-board-state')
  })

  it('rejects a persisted selection widened beyond its selected text', () => {
    const board = {
      elements: [],
      attachments: [{
        id: 'attachment-1', fileName: 'note.txt', mimeType: 'text/plain', extension: 'txt',
        size: 16, sha256: 'hash', importedAt: 'time', writtenAt: 'time',
        storageRef: 'indexeddb:attachments:attachment-1',
      }],
      sourceCards: [{
        id: 'source-1', attachmentId: 'attachment-1', collapsed: false,
        position: { x: 0, y: 0 }, annotationIds: [],
        preview: { status: 'ready', adapterId: 'native-text', adapterVersion: '1', errorCode: null },
      }],
      selections: [{
        id: 'selection-1', sourceCardId: 'source-1', start: 6, end: 100,
        selectedText: 'beta', createdAt: 'time',
      }],
      checkpoints: [],
    }
    const storage = new Map<string, string>([[
      'discussion-whiteboard.board.v2', JSON.stringify({ version: 2, board }),
    ]])

    expect(() => loadBoard(storage)).toThrow('unsupported-board-state')
  })

  it('rejects a persisted selection above the preview output limit', () => {
    const selectedText = 'x'.repeat(DEFAULT_PREVIEW_LIMITS.maxOutputChars + 1)
    const board = {
      ...previewBoard({
        status: 'ready', adapterId: 'native-text', adapterVersion: '1', errorCode: null,
      }),
      selections: [{
        id: 'selection-1', sourceCardId: 'source-1', start: 0, end: selectedText.length,
        selectedText, createdAt: 'time',
      }],
    }
    const storage = new Map<string, string>([[
      'discussion-whiteboard.board.v2', JSON.stringify({ version: 2, board }),
    ]])

    expect(() => loadBoard(storage)).toThrow('unsupported-board-state')
  })

  it.each([
    ['duplicate attachment IDs', {
      attachments: [
        {
          id: 'attachment-1', fileName: 'a.bin', mimeType: '', extension: 'bin', size: 1,
          sha256: '00', importedAt: 'time', writtenAt: 'time',
          storageRef: 'indexeddb:attachments:attachment-1',
        },
        {
          id: 'attachment-1', fileName: 'b.bin', mimeType: '', extension: 'bin', size: 1,
          sha256: '11', importedAt: 'time', writtenAt: 'time',
          storageRef: 'indexeddb:attachments:attachment-1',
        },
      ],
    }],
    ['duplicate source-card IDs', {
      attachments: [{
        id: 'attachment-1', fileName: 'a.bin', mimeType: '', extension: 'bin', size: 1,
        sha256: '00', importedAt: 'time', writtenAt: 'time',
        storageRef: 'indexeddb:attachments:attachment-1',
      }],
      sourceCards: [
        {
          id: 'source-1', attachmentId: 'attachment-1', collapsed: true,
          position: { x: 0, y: 0 }, annotationIds: [],
          preview: { status: 'unavailable', adapterId: null, adapterVersion: null, errorCode: null },
        },
        {
          id: 'source-1', attachmentId: 'attachment-1', collapsed: true,
          position: { x: 1, y: 1 }, annotationIds: [],
          preview: { status: 'unavailable', adapterId: null, adapterVersion: null, errorCode: null },
        },
      ],
    }],
    ['duplicate element IDs', {
      elements: [
        { id: 'card-1', kind: 'todo', text: 'a', sourceIds: [], createdAt: 'time' },
        { id: 'card-1', kind: 'question', text: 'b', sourceIds: [], createdAt: 'time' },
      ],
    }],
    ['duplicate checkpoint IDs', {
      checkpoints: [
        { id: 'checkpoint-1', reason: 'key-point-card-created', eventTime: 'time', writeTime: 'time' },
        { id: 'checkpoint-1', reason: 'source-card-created', eventTime: 'time', writeTime: 'time' },
      ],
    }],
  ])('rejects invalid board relationships: %s', (_label, patch) => {
    const board = { ...emptyBoard(), ...patch }
    const storage = new Map<string, string>([
      ['discussion-whiteboard.board.v2', JSON.stringify({ version: 2, board })],
    ])

    expect(() => loadBoard(storage)).toThrow('unsupported-board-state')
  })

  it('rejects a source card whose attachment metadata is missing', () => {
    const board = {
      ...emptyBoard(),
      sourceCards: [{
        id: 'source-1', attachmentId: 'missing', collapsed: true,
        position: { x: 0, y: 0 }, annotationIds: [],
        preview: { status: 'unavailable', adapterId: null, adapterVersion: null, errorCode: null },
      }],
    }
    const storage = new Map<string, string>([
      ['discussion-whiteboard.board.v2', JSON.stringify({ version: 2, board })],
    ])

    expect(() => loadBoard(storage)).toThrow('unsupported-board-state')
  })

  it('rejects a selection with extra or sensitive keys', () => {
    const board = {
      ...emptyBoard(),
      attachments: [{
        id: 'attachment-1', fileName: 'note.txt', mimeType: 'text/plain', extension: 'txt',
        size: 8, sha256: 'hash', importedAt: 'time', writtenAt: 'time',
        storageRef: 'indexeddb:attachments:attachment-1',
      }],
      sourceCards: [{
        id: 'source-1', attachmentId: 'attachment-1', collapsed: false,
        position: { x: 0, y: 0 }, annotationIds: [],
        preview: { status: 'ready', adapterId: 'native-text', adapterVersion: '1', errorCode: null },
      }],
      selections: [{
        id: 'selection-1', sourceCardId: 'source-1', start: 0, end: 4,
        selectedText: 'safe', createdAt: 'time', fullText: 'safe secret',
      }],
    }
    const storage = new Map<string, string>([[
      'discussion-whiteboard.board.v2', JSON.stringify({ version: 2, board }),
    ]])

    expect(() => loadBoard(storage)).toThrow('unsupported-board-state')
  })

  it('rejects non-canonical attachment storage references', () => {
    const board = {
      ...emptyBoard(),
      attachments: [{
        id: 'attachment-1', fileName: 'a.bin', mimeType: '', extension: 'bin', size: 1,
        sha256: '00', importedAt: 'time', writtenAt: 'time', storageRef: 'other:attachment-1',
      }],
    }
    const storage = new Map<string, string>([
      ['discussion-whiteboard.board.v2', JSON.stringify({ version: 2, board })],
    ])

    expect(() => loadBoard(storage)).toThrow('unsupported-board-state')
  })

  it.each([
    ['Blob', { nested: [{ payload: new Blob(['secret']) }] }],
    ['ArrayBuffer', { nested: { payload: new ArrayBuffer(2) } }],
    ['ArrayBuffer view', { nested: { payload: new Uint8Array([1, 2]) } }],
  ])('rejects a recursively nested %s instead of serializing it', (_label, binaryValue) => {
    const storage = new Map<string, string>()
    const invalid = {
      elements: [],
      attachments: [],
      sourceCards: [],
      selections: [],
      checkpoints: [],
      binaryValue,
    }

    expect(() => saveBoard(storage, invalid as never)).toThrow('board-state-contains-binary')
    expect(storage.size).toBe(0)
  })

  it.each([
    ['data:application/octet-stream;base64,c2VjcmV0'],
    ['DATA:application/octet-stream;base64,c2VjcmV0'],
  ])('rejects a recursively nested data URL before overwriting storage: %s', (dataUrl) => {
    const storageKey = 'discussion-whiteboard.board.v2'
    const storage = new Map<string, string>([[storageKey, 'sentinel']])
    const invalid = {
      elements: [],
      attachments: [],
      sourceCards: [],
      selections: [],
      checkpoints: [],
      nested: [{ payload: dataUrl }],
    }

    expect(() => saveBoard(storage, invalid as never)).toThrow('board-state-contains-binary')
    expect(storage.get(storageKey)).toBe('sentinel')
  })

  it('allows ordinary text that mentions data: after the start of the string', () => {
    const storage = new Map<string, string>()
    const board = {
      elements: [{
        id: 'card-1',
        kind: 'todo' as const,
        text: 'Discuss whether data: URLs should be supported later',
        sourceIds: [],
        createdAt: '2026-08-12T03:00:00.000Z',
      }],
      attachments: [],
      sourceCards: [],
      selections: [],
      checkpoints: [],
    }

    saveBoard(storage, board)

    expect(loadBoard(storage)).toEqual(board)
  })

  it.each([
    ['leading whitespace', ' \r\n\tdata:application/octet-stream;base64,c2VjcmV0'],
    ['leading control characters', '\u0000\u001fdata:application/octet-stream;base64,c2VjcmV0'],
  ])('rejects a %s data URL before overwriting storage', (_label, dataUrl) => {
    const storageKey = 'discussion-whiteboard.board.v2'
    const storage = new Map<string, string>([[storageKey, 'sentinel']])
    const invalid = { ...emptyBoard(), nested: { dataUrl } }

    expect(() => saveBoard(storage, invalid as never)).toThrow('board-state-contains-binary')
    expect(storage.get(storageKey)).toBe('sentinel')
  })

  it.each([
    ['URL object', new URL('data:application/octet-stream;base64,c2VjcmV0')],
    ['boxed String', new String('data:application/octet-stream;base64,c2VjcmV0')],
  ])('rejects a non-plain %s before overwriting storage', (_label, value) => {
    const storageKey = 'discussion-whiteboard.board.v2'
    const storage = new Map<string, string>([[storageKey, 'sentinel']])

    expect(() => saveBoard(storage, { ...emptyBoard(), value } as never))
      .toThrow('unsupported-board-state')
    expect(storage.get(storageKey)).toBe('sentinel')
  })

  it.each(['own', 'inherited'])('rejects %s toJSON without executing it', (placement) => {
    let calls = 0
    const toJSON = () => {
      calls += 1
      return 'safe-looking'
    }
    const value = placement === 'own'
      ? { toJSON }
      : Object.create({ toJSON }) as object
    const storage = new Map<string, string>()

    expect(() => saveBoard(storage, { ...emptyBoard(), value } as never))
      .toThrow('unsupported-board-state')
    expect(calls).toBe(0)
    expect(storage.size).toBe(0)
  })

  it('rejects an accessor property without invoking its getter', () => {
    let calls = 0
    const value = Object.defineProperty({}, 'secret', {
      enumerable: true,
      get: () => {
        calls += 1
        return 'data:application/octet-stream;base64,c2VjcmV0'
      },
    })

    expect(() => saveBoard(new Map(), { ...emptyBoard(), value } as never))
      .toThrow('unsupported-board-state')
    expect(calls).toBe(0)
  })

  it.each(['cyclic', 'too deep'])('rejects an unsafe %s graph with a stable error', (kind) => {
    const value: Record<string, unknown> = {}
    if (kind === 'cyclic') {
      value.self = value
    } else {
      let cursor = value
      for (let index = 0; index < 66; index += 1) {
        cursor.next = {}
        cursor = cursor.next as Record<string, unknown>
      }
    }

    expect(() => saveBoard(new Map(), { ...emptyBoard(), value } as never))
      .toThrow('unsupported-board-state')
  })

  it('supports a Storage-shaped object and does not overwrite it after a failed save', () => {
    const values = new Map<string, string>()
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value) },
    }
    saveBoard(storage, emptyBoard())
    const sentinel = values.get('discussion-whiteboard.board.v2')

    expect(loadBoard(storage)).toEqual(emptyBoard())
    expect(() => saveBoard(storage, { ...emptyBoard(), value: new Blob(['secret']) } as never))
      .toThrow('board-state-contains-binary')
    expect(values.get('discussion-whiteboard.board.v2')).toBe(sentinel)
  })

  it('rejects an unsupported stored envelope version', () => {
    const storage = new Map<string, string>([
      ['discussion-whiteboard.board.v2', JSON.stringify({ version: 1, board: {} })],
    ])

    expect(() => loadBoard(storage)).toThrow('unsupported-board-state')
  })

  it('rejects a v2 envelope without board state', () => {
    const storage = new Map<string, string>([
      ['discussion-whiteboard.board.v2', JSON.stringify({ version: 2 })],
    ])

    expect(() => loadBoard(storage)).toThrow('unsupported-board-state')
  })

  it('rejects a non-object stored JSON value with the persistence error', () => {
    const storage = new Map<string, string>([
      ['discussion-whiteboard.board.v2', 'null'],
    ])

    expect(() => loadBoard(storage)).toThrow('unsupported-board-state')
  })

  it.each([
    ['empty JSON', ''],
    ['broken JSON', '{'],
    ['board string', JSON.stringify({ version: 2, board: 'invalid' })],
    ['board array', JSON.stringify({ version: 2, board: [] })],
    ['missing board arrays', JSON.stringify({ version: 2, board: { elements: [] } })],
    ['wrong board field type', JSON.stringify({
      version: 2,
      board: { ...emptyBoard(), checkpoints: 'invalid' },
    })],
    ['injected data URL', JSON.stringify({
      version: 2,
      board: { ...emptyBoard(), elements: [{
        id: 'card-1', kind: 'todo', text: ' data:text/plain,secret', sourceIds: [],
        createdAt: '2026-08-12T03:00:00.000Z',
      }] },
    })],
  ])('rejects unsafe stored input with a stable error: %s', (_label, serialized) => {
    const storage = new Map<string, string>([
      ['discussion-whiteboard.board.v2', serialized],
    ])

    expect(() => loadBoard(storage)).toThrow('unsupported-board-state')
  })

  it.each([
    ['element primitive', {
      elements: [{ id: 1, kind: 'todo', text: 'text', sourceIds: [], createdAt: 'time' }],
    }],
    ['element enum', {
      elements: [{ id: 'id', kind: 'invalid', text: 'text', sourceIds: [], createdAt: 'time' }],
    }],
    ['element sourceIds', {
      elements: [{ id: 'id', kind: 'todo', text: 'text', sourceIds: [1], createdAt: 'time' }],
    }],
    ['attachment', {
      attachments: [{
        id: 'id', fileName: 'file', mimeType: '', extension: null, size: -1, sha256: 'hash',
        importedAt: 'time', writtenAt: 'time', storageRef: 'ref',
      }],
    }],
    ['source card position', {
      sourceCards: [{
        id: 'id', attachmentId: 'attachment', collapsed: true, position: { x: '4', y: 8 },
        annotationIds: [], preview: {
          status: 'unavailable', adapterId: null, adapterVersion: null, errorCode: null,
        },
      }],
    }],
    ['source card preview', {
      sourceCards: [{
        id: 'id', attachmentId: 'attachment', collapsed: true, position: { x: 4, y: 8 },
        annotationIds: [], preview: {
          status: 'invalid', adapterId: null, adapterVersion: null, errorCode: null,
        },
      }],
    }],
    ['checkpoint', {
      checkpoints: [{ id: 'id', reason: 'invalid', eventTime: 'time', writeTime: 'time' }],
    }],
  ])('rejects invalid nested BoardState shape: %s', (_label, patch) => {
    const board = { ...emptyBoard(), ...patch }
    const storage = new Map<string, string>([
      ['discussion-whiteboard.board.v2', JSON.stringify({ version: 2, board })],
    ])

    expect(() => loadBoard(storage)).toThrow('unsupported-board-state')
  })

  it('propagates a storage read failure unchanged', () => {
    const failure = new Error('storage-read-failed')
    const storage = {
      getItem: () => { throw failure },
      setItem: () => undefined,
    }

    expect(() => loadBoard(storage)).toThrow(failure)
  })
})
