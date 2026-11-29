import type { BoardState } from './boardStore'
import { assertSelectionOutputLimit } from '../preview/previewTypes.ts'

type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem'> | Map<string, string>

export const BOARD_STORAGE_KEY = 'discussion-whiteboard.board.v2'
const emptyBoard = (): BoardState => ({
  elements: [],
  attachments: [],
  sourceCards: [],
  selections: [],
  checkpoints: [],
})

const isMap = (storage: KeyValueStorage): storage is Map<string, string> => storage instanceof Map

type JsonValue = null | string | boolean | number | JsonValue[] | { [key: string]: JsonValue }

function unsupported(): never {
  throw new Error('unsupported-board-state')
}

function hasToJsonHook(value: object): boolean {
  let current: object | null = value
  while (current) {
    if (Object.prototype.hasOwnProperty.call(current, 'toJSON')) return true
    current = Object.getPrototypeOf(current) as object | null
  }
  return false
}

function buildSafeJsonTree(value: unknown, maxDepth = 64, maxNodes = 10_000): JsonValue {
  const active = new WeakSet<object>()
  let nodeCount = 0

  const visit = (current: unknown, depth: number): JsonValue => {
    nodeCount += 1
    if (depth > maxDepth || nodeCount > maxNodes) unsupported()

    if (typeof current === 'string') {
      if (/^[\s\u0000-\u001f\u007f]*data:/i.test(current)) {
        throw new Error('board-state-contains-binary')
      }
      return current
    }
    if (current === null || typeof current === 'boolean') return current
    if (typeof current === 'number') return Number.isFinite(current) ? current : unsupported()
    if (typeof current !== 'object') unsupported()
    if (current instanceof Blob || current instanceof ArrayBuffer || ArrayBuffer.isView(current)) {
      throw new Error('board-state-contains-binary')
    }

    const prototype = Object.getPrototypeOf(current) as object | null
    if (
      (!Array.isArray(current) && prototype !== Object.prototype && prototype !== null)
      || hasToJsonHook(current)
      || active.has(current)
    ) {
      unsupported()
    }

    active.add(current)
    try {
      const descriptors = Object.getOwnPropertyDescriptors(current)
      const keys = Reflect.ownKeys(descriptors)
      if (keys.some((key) => typeof key === 'symbol')) unsupported()
      if (keys.some((key) => {
        const descriptor = descriptors[key as string]
        return !descriptor || !('value' in descriptor)
      })) unsupported()

      if (Array.isArray(current)) {
        const result: JsonValue[] = []
        for (let index = 0; index < current.length; index += 1) {
          const descriptor = descriptors[String(index)]
          if (!descriptor || !('value' in descriptor)) unsupported()
          result.push(visit(descriptor.value, depth + 1))
        }
        return result
      }

      const result: { [key: string]: JsonValue } = Object.create(null) as { [key: string]: JsonValue }
      for (const key of Object.keys(descriptors)) {
        const descriptor = descriptors[key]
        if (!descriptor.enumerable) continue
        result[key] = visit(descriptor.value, depth + 1)
      }
      return result
    } finally {
      active.delete(current)
    }
  }

  return visit(value, 0)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value)
  return actual.length === expected.length && expected.every((key) => actual.includes(key))
}

function requireString(value: unknown): string {
  return typeof value === 'string' ? value : unsupported()
}

function requireNullableString(value: unknown): string | null {
  return value === null ? null : requireString(value)
}

function requireFiniteNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : unsupported()
}

function requireStringArray(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) unsupported()
  return [...value]
}

const unsafePreviewMetadata = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]|(?:blob|data):/i

function validatePreviewMetadata(preview: BoardState['sourceCards'][number]['preview']): void {
  for (const value of [preview.adapterId, preview.adapterVersion, preview.errorCode]) {
    if (value !== null && (value.length > 64 || unsafePreviewMetadata.test(value))) unsupported()
  }

  if (preview.status === 'ready') {
    if (
      !['native-image', 'native-text', 'local-pdf', 'local-office'].includes(preview.adapterId ?? '')
      || preview.adapterVersion !== '1'
      || preview.errorCode !== null
    ) unsupported()
    return
  }
  if (preview.status === 'queued' || preview.status === 'unavailable') {
    if (preview.adapterId !== null || preview.adapterVersion !== null || preview.errorCode !== null) {
      unsupported()
    }
    return
  }
  if (
    preview.adapterId !== null
    || preview.adapterVersion !== null
    || preview.errorCode === null
    || !/^[a-z][a-z0-9-]{0,63}$/.test(preview.errorCode)
  ) unsupported()
}

function validateBoardRelations(board: BoardState): BoardState {
  const hasUniqueIds = (items: ReadonlyArray<{ id: string }>) =>
    new Set(items.map((item) => item.id)).size === items.length

  if (
    !hasUniqueIds(board.elements)
    || !hasUniqueIds(board.attachments)
    || !hasUniqueIds(board.sourceCards)
    || !hasUniqueIds(board.selections)
    || !hasUniqueIds(board.checkpoints)
  ) unsupported()

  const attachmentIds = new Set(board.attachments.map((attachment) => attachment.id))
  if (board.sourceCards.some((card) => !attachmentIds.has(card.attachmentId))) unsupported()
  const sourceCardIds = new Set(board.sourceCards.map((card) => card.id))
  if (board.selections.some((selection) => !sourceCardIds.has(selection.sourceCardId))) unsupported()
  if (board.attachments.some(
    (attachment) => attachment.storageRef !== `indexeddb:attachments:${attachment.id}`,
  )) unsupported()

  return board
}

