import { canonicalizeBoardState } from './boardPersistence.ts'
import {validTableValues,validTableDocument} from './tableData'
import type { BoardState } from './boardStore'
import {
  WORKSPACE_SCHEMA_VERSION,
  type AttachmentSceneReference,
  type PersistedExcalidrawElement,
  type PersistedScene,
  type PersistedSceneAppState,
  type PersistedSceneFile,
  type StoredWorkspaceSnapshot,
  type WorkspaceSaveReason,
  type WorkspaceSnapshotBody,
} from './workspaceTypes.ts'

export type {
  AttachmentSceneReference,
  PersistedExcalidrawElement,
  PersistedScene,
  PersistedSceneAppState,
  PersistedSceneFile,
  StoredWorkspaceSnapshot,
  WorkspaceSaveReason,
  WorkspaceSnapshotBody,
} from './workspaceTypes.ts'

export interface WorkspaceDraft {
  readonly boardState: unknown
  readonly elements: readonly unknown[]
  readonly appState: unknown
  readonly files: unknown
  readonly reason: WorkspaceSaveReason
  readonly parentSnapshotId: string | null
  readonly sequence: number
  readonly now: Date
  readonly snapshotId: string
}

const MAX_ELEMENTS = 10_000
const MAX_FILES = 256
const MAX_FILE_BYTES = 25 * 1024 * 1024
const MAX_AGGREGATE_FILE_BYTES = 100 * 1024 * 1024
const MAX_SNAPSHOT_BYTES = 128 * 1024 * 1024
const MAX_TEXT_LENGTH = 200_000
const MAX_POINTS = 100_000
const MAX_IDENTIFIER_LENGTH = 256
const MAX_RELATION_LIST = 64
const MAX_DEPTH = 64
const MAX_TRAVERSAL_NODES = 400_000
const MAX_CONTAINER_PROPERTIES = 200_000
const MAX_NON_BINARY_STRING_BYTES = 1024 * 1024
const APP_STATE_KEYS = [
  'viewBackgroundColor', 'gridSize', 'gridStep', 'gridModeEnabled', 'zenModeEnabled',
  'viewModeEnabled', 'scrollX', 'scrollY', 'zoom', 'theme',
] as const
const SENSITIVE_KEY = /(?:connector|session|pairing|token|path|previewBytes|objectUrl)/i

type JsonValue = null | string | boolean | number | JsonValue[] | { [key: string]: JsonValue }
type JsonRecord = { [key: string]: JsonValue }

const COMMON_ELEMENT_KEYS = [
  'id', 'type', 'x', 'y', 'strokeColor', 'backgroundColor', 'fillStyle', 'strokeWidth',
  'strokeStyle', 'roundness', 'roughness', 'opacity', 'width', 'height', 'angle', 'seed',
  'version', 'versionNonce', 'index', 'isDeleted', 'groupIds', 'frameId', 'boundElements',
  'updated', 'link', 'locked',
] as const

const VARIANT_KEYS: Readonly<Record<string, readonly string[]>> = {
  rectangle: [],
  diamond: [],
  ellipse: [],
  text: [
    'fontSize', 'fontFamily', 'text', 'textAlign', 'verticalAlign', 'containerId',
    'originalText', 'autoResize', 'lineHeight',
  ],
  line: ['points', 'lastCommittedPoint', 'startBinding', 'endBinding', 'startArrowhead', 'endArrowhead'],
  arrow: [
    'points', 'lastCommittedPoint', 'startBinding', 'endBinding', 'startArrowhead',
    'endArrowhead', 'elbowed',
  ],
  freedraw: ['points', 'pressures', 'simulatePressure', 'lastCommittedPoint'],
  image: ['fileId', 'status', 'scale', 'crop'],
  frame: ['name'],
}

const RASTER_MIMES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const
const ARROWHEADS = [
  'arrow', 'bar', 'dot', 'circle', 'circle_outline', 'triangle', 'triangle_outline',
  'diamond', 'diamond_outline', 'crowfoot_one', 'crowfoot_many', 'crowfoot_one_or_many',
] as const

function unsupported(): never {
  throw new Error('unsupported-workspace-state')
}

function tooLarge(): never {
  throw new Error('workspace-too-large')
}

function hasToJsonHook(value: object): boolean {
  let current: object | null = value
  while (current) {
    if (Object.prototype.hasOwnProperty.call(current, 'toJSON')) return true
    current = Object.getPrototypeOf(current) as object | null
  }
  return false
}

