import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {Excalidraw,CaptureUpdateAction} from '@excalidraw/excalidraw'
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types'
import {DocumentAnchorControls} from './DocumentAnchorControls'
import {insertDocumentAnchor,readDocumentAnchor} from './documentAnchor'
import {insertPdfPage,replacePdfPage,documentSource} from './insertPdfPage'
const raster='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1cAAAAASUVORK5CYII='
vi.mock('../preview/documentRuntime',()=>({openDocument:async()=>({close(){},render:async(page:number)=>({page,width:100,height:200,blob:new Blob([Uint8Array.from(atob(raster.split(',')[1]),c=>c.charCodeAt(0))],{type:'image/png'})})})}))
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals()})
it.each(['pdf','docx','pptx'] as const)('returns a real native %s image to its recorded page, raster and undo step',async format=>{
 vi.stubGlobal('ResizeObserver',class {observe(){}unobserve(){}disconnect(){}})
 vi.stubGlobal('Path2D',class {roundRect(){}})
 vi.stubGlobal('CanvasRenderingContext2D',class {roundRect(){}})
 vi.stubGlobal('matchMedia',()=>({matches:false,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){}}))
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockImplementation(function(this:HTMLCanvasElement){
  return new Proxy({canvas:this,measureText:()=>({width:10}),getLineDash:()=>[],getTransform:()=>({a:1,b:0,c:0,d:1,e:0,f:0})},{get:(target,key)=>key in target?target[key as keyof typeof target]:()=>{}}) as unknown as CanvasRenderingContext2D
 })

 let api:ExcalidrawImperativeAPI|null=null
 const root={current:document.createElement('div')},apiRef={current:null as ExcalidrawImperativeAPI|null}
 render(<Excalidraw excalidrawAPI={value=>{api=value;apiRef.current=value}} onChange={()=>root.current.dispatchEvent(new Event('whiteboard-pdf-scene'))}/>)
 await waitFor(()=>expect(api?.getAppState().isLoading).toBe(false))
 const editor=api!
 let docId='',noteId=''
 await act(async()=>{docId=insertPdfPage(editor,{page:2,width:100,height:200,blob:new Blob()},raster,'source',format).id})
 await act(async()=>{noteId=insertDocumentAnchor(editor,docId).id})
 expect(readDocumentAnchor(editor.getSceneElements().find(e=>e.id===noteId)! )?.position).toBe(2)
 await act(async()=>{editor.updateScene({appState:{selectedElementIds:{[docId]:true}},captureUpdate:CaptureUpdateAction.NEVER})})
 await act(async()=>{const doc=editor.getSceneElements().find(e=>e.id===docId)!;replacePdfPage(editor,docId,doc.version,{page:5,width:200,height:100,blob:new Blob()},raster)})
 const oldFile=(editor.getSceneElements().find(e=>e.id===docId)! as any).fileId
 await act(async()=>{editor.updateScene({appState:{selectedElementIds:{[noteId]:true}},captureUpdate:CaptureUpdateAction.NEVER})})
 render(<DocumentAnchorControls root={root} api={apiRef} load={async()=>new Blob()} mutate={async op=>op()} disabled={false}/>)
 fireEvent.click(screen.getByRole('button',{name:'回到來源'}))
 await waitFor(()=>expect(documentSource(editor.getSceneElements().find(e=>e.id===docId)!)?.page).toBe(2))
 expect((editor.getSceneElements().find(e=>e.id===docId)! as any).fileId).not.toBe(oldFile)
 expect(editor.getSceneElements().find(e=>e.id===docId)!.height).toBe(200)
 await act(async()=>{editor.history.commit(editor.history.prepare('undo')!.token)})
 expect(documentSource(editor.getSceneElements().find(e=>e.id===docId)!)?.page).toBe(5)
 await act(async()=>{editor.history.commit(editor.history.prepare('redo')!.token)})
 expect(documentSource(editor.getSceneElements().find(e=>e.id===docId)!)?.page).toBe(2)
},15000)
