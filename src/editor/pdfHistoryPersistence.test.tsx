import {act,cleanup,render,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {Excalidraw,convertToExcalidrawElements,CaptureUpdateAction} from '@excalidraw/excalidraw'
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types'
import {insertPdfPage,replacePdfPage} from './insertPdfPage'
import {insertPdfText} from './insertPdfText'
import {tableFilesForSnapshot} from './tableFiles'
import {BoardStore} from '../board/boardStore'
import {importAttachment} from '../attachments/importAttachment'
import {MemoryAttachmentRepository} from '../attachments/attachmentRepository'
import {MemoryWorkspaceRepository} from '../board/workspaceRepository'
import {encodeWorkspaceSnapshot} from '../board/workspaceCodec'
import {recoverWorkspace} from '../board/workspaceRecovery'

afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals()})

it.each(['pdf','docx','pptx'] as const)('uses real native history for %s insertion and recovers page/source bytes from a fresh workspace load',async(format)=>{
 // Only browser geometry/painting are stubbed. Native Excalidraw scene/history,
 // attachment import, codec, repository and recovery functions run unmocked.
 vi.stubGlobal('ResizeObserver',class {observe(){}unobserve(){}disconnect(){}})
 vi.stubGlobal('Path2D',class {roundRect(){}})
 vi.stubGlobal('CanvasRenderingContext2D',class {roundRect(){}})
 vi.stubGlobal('matchMedia',()=>({matches:false,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){}}))
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockImplementation(function(this:HTMLCanvasElement){
  return new Proxy({canvas:this,measureText:()=>({width:10}),getLineDash:()=>[],getTransform:()=>({a:1,b:0,c:0,d:1,e:0,f:0})},{get:(target,key)=>key in target?target[key as keyof typeof target]:()=>{}}) as unknown as CanvasRenderingContext2D
 })
 const store=new BoardStore(),attachments=new MemoryAttachmentRepository(),repository=new MemoryWorkspaceRepository()
 const original=new File(['%PDF-1.7\nPDF history fixture'], 'history.pdf',{type:'application/pdf'})
 const {metadata,card}=await importAttachment(original,{x:0,y:0},store,attachments)
 const existing=convertToExcalidrawElements([{type:'rectangle',id:'unrelated',x:10,y:20,width:80,height:40}],{regenerateIds:false})
 let api:ExcalidrawImperativeAPI|undefined
 const view=render(<Excalidraw initialData={{elements:existing}} excalidrawAPI={value=>{api=value}}/>)
 await waitFor(()=>expect(api?.getSceneElements()).toHaveLength(1))
 await waitFor(()=>expect(api?.getAppState().isLoading).toBe(false))
 const ready=api!
 const raster='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1cAAAAASUVORK5CYII='
 let inserted:ReturnType<typeof insertPdfPage>
 await act(async()=>{inserted=insertPdfPage(ready,{blob:new Blob([],{type:'image/png'}),page:2,width:100,height:200},raster,metadata.id,format)})
 await waitFor(()=>expect(ready.getSceneElements()).toHaveLength(2))
 expect(ready.getAppState().selectedElementIds[inserted!.id]).toBe(true)
 const undo=ready.history.prepare('undo')
 expect(undo).not.toBeNull();expect(undo!.hasUnknownSource).toBe(false)
 expect(undo!.consumedEntries.every(entry=>entry.source.actor==='human')).toBe(true)
 await act(async()=>{ready.history.commit(undo!.token)})
 expect(ready.getSceneElements().map(e=>e.id)).toEqual(['unrelated'])
 expect(await attachments.get(metadata.id)).not.toBeNull()
 expect(ready.history.prepare('undo')).toBeNull()
 const undone=await encodeWorkspaceSnapshot({boardState:store.getBoard(),elements:ready.getSceneElementsIncludingDeleted(),appState:ready.getAppState(),files:tableFilesForSnapshot(ready.getSceneElementsIncludingDeleted(),ready.getFiles()),reason:'autosave',parentSnapshotId:null,sequence:1,now:new Date(),snapshotId:'pdf-history-undone'})
 await repository.commit(undone)
 const afterUndo=await recoverWorkspace({repository,attachmentRepository:attachments,legacyStorage:new Map(),now:()=>new Date(),createId:()=>crypto.randomUUID()})
 expect(afterUndo.body.scene.elements.filter(e=>!e.isDeleted).map(e=>e.id)).toEqual(['unrelated'])
 expect(afterUndo.body.boardState.sourceCards).toContainEqual(card)
 const redo=ready.history.prepare('redo')
 expect(redo).not.toBeNull()
 await act(async()=>{ready.history.commit(redo!.token)})
 expect(ready.getSceneElements().map(e=>e.id)).toEqual(['unrelated',inserted!.id])
 const key=format==='pdf'?'whiteboardPdf':'whiteboardDocument'
 expect(ready.getSceneElements()[1].customData?.[key]).toMatchObject({version:1,attachmentId:metadata.id,page:2})
 expect(ready.history.prepare('redo')).toBeNull()
 const beforeTurn=ready.getSceneElements()[1]
 await act(async()=>{replacePdfPage(ready,beforeTurn.id,beforeTurn.version,{blob:new Blob([],{type:'image/png'}),page:3,width:200,height:100},raster)})
 expect(ready.getSceneElements()[1].customData?.[key].page).toBe(3)
 expect(ready.getSceneElements()[1].height).toBe(beforeTurn.width/2)
 const turnUndo=ready.history.prepare('undo')!
 await act(async()=>{ready.history.commit(turnUndo.token)})
 expect(ready.getSceneElements()[1].customData?.[key].page).toBe(2)
 expect(ready.getSceneElements()[1].height).toBe(beforeTurn.height)
 const turnRedo=ready.history.prepare('redo')!
 await act(async()=>{ready.history.commit(turnRedo.token)})
 expect(ready.getSceneElements()[1].customData?.[key].page).toBe(3)
 const restoreTurn=ready.history.prepare('undo')!
 await act(async()=>{ready.history.commit(restoreTurn.token)})
 const snapshot=await encodeWorkspaceSnapshot({boardState:store.getBoard(),elements:ready.getSceneElementsIncludingDeleted(),appState:ready.getAppState(),files:tableFilesForSnapshot(ready.getSceneElementsIncludingDeleted(),ready.getFiles()),reason:'autosave',parentSnapshotId:'pdf-history-undone',sequence:2,now:new Date(),snapshotId:'pdf-history-saved'})
 await repository.commit(snapshot)
 view.unmount()
 const recovered=await recoverWorkspace({repository,attachmentRepository:attachments,legacyStorage:new Map(),now:()=>new Date(),createId:()=>crypto.randomUUID()})
 expect(recovered.source).toBe('latest');expect(recovered.warningCodes).toEqual([])
 expect(recovered.body.boardState.sourceCards).toContainEqual(card)
 expect(await (await attachments.get(metadata.id))!.text()).toBe(await original.text())
 expect(recovered.body.scene.elements.find(e=>e.id===inserted!.id)?.customData).toEqual(inserted!.customData)
 expect(Object.values(recovered.body.scene.files)[0].dataURL).toBe(raster)
 let reloaded:ExcalidrawImperativeAPI|undefined
 render(<Excalidraw initialData={recovered.body.scene as any} excalidrawAPI={value=>{reloaded=value}}/> )
 await waitFor(()=>expect(reloaded?.getAppState().isLoading).toBe(false))
 expect(reloaded!.getSceneElements().map(e=>e.id)).toEqual(['unrelated',inserted!.id])
 expect(Object.values(reloaded!.getFiles())[0].dataURL).toBe(raster)
 // Native history is session-local: reopening preserves content, not the old undo stack.
 expect(reloaded!.history.prepare('undo')).toBeNull()
 expect(reloaded!.history.prepare('redo')).toBeNull()
 if(format==='pdf'){
  await act(async()=>{reloaded!.updateScene({appState:{selectedElementIds:{[inserted!.id]:true}},captureUpdate:CaptureUpdateAction.NEVER})})
  let textId=''
  await act(async()=>{textId=insertPdfText(reloaded!,{id:inserted!.id,attachmentId:metadata.id,page:2},'擷取文字\n第二行').id})
  expect(reloaded!.getSceneElements().find(e=>e.id===textId)).toMatchObject({type:'text',text:'擷取文字\n第二行'})
  await act(async()=>{reloaded!.history.commit(reloaded!.history.prepare('undo')!.token)})
  expect(reloaded!.getSceneElements().map(e=>e.id)).toEqual(['unrelated',inserted!.id])
  await act(async()=>{reloaded!.history.commit(reloaded!.history.prepare('redo')!.token)})
  const withText=await encodeWorkspaceSnapshot({boardState:store.getBoard(),elements:reloaded!.getSceneElementsIncludingDeleted(),appState:reloaded!.getAppState(),files:tableFilesForSnapshot(reloaded!.getSceneElementsIncludingDeleted(),reloaded!.getFiles()),reason:'autosave',parentSnapshotId:'pdf-history-saved',sequence:3,now:new Date(),snapshotId:'pdf-text-saved'})
  await repository.commit(withText)
  const final=await recoverWorkspace({repository,attachmentRepository:attachments,legacyStorage:new Map(),now:()=>new Date(),createId:()=>crypto.randomUUID()})
  expect(final.body.scene.elements.find(e=>e.id===textId)).toMatchObject({text:'擷取文字\n第二行'})
 }
},15000)