function safeJsonTree(value: unknown): JsonValue {
  const active = new WeakSet<object>()
  let nodeCount = 0
  let aggregateStringBytes = 0
  const visit = (current: unknown, depth: number): JsonValue => {
    nodeCount += 1
    if (nodeCount > MAX_TRAVERSAL_NODES) tooLarge()
    if (depth > MAX_DEPTH) tooLarge()
    if (typeof current === 'string') {
      const stringBytes = current.startsWith('data:image/') ? current.length : utf8ByteLength(current)
      if (current.startsWith('data:image/')
        && current.length > Math.ceil(MAX_FILE_BYTES / 3) * 4 + 64) tooLarge()
      if (!current.startsWith('data:image/') && stringBytes > MAX_NON_BINARY_STRING_BYTES) tooLarge()
      aggregateStringBytes += stringBytes
      if (aggregateStringBytes > MAX_SNAPSHOT_BYTES) tooLarge()
      return current
    }
    if (current === null || typeof current === 'boolean') return current
    if (typeof current === 'number') return Number.isFinite(current) ? current : unsupported()
    if (typeof current !== 'object') unsupported()
    if (current instanceof Blob || current instanceof ArrayBuffer || ArrayBuffer.isView(current)) unsupported()
    const prototype = Object.getPrototypeOf(current) as object | null
    if ((!Array.isArray(current) && prototype !== Object.prototype && prototype !== null)
      || hasToJsonHook(current) || active.has(current)) unsupported()

    active.add(current)
    try {
      const keys = Reflect.ownKeys(current)
      if (keys.length > MAX_CONTAINER_PROPERTIES) tooLarge()
      if (keys.some((key) => typeof key === 'symbol')) unsupported()
      if (Array.isArray(current)) {
        if (keys.length !== current.length + 1
          || !keys.includes('length')) unsupported()
        const result: JsonValue[] = []
        for (let index = 0; index < current.length; index += 1) {
          const descriptor = Object.getOwnPropertyDescriptor(current, String(index))
          if (!descriptor || !('value' in descriptor)) unsupported()
          result.push(visit(descriptor.value, depth + 1))
        }
        return result
      }
      const result: JsonRecord = Object.create(null) as JsonRecord
      for (const key of keys as string[]) {
        const descriptor = Object.getOwnPropertyDescriptor(current, key)
        if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) unsupported()
        result[key] = visit(descriptor.value, depth + 1)
      }
      return result
    } finally {
      active.delete(current)
    }
  }
  return visit(value, 0)
}

function record(value: unknown): JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) unsupported()
  return value as JsonRecord
}

function exact(value: JsonRecord, required: readonly string[], optional: readonly string[] = []): void {
  const allowed = new Set([...required, ...optional])
  const keys = Object.keys(value)
  if (required.some((key) => !Object.hasOwn(value, key)) || keys.some((key) => !allowed.has(key))) unsupported()
}

function string(value: unknown): string {
  return typeof value === 'string' ? value : unsupported()
}

function identifier(value: unknown): string {
  const result = string(value)
  if (result.length > MAX_IDENTIFIER_LENGTH) tooLarge()
  if (!result || /[\u0000-\u001f\u007f-\u009f]/u.test(result)) unsupported()
  return result
}

function number(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : unsupported()
}

function integer(value: unknown): number {
  const result = number(value)
  return Number.isInteger(result) ? result : unsupported()
}

function boolean(value: unknown): boolean {
  return typeof value === 'boolean' ? value : unsupported()
}

