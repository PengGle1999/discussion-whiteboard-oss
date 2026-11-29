import {expect,it,vi} from 'vitest'
import {insertPdfPage,pdfPageDataUrl,replacePdfPage} from './insertPdfPage'
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types'
it('inserts a page with source provenance in one immediate history update without replacing existing objects',()=>{
 const previous={id:'previous'},addFiles=vi.fn(),updateScene=vi.fn()
 const api={getAppState:()=>({width:1000,height:800,zoom:{value:1},scrollX:0,scrollY:0}),getSceneElementsIncludingDeleted:()=>[previous],addFiles,updateScene} as unknown as ExcalidrawImperativeAPI
 const page={blob:new Blob(['png'],{type:'image/png'}),page:2,width:1000,height:500}
 const element=insertPdfPage(api,page,'data:image/png;base64,AA==','source-1')
 expect(element).toMatchObject({type:'image',width:600,height:300,customData:{whiteboardPdf:{version:1,attachmentId:'source-1',page:2}}})
 expect(addFiles).toHaveBeenCalledWith([expect.objectContaining({id:element.type==='image'?element.fileId:null,mimeType:'image/png'})])
 expect(updateScene).toHaveBeenCalledTimes(1)
 expect(updateScene.mock.calls[0][0]).toMatchObject({elements:[previous,element],captureUpdate:'IMMEDIATELY',historySource:{actor:'human'}})
})
it('rejects invalid raster inputs before reading or editing the canvas',async()=>{
 await expect(pdfPageDataUrl({blob:new Blob(['svg'],{type:'image/svg+xml'}),page:1,width:100,height:100})).rejects.toThrow('invalid-pdf-page')
 const addFiles=vi.fn(),updateScene=vi.fn()
 const api={getAppState:()=>({viewModeEnabled:true}),addFiles,updateScene} as unknown as ExcalidrawImperativeAPI
 expect(()=>insertPdfPage(api,{blob:new Blob(),page:1,width:1,height:1},'','a')).toThrow('editor-busy')
 expect(addFiles).not.toHaveBeenCalled();expect(updateScene).not.toHaveBeenCalled()
})

it.each(['unselected','wrong-target','wrong-page','changed-note'])('rejects stale anchor selection: %s',kind=>{
 const original={id:'doc',type:'image',version:2,customData:{whiteboardPdf:{version:1,attachmentId:'file',page:5}}}
 const anchor={version:1,targetId:kind==='wrong-target'?'other':'doc',attachmentId:'file',format:'pdf',position:kind==='wrong-page'?4:2}
 const note={id:'note',type:'text',version:kind==='changed-note'?8:1,customData:{whiteboardAnchor:anchor}}
 const updateScene=vi.fn(),addFiles=vi.fn()
 const api={getSceneElementsIncludingDeleted:()=>[original,note],getAppState:()=>({selectedElementIds:kind==='unselected'?{doc:true}:{note:true}}),updateScene,addFiles} as unknown as ExcalidrawImperativeAPI
 expect(()=>replacePdfPage(api,'doc',2,{page:2,width:100,height:200,blob:new Blob()},'data:image/png;base64,AA==',{id:'note',version:1})).toThrow('pdf-object-changed')
 expect(addFiles).not.toHaveBeenCalled();expect(updateScene).not.toHaveBeenCalled()
})