function validateBoardState(value: unknown): BoardState {
  if (!isRecord(value)) unsupported()
  const { elements, attachments, sourceCards, selections, checkpoints } = value
  if (
    !Array.isArray(elements)
    || !Array.isArray(attachments)
    || !Array.isArray(sourceCards)
    || !Array.isArray(selections)
    || !Array.isArray(checkpoints)
  ) unsupported()

  const board: BoardState = {
    elements: elements.map((element) => {
      if (!isRecord(element)) unsupported()
      const kind = element.kind
      if (!['decision', 'question', 'todo', 'proposal'].includes(kind as string)) unsupported()
      return {
        id: requireString(element.id),
        kind: kind as BoardState['elements'][number]['kind'],
        text: requireString(element.text),
        sourceIds: requireStringArray(element.sourceIds),
        createdAt: requireString(element.createdAt),
      }
    }),
    attachments: attachments.map((attachment) => {
      if (!isRecord(attachment)) unsupported()
      const size = requireFiniteNumber(attachment.size)
      if (size < 0) unsupported()
      return {
        id: requireString(attachment.id),
        fileName: requireString(attachment.fileName),
        mimeType: requireString(attachment.mimeType),
        extension: requireNullableString(attachment.extension),
        size,
        sha256: requireString(attachment.sha256),
        importedAt: requireString(attachment.importedAt),
        writtenAt: requireString(attachment.writtenAt),
        storageRef: requireString(attachment.storageRef),
      }
    }),
    sourceCards: sourceCards.map((sourceCard) => {
      if (!isRecord(sourceCard) || !isRecord(sourceCard.position) || !isRecord(sourceCard.preview)) {
        unsupported()
      }
      const status = sourceCard.preview.status
      if (!['unavailable', 'queued', 'ready', 'failed'].includes(status as string)) unsupported()
      if (typeof sourceCard.collapsed !== 'boolean') unsupported()
      const preview = {
        status: status as BoardState['sourceCards'][number]['preview']['status'],
        adapterId: requireNullableString(sourceCard.preview.adapterId),
        adapterVersion: requireNullableString(sourceCard.preview.adapterVersion),
        errorCode: requireNullableString(sourceCard.preview.errorCode),
      }
      validatePreviewMetadata(preview)
      return {
        id: requireString(sourceCard.id),
        attachmentId: requireString(sourceCard.attachmentId),
        collapsed: sourceCard.collapsed,
        position: {
          x: requireFiniteNumber(sourceCard.position.x),
          y: requireFiniteNumber(sourceCard.position.y),
        },
        annotationIds: requireStringArray(sourceCard.annotationIds),
        preview,
      }
    }),
    selections: selections.map((selection) => {
      if (!isRecord(selection) || !hasExactKeys(selection, [
        'id', 'sourceCardId', 'start', 'end', 'selectedText', 'createdAt',
      ])) unsupported()
      const start = requireFiniteNumber(selection.start)
      const end = requireFiniteNumber(selection.end)
      const selectedText = requireString(selection.selectedText)
      assertSelectionOutputLimit(selectedText)
      if (
        !Number.isInteger(start)
        || !Number.isInteger(end)
        || start < 0
        || end <= start
        || selectedText.length !== end - start
      ) unsupported()
      return {
        id: requireString(selection.id),
        sourceCardId: requireString(selection.sourceCardId),
        start,
        end,
        selectedText,
        createdAt: requireString(selection.createdAt),
      }
    }),
    checkpoints: checkpoints.map((checkpoint) => {
      if (!isRecord(checkpoint)) unsupported()
      const reason = checkpoint.reason
      if (!['key-point-card-created', 'source-card-created'].includes(reason as string)) unsupported()
      return {
        id: requireString(checkpoint.id),
        reason: reason as BoardState['checkpoints'][number]['reason'],
        eventTime: requireString(checkpoint.eventTime),
        writeTime: requireString(checkpoint.writeTime),
      }
    }),
  }
  return validateBoardRelations(board)
}

export function canonicalizeBoardState(value: unknown): BoardState {
  const safeTree = buildSafeJsonTree(value)
  if (
    isRecord(safeTree)
    && ('connectorToken' in safeTree || 'previewObjectUrl' in safeTree)
  ) unsupported()
  return validateBoardState(safeTree)
}

export function saveBoard(storage: KeyValueStorage, board: BoardState): void {
  const canonicalBoard = canonicalizeBoardState(board)
  const serialized = JSON.stringify({ version: 2, board: canonicalBoard })
  if (isMap(storage)) {
    storage.set(BOARD_STORAGE_KEY, serialized)
    return
  }
  storage.setItem(BOARD_STORAGE_KEY, serialized)
}

export function loadBoard(storage: KeyValueStorage): BoardState {
  const serialized = isMap(storage)
    ? storage.get(BOARD_STORAGE_KEY)
    : storage.getItem(BOARD_STORAGE_KEY)
  if (serialized === undefined || serialized === null) return emptyBoard()
  try {
    const parsed = buildSafeJsonTree(JSON.parse(serialized))
    if (!isRecord(parsed) || parsed.version !== 2 || !('board' in parsed)) unsupported()
    // Early v2 envelopes predate text selections. Only the legacy reader
    // supplies this absent collection; current snapshots and explicit values
    // still pass through the strict validator unchanged.
    if (isRecord(parsed.board) && !Object.hasOwn(parsed.board, 'selections')) {
      return validateBoardState({ ...parsed.board, selections: [] })
    }
    return validateBoardState(parsed.board)
  } catch {
    throw new Error('unsupported-board-state')
  }
}