function nullableIdentifier(value: unknown): string | null {
  return value === null ? null : identifier(value)
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T {
  return typeof value === 'string' && allowed.includes(value as T) ? value as T : unsupported()
}

function point(value: unknown): [number, number] {
  if (!Array.isArray(value) || value.length !== 2) unsupported()
  return [number(value[0]), number(value[1])]
}

function binding(value: unknown): { elementId: string; focus: number; gap: number } | null {
  if (value === null) return null
  const input = record(value)
  exact(input, ['elementId', 'focus', 'gap'])
  return { elementId: identifier(input.elementId), focus: number(input.focus), gap: number(input.gap) }
}

function canonicalRoundness(value: unknown): null | { type: number; value?: number } {
  if (value === null) return null
  const input = record(value)
  exact(input, ['type'], ['value'])
  const result: { type: number; value?: number } = { type: integer(input.type) }
  if (Object.hasOwn(input, 'value')) result.value = number(input.value)
  return result
}

function canonicalBase(input: JsonRecord, type: string): Record<string, unknown> {
  const groupIds = input.groupIds
  if (!Array.isArray(groupIds)) unsupported()
  if (groupIds.length > MAX_RELATION_LIST) tooLarge()
  const boundInput = input.boundElements
  if (boundInput !== null && !Array.isArray(boundInput)) unsupported()
  if (Array.isArray(boundInput) && boundInput.length > MAX_RELATION_LIST) tooLarge()
  const boundElements = boundInput === null ? null : (boundInput as JsonValue[]).map((item) => {
    const bound = record(item)
    exact(bound, ['id', 'type'])
    return { id: identifier(bound.id), type: oneOf(bound.type, ['arrow', 'text'] as const) }
  })
  if (input.link !== null) unsupported()
  return {
    id: identifier(input.id),
    type,
    x: number(input.x),
    y: number(input.y),
    strokeColor: string(input.strokeColor),
    backgroundColor: string(input.backgroundColor),
    fillStyle: oneOf(input.fillStyle, ['hachure', 'cross-hatch', 'solid', 'zigzag'] as const),
    strokeWidth: number(input.strokeWidth),
    strokeStyle: oneOf(input.strokeStyle, ['solid', 'dashed', 'dotted'] as const),
    roundness: canonicalRoundness(input.roundness),
    roughness: number(input.roughness),
    opacity: number(input.opacity),
    width: number(input.width),
    height: number(input.height),
    angle: number(input.angle),
    seed: integer(input.seed),
    version: integer(input.version),
    versionNonce: integer(input.versionNonce),
    index: input.index === null ? null : identifier(input.index),
    isDeleted: boolean(input.isDeleted),
    groupIds: groupIds.map(identifier),
    frameId: nullableIdentifier(input.frameId),
    boundElements,
    updated: number(input.updated),
    link: null,
    locked: boolean(input.locked),
  }
}

function points(value: unknown): [number, number][] {
  if (!Array.isArray(value)) unsupported()
  if (value.length > MAX_POINTS) tooLarge()
  return value.map(point)
}

function canonicalElement(value: unknown): PersistedExcalidrawElement {
  const input = record(value)
  const type = oneOf(input.type, Object.keys(VARIANT_KEYS))
  exact(input, [...COMMON_ELEMENT_KEYS, ...VARIANT_KEYS[type]], type === 'rectangle' || type === 'image' || type === 'text' ? ['customData'] : [])
  const result = canonicalBase(input, type)
  if (Object.hasOwn(input, 'customData')) {
    // Only explicit bounded provenance, table data and text anchors may persist.
    const custom = record(input.customData)
    if(type==='text'&&Object.hasOwn(custom,'whiteboardAnchor')){
      exact(custom,['whiteboardAnchor'])
      const a=record(custom.whiteboardAnchor)
      exact(a,['version','targetId','attachmentId','format','position'])
      const format=oneOf(a.format,['pdf','docx','pptx','xlsx']),position=integer(a.position)
      if(a.version!==1||position<(format==='xlsx'?0:1)||position>(format==='xlsx'?99:100))unsupported()
      result.customData={whiteboardAnchor:{version:1,targetId:identifier(a.targetId),attachmentId:identifier(a.attachmentId),format,position}}
    }else if(type==='image'&&Object.hasOwn(custom,'whiteboardSpreadsheet')){
      exact(custom,['whiteboardSpreadsheet'])
      const sheet=record(custom.whiteboardSpreadsheet)
      exact(sheet,['version','attachmentId','sheet'])
      const index=integer(sheet.sheet)
      if(sheet.version!==1||index<0||index>=100)unsupported()
      result.customData={whiteboardSpreadsheet:{version:1,attachmentId:identifier(sheet.attachmentId),sheet:index}}
    }else if(type==='image'&&Object.hasOwn(custom,'whiteboardDocument')){
      exact(custom,['whiteboardDocument'])
      const doc=record(custom.whiteboardDocument)
      exact(doc,['version','attachmentId','page','format'])
      if(doc.version!==1||!['docx','pptx'].includes(String(doc.format)))unsupported()
      const page=integer(doc.page)
      if(page<1||page>100)unsupported()
      result.customData={whiteboardDocument:{version:1,attachmentId:identifier(doc.attachmentId),page,format:doc.format}}
    }else if(type==='image'&&Object.hasOwn(custom,'whiteboardPdf')){
      exact(custom,['whiteboardPdf'])
      const pdf=record(custom.whiteboardPdf)
      exact(pdf,['version','attachmentId','page'])
      if(pdf.version!==1)unsupported()
      const page=integer(pdf.page)
      if(page<1||page>100)unsupported()
      result.customData={whiteboardPdf:{version:1,attachmentId:identifier(pdf.attachmentId),page}}
    }else{
    if(type==='text')unsupported()
    exact(custom, ['whiteboardTable'])
    const cell = record(custom.whiteboardTable)
    if(type==='image'){
      if(cell.version===3){
      if(!validTableDocument(cell))unsupported()
      result.customData={whiteboardTable:structuredClone(cell)}
      }else{
      exact(cell,['version','values'])
      if(cell.version!==2||!validTableValues(cell.values))unsupported()
      result.customData={whiteboardTable:{version:2,values:cell.values}}
      }
    } else {
    exact(cell, ['version', 'row', 'column', 'rows', 'columns'])
    const row = integer(cell.row), column = integer(cell.column)
    const rows = integer(cell.rows), columns = integer(cell.columns)
    if (cell.version !== 1 || rows < 1 || rows > 20 || columns < 1 || columns > 20
      || rows * columns > 100 || row < 0 || row >= rows || column < 0 || column >= columns) unsupported()
    result.customData = {whiteboardTable: {version: 1, row, column, rows, columns}}
    }
  }

  }

  if (type === 'text') {
    const text = string(input.text)
    const originalText = string(input.originalText)
    if (text.length > MAX_TEXT_LENGTH || originalText.length > MAX_TEXT_LENGTH) tooLarge()
    Object.assign(result, {
      fontSize: number(input.fontSize),
      fontFamily: integer(input.fontFamily),
      text,
      textAlign: oneOf(input.textAlign, ['left', 'center', 'right'] as const),
      verticalAlign: oneOf(input.verticalAlign, ['top', 'middle', 'bottom'] as const),
      containerId: nullableIdentifier(input.containerId),
      originalText,
      autoResize: boolean(input.autoResize),
      lineHeight: number(input.lineHeight),
    })
  } else if (type === 'line' || type === 'arrow') {
    Object.assign(result, {
      points: points(input.points),
      lastCommittedPoint: input.lastCommittedPoint === null ? null : point(input.lastCommittedPoint),
      startBinding: binding(input.startBinding),
      endBinding: binding(input.endBinding),
      startArrowhead: input.startArrowhead === null ? null : oneOf(input.startArrowhead, ARROWHEADS),
      endArrowhead: input.endArrowhead === null ? null : oneOf(input.endArrowhead, ARROWHEADS),
    })
    if (type === 'arrow') result.elbowed = boolean(input.elbowed)
  } else if (type === 'freedraw') {
    if (!Array.isArray(input.pressures)) unsupported()
    const canonicalPoints = points(input.points)
    const pressures = input.pressures.map(number)
    const simulatePressure = boolean(input.simulatePressure)
    // Native mouse strokes synthesize pressure and intentionally store no samples.
    if (pressures.length > MAX_POINTS || (pressures.length !== canonicalPoints.length
      && !(simulatePressure && pressures.length === 0))) unsupported()
    Object.assign(result, {
      points: canonicalPoints,
      pressures,
      simulatePressure,
      lastCommittedPoint: input.lastCommittedPoint === null ? null : point(input.lastCommittedPoint),
    })
  } else if (type === 'image') {
    if (!Array.isArray(input.scale) || input.scale.length !== 2) unsupported()
    let crop: null | Record<string, number> = null
    if (input.crop !== null) {
      const cropInput = record(input.crop)
      exact(cropInput, ['x', 'y', 'width', 'height', 'naturalWidth', 'naturalHeight'])
      crop = {
        x: number(cropInput.x), y: number(cropInput.y), width: number(cropInput.width),
        height: number(cropInput.height), naturalWidth: number(cropInput.naturalWidth),
        naturalHeight: number(cropInput.naturalHeight),
      }
    }
    Object.assign(result, {
      fileId: nullableIdentifier(input.fileId),
      status: oneOf(input.status, ['pending', 'saved', 'error'] as const),
      scale: [number(input.scale[0]), number(input.scale[1])],
      crop,
    })
  } else if (type === 'frame') {
    result.name = input.name === null ? null : string(input.name)
  }
  return result as PersistedExcalidrawElement
}

function canonicalElements(value: unknown): PersistedExcalidrawElement[] {
  if (!Array.isArray(value)) unsupported()
  if (value.length > MAX_ELEMENTS) tooLarge()
  const result = value.map(canonicalElement)
  if (new Set(result.map((element) => element.id)).size !== result.length) unsupported()
  validateSceneGraph(result)
  return result
}

function validateSceneGraph(elements: readonly PersistedExcalidrawElement[]): void {
  const byId = new Map(elements.map((element) => [element.id, element]))
  const textContainerTypes = new Set(['rectangle', 'diamond', 'ellipse', 'arrow'])
  const bindableTypes = new Set(['rectangle', 'diamond', 'ellipse', 'text', 'image', 'frame'])

  for (const element of elements) {
    const frameId = element.frameId as string | null
    if (frameId !== null && (frameId === element.id || byId.get(frameId)?.type !== 'frame')) unsupported()

    if (element.type === 'text') {
      const containerId = element.containerId as string | null
      if (containerId !== null) {
        const container = byId.get(containerId)
        if (!container || !textContainerTypes.has(container.type)) unsupported()
        const reciprocal = container.boundElements as readonly { id: string; type: string }[] | null
        // Native deletion keeps tombstones for Undo but removes live reciprocal links.
        if (!element.isDeleted && !container.isDeleted
          && !reciprocal?.some((bound) => bound.id === element.id && bound.type === 'text')) unsupported()
      }
    }

    if (element.type === 'line' || element.type === 'arrow') {
      for (const bindingValue of [element.startBinding, element.endBinding]) {
        if (bindingValue === null) continue
        const targetId = (bindingValue as { elementId: string }).elementId
        const target = byId.get(targetId)
        if (!target || !bindableTypes.has(target.type)) unsupported()
        const reciprocal = target.boundElements as readonly { id: string; type: string }[] | null
        if (!element.isDeleted && !target.isDeleted
          && !reciprocal?.some((bound) => bound.id === element.id && bound.type === 'arrow')) unsupported()
      }
    }

    const boundElements = element.boundElements as readonly { id: string; type: 'arrow' | 'text' }[] | null
    if (boundElements && new Set(boundElements.map((bound) => `${bound.id}\0${bound.type}`)).size !== boundElements.length) unsupported()
    for (const bound of boundElements ?? []) {
      const target = byId.get(bound.id)
      if (!target || target.type !== bound.type) unsupported()
      if (element.isDeleted || target.isDeleted) continue
      if (bound.type === 'arrow') {
        const startId = (target.startBinding as { elementId: string } | null)?.elementId
        const endId = (target.endBinding as { elementId: string } | null)?.elementId
        if (startId !== element.id && endId !== element.id) unsupported()
      } else if (target.containerId !== element.id) unsupported()
    }
  }

  const completedFrames = new Set<string>()
  for (const element of elements) {
    const path = new Set<string>()
    let current: PersistedExcalidrawElement | undefined = element
    while (current && current.frameId !== null) {
      if (path.has(current.id)) unsupported()
      if (completedFrames.has(current.id)) break
      path.add(current.id)
      current = byId.get(current.frameId as string)
    }
    path.forEach((id) => completedFrames.add(id))
  }
}

function canonicalAppState(value: unknown, allowFocusProjection: boolean): PersistedSceneAppState {
  const input = record(value)
  if (!allowFocusProjection) exact(input, APP_STATE_KEYS)
  else if (APP_STATE_KEYS.some((key) => !Object.hasOwn(input, key))) unsupported()
  const zoom = record(input.zoom)
  exact(zoom, ['value'])
  return {
    viewBackgroundColor: string(input.viewBackgroundColor),
    gridSize: input.gridSize === null ? null : number(input.gridSize),
    gridStep: number(input.gridStep),
    gridModeEnabled: boolean(input.gridModeEnabled),
    zenModeEnabled: boolean(input.zenModeEnabled),
    viewModeEnabled: boolean(input.viewModeEnabled),
    scrollX: number(input.scrollX),
    scrollY: number(input.scrollY),
    zoom: { value: number(zoom.value) },
    theme: oneOf(input.theme, ['light', 'dark'] as const),
  }
}

function projectRuntimeAppState(value: unknown): JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) unsupported()
  const prototype = Object.getPrototypeOf(value) as object | null
  if (prototype !== Object.prototype && prototype !== null) unsupported()
  const keys = Reflect.ownKeys(value)
  if (keys.length > MAX_CONTAINER_PROPERTIES) tooLarge()
  if (keys.some((key) => typeof key === 'symbol')) unsupported()
  for (const key of keys as string[]) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (!descriptor || !('value' in descriptor)) unsupported()
    if (SENSITIVE_KEY.test(key)) unsupported()
  }
  const projected: JsonRecord = Object.create(null) as JsonRecord
  for (const key of APP_STATE_KEYS) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (!descriptor || !('value' in descriptor)) unsupported()
    projected[key] = safeJsonTree(descriptor.value)
  }
  return projected
}

