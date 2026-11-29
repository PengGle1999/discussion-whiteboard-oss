import {expect,it,vi} from 'vitest'
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types'
import {insertDocumentAnchor,resolveAnchorTarget,readDocumentAnchor} from './documentAnchor'
const original={id:'doc',type:'image',x:10,y:20,width:300,height:400,version:1,customData:{whiteboardPdf:{version:1,attachmentId:'file',page:3}}}
it('creates an editable note pinned to the original page in one undo step',()=>{
 const updateScene=vi.fn(),api={getSceneElementsIncludingDeleted:()=>[original],getAppState:()=>({selectedElementIds:{doc:true}}),updateScene} as unknown as ExcalidrawImperativeAPI
 const note=insertDocumentAnchor(api,'doc')
 expect(note.type).toBe('text')
 expect(readDocumentAnchor(note)).toEqual({version:1,targetId:'doc',attachmentId:'file',format:'pdf',position:3})
 expect(updateScene.mock.calls[0][0]).toMatchObject({captureUpdate:'IMMEDIATELY',historySource:{actor:'human'}})
 const anchor=readDocumentAnchor(note)!
 expect(resolveAnchorTarget([{...original,customData:{whiteboardPdf:{version:1,attachmentId:'file',page:8}}}] as any,anchor).id).toBe('doc')
 expect(anchor.position).toBe(3)
 expect(()=>resolveAnchorTarget([{...original,isDeleted:true}] as any,anchor)).toThrow()
 expect(()=>resolveAnchorTarget([{...original,customData:{whiteboardPdf:{version:1,attachmentId:'different',page:3}}}] as any,anchor)).toThrow()
})
it('keeps Excel worksheet indices and rejects malformed anchors',()=>{
 const sheet={...original,customData:{whiteboardSpreadsheet:{version:1,attachmentId:'file',sheet:0}}}
 const api={getSceneElementsIncludingDeleted:()=>[sheet],getAppState:()=>({selectedElementIds:{doc:true}}),updateScene:vi.fn()} as unknown as ExcalidrawImperativeAPI
 expect(readDocumentAnchor(insertDocumentAnchor(api,'doc'))).toMatchObject({format:'xlsx',position:0})
 expect(readDocumentAnchor({customData:{whiteboardAnchor:{version:1,targetId:'doc',attachmentId:'file',format:'pdf',position:0}}})).toBeNull()
})
