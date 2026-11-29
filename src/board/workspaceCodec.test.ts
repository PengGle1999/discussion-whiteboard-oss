import {DEFAULT_TABLE_STYLE} from './tableData'
import { describe, expect, it } from 'vitest'
import {tableFromValues} from './tableData'
import {formatCells,mergeCells,splitCell} from '../editor/tableOperations'
import type { BoardState } from './boardStore'
import type { AttachmentSceneReference } from './workspaceTypes'
import {
  createMaterialChangeKey,
  decodeWorkspaceSnapshot,
  encodeWorkspaceSnapshot,
  prepareWorkspaceSnapshot,
  assertSceneFileAggregateByteLength,
  assertWorkspaceSnapshotByteLength,
  type WorkspaceDraft,
} from './workspaceCodec'

const MiB = 1024 * 1024

function baseElement(type: string, id = `element-${type}`): Record<string, unknown> {
  return {
    id,
    type,
    x: 1,
    y: 2,
    strokeColor: '#1b1b1f',
    backgroundColor: 'transparent',
    fillStyle: 'solid',
    strokeWidth: 1,
    strokeStyle: 'solid',
    roundness: null,
    roughness: 1,
    opacity: 100,
    width: 100,
    height: 50,
    angle: 0,
    seed: 1,
    version: 1,
    versionNonce: 2,
    index: 'a0',
    isDeleted: false,
    groupIds: [],
    frameId: null,
    boundElements: null,
    updated: 1,
    link: null,
    locked: false,
  }
}

function elementFor(type: string): Record<string, unknown> {
  const base = baseElement(type)
  if (type === 'text') {
    return {
      ...base,
      fontSize: 20,
      fontFamily: 1,
      text: 'hello',
      textAlign: 'left',
      verticalAlign: 'top',
      containerId: null,
      originalText: 'hello',
      autoResize: true,
      lineHeight: 1.25,
    }
  }
  if (type === 'line' || type === 'arrow') {
    return {
      ...base,
      points: [[0, 0], [10, 10]],
      lastCommittedPoint: null,
      startBinding: null,
      endBinding: null,
      startArrowhead: null,
      endArrowhead: type === 'arrow' ? 'arrow' : null,
      ...(type === 'arrow' ? { elbowed: false } : {}),
    }
  }
  if (type === 'freedraw') {
    return {
      ...base,
      points: [[0, 0], [10, 10]],
      pressures: [0.5, 0.6],
      simulatePressure: false,
      lastCommittedPoint: null,
    }
  }
  if (type === 'image') {
    return {
      ...base,
      fileId: 'file-1',
      status: 'saved',
      scale: [1, 1],
      crop: null,
    }
  }
  if (type === 'frame') return { ...base, name: 'Frame' }
  return base
}

function boardState(): BoardState {
  return {
    elements: [],
    attachments: [{
      id: 'attachment-1',
      fileName: 'source.txt',
      mimeType: 'text/plain',
      extension: 'txt',
      size: 5,
      sha256: 'a'.repeat(64),
      importedAt: '2026-08-13T00:00:00.000Z',
      writtenAt: '2026-08-13T00:00:01.000Z',
      storageRef: 'indexeddb:attachments:attachment-1',
    }],
    sourceCards: [{
      id: 'source-card-1',
      attachmentId: 'attachment-1',
      collapsed: true,
      position: { x: 1, y: 2 },
      annotationIds: [],
      preview: {
        status: 'unavailable',
        adapterId: null,
        adapterVersion: null,
        errorCode: null,
      },
    }],
    selections: [],
    checkpoints: [],
  }
}

function draft(overrides: Partial<WorkspaceDraft> = {}): WorkspaceDraft {
  return {
    boardState: boardState(),
    elements: [elementFor('rectangle')],
    appState: {
      viewBackgroundColor: '#ffffff',
      gridSize: null,
      gridStep: 5,
      gridModeEnabled: false,
      zenModeEnabled: false,
      viewModeEnabled: false,
      scrollX: 0,
      scrollY: 0,
      zoom: { value: 1 },
      theme: 'light',
      selectedElementIds: { focusOnly: true },
    },
    files: {},
    reason: 'autosave',
    parentSnapshotId: null,
    sequence: 1,
    now: new Date('2026-08-13T00:00:02.000Z'),
    snapshotId: 'snapshot-1',
    ...overrides,
  }
}

