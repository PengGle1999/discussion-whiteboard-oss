import {CaptureUpdateAction,convertToExcalidrawElements,newElementWith} from '@excalidraw/excalidraw'
import type {ExcalidrawImperativeAPI,BinaryFileData} from '@excalidraw/excalidraw/types'
import type {SheetView} from '../preview/spreadsheet'
import {spreadsheetRaster} from './spreadsheetRaster'
import {spreadsheetPreviewLayout} from './spreadsheetLayout'
import {retainPdfRasterForUndo} from './tableFiles'
export type SpreadsheetSource={version:1;attachmentId:string;sheet:number}
export function spreadsheetSource(e:{customData?:Record<string,any>|null}):SpreadsheetSource|null{
 const v=e.customData?.whiteboardSpreadsheet
 return v?.version===1&&typeof v.attachmentId==='string'&&Number.isInteger(v.sheet)&&v.sheet>=0&&v.sheet<100?v:null
}
function raster(api:ExcalidrawImperativeAPI,sheet:SheetView){const id=`whiteboard-pdf-raster-${crypto.randomUUID()}` as BinaryFileData['id'];api.addFiles([{id,mimeType:'image/png',dataURL:spreadsheetRaster(sheet),created:Date.now()} as BinaryFileData]);return id}
export function insertSpreadsheet(api:ExcalidrawImperativeAPI,attachmentId:string,sheet:SheetView){
 const state=api.getAppState();if(state.viewModeEnabled||state.editingTextElement||state.multiElement)throw new Error('editor-busy')
 const {width,height}=spreadsheetPreviewLayout(sheet),id=crypto.randomUUID()
 const fileId=raster(api,sheet)
 const [element]=convertToExcalidrawElements([{type:'image',id,fileId,status:'saved',x:state.width/(2*state.zoom.value)-state.scrollX-width/2,y:state.height/(2*state.zoom.value)-state.scrollY-height/2,width,height,customData:{whiteboardSpreadsheet:{version:1,attachmentId,sheet:0}}}],{regenerateIds:false})
 api.updateScene({elements:[...api.getSceneElementsIncludingDeleted(),element],appState:{selectedElementIds:{[id]:true},selectedGroupIds:{}},captureUpdate:CaptureUpdateAction.IMMEDIATELY,historySource:{actor:'human',operationId:crypto.randomUUID()}})
 return element
}
export function selectSpreadsheetSheet(api:ExcalidrawImperativeAPI,id:string,sheet:number,view:SheetView,refresh?:SpreadsheetSource){
 const elements=api.getSceneElementsIncludingDeleted(),old=elements.find(e=>e.id===id&&!e.isDeleted),source=old&&spreadsheetSource(old)
 if(!old||old.type!=='image'||!source||old.locked||api.getAppState().viewModeEnabled||!Number.isInteger(sheet)||sheet<0||sheet>=100)throw new Error('spreadsheet-object-changed')
 if(refresh&&(source.attachmentId!==refresh.attachmentId||source.sheet!==refresh.sheet||!api.getAppState().selectedElementIds[id]))throw new Error('spreadsheet-object-changed')
 if(source.sheet===sheet&&!refresh)return
 const fileId=raster(api,view)
 if(old.type==='image'&&old.fileId)retainPdfRasterForUndo(old.fileId)
 const layout=spreadsheetPreviewLayout(view)
 const next=newElementWith(old,{fileId,height:old.width*layout.height/layout.width,crop:null,customData:{whiteboardSpreadsheet:{...source,sheet}}})
 api.updateScene({elements:elements.map(e=>e.id===id?next:e),captureUpdate:CaptureUpdateAction.IMMEDIATELY,historySource:{actor:'human',operationId:crypto.randomUUID()}})
}
