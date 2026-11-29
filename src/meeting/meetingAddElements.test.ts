import { describe, expect, it } from 'vitest'
import { getCommonBounds } from '@excalidraw/excalidraw'
import { prepareWorkspaceSnapshot, encodeWorkspaceSnapshot, decodeWorkspaceSnapshot } from '../board/workspaceCodec'
import { parseBoardAddInput, type BoardAddItem } from './meetingAddTypes'
import { buildAdditionElements } from './meetingAddElements'

const input = (items: readonly BoardAddItem[]) => parseBoardAddInput({ meetingId: 'm', operationId: 'op', snapshotId: 's', dependencySetIds: ['s'], items })
const options = () => { let n = 0; return { createId: () => `generated-${++n}`, now: () => 123, imageFiles: { material: { fileId: 'verified-file' } } } }

describe('buildAdditionElements', () => {
  it('creates coherent native objects and bindings without mutating requested layout input', () => {
    const data = input([
      { key: 'arrow', type: 'arrow', x: 50, y: 60, points: [[0, 0], [200, 30]], startKey: 'a', endKey: 'b' },
      { key: 'a', type: 'rectangle', x: 1, y: 2, width: 20, height: 10, label: 'long label fitted by the native container' },
      { key: 'b', type: 'ellipse', x: 300, y: 4, width: 100, height: 80, label: 'B' },
      { key: 'c', type: 'diamond', x: 500, y: 4, width: 100, height: 80 },
      { key: 't', type: 'text', x: 12, y: 13, text: 'Editable', fontSize: 24 },
      { key: 'i', type: 'image', x: 23, y: 24, width: 50, height: 60, materialId: 'material' },
      { key: 'source', type: 'source-card', x: 0, y: 0, materialId: 'material' },
    ])
    const before = JSON.stringify(data)
    const result = buildAdditionElements(data, options())
    expect(result).toHaveLength(8)
    const shape = result.find(e => e.type === 'rectangle')!
    const ellipse = result.find(e => e.type === 'ellipse')!
    const arrow = result.find(e => e.type === 'arrow')!
    if (arrow.type !== 'arrow') throw new Error('expected native arrow')
    expect(shape).toMatchObject({ x: 1, y: 2 })
    expect(shape.width).toBeGreaterThanOrEqual(20)
    expect(shape.height).toBeGreaterThanOrEqual(10)
    expect(arrow).toMatchObject({ startBinding: { elementId: shape.id }, endBinding: { elementId: ellipse.id } })
    const xs = arrow.points.map(point => point[0])
    const ys = arrow.points.map(point => point[1])
    expect(arrow.width).toBeCloseTo(Math.max(...xs) - Math.min(...xs))
    expect(arrow.height).toBeCloseTo(Math.max(...ys) - Math.min(...ys))
    const nativeBounds = getCommonBounds([arrow])
    const expectedBounds = [arrow.x + Math.min(...xs), arrow.y + Math.min(...ys), arrow.x + Math.max(...xs), arrow.y + Math.max(...ys)]
    nativeBounds.forEach((coordinate, index) => expect(coordinate).toBeCloseTo(expectedBounds[index]))
    expect(shape.boundElements).toContainEqual({ type: 'arrow', id: arrow.id })
    const label = result.find(e => e.type === 'text' && e.containerId === shape.id)!
    expect(shape.boundElements).toContainEqual({ type: 'text', id: label.id })
    expect(label.x + label.width / 2).toBeCloseTo(shape.x + shape.width / 2)
    expect(label.y + label.height / 2).toBeCloseTo(shape.y + shape.height / 2)
    expect(result.find(e => e.type === 'image')).toMatchObject({ fileId: 'verified-file', width: 50, height: 60 })
    expect(result.find(e => e.type === 'text' && e.containerId === null)).toMatchObject({ text: 'Editable', x: 12, y: 13, fontSize: 24 })
    for (const element of result) {
      expect(element.id).toMatch(/^generated-/)
      expect(element.customData).toBeUndefined()
    }
    expect(JSON.stringify(data)).toBe(before)
  })
  it('prepares and round-trips real native text, bound labels and arrows through the workspace codec', async () => {
    const elements = buildAdditionElements(input([
      { key: 'a', type: 'rectangle', x: 0, y: 0, width: 120, height: 80, label: 'Bound label' },
      { key: 'b', type: 'ellipse', x: 300, y: 0, width: 120, height: 80 },
      { key: 't', type: 'text', x: 0, y: 120, text: 'Native text' },
      { key: 'arrow', type: 'arrow', x: 120, y: 40, points: [[0, 0], [180, 0]], startKey: 'a', endKey: 'b' },
    ]), options())
    const draft = {
      boardState: { elements: [], attachments: [], sourceCards: [], selections: [], checkpoints: [] },
      elements,
      appState: { viewBackgroundColor: '#ffffff', gridSize: null, gridStep: 5, gridModeEnabled: false, zenModeEnabled: false, viewModeEnabled: false, scrollX: 0, scrollY: 0, zoom: { value: 1 }, theme: 'light' },
      files: {}, reason: 'autosave' as const, parentSnapshotId: null, sequence: 1,
      now: new Date('2026-10-03T00:00:00.000Z'), snapshotId: 'addition-snapshot',
    }
    const prepared = prepareWorkspaceSnapshot(draft)
    const encoded = await encodeWorkspaceSnapshot(draft)
    const decoded = await decodeWorkspaceSnapshot(JSON.parse(JSON.stringify(encoded)))
    // JSON storage canonicalizes signed zero in SDK binding focus values.
    expect(decoded).toEqual(JSON.parse(JSON.stringify(prepared.body)))
    expect(decoded.scene.elements).toHaveLength(5)
    const reencoded = await encodeWorkspaceSnapshot({ ...draft, elements: decoded.scene.elements, appState: decoded.scene.appState, files: decoded.scene.files })
    expect(await decodeWorkspaceSnapshot(reencoded)).toEqual(decoded)
  })
  it('does not create scene elements for source cards', () => {
    expect(buildAdditionElements(input([{ key: 's', type: 'source-card', materialId: 'material', x: 0, y: 0 }]), options())).toEqual([])
  })
  it('rejects missing verified image mappings', () => {
    expect(() => buildAdditionElements(input([{ key: 'i', type: 'image', materialId: 'missing', x: 0, y: 0, width: 10, height: 10 }]), options())).toThrow()
  })
  it('rejects duplicate generated IDs and nonfinite event times', () => {
    const data = input([{ key: 'a', type: 'rectangle', x: 0, y: 0, width: 20, height: 20, label: 'label' }])
    expect(() => buildAdditionElements(data, { ...options(), createId: () => 'duplicate' })).toThrow()
    expect(() => buildAdditionElements(data, { ...options(), now: () => NaN })).toThrow()
  })
})