function projectRuntimeElements(value: readonly unknown[]): readonly unknown[] {
  if (value.length > MAX_ELEMENTS) tooLarge()
  return value.map((element) => {
    if (!element || typeof element !== 'object' || Array.isArray(element)) return element
    const keys = Reflect.ownKeys(element)
    if (keys.length > MAX_CONTAINER_PROPERTIES) tooLarge()
    if (keys.some((key) => typeof key === 'symbol')) unsupported()
    const stringKeys = keys as string[]
    const keySet = new Set(stringKeys)
    if (keySet.size !== stringKeys.length
      || COMMON_ELEMENT_KEYS.some((key) => !keySet.has(key))) unsupported()
    const prototype = Object.getPrototypeOf(element) as object | null
    if (prototype !== Object.prototype && prototype !== null) unsupported()
    const clone = Object.create(prototype) as object
    for (const key of stringKeys) {
      const descriptor = Object.getOwnPropertyDescriptor(element, key)
      if (!descriptor || !('value' in descriptor)) unsupported()
      if (key === 'customData') {
        if (!descriptor.enumerable) unsupported()
        if (descriptor.value === undefined) continue
      }
      Object.defineProperty(clone, key, descriptor)
    }
    return clone
  })
}

function decodedBase64Bytes(payload: string): number {
  if (payload.length > Math.ceil(MAX_FILE_BYTES / 3) * 4) tooLarge()
  if (payload.length % 4 !== 0) unsupported()
  const firstPadding = payload.indexOf('=')
  const contentLength = firstPadding === -1 ? payload.length : firstPadding
  const paddingLength = payload.length - contentLength
  if (paddingLength > 2 || (paddingLength > 0 && !payload.endsWith('='.repeat(paddingLength)))) unsupported()
  for (let index = 0; index < contentLength; index += 1) {
    const code = payload.charCodeAt(index)
    const valid = (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
      || (code >= 48 && code <= 57) || code === 43 || code === 47
    if (!valid) unsupported()
  }
  if ((paddingLength === 2 && contentLength % 4 !== 2)
    || (paddingLength === 1 && contentLength % 4 !== 3)) unsupported()
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0
  return payload.length / 4 * 3 - padding
}

function canonicalFiles(value: unknown): Record<string, PersistedSceneFile> {
  const input = record(value)
  const entries = Object.entries(input)
  if (entries.length > MAX_FILES) tooLarge()
  let aggregate = 0
  const result: Record<string, PersistedSceneFile> = Object.create(null) as Record<string, PersistedSceneFile>
  for (const [key, rawFile] of entries) {
    identifier(key)
    const file = record(rawFile)
    exact(file, ['id', 'mimeType', 'dataURL', 'created'], ['lastRetrieved', 'version'])
    const id = identifier(file.id)
    if (id !== key) unsupported()
    const mimeType = oneOf(file.mimeType, RASTER_MIMES)
    const dataURL = string(file.dataURL)
    const prefix = `data:${mimeType};base64,`
    if (!dataURL.startsWith(prefix)) unsupported()
    const bytes = decodedBase64Bytes(dataURL.slice(prefix.length))
    if (bytes > MAX_FILE_BYTES) tooLarge()
    aggregate += bytes
    assertSceneFileAggregateByteLength(aggregate)
    const canonical: PersistedSceneFile = {
      id,
      mimeType,
      dataURL,
      created: number(file.created),
      ...(Object.hasOwn(file, 'lastRetrieved') ? { lastRetrieved: number(file.lastRetrieved) } : {}),
      ...(Object.hasOwn(file, 'version') ? { version: integer(file.version) } : {}),
    }
    result[key] = canonical
  }
  return result
}

function attachmentReferences(board: BoardState): AttachmentSceneReference[] {
  return board.attachments.map((attachment) => canonicalAttachmentReference({
    attachmentId: attachment.id,
    storageRef: attachment.storageRef,
    size: attachment.size,
    mimeType: attachment.mimeType,
    sha256: attachment.sha256,
  }))
}

function canonicalAttachmentReference(value: unknown): AttachmentSceneReference {
  const input = record(value)
  exact(input, ['attachmentId', 'storageRef', 'size', 'mimeType', 'sha256'])
  const attachmentId = identifier(input.attachmentId)
  const storageRef = string(input.storageRef)
  const size = integer(input.size)
  const mimeType = string(input.mimeType)
  const sha256Value = string(input.sha256)
  if (storageRef !== `indexeddb:attachments:${attachmentId}` || size < 0
    || /[\u0000-\u001f\u007f]/u.test(mimeType)
    || !/^[a-f0-9]{64}$/.test(sha256Value)) unsupported()
  return { attachmentId, storageRef, size, mimeType, sha256: sha256Value }
}

function canonicalAttachmentReferences(value: unknown, board: BoardState): AttachmentSceneReference[] {
  if (!Array.isArray(value)) unsupported()
  const result = value.map(canonicalAttachmentReference)
  if (stableSerialize(result) !== stableSerialize(attachmentReferences(board))) unsupported()
  return result
}

function validateImageFileRelations(elements: readonly PersistedExcalidrawElement[], files: Record<string, PersistedSceneFile>): void {
  const referenced = new Set<string>()
  for (const element of elements) {
    if (element.type !== 'image') continue
    const fileId = element.fileId as string | null
    if (fileId === null || !Object.hasOwn(files, fileId)) unsupported()
    referenced.add(fileId)
  }
  if (Object.keys(files).some((id) => !referenced.has(id))) unsupported()
}

function canonicalScene(value: unknown, board: BoardState, allowFocusProjection: boolean): PersistedScene {
  const input = record(value)
  exact(input, ['elements', 'appState', 'files', 'attachmentReferences'])
  const elements = canonicalElements(input.elements)
  const files = canonicalFiles(input.files)
  validateImageFileRelations(elements, files)
  return {
    elements,
    appState: canonicalAppState(input.appState, allowFocusProjection),
    files,
    attachmentReferences: canonicalAttachmentReferences(input.attachmentReferences, board),
  }
}

function assertSafeStrings(value: JsonValue, key = ''): void {
  if (typeof value === 'string') {
    if (key !== 'dataURL' && (/(?:blob|file):\/\//i.test(value) || /^[A-Za-z]:[\\/]/.test(value) || /^\\\\/.test(value))) unsupported()
    return
  }
  if (Array.isArray(value)) {
    value.forEach((item) => assertSafeStrings(item, key))
    return
  }
  if (value && typeof value === 'object') {
    for (const [childKey, child] of Object.entries(value)) {
      if (SENSITIVE_KEY.test(childKey)) unsupported()
      assertSafeStrings(child, childKey)
    }
  }
}

function canonicalBody(value: unknown): WorkspaceSnapshotBody {
  const safe = safeJsonTree(value)
  assertSafeStrings(safe)
  const input = record(safe)
  exact(input, [
    'workspaceSchemaVersion', 'boardStateVersion', 'snapshotId', 'parentSnapshotId',
    'sequence', 'reason', 'createdAt', 'savedAt', 'boardState', 'scene',
  ])
  if (input.workspaceSchemaVersion !== WORKSPACE_SCHEMA_VERSION || input.boardStateVersion !== 2) unsupported()
  const boardState = canonicalBoardState(input.boardState)
  const sequence = integer(input.sequence)
  if (sequence < 0) unsupported()
  return {
    workspaceSchemaVersion: WORKSPACE_SCHEMA_VERSION,
    boardStateVersion: 2,
    snapshotId: identifier(input.snapshotId),
    parentSnapshotId: input.parentSnapshotId === null ? null : identifier(input.parentSnapshotId),
    sequence,
    reason: oneOf(input.reason, ['autosave', 'migration'] as const),
    createdAt: string(input.createdAt),
    savedAt: string(input.savedAt),
    boardState,
    scene: canonicalScene(input.scene, boardState, false),
  }
}

function canonicalBoardState(value: unknown): BoardState {
  try {
    return canonicalizeBoardState(value)
  } catch (error) {
    if (error instanceof Error && /(?:selection-output-too-large|too-large)/.test(error.message)) tooLarge()
    unsupported()
  }
}

function stableSerialize(value: unknown): string {
  const serialize = (current: unknown): string => {
    if (current === null || typeof current === 'boolean' || typeof current === 'string') return JSON.stringify(current)
    if (typeof current === 'number' && Number.isFinite(current)) return JSON.stringify(current)
    if (Array.isArray(current)) return `[${current.map(serialize).join(',')}]`
    if (current && typeof current === 'object') {
      return `{${Object.keys(current).sort().map((key) => `${JSON.stringify(key)}:${serialize((current as Record<string, unknown>)[key])}`).join(',')}}`
    }
    unsupported()
  }
  return serialize(value)
}

function utf8ByteLength(value: string): number {
  let bytes = 0
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x7f) bytes += 1
    else if (code <= 0x7ff) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff
      && index + 1 < value.length
      && value.charCodeAt(index + 1) >= 0xdc00
      && value.charCodeAt(index + 1) <= 0xdfff) {
      bytes += 4
      index += 1
    } else bytes += 3
  }
  return bytes
}