describe('workspace codec canonical contract', () => {
  it('round trips merged and split cells with nonuniform tracks',async()=>{
    const base=tableFromValues([['A','B'],['C','D']]),split=splitCell(base,base.cells[0],2,3)
    const table=formatCells({...mergeCells(split,{r0:0,c0:0,r1:0,c1:1}),style:{...DEFAULT_TABLE_STYLE,fontSize:32,textColor:'#ff0000'}},{r0:1,c0:0,r1:1,c1:0},{bold:true,backgroundColor:'#ffff00'})
    const element={...elementFor('image'),customData:{whiteboardTable:table}}
    const saved=await encodeWorkspaceSnapshot(draft({elements:[element],files:{'file-1':{id:'file-1',mimeType:'image/png',dataURL:'data:image/png;base64,AA==',created:1}}}))
    expect(saved.body.scene.elements[0]).toMatchObject(element)
    await expect(decodeWorkspaceSnapshot(saved)).resolves.toEqual(saved.body)
  })
  it.each(['overlap','gap','unknown','weight','getter'])('rejects malformed structured table: %s',async kind=>{
    const table:any=tableFromValues([['A','B']])
    if(kind==='overlap')table.cells.push({...table.cells[0]})
    if(kind==='gap')table.cells.pop()
    if(kind==='unknown')table.cells[0].extra=true
    if(kind==='weight')table.columns[0]=NaN
    if(kind==='getter')Object.defineProperty(table.cells[0],'text',{get(){throw Error('must-not-read')}})
    await expect(encodeWorkspaceSnapshot(draft({elements:[{...elementFor('image'),customData:{whiteboardTable:table}}]}))).rejects.toThrow('unsupported-workspace-state')
  })
  it('round trips a single editable table and its native raster', async()=>{
    const element={...elementFor('image'),customData:{whiteboardTable:{version:2,values:[['A','B'],['C','D']]}}}
    const saved=await encodeWorkspaceSnapshot(draft({elements:[element],files:{'file-1':{id:'file-1',mimeType:'image/png',dataURL:'data:image/png;base64,AA==',created:1}}}))
    expect(saved.body.scene.elements[0]).toMatchObject(element)
    await expect(decodeWorkspaceSnapshot(saved)).resolves.toEqual(saved.body)
  })
  it.each([[],[['A'],['B','C']],[[5]],Array.from({length:20},()=>Array(20).fill('')), [['x'.repeat(2001)]]])('rejects invalid single-table values',async values=>{
    await expect(encodeWorkspaceSnapshot(draft({elements:[{...elementFor('image'),customData:{whiteboardTable:{version:2,values}}}]}))).rejects.toThrow('unsupported-workspace-state')
  })
  it('round trips bounded table cell coordinates while retaining the native group identity', async () => {
    const element = {...elementFor('rectangle'), groupIds:['table-group'], customData:{whiteboardTable:{version:1,row:0,column:1,rows:2,columns:3}}}
    const saved = await encodeWorkspaceSnapshot(draft({elements:[element]}))
    expect(saved.body.scene.elements[0]).toEqual(element)
    await expect(decodeWorkspaceSnapshot(saved)).resolves.toEqual(saved.body)
  })
  it.each([
    {version:2,row:0,column:0,rows:1,columns:1},
    {version:1,row:1,column:0,rows:1,columns:1},
    {version:1,row:0,column:0,rows:21,columns:1},
    {version:1,row:0,column:0,rows:1,columns:1,token:'secret'},
  ])('rejects invalid table metadata %j', async metadata => {
    await expect(encodeWorkspaceSnapshot(draft({elements:[{...elementFor('rectangle'),customData:{whiteboardTable:metadata}}]}))).rejects.toThrow('unsupported-workspace-state')
  })
  it('preserves native mouse freedraw with simulated pressure and an empty pressure array', async () => {
    const element = { ...elementFor('freedraw'), simulatePressure: true, pressures: [] }
    const saved = await encodeWorkspaceSnapshot(draft({ elements: [element] }))
    expect(saved.body.scene.elements[0]).toMatchObject({ simulatePressure: true, pressures: [] })
    await expect(decodeWorkspaceSnapshot(saved)).resolves.toEqual(saved.body)
  })
  it.each([
    { simulatePressure: false, pressures: [] },
    { simulatePressure: true, pressures: [0.5] },
    { simulatePressure: false, pressures: [0.5] },
  ])('rejects incomplete real pressure samples: %j', async (pressureState) => {
    const element = { ...elementFor('freedraw'), ...pressureState }
    await expect(encodeWorkspaceSnapshot(draft({ elements: [element] })))
      .rejects.toThrow('unsupported-workspace-state')
  })
  it.each(['text', 'arrow'] as const)('preserves a deleted %s after its container removes the reciprocal link', async (type) => {
    const target = { ...elementFor('rectangle'), id: 'target', boundElements: null }
    const deleted = {
      ...elementFor(type), isDeleted: true,
      ...(type === 'text' ? { containerId: 'target' }
        : { startBinding: { elementId: 'target', focus: 0, gap: 0 } }),
    }
    const saved = await encodeWorkspaceSnapshot(draft({ elements: [target, deleted] }))
    expect(saved.body.scene.elements[1]).toMatchObject(deleted)
    await expect(decodeWorkspaceSnapshot(saved)).resolves.toEqual(saved.body)
  })
  it('prepares the same canonical body and exact byte length used by encode', async () => {
    const input = draft()
    const prepared = prepareWorkspaceSnapshot(input)
    const encoded = await encodeWorkspaceSnapshot(input)
    expect(prepared.body).toEqual(encoded.body)
    expect(prepared.canonicalByteLength).toBe(new TextEncoder().encode(JSON.stringify(prepared.body)).byteLength)
  })
  it.each([
    ['rectangle', elementFor('rectangle')],
    ['text', elementFor('text')],
    ['freedraw', elementFor('freedraw')],
  ])('accepts a real Excalidraw 0.18.1 generated %s element', async (_type, element) => {
    // _newElementBase always emits this enumerable optional property.
    element.customData = undefined
    await expect(encodeWorkspaceSnapshot(draft({ elements: [element] }))).resolves.toBeDefined()
  })

  it.each([
    ['empty object', {}],
    ['null', null],
  ])('rejects runtime customData with %s value', async (_label, customData) => {
    const element = elementFor('rectangle')
    Object.defineProperty(element, 'customData', {
      configurable: true,
      enumerable: true,
      value: customData,
      writable: true,
    })

    await expect(encodeWorkspaceSnapshot(draft({ elements: [element] })))
      .rejects.toThrow('unsupported-workspace-state')
  })

  it('rejects non-enumerable runtime customData even when its value is undefined', async () => {
    const element = elementFor('rectangle')
    Object.defineProperty(element, 'customData', {
      configurable: true,
      enumerable: false,
      value: undefined,
      writable: true,
    })

    await expect(encodeWorkspaceSnapshot(draft({ elements: [element] })))
      .rejects.toThrow('unsupported-workspace-state')
  })

  it('rejects runtime customData accessors without executing the getter', async () => {
    const element = elementFor('rectangle')
    let getterCalls = 0
    Object.defineProperty(element, 'customData', {
      configurable: true,
      enumerable: true,
      get: () => {
        getterCalls += 1
        return undefined
      },
    })

    await expect(encodeWorkspaceSnapshot(draft({ elements: [element] })))
      .rejects.toThrow('unsupported-workspace-state')
    expect(getterCalls).toBe(0)
  })

  it('cannot hide changed customData behind descriptor observations', async () => {
    const element = elementFor('rectangle')
    Object.defineProperty(element, 'customData', {
      configurable: true,
      enumerable: true,
      value: undefined,
      writable: true,
    })
    let ownKeysObserved = false
    const runtimeElement = new Proxy(element, {
      ownKeys: (target) => {
        ownKeysObserved = true
        return Reflect.ownKeys(target)
      },
      getOwnPropertyDescriptor: (target, key) => {
        const descriptor = Reflect.getOwnPropertyDescriptor(target, key)
        if (key !== 'customData' || !descriptor || !('value' in descriptor)) return descriptor
        return {
          ...descriptor,
          value: ownKeysObserved ? { secret: true } : undefined,
        }
      },
    })

    await expect(encodeWorkspaceSnapshot(draft({ elements: [runtimeElement] })))
      .rejects.toThrow('unsupported-workspace-state')
  })

  it('bounds an over-wide runtime element before reading its property descriptors', async () => {
    const element = elementFor('rectangle')
    Object.defineProperty(element, 'customData', {
      configurable: true,
      enumerable: true,
      value: undefined,
      writable: true,
    })
    const extraKeys = Array.from({ length: 200_001 }, (_, index) => `extra-${index}`)
    let descriptorReads = 0
    const runtimeElement = new Proxy(element, {
      ownKeys: (target) => [...Reflect.ownKeys(target), ...extraKeys],
      getOwnPropertyDescriptor: (target, key) => {
        descriptorReads += 1
        return Reflect.getOwnPropertyDescriptor(target, key) ?? {
          configurable: true,
          enumerable: true,
          value: true,
          writable: true,
        }
      },
    })

    await expect(encodeWorkspaceSnapshot(draft({ elements: [runtimeElement] })))
      .rejects.toThrow('workspace-too-large')
    expect(descriptorReads).toBe(0)
  })

  it('removes only compatible customData from the encoded clone without mutating a frozen source', async () => {
    const element = elementFor('rectangle')
    Object.defineProperty(element, 'customData', {
      configurable: false,
      enumerable: true,
      value: undefined,
      writable: false,
    })
    const originalDescriptor = Object.getOwnPropertyDescriptor(element, 'customData')
    Object.freeze(element)

    const encoded = await encodeWorkspaceSnapshot(draft({ elements: [element] }))

    expect(encoded.body.scene.elements[0]).not.toHaveProperty('customData')
    expect(Object.getOwnPropertyDescriptor(element, 'customData')).toEqual(originalDescriptor)
    expect(Object.isFrozen(element)).toBe(true)
  })

  it('roundtrips an attachment with an empty browser MIME type without changing metadata', async () => {
    const input = draft()
    const board = input.boardState as BoardState
    const boardState = {
      ...board,
      attachments: board.attachments.map((item) => ({ ...item, mimeType: '' })),
    }

    const encoded = await encodeWorkspaceSnapshot({ ...input, boardState })

    expect(encoded.body.boardState.attachments[0]?.mimeType).toBe('')
    expect(encoded.body.scene.attachmentReferences[0]?.mimeType).toBe('')
    await expect(decodeWorkspaceSnapshot(encoded)).resolves.toEqual(encoded.body)
  })
  it('round-trips canonical material state and excludes focus-only app state', async () => {
    const encoded = await encodeWorkspaceSnapshot(draft({
      appState: {
        ...draft().appState as object,
        collaborators: new Map([['runtime-only', { username: 'ignored' }]]),
        editingElement: { runtimeOnly: true },
      },
    }))

    expect(encoded.body.scene.appState).toEqual({
      viewBackgroundColor: '#ffffff',
      gridSize: null,
      gridStep: 5,
      gridModeEnabled: false,
      zenModeEnabled: false,
      viewModeEnabled: false,
      scrollX: 0,
      scrollY: 0,
      zoom: { value: 1 },
      theme: 'light',
    })
    expect(encoded.body.scene.attachmentReferences).toEqual([{
      attachmentId: 'attachment-1',
      storageRef: 'indexeddb:attachments:attachment-1',
      size: 5,
      mimeType: 'text/plain',
      sha256: 'a'.repeat(64),
    }])
    expect(JSON.stringify(encoded)).not.toMatch(/blob:|pairing|token|file:\/\/|[A-Za-z]:\\/i)
    await expect(decodeWorkspaceSnapshot(encoded)).resolves.toEqual(encoded.body)
  })

  it.each(['rectangle', 'diamond', 'ellipse', 'text', 'line', 'arrow', 'freedraw', 'frame'])(
    'accepts the exact %s element shape',
    async (type) => {
      await expect(encodeWorkspaceSnapshot(draft({ elements: [elementFor(type)] }))).resolves.toBeDefined()
    },
  )

  it('accepts an image only when its raster file is canonical and matching', async () => {
    const image = elementFor('image')
    const files = {
      'file-1': {
        id: 'file-1',
        mimeType: 'image/png',
        dataURL: 'data:image/png;base64,AA==',
        created: 1,
        lastRetrieved: 2,
        version: 1,
      },
    }
    const encoded = await encodeWorkspaceSnapshot(draft({ elements: [image], files }))
    expect(encoded.body.scene.files).toEqual(files)
  })

  it.each(['docx','pptx'])('round-trips %s provenance and rejects unknown metadata',async format=>{
    const customData={whiteboardDocument:{version:1,attachmentId:'office-source',page:2,format}}
    const image={...elementFor('image'),customData},files={'file-1':{id:'file-1',mimeType:'image/png',dataURL:'data:image/png;base64,AA==',created:1}}
    const encoded=await encodeWorkspaceSnapshot(draft({elements:[image],files}))
    expect((await decodeWorkspaceSnapshot(encoded)).scene.elements[0].customData).toEqual(customData)
    for(const bad of [{...customData.whiteboardDocument,format:'docm'},{...customData.whiteboardDocument,page:101},{...customData.whiteboardDocument,url:'https://example.test'}]){
      await expect(encodeWorkspaceSnapshot(draft({elements:[{...image,customData:{whiteboardDocument:bad}}],files}))).rejects.toThrow('unsupported-workspace-state')
    }
  })

  it('round-trips bounded PDF page provenance and rejects additional metadata', async () => {
    const customData={whiteboardPdf:{version:1,attachmentId:'pdf-source-1',page:2}}
    const image={...elementFor('image'),customData}
    const files={'file-1':{id:'file-1',mimeType:'image/png',dataURL:'data:image/png;base64,AA==',created:1}}
    const encoded=await encodeWorkspaceSnapshot(draft({elements:[image],files}))
    expect(encoded.body.scene.elements[0].customData).toEqual(customData)
    const restored=await decodeWorkspaceSnapshot(encoded)
    expect(restored.scene.elements[0].customData).toEqual(customData)
    for(const bad of [{...customData.whiteboardPdf,page:101},{...customData.whiteboardPdf,url:'https://example.test'}]){
      await expect(encodeWorkspaceSnapshot(draft({elements:[{...image,customData:{whiteboardPdf:bad}}],files}))).rejects.toThrow('unsupported-workspace-state')
    }
  })

  it.each(['embeddable', 'iframe', 'magicframe', 'selection'])(
    'rejects forbidden %s elements',
    async (type) => {
      await expect(encodeWorkspaceSnapshot(draft({ elements: [elementFor(type)] })))
        .rejects.toThrow('unsupported-workspace-state')
    },
  )

  it.each([
    ['element extra key', { elements: [{ ...elementFor('rectangle'), extra: true }] }],
    ['non-null link', { elements: [{ ...elementFor('rectangle'), link: 'https://example.test' }] }],
    ['non-empty customData', { elements: [{ ...elementFor('rectangle'), customData: { secret: 1 } }] }],
    ['connector token', { appState: { ...draft().appState as object, connectorToken: 'secret' } }],
    ['session state', { appState: { ...draft().appState as object, sessionId: 'secret' } }],
    ['filesystem path', { appState: { ...draft().appState as object, path: 'C:\\secret.txt' } }],
    ['object URL', { appState: { ...draft().appState as object, previewObjectUrl: 'blob:unsafe' } }],
  ])('rejects %s', async (_label, overrides) => {
    await expect(encodeWorkspaceSnapshot(draft(overrides as Partial<WorkspaceDraft>)))
      .rejects.toThrow('unsupported-workspace-state')
  })

  it('rejects malformed appState rather than inventing defaults', async () => {
    const invalid = { ...draft().appState as Record<string, unknown> }
    delete invalid.gridStep
    await expect(encodeWorkspaceSnapshot(draft({ appState: invalid })))
      .rejects.toThrow('unsupported-workspace-state')
  })

  it.each([
    ['MIME mismatch', { id: 'file-1', mimeType: 'image/png', dataURL: 'data:image/jpeg;base64,AA==', created: 1 }],
    ['SVG', { id: 'file-1', mimeType: 'image/svg+xml', dataURL: 'data:image/svg+xml;base64,AA==', created: 1 }],
    ['blob URL', { id: 'file-1', mimeType: 'image/png', dataURL: 'blob:unsafe', created: 1 }],
    ['remote URL', { id: 'file-1', mimeType: 'image/png', dataURL: 'https://example.test/a.png', created: 1 }],
    ['extra file key', { id: 'file-1', mimeType: 'image/png', dataURL: 'data:image/png;base64,AA==', created: 1, token: 'x' }],
  ])('rejects raster file %s', async (_label, file) => {
    await expect(encodeWorkspaceSnapshot(draft({
      elements: [elementFor('image')],
      files: { 'file-1': file },
    }))).rejects.toThrow('unsupported-workspace-state')
  })

  it('rejects attachment reference drift on decode', async () => {
    const encoded = await encodeWorkspaceSnapshot(draft())
    const changed = structuredClone(encoded)
    ;(changed.body.scene.attachmentReferences as AttachmentSceneReference[])[0] = {
      ...changed.body.scene.attachmentReferences[0],
      size: 6,
    }
    await expect(decodeWorkspaceSnapshot(changed)).rejects.toThrow('unsupported-workspace-state')
  })

  it('uses deterministic SHA-256 independent of object insertion order', async () => {
    const first = await encodeWorkspaceSnapshot(draft())
    const reordered = {
      integrity: { sha256: first.integrity.sha256, algorithm: 'SHA-256' as const },
      body: Object.fromEntries(Object.entries(first.body).reverse()),
    }
    await expect(decodeWorkspaceSnapshot(reordered)).resolves.toEqual(first.body)
    expect((await encodeWorkspaceSnapshot(draft())).integrity.sha256).toBe(first.integrity.sha256)
  })

  it('fails closed when integrity does not match the canonical body', async () => {
    const encoded = await encodeWorkspaceSnapshot(draft())
    await expect(decodeWorkspaceSnapshot({
      ...encoded,
      integrity: { ...encoded.integrity, sha256: '0'.repeat(64) },
    })).rejects.toThrow('workspace-integrity-failed')
  })

  it('rejects an integrity-valid snapshot with a hidden element property', async () => {
    const encoded = await encodeWorkspaceSnapshot(draft())
    Object.defineProperty(encoded.body.scene.elements[0], 'customData', {
      configurable: true,
      enumerable: false,
      value: {},
      writable: true,
    })

    await expect(decodeWorkspaceSnapshot(encoded)).rejects.toThrow('unsupported-workspace-state')
  })

  it('rejects a hidden element property when deriving a material change key', async () => {
    const encoded = await encodeWorkspaceSnapshot(draft())
    Object.defineProperty(encoded.body.scene.elements[0], 'customData', {
      configurable: true,
      enumerable: false,
      value: undefined,
      writable: true,
    })

    expect(() => createMaterialChangeKey(encoded.body)).toThrow('unsupported-workspace-state')
  })

  it('material key ignores snapshot envelope metadata but changes with material state', async () => {
    const encoded = await encodeWorkspaceSnapshot(draft())
    const later = await encodeWorkspaceSnapshot(draft({
      snapshotId: 'snapshot-2',
      parentSnapshotId: 'snapshot-1',
      sequence: 2,
      reason: 'migration',
      now: new Date('2026-08-13T01:00:00.000Z'),
    }))
    expect(createMaterialChangeKey(encoded.body)).toBe(createMaterialChangeKey(later.body))

    const changed = structuredClone(encoded.body)
    ;(changed.scene.appState as { scrollX: number }).scrollX = 10
    expect(createMaterialChangeKey(changed)).not.toBe(createMaterialChangeKey(encoded.body))
  })
})

