import {CaptureUpdateAction,convertToExcalidrawElements} from '@excalidraw/excalidraw'
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types'
import type {ExcalidrawElement} from '@excalidraw/excalidraw/element/types'
import {documentSource} from './insertPdfPage'
import {spreadsheetSource} from './spreadsheetElement'
export type DocumentAnchor={version:1;targetId:string;attachmentId:string;format:'pdf'|'docx'|'pptx'|'xlsx';position:number}
export function readDocumentAnchor(element:{customData?:Record<string,any>|null}):DocumentAnchor|null{
 const a=element.customData?.whiteboardAnchor
 return a?.version===1&&typeof a.targetId==='string'&&!!a.targetId&&typeof a.attachmentId==='string'&&!!a.attachmentId&&['pdf','docx','pptx','xlsx'].includes(a.format)&&Number.isInteger(a.position)&&a.position>=(a.format==='xlsx'?0:1)&&a.position<=(a.format==='xlsx'?99:100)?a:null
}
export function anchorSource(element:{customData?:Record<string,any>|null}){
 const sheet=spreadsheetSource(element),doc=documentSource(element)
 return sheet?{attachmentId:sheet.attachmentId,format:'xlsx' as const,position:sheet.sheet}:doc?{attachmentId:doc.attachmentId,format:doc.format,position:doc.page}:null
}
export function resolveAnchorTarget(elements:readonly ExcalidrawElement[],anchor:DocumentAnchor){
 const target=elements.find(e=>e.id===anchor.targetId&&!e.isDeleted),source=target&&anchorSource(target)
 if(!target||target.type!=='image'||source?.attachmentId!==anchor.attachmentId||source?.format!==anchor.format)throw new Error('anchor-source-missing')
 return target
}
export function insertDocumentAnchor(api:ExcalidrawImperativeAPI,id:string){
 const state=api.getAppState(),elements=api.getSceneElementsIncludingDeleted(),target=elements.find(e=>e.id===id&&!e.isDeleted),source=target&&anchorSource(target)
 if(!target||target.type!=='image'||!source||!state.selectedElementIds[id]||state.viewModeEnabled||state.editingTextElement||state.multiElement)throw new Error('anchor-source-changed')
 const anchor:DocumentAnchor={version:1,targetId:id,...source}
 const label=source.format==='xlsx'?`工作表 ${source.position+1}`:`第 ${source.position} 頁`
 const [note]=convertToExcalidrawElements([{type:'text',x:target.x+target.width+24,y:target.y,width:300,autoResize:false,fontSize:20,fontFamily:2,text:`${label} 註記\n雙擊編輯內容`,customData:{whiteboardAnchor:anchor}}],{regenerateIds:true})
 api.updateScene({elements:[...elements,note],appState:{selectedElementIds:{[note.id]:true},selectedGroupIds:{}},captureUpdate:CaptureUpdateAction.IMMEDIATELY,historySource:{actor:'human',operationId:crypto.randomUUID()}})
 return note
}
