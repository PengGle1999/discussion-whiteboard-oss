import { convertToExcalidrawElements } from '@excalidraw/excalidraw'
import type { ExcalidrawElement, FileId } from '@excalidraw/excalidraw/element/types'
import type { BoardAddInput } from './meetingAddTypes'

type Options = {
  createId: () => string
  now: () => number
  imageFiles: Readonly<Record<string, { fileId: string }>>
}
type Skeleton = NonNullable<Parameters<typeof convertToExcalidrawElements>[0]>[number]

/** Builds detached SDK elements only; committing a batch remains the caller's job.
 * Coordinates and sizes request a layout; native label fitting and arrow binding
 * may normalize that layout. Preserve the SDK's coherent geometry as a whole.
 * Provenance lives in the persisted addition receipt; scene customData is not
 * supported by the workspace codec and must stay undefined.
 */
export function buildAdditionElements(input: BoardAddInput, options: Options): readonly ExcalidrawElement[] {
  const eventTime = options.now()
  if (!Number.isFinite(eventTime)) throw new Error('invalid-addition-event-time')
  const ids = new Set<string>()
  const createId = () => {
    const id = options.createId()
    if (typeof id !== 'string' || !id || ids.has(id)) throw new Error('invalid-addition-element-id')
    ids.add(id)
    return id
  }
  const items = input.items.filter(item => item.type !== 'source-card')
  const keyIds = new Map(items.map(item => [item.key, createId()]))
  const binding = (key: string | undefined) => {
    if (key === undefined) return undefined
    const target = items.find(item => item.key === key)
    if (!target || !['rectangle', 'ellipse', 'diamond'].includes(target.type)) throw new Error('invalid-addition-binding')
    return { id: keyIds.get(key)! }
  }
  const skeletons: Skeleton[] = items.map(item => {
    const id = keyIds.get(item.key)!
    const common = { id, x: item.x, y: item.y }
    switch (item.type) {
      case 'rectangle': case 'ellipse': case 'diamond':
        return { ...common, type: item.type, width: item.width, height: item.height,
          ...(item.label ? { label: { id: createId(), text: item.label } } : {}) }
      case 'text':
        return { ...common, type: 'text', text: item.text, fontSize: item.fontSize }
      case 'arrow':
        return { ...common, type: 'arrow', points: item.points.map(([x, y]) => [x, y]), start: binding(item.startKey), end: binding(item.endKey) } as Skeleton
      case 'image': {
        const image = Object.hasOwn(options.imageFiles, item.materialId) ? options.imageFiles[item.materialId] : undefined
        if (!image?.fileId) throw new Error('missing-addition-image-file')
        return { ...common, type: 'image', width: item.width, height: item.height, fileId: image.fileId as FileId, status: 'saved' }
      }
    }
  })
  return convertToExcalidrawElements(skeletons, { regenerateIds: false }).map(element => {
    if (element.type !== 'arrow') return element
    // The installed SDK nudges bound endpoints after calculating dimensions.
    // Derive cached bounds from its final points without moving those points or
    // discarding native bindings and label fitting.
    const xs = element.points.map(point => point[0])
    const ys = element.points.map(point => point[1])
    return { ...element, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }
  })
}