describe('workspace codec immutable boundaries', () => {
  it.each([
    ['a huge extra object graph', Array.from({ length: 200_001 }, () => ({ value: 1 }))],
    ['a huge extra string', 'x'.repeat(2_000_001)],
  ])('bounds traversal before rejecting %s', async (_label, extra) => {
    await expect(encodeWorkspaceSnapshot(draft({
      elements: [{ ...elementFor('rectangle'), extra }],
    })))
      .rejects.toThrow('workspace-too-large')
  })

  it('bounds a wide flat object before allocating all property descriptors', async () => {
    const wide = Object.fromEntries(Array.from({ length: 200_001 }, (_, index) => [`p${index}`, index]))
    await expect(encodeWorkspaceSnapshot(draft({
      elements: [{ ...elementFor('rectangle'), extra: wide }],
    }))).rejects.toThrow('workspace-too-large')
  }, 30_000)

  it('counts primitive array elements toward the global traversal budget', async () => {
    const wide = Array.from({ length: 200_001 }, (_, index) => index)
    await expect(encodeWorkspaceSnapshot(draft({
      elements: [{ ...elementFor('rectangle'), extra: wide }],
    }))).rejects.toThrow('workspace-too-large')
  }, 30_000)

  it('counts combined primitive visits across containers below the per-container width cap', async () => {
    const chunks = Array.from({ length: 3 }, (_, chunk) =>
      Array.from({ length: 150_000 }, (_, index) => chunk * 150_000 + index))
    await expect(encodeWorkspaceSnapshot(draft({
      elements: [{ ...elementFor('rectangle'), extra: chunks }],
    }))).rejects.toThrow('workspace-too-large')
  }, 30_000)

  it('preflights a wide runtime appState before allocating all property descriptors', async () => {
    const appState = {
      ...draft().appState as object,
      ...Object.fromEntries(Array.from({ length: 200_001 }, (_, index) => [`runtime${index}`, index])),
    }
    await expect(encodeWorkspaceSnapshot(draft({ appState })))
      .rejects.toThrow('workspace-too-large')
  }, 30_000)

  it('preflights encoded base64 length before scanning the full payload', async () => {
    const encodedLength = Math.ceil((25 * MiB + 1) / 3) * 4
    const payload = 'A'.repeat(encodedLength)
    await expect(encodeWorkspaceSnapshot(draft({ files: {
      oversized: {
        id: 'oversized', mimeType: 'image/png',
        dataURL: `data:image/png;base64,${payload}`, created: 1,
      },
    } }))).rejects.toThrow('workspace-too-large')
  }, 30_000)

  it('enforces aggregate decoded scene-file bytes through the normal API', async () => {
    const bytes = 25 * MiB
    const payload = `${'A'.repeat(Math.ceil(bytes / 3) * 4 - 1)}=`
    const file = (id: string) => ({
      id, mimeType: 'image/png', dataURL: `data:image/png;base64,${payload}`, created: 1,
    })
    await expect(encodeWorkspaceSnapshot(draft({ files: {
      f1: file('f1'), f2: file('f2'), f3: file('f3'), f4: file('f4'), f5: file('f5'),
    } }))).rejects.toThrow('workspace-too-large')
  }, 30_000)

  it.each([
    [100 * MiB - 1, true],
    [100 * MiB, true],
    [100 * MiB + 1, false],
  ])('enforces aggregate decoded file byte limit at %s without duplicate large allocations', (bytes, accepted) => {
    if (accepted) expect(() => assertSceneFileAggregateByteLength(bytes)).not.toThrow()
    else expect(() => assertSceneFileAggregateByteLength(bytes)).toThrow('workspace-too-large')
  })

  it.each([
    [128 * MiB - 1, true],
    [128 * MiB, true],
    [128 * MiB + 1, false],
  ])('enforces canonical UTF-8 snapshot byte limit at %s without allocating it', (bytes, accepted) => {
    if (accepted) expect(() => assertWorkspaceSnapshotByteLength(bytes)).not.toThrow()
    else expect(() => assertWorkspaceSnapshotByteLength(bytes)).toThrow('workspace-too-large')
  })

  it.each([
    ['element count', 9_999, true],
    ['element count', 10_000, true],
    ['element count', 10_001, false],
  ])('%s accepts=%s at %s', async (_label, count, accepted) => {
    const element = elementFor('rectangle')
    const elements = Array.from({ length: count }, (_, index) => ({ ...element, id: `e${index}` }))
    const result = encodeWorkspaceSnapshot(draft({ elements }))
    if (accepted) await expect(result).resolves.toBeDefined()
    else await expect(result).rejects.toThrow('workspace-too-large')
  }, 30_000)

  it.each([
    [199_999, true],
    [200_000, true],
    [200_001, false],
  ])('enforces text UTF-16 length %s', async (length, accepted) => {
    const element = { ...elementFor('text'), text: 'x'.repeat(length), originalText: 'x'.repeat(length) }
    const result = encodeWorkspaceSnapshot(draft({ elements: [element] }))
    if (accepted) await expect(result).resolves.toBeDefined()
    else await expect(result).rejects.toThrow('workspace-too-large')
  })

  it.each([
    [99_999, true],
    [100_000, true],
    [100_001, false],
  ])('enforces points per element %s', async (count, accepted) => {
    const element = { ...elementFor('line'), points: Array.from({ length: count }, () => [0, 0]) }
    const result = encodeWorkspaceSnapshot(draft({ elements: [element] }))
    if (accepted) await expect(result).resolves.toBeDefined()
    else await expect(result).rejects.toThrow('workspace-too-large')
  }, 30_000)

  it.each([
    [255, true],
    [256, true],
    [257, false],
  ])('enforces identifier UTF-16 length %s', async (length, accepted) => {
    const element = elementFor('rectangle')
    element.id = 'x'.repeat(length)
    const result = encodeWorkspaceSnapshot(draft({ elements: [element] }))
    if (accepted) await expect(result).resolves.toBeDefined()
    else await expect(result).rejects.toThrow('workspace-too-large')
  })

  it.each([
    [63, true],
    [64, true],
    [65, false],
  ])('enforces group and bound list length %s', async (length, accepted) => {
    const element = elementFor('rectangle')
    element.groupIds = Array.from({ length }, (_, index) => `g${index}`)
    element.boundElements = Array.from({ length }, (_, index) => ({ id: `b${index}`, type: 'arrow' }))
    const arrows = Array.from({ length }, (_, index) => ({
      ...elementFor('arrow'),
      id: `b${index}`,
      startBinding: { elementId: element.id, focus: 0, gap: 0 },
    }))
    const result = encodeWorkspaceSnapshot(draft({ elements: [element, ...arrows] }))
    if (accepted) await expect(result).resolves.toBeDefined()
    else await expect(result).rejects.toThrow('workspace-too-large')
  })

  it('enforces the 256 scene-file count', async () => {
    const files = Object.fromEntries(Array.from({ length: 257 }, (_, index) => [
      `f${index}`,
      { id: `f${index}`, mimeType: 'image/png', dataURL: 'data:image/png;base64,AA==', created: 1 },
    ]))
    await expect(encodeWorkspaceSnapshot(draft({ files }))).rejects.toThrow('workspace-too-large')
  })

  it('enforces 25 MiB decoded bytes per scene file', async () => {
    const bytes = 25 * MiB + 1
    const encodedLength = Math.ceil(bytes / 3) * 4
    const padding = (3 - bytes % 3) % 3
    const base64 = `${'A'.repeat(encodedLength - padding)}${'='.repeat(padding)}`
    await expect(encodeWorkspaceSnapshot(draft({ files: {
      oversized: { id: 'oversized', mimeType: 'image/png', dataURL: `data:image/png;base64,${base64}`, created: 1 },
    } }))).rejects.toThrow('workspace-too-large')
  }, 30_000)
})

