import { describe, expect, it } from 'vitest'
import { createAttachmentMetadata, createSourceCard } from '../attachments/attachmentTypes'
import { BoardStore, type BoardState } from '../board/boardStore'
import { encodeWorkspaceSnapshot } from '../board/workspaceCodec'
import type { PersistedExcalidrawElement, StoredWorkspaceSnapshot } from '../board/workspaceTypes'
import {
  checkpointSemanticStatesEqual,
  createCheckpointSemanticState,
} from './checkpointSemanticState'

const stamp = new Date('2026-09-09T00:00:00.000Z')

function element(id: string, x: number, y: number, text = id): PersistedExcalidrawElement {
  return {
    id, type: 'text', x, y, width: 80, height: 24, angle: 0,
    strokeColor: '#000000', backgroundColor: 'transparent', fillStyle: 'solid',
    strokeWidth: 1, strokeStyle: 'solid', roughness: 1, opacity: 100,
    groupIds: [], frameId: null, roundness: null, seed: 1, version: 1,
    versionNonce: 1, index: 'a0', isDeleted: false, boundElements: null, updated: 1,
    link: null, locked: false, text, fontSize: 20, fontFamily: 1,
    textAlign: 'left', verticalAlign: 'top', containerId: null,
    originalText: text, autoResize: true, lineHeight: 1.25,
  }
}

async function snapshot(
  elements: readonly PersistedExcalidrawElement[] = [],
  appState: Partial<StoredWorkspaceSnapshot['body']['scene']['appState']> = {},
  boardState: BoardState = new BoardStore().getBoard(),
) {
  const defaults = {
    viewBackgroundColor: '#ffffff', gridSize: null, gridStep: 5,
    gridModeEnabled: false, zenModeEnabled: false, viewModeEnabled: false,
    scrollX: 0, scrollY: 0, zoom: { value: 1 }, theme: 'light' as const,
  }
  return encodeWorkspaceSnapshot({
    boardState, elements, files: {},
    appState: { ...defaults, ...appState }, snapshotId: crypto.randomUUID(),
    parentSnapshotId: null, sequence: 1, reason: 'autosave', now: stamp,
  })
}

describe('checkpoint semantic state', () => {
  it('ignores viewport, zoom and theme-only changes', async () => {
    const first = await createCheckpointSemanticState(await snapshot([element('a', 0, 0)]))
    const second = await createCheckpointSemanticState(await snapshot(
      [element('a', 0, 0)], { scrollX: 500, scrollY: -200, zoom: { value: 2 }, theme: 'dark' },
    ))
    expect(second).toEqual(first)
  })

  it('changes for text content and deletion', async () => {
    const original = await createCheckpointSemanticState(await snapshot([element('a', 0, 0, 'before')]))
    const changed = await createCheckpointSemanticState(await snapshot([element('a', 0, 0, 'after')]))
    const deleted = await createCheckpointSemanticState(await snapshot([]))
    expect(changed.key).not.toBe(original.key)
    expect(deleted.key).not.toBe(original.key)
    expect(deleted.empty).toBe(true)
  })

  it('changes for attachment-backed source cards and their durable relations', async () => {
    const empty = await createCheckpointSemanticState(await snapshot())
    const metadata = createAttachmentMetadata({
      id: 'attachment-1', fileName: 'brief.png', mimeType: 'image/png', size: 128,
      sha256: 'a'.repeat(64), importedAt: stamp.toISOString(), writtenAt: stamp.toISOString(),
    })
    const card = createSourceCard('source-1', metadata.id, { x: 0, y: 0 })
    const store = new BoardStore()
    store.addImportedAttachment(metadata, card)
    const attached = await createCheckpointSemanticState(await snapshot([], {}, store.getBoard()))
    const annotatedStore = new BoardStore(undefined, store.getBoard())
    const annotated = annotatedStore.getBoard()
    annotated.sourceCards[0].annotationIds.push('annotation-1')
    const related = await createCheckpointSemanticState(await snapshot([], {}, annotated))

    expect(attached.key).not.toBe(empty.key)
    expect(attached.empty).toBe(false)
    expect(related.key).not.toBe(attached.key)
  })

  it('ignores a single movement below 64 canvas pixels but detects 64 pixels', async () => {
    const original = await createCheckpointSemanticState(await snapshot([element('a', 0, 0)]))
    const small = await createCheckpointSemanticState(await snapshot([element('a', 63, 0)]))
    const large = await createCheckpointSemanticState(await snapshot([element('a', 64, 0)]))
    expect(checkpointSemanticStatesEqual(original, small)).toBe(true)
    expect(checkpointSemanticStatesEqual(original, large)).toBe(false)
  })

  it('ignores a sub-threshold movement that crosses an absolute grid boundary', async () => {
    const original = await createCheckpointSemanticState(await snapshot([element('a', 63, 0)]))
    const moved = await createCheckpointSemanticState(await snapshot([element('a', 64, 0)]))

    expect(checkpointSemanticStatesEqual(original, moved)).toBe(true)
  })

  it('treats an empty boundElements array like Excalidraw null normalization', async () => {
    const original = await createCheckpointSemanticState(await snapshot([element('a', 0, 0)]))
    const normalized = await createCheckpointSemanticState(await snapshot([
      { ...element('a', 0, 0), boundElements: [] },
    ]))

    expect(checkpointSemanticStatesEqual(original, normalized)).toBe(true)
  })

  it('detects a group re-layout when at least three objects each move 32 pixels', async () => {
    const original = await createCheckpointSemanticState(await snapshot([
      element('a', 0, 0), element('b', 96, 0), element('c', 192, 0),
    ]))
    const moved = await createCheckpointSemanticState(await snapshot([
      element('a', 32, 0), element('b', 128, 0), element('c', 224, 0),
    ]))
    expect(moved.key).not.toBe(original.key)
  })

  it('uses canvas coordinates rather than zoom-scaled coordinates', async () => {
    const one = await createCheckpointSemanticState(await snapshot([element('a', 64, 0)], { zoom: { value: 1 } }))
    const two = await createCheckpointSemanticState(await snapshot([element('a', 64, 0)], { zoom: { value: 2 } }))
    expect(two.key).toBe(one.key)
  })
})
