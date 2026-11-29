import { describe, expect, it, vi } from 'vitest'
import { BoardStore } from '../board/boardStore'
import { DEFAULT_PREVIEW_LIMITS } from '../preview/previewTypes'
import { SourceCardBridge } from './sourceCardBridge'

function seededStoreWithReadyTextSelection(fileName = 'note.txt'): BoardStore {
  return new BoardStore(() => new Date('2026-08-12T11:00:00+08:00'), {
    elements: [],
    attachments: [{
      id: 'attachment-1',
      fileName,
      mimeType: 'text/plain',
      extension: 'txt',
      size: 27,
      sha256: 'fixture-sha256',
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
        status: 'ready',
        adapterId: 'native-text',
        adapterVersion: '1',
        errorCode: null,
      },
    }],
    selections: [{
      id: 'selection-1',
      sourceCardId: 'source-1',
      start: 7,
      end: 15,
      selectedText: 'selected',
      createdAt: '2026-08-12T03:10:00.000Z',
    }],
    checkpoints: [],
  })
}

describe('SourceCardBridge', () => {
  it('returns only allowlisted metadata for a source-card ID', () => {
    const bridge = new SourceCardBridge(seededStoreWithReadyTextSelection())

    const result = bridge.getSourceCardMetadata({ sourceCardId: 'source-1' })

    expect(result).toEqual({
      sourceCardId: 'source-1',
      attachmentId: 'attachment-1',
      fileName: 'note.txt',
      mimeType: 'text/plain',
      extension: 'txt',
      size: 27,
      sha256: 'fixture-sha256',
      previewStatus: 'ready',
    })
    expect(Object.keys(result)).toEqual([
      'sourceCardId',
      'attachmentId',
      'fileName',
      'mimeType',
      'extension',
      'size',
      'sha256',
      'previewStatus',
    ])
    expect(JSON.stringify(result)).not.toMatch(/storageRef|indexeddb:|objectUrl|blob:|ArrayBuffer/)
  })

  it('returns only a board-owned explicit selection, never surrounding text', () => {
    const bridge = new SourceCardBridge(seededStoreWithReadyTextSelection())

    const result = bridge.readTextSelection({ selectionId: 'selection-1' })

    expect(result).toEqual({
      selectionId: 'selection-1',
      sourceCardId: 'source-1',
      text: 'selected',
      start: 7,
      end: 15,
    })
    expect(Object.keys(result)).toEqual(['selectionId', 'sourceCardId', 'text', 'start', 'end'])
    expect(JSON.stringify(result)).not.toContain('prefix selected suffix')
  })

  it('refuses an oversized stored selection at the bridge output boundary', () => {
    const store = seededStoreWithReadyTextSelection()
    vi.spyOn(store, 'getTextSelection').mockReturnValue({
      id: 'selection-1', sourceCardId: 'source-1', start: 0,
      end: DEFAULT_PREVIEW_LIMITS.maxOutputChars + 1,
      selectedText: 'x'.repeat(DEFAULT_PREVIEW_LIMITS.maxOutputChars + 1), createdAt: 'time',
    })
    const bridge = new SourceCardBridge(store)

    expect(() => bridge.readTextSelection({ selectionId: 'selection-1' }))
      .toThrow('selection-output-too-large')
  })

  it.each([
    null,
    [],
    {},
    { sourceCardId: '' },
    { sourceCardId: 'source-1', path: 'C:\\Users\\TestUser\\secret.txt' },
    { attachmentId: 'attachment-1' },
    { sourceCardId: 'file:///C:/secret.txt' },
    { sourceCardId: '\\\\server\\share\\secret.txt' },
    { sourceCardId: '../secret.txt' },
    { sourceCardId: 'C:\\secret.txt' },
    { sourceCardId: ' source-1' },
    { sourceCardId: 'source-1\u0000' },
    { sourceCardId: 's'.repeat(257) },
  ])('rejects invalid metadata requests before lookup: %j', (request) => {
    const store = seededStoreWithReadyTextSelection()
    const lookup = vi.spyOn(store, 'getSourceCard')
    const bridge = new SourceCardBridge(store)

    expect(() => bridge.getSourceCardMetadata(request)).toThrow('invalid-metadata-request')
    expect(lookup).not.toHaveBeenCalled()
  })

  it.each([
    null,
    [],
    {},
    { selectionId: '' },
    { sourceCardId: 'source-1' },
    { attachmentId: 'attachment-1' },
    { start: 7, end: 15 },
    { selectionId: 'selection-1', start: 7, end: 15 },
    { selectionId: 'file:///C:/secret.txt' },
    { selectionId: '\\\\server\\share\\secret.txt' },
    { selectionId: '../secret.txt' },
    { selectionId: 'C:\\secret.txt' },
    { selectionId: ' selection-1' },
    { selectionId: 'selection-1\u0000' },
    { selectionId: 's'.repeat(257) },
  ])('rejects invalid selection requests before lookup: %j', (request) => {
    const store = seededStoreWithReadyTextSelection()
    const lookup = vi.spyOn(store, 'getTextSelection')
    const bridge = new SourceCardBridge(store)

    expect(() => bridge.readTextSelection(request)).toThrow('invalid-selection-request')
    expect(lookup).not.toHaveBeenCalled()
  })

  it.each([
    ['metadata', 'invalid-metadata-request', (bridge: SourceCardBridge, request: unknown) =>
      bridge.getSourceCardMetadata(request)],
    ['selection', 'invalid-selection-request', (bridge: SourceCardBridge, request: unknown) =>
      bridge.readTextSelection(request)],
  ] as const)('normalizes hostile Proxy reflection failures for %s requests', (_label, errorCode, call) => {
    const bridge = new SourceCardBridge(seededStoreWithReadyTextSelection())
    const privateError = new Error('proxy-private-detail')
    const ownKeysProxy = new Proxy({}, { ownKeys: () => { throw privateError } })
    const expectedKey = _label === 'metadata' ? 'sourceCardId' : 'selectionId'
    const descriptorProxy = new Proxy({}, {
      ownKeys: () => [expectedKey],
      getOwnPropertyDescriptor: () => { throw privateError },
    })

    expect(() => call(bridge, ownKeysProxy)).toThrow(errorCode)
    expect(() => call(bridge, ownKeysProxy)).not.toThrow('proxy-private-detail')
    expect(() => call(bridge, descriptorProxy)).toThrow(errorCode)
    expect(() => call(bridge, descriptorProxy)).not.toThrow('proxy-private-detail')
  })

  it.each([
    ['metadata', 'invalid-metadata-request', (bridge: SourceCardBridge, request: unknown) =>
      bridge.getSourceCardMetadata(request)],
    ['selection', 'invalid-selection-request', (bridge: SourceCardBridge, request: unknown) =>
      bridge.readTextSelection(request)],
  ] as const)('normalizes revoked Proxy shape checks for %s requests', (_label, errorCode, call) => {
    const bridge = new SourceCardBridge(seededStoreWithReadyTextSelection())
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()

    expect(() => call(bridge, proxy)).toThrow(errorCode)
    expect(() => call(bridge, proxy)).not.toThrow(TypeError)
  })

  it('distinguishes valid but unknown board-owned IDs from invalid request shapes', () => {
    const bridge = new SourceCardBridge(seededStoreWithReadyTextSelection())

    expect(() => bridge.getSourceCardMetadata({ sourceCardId: 'source-unknown' }))
      .toThrow('source-card-not-found')
    expect(() => bridge.readTextSelection({ selectionId: 'selection-unknown' }))
      .toThrow('selection-not-found')
  })

  it('fails closed when a source card has no attachment metadata', () => {
    const store = seededStoreWithReadyTextSelection()
    vi.spyOn(store, 'getAttachment').mockReturnValue(null)
    const bridge = new SourceCardBridge(store)

    expect(() => bridge.getSourceCardMetadata({ sourceCardId: 'source-1' }))
      .toThrow('attachment-metadata-not-found')
  })

  it.each([
    '',
    ' note.txt',
    'note.txt ',
    'note\u0000.txt',
    'C:secret.txt',
    '\\\\server\\share\\note.txt',
    'folder/note.txt',
    'file:secret.txt',
    '..',
  ])('fails closed instead of returning unsafe stored file metadata: %j', (fileName) => {
    const bridge = new SourceCardBridge(seededStoreWithReadyTextSelection(fileName))

    expect(() => bridge.getSourceCardMetadata({ sourceCardId: 'source-1' }))
      .toThrow('attachment-metadata-unsafe')
  })

  it('rejects a stale selection whose source card is no longer board-owned', () => {
    const initial = seededStoreWithReadyTextSelection().getBoard()
    initial.sourceCards = []
    const store = new BoardStore(() => new Date('2026-08-12T11:00:00+08:00'), initial)
    const sourceLookup = vi.spyOn(store, 'getSourceCard')
    const bridge = new SourceCardBridge(store)

    expect(() => bridge.readTextSelection({ selectionId: 'selection-1' }))
      .toThrow('selection-source-card-not-found')
    expect(sourceLookup).toHaveBeenCalledOnce()
    expect(sourceLookup).toHaveBeenCalledWith('source-1')
  })
})