export function assertWorkspaceSnapshotByteLength(byteLength: number): void {
  if (!Number.isSafeInteger(byteLength) || byteLength < 0) unsupported()
  if (byteLength > MAX_SNAPSHOT_BYTES) tooLarge()
}

export function assertSceneFileAggregateByteLength(byteLength: number): void {
  if (!Number.isSafeInteger(byteLength) || byteLength < 0) unsupported()
  if (byteLength > MAX_AGGREGATE_FILE_BYTES) tooLarge()
}

function canonicalBytes(value: unknown): Uint8Array {
  const bytes = new TextEncoder().encode(stableSerialize(value))
  assertWorkspaceSnapshotByteLength(bytes.byteLength)
  return bytes
}

function canonicalByteLength(value: unknown): number {
  const byteLength = utf8ByteLength(stableSerialize(value))
  assertWorkspaceSnapshotByteLength(byteLength)
  return byteLength
}

async function sha256(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', canonicalBytes(value) as BufferSource)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export type PreparedWorkspaceSnapshot = Readonly<{
  body: WorkspaceSnapshotBody
  canonicalByteLength: number
}>

function normalizeWorkspaceError(error: unknown): never {
  if (error instanceof Error && [
    'unsupported-workspace-state', 'workspace-too-large', 'workspace-integrity-failed',
  ].includes(error.message)) throw error
  unsupported()
}

