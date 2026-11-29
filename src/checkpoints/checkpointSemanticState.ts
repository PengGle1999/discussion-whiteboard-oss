import { decodeWorkspaceSnapshot } from '../board/workspaceCodec'
import type { StoredWorkspaceSnapshot } from '../board/workspaceTypes'

export interface CheckpointSemanticState {
  readonly key: string
  readonly empty: boolean
  readonly details?: {
    readonly contentKey: string
    readonly scene: readonly SemanticPoint[]
    readonly sourceCards: readonly SemanticPoint[]
  }
}

type JsonObject = Record<string, unknown>
type SemanticPoint = Readonly<{ id: string, x: number, y: number }>

const ELEMENT_TRANSIENT_KEYS = new Set(['x', 'y', 'updated', 'version', 'versionNonce'])

function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value as JsonObject)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, item]) => [key, ordered(item)]))
}

function coordinate(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function bucket(value: number, size: number): number {
  return Math.trunc(value / size)
}

function geometry(items: readonly JsonObject[]) {
  const individual = items.map((item) => ({
    id: item.id,
    x: bucket(coordinate(item.x), 64),
    y: bucket(coordinate(item.y), 64),
  }))
  if (items.length < 3) return { individual, group: null }
  const x = items.reduce((sum, item) => sum + coordinate(item.x), 0) / items.length
  const y = items.reduce((sum, item) => sum + coordinate(item.y), 0) / items.length
  return { individual, group: { x: bucket(x, 32), y: bucket(y, 32) } }
}

function points(items: readonly JsonObject[]): readonly SemanticPoint[] {
  return items.map((item) => ({
    id: typeof item.id === 'string' ? item.id : '',
    x: coordinate(item.x),
    y: coordinate(item.y),
  }))
}

function samePoints(
  left: readonly SemanticPoint[],
  right: readonly SemanticPoint[],
): boolean {
  if (left.length !== right.length) return false
  const rightById = new Map(right.map((point) => [point.id, point]))
  for (const point of left) {
    const other = rightById.get(point.id)
    if (!other || Math.hypot(point.x - other.x, point.y - other.y) >= 64) return false
  }
  if (left.length < 3) return true
  const centroid = (items: readonly SemanticPoint[]) => ({
    x: items.reduce((sum, point) => sum + point.x, 0) / items.length,
    y: items.reduce((sum, point) => sum + point.y, 0) / items.length,
  })
  const leftCentroid = centroid(left)
  const rightCentroid = centroid(right)
  return Math.hypot(
    leftCentroid.x - rightCentroid.x,
    leftCentroid.y - rightCentroid.y,
  ) < 32
}

export function checkpointSemanticStatesEqual(
  left: CheckpointSemanticState,
  right: CheckpointSemanticState,
): boolean {
  if (!left.details || !right.details) return left.key === right.key
  return left.details.contentKey === right.details.contentKey
    && samePoints(left.details.scene, right.details.scene)
    && samePoints(left.details.sourceCards, right.details.sourceCards)
}

function elementContent(element: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(element)
    .filter(([key]) => !ELEMENT_TRANSIENT_KEYS.has(key))
    .map(([key, value]) => [
      key,
      key === 'boundElements' && Array.isArray(value) && value.length === 0
        ? null
        : value,
    ]))
}

async function digest(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(ordered(value)))
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function createCheckpointSemanticState(
  snapshot: StoredWorkspaceSnapshot,
): Promise<CheckpointSemanticState> {
  const body = await decodeWorkspaceSnapshot(snapshot)
  const sceneElements = body.scene.elements as readonly JsonObject[]
  const sourceCards = body.boardState.sourceCards.map((card) => ({
    id: card.id,
    attachmentId: card.attachmentId,
    annotationIds: [...card.annotationIds],
    x: card.position.x,
    y: card.position.y,
  }))
  const content = {
    board: {
      elements: body.boardState.elements,
      attachments: body.boardState.attachments,
      sourceCards: sourceCards.map(({ x: _x, y: _y, ...card }) => card),
    },
    scene: {
      elements: sceneElements.map(elementContent),
      files: body.scene.files,
      attachmentReferences: body.scene.attachmentReferences,
    },
  }
  const projection = {
    ...content,
    geometry: {
      scene: geometry(sceneElements),
      sourceCards: geometry(sourceCards),
    },
  }
  return {
    key: await digest(projection),
    details: {
      contentKey: await digest(content),
      scene: points(sceneElements),
      sourceCards: points(sourceCards),
    },
    empty: sceneElements.length === 0
      && body.boardState.elements.length === 0
      && body.boardState.attachments.length === 0
      && body.boardState.sourceCards.length === 0,
  }
}
