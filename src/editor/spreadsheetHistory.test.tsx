import {act,cleanup,render,waitFor} from '@testing-library/react'
import {afterEach,it,expect,vi} from 'vitest'
import {Excalidraw} from '@excalidraw/excalidraw'
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types'
import {insertSpreadsheet,selectSpreadsheetSheet} from './spreadsheetElement'
import {insertDocumentAnchor,readDocumentAnchor} from './documentAnchor'
import {BoardStore} from '../board/boardStore'
import {encodeWorkspaceSnapshot} from '../board/workspaceCodec'
import {MemoryWorkspaceRepository} from '../board/workspaceRepository'
import {MemoryAttachmentRepository} from '../attachments/attachmentRepository'
import {importAttachment} from '../attachments/importAttachment'
import {recoverWorkspace} from '../board/workspaceRecovery'
import {tableFilesForSnapshot} from './tableFiles'
const sheet={name:'Sheet',rows:[24],columns:[100],cells:[]}
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals()})
it('undoes sheet selection separately from insertion and recovers source plus selected sheet',async()=>{
 vi.stubGlobal('ResizeObserver',class {observe(){}unobserve(){}disconnect(){}})
 vi.stubGlobal('Path2D',class {roundRect(){}});vi.stubGlobal('CanvasRenderingContext2D',class {roundRect(){}})
 vi.spyOn(HTMLCanvasElement.prototype,'toDataURL').mockReturnValue('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1cAAAAASUVORK5CYII=')
 vi.stubGlobal('matchMedia',()=>({matches:false,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){}}))
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockImplementation(function(this:HTMLCanvasElement){return new Proxy({canvas:this,measureText:()=>({width:10}),getLineDash:()=>[],getTransform:()=>({a:1,b:0,c:0,d:1,e:0,f:0})},{get:(t,k)=>k in t?t[k as keyof typeof t]:()=>{}}) as unknown as CanvasRenderingContext2D})
 let api:ExcalidrawImperativeAPI|undefined
 render(<Excalidraw excalidrawAPI={value=>{api=value}}/>);await waitFor(()=>expect(api?.getAppState().isLoading).toBe(false))
 const store=new BoardStore(),attachments=new MemoryAttachmentRepository(),repo=new MemoryWorkspaceRepository()
 const {metadata}=await importAttachment(new File(['original workbook bytes'],'test.xlsx'),{x:0,y:0},store,attachments)
 let id='';await act(async()=>{id=insertSpreadsheet(api!,metadata.id,sheet).id})
 await act(async()=>{selectSpreadsheetSheet(api!,id,1,{...sheet,name:'Second',rows:[24,24,24]})})
 expect(api!.getSceneElements()[0].customData?.whiteboardSpreadsheet.sheet).toBe(1)
 expect(api!.getSceneElements()[0].height).toBe(114)
 await act(async()=>{api!.history.commit(api!.history.prepare('undo')!.token)})
 expect(api!.getSceneElements()[0].customData?.whiteboardSpreadsheet.sheet).toBe(0)
 expect(api!.getSceneElements()[0].height).toBe(66)
 await act(async()=>{api!.history.commit(api!.history.prepare('undo')!.token)})
 expect(api!.getSceneElements()).toHaveLength(0)
 await act(async()=>{api!.history.commit(api!.history.prepare('redo')!.token)})
 await act(async()=>{api!.history.commit(api!.history.prepare('redo')!.token)})
 await act(async()=>{selectSpreadsheetSheet(api!,id,1,sheet,{version:1,attachmentId:metadata.id,sheet:1})})
 expect(api!.getSceneElements()[0].height).toBe(66)
 await act(async()=>{api!.history.commit(api!.history.prepare('undo')!.token)})
 expect(api!.getSceneElements()[0].height).toBe(114)
 let noteId=''
 await act(async()=>{noteId=insertDocumentAnchor(api!,id).id})
 expect(readDocumentAnchor(api!.getSceneElements().find(e=>e.id===noteId)!)).toMatchObject({targetId:id,format:'xlsx',position:1})
 await act(async()=>{api!.history.commit(api!.history.prepare('undo')!.token)})
 expect(api!.getSceneElements().some(e=>e.id===noteId)).toBe(false)
 await act(async()=>{api!.history.commit(api!.history.prepare('redo')!.token)})
 const snapshot=await encodeWorkspaceSnapshot({boardState:store.getBoard(),elements:api!.getSceneElementsIncludingDeleted(),appState:api!.getAppState(),files:tableFilesForSnapshot(api!.getSceneElementsIncludingDeleted(),api!.getFiles()),reason:'autosave',parentSnapshotId:null,sequence:1,now:new Date(),snapshotId:'workbook-save'})
 await repo.commit(snapshot)
 const restored=await recoverWorkspace({repository:repo,attachmentRepository:attachments,legacyStorage:new Map(),now:()=>new Date(),createId:()=>crypto.randomUUID()})
 expect(restored.body.scene.elements[0].customData).toEqual({whiteboardSpreadsheet:{version:1,attachmentId:metadata.id,sheet:1}})
 expect(restored.body.scene.elements.find(e=>e.id===noteId)?.customData).toMatchObject({whiteboardAnchor:{targetId:id,format:'xlsx',position:1}})
 expect(await attachments.get(metadata.id)).not.toBeNull()
},15000)