export function prepareWorkspaceSnapshot(draft: WorkspaceDraft): PreparedWorkspaceSnapshot {
  try {
    if (!(draft.now instanceof Date) || !Number.isFinite(draft.now.getTime())) unsupported()
    const boardState = canonicalBoardState(draft.boardState)
    const appState = projectRuntimeAppState(draft.appState)
    const createdAt = draft.now.toISOString()
    const rawBody = {
      workspaceSchemaVersion: WORKSPACE_SCHEMA_VERSION,
      boardStateVersion: 2,
      snapshotId: draft.snapshotId,
      parentSnapshotId: draft.parentSnapshotId,
      sequence: draft.sequence,
      reason: draft.reason,
      createdAt,
      savedAt: createdAt,
      boardState,
      scene: {
        elements: projectRuntimeElements(draft.elements),
        appState,
        files: draft.files,
        attachmentReferences: attachmentReferences(boardState),
      },
    }
    const safe = safeJsonTree(rawBody)
    assertSafeStrings(safe)
    const bodyInput = record(safe)
    const sceneInput = record(bodyInput.scene)
    const scene = canonicalScene(sceneInput, boardState, true)
    const body = canonicalBody({ ...bodyInput, scene })
    return { body, canonicalByteLength: canonicalByteLength(body) }
  } catch (error) {
    normalizeWorkspaceError(error)
  }
}