describe('workspace codec scene graph integrity', () => {
  it.each([
    ['missing frame target', [{ ...elementFor('rectangle'), frameId: 'missing' }]],
    ['missing text container', [{ ...elementFor('text'), containerId: 'missing' }]],
    ['missing start binding target', [{ ...elementFor('arrow'), startBinding: { elementId: 'missing', focus: 0, gap: 0 } }]],
    ['missing bound target', [{ ...elementFor('rectangle'), boundElements: [{ id: 'missing', type: 'arrow' }] }]],
  ])('rejects %s', async (_label, elements) => {
    await expect(encodeWorkspaceSnapshot(draft({ elements })))
      .rejects.toThrow('unsupported-workspace-state')
  })

  it('rejects non-reciprocal arrow bindings', async () => {
    const target = { ...elementFor('rectangle'), id: 'target' }
    const arrow = {
      ...elementFor('arrow'), id: 'arrow',
      startBinding: { elementId: 'target', focus: 0, gap: 0 },
    }
    await expect(encodeWorkspaceSnapshot(draft({ elements: [target, arrow] })))
      .rejects.toThrow('unsupported-workspace-state')
  })

  it('accepts reciprocal binding and bound-element relations', async () => {
    const target = {
      ...elementFor('rectangle'), id: 'target',
      boundElements: [{ id: 'arrow', type: 'arrow' }],
    }
    const arrow = {
      ...elementFor('arrow'), id: 'arrow',
      startBinding: { elementId: 'target', focus: 0, gap: 0 },
    }
    await expect(encodeWorkspaceSnapshot(draft({ elements: [target, arrow] }))).resolves.toBeDefined()
  })

  it('rejects self-referential frame membership', async () => {
    const frame = { ...elementFor('frame'), id: 'frame', frameId: 'frame' }
    await expect(encodeWorkspaceSnapshot(draft({ elements: [frame] })))
      .rejects.toThrow('unsupported-workspace-state')
  })

  it('rejects cyclic frame membership', async () => {
    const first = { ...elementFor('frame'), id: 'frame-a', frameId: 'frame-b' }
    const second = { ...elementFor('frame'), id: 'frame-b', frameId: 'frame-a' }
    await expect(encodeWorkspaceSnapshot(draft({ elements: [first, second] })))
      .rejects.toThrow('unsupported-workspace-state')
  })

  it('rejects duplicate bound-element relations', async () => {
    const target = {
      ...elementFor('rectangle'), id: 'target',
      boundElements: [{ id: 'arrow', type: 'arrow' }, { id: 'arrow', type: 'arrow' }],
    }
    const arrow = {
      ...elementFor('arrow'), id: 'arrow',
      startBinding: { elementId: 'target', focus: 0, gap: 0 },
    }
    await expect(encodeWorkspaceSnapshot(draft({ elements: [target, arrow] })))
      .rejects.toThrow('unsupported-workspace-state')
  })
})

