import {CaptureUpdateAction,convertToExcalidrawElements} from '@excalidraw/excalidraw'
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types'
import {documentSource} from './insertPdfPage'
import {PDF_TEXT_LIMIT} from '../preview/pdfText'
export function insertPdfText(api:ExcalidrawImperativeAPI,source:{id:string;page:number;attachmentId:string},text:string){
 const state=api.getAppState(),elements=api.getSceneElementsIncludingDeleted()
 const original=elements.find(e=>e.id===source.id&&!e.isDeleted),doc=original&&documentSource(original)
 if(!original||doc?.format!=='pdf'||doc.page!==source.page||doc.attachmentId!==source.attachmentId||!state.selectedElementIds[source.id]||state.viewModeEnabled||state.editingTextElement||state.multiElement)throw new Error('pdf-object-changed')
 if(!text.trim()||text.length>PDF_TEXT_LIMIT)throw new Error('pdf-text-limit')
 const [element]=convertToExcalidrawElements([{type:'text',x:original.x+original.width+24,y:original.y,width:Math.max(240,Math.min(600,original.width)),autoResize:false,text,fontSize:20,fontFamily:2}],{regenerateIds:true})
 api.updateScene({elements:[...elements,element],appState:{selectedElementIds:{[element.id]:true},selectedGroupIds:{}},captureUpdate:CaptureUpdateAction.IMMEDIATELY,historySource:{actor:'human',operationId:crypto.randomUUID()}})
 return element
}