export async function encodeWorkspaceSnapshot(draft: WorkspaceDraft): Promise<StoredWorkspaceSnapshot> {
  try {
    const prepared = prepareWorkspaceSnapshot(draft)
    return { body: prepared.body, integrity: { algorithm: 'SHA-256', sha256: await sha256(prepared.body) } }
  } catch (error) {
    normalizeWorkspaceError(error)
  }
}

export async function decodeWorkspaceSnapshot(value: unknown): Promise<WorkspaceSnapshotBody> {
  try {
    const safe = safeJsonTree(value)
    assertSafeStrings(safe)
    const input = record(safe)
    exact(input, ['body', 'integrity'])
    const integrity = record(input.integrity)
    exact(integrity, ['algorithm', 'sha256'])
    if (integrity.algorithm !== 'SHA-256' || !/^[a-f0-9]{64}$/.test(string(integrity.sha256))) unsupported()
    const body = canonicalBody(input.body)
    if (await sha256(body) !== integrity.sha256) throw new Error('workspace-integrity-failed')
    return body
  } catch (error) {
    normalizeWorkspaceError(error)
  }
}

export function createMaterialChangeKey(body: Pick<WorkspaceSnapshotBody, 'boardState' | 'scene'>): string {
  try {
    const boardState = canonicalBoardState(body.boardState)
    const scene = canonicalScene(safeJsonTree(body.scene), boardState, false)
    return stableSerialize({ boardState, scene })
  } catch (error) {
    normalizeWorkspaceError(error)
  }
}