describe('workspace codec hostile input normalization', () => {
  it.each([
    ['revoked proxy', () => {
      const { proxy, revoke } = Proxy.revocable({}, {})
      revoke()
      return proxy
    }],
    ['throwing ownKeys trap', () => new Proxy({}, { ownKeys: () => { throw new Error('attacker-secret') } })],
    ['throwing prototype trap', () => new Proxy({}, { getPrototypeOf: () => { throw new Error('attacker-secret') } })],
    ['throwing getter', () => Object.defineProperty({}, 'boardState', { enumerable: true, get: () => { throw new Error('attacker-secret') } })],
    ['throwing toJSON getter', () => Object.defineProperty({}, 'toJSON', { enumerable: true, get: () => { throw new Error('attacker-secret') } })],
  ])('normalizes %s without leaking native or attacker errors', async (_label, makeValue) => {
    let caught: unknown
    try {
      await decodeWorkspaceSnapshot(makeValue())
    } catch (error) {
      caught = error
    }
    expect(caught).toEqual(new Error('unsupported-workspace-state'))
  })

  it('normalizes cycles and maps excessive depth to bounded workspace errors', async () => {
    const cycle: Record<string, unknown> = {}
    cycle.self = cycle
    await expect(decodeWorkspaceSnapshot(cycle)).rejects.toThrow('unsupported-workspace-state')

    let deep: Record<string, unknown> = {}
    for (let index = 0; index < 66; index += 1) deep = { child: deep }
    await expect(decodeWorkspaceSnapshot(deep)).rejects.toThrow('workspace-too-large')
  })
})

it.each(['pdf','docx','pptx','xlsx'])('preserves a bounded %s text anchor through save/reload',async format=>{
 const whiteboardAnchor={version:1,targetId:'source',attachmentId:'attachment',format,position:format==='xlsx'?0:3}
 const saved=await encodeWorkspaceSnapshot(draft({elements:[{...elementFor('text'),customData:{whiteboardAnchor}}]}))
 const body=await decodeWorkspaceSnapshot(saved)
 expect(body.scene.elements[0].customData).toEqual({whiteboardAnchor})
})
it.each([{format:'pdf',position:0},{format:'xlsx',position:100},{format:'html',position:1},{format:'pdf',position:1,extra:true}])('rejects malformed document anchors %j',async fields=>{
 const whiteboardAnchor={version:1,targetId:'source',attachmentId:'attachment',...fields}
 await expect(encodeWorkspaceSnapshot(draft({elements:[{...elementFor('text'),customData:{whiteboardAnchor}}]}))).rejects.toThrow('unsupported-workspace-state')
})
