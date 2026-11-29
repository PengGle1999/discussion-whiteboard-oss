import type {DocumentFormat} from '../preview/documentFormat'
import {CaptureUpdateAction,convertToExcalidrawElements,newElementWith} from '@excalidraw/excalidraw'
import type {ExcalidrawImperativeAPI,BinaryFileData} from '@excalidraw/excalidraw/types'
import type {PdfPageImage} from '../preview/pdfLimits'
import {retainPdfRasterForUndo} from './tableFiles'
export async function pdfPageDataUrl(page:PdfPageImage):Promise<string>{
 if(page.blob.type!=='image/png'||page.blob.size>8*1024*1024||!Number.isInteger(page.page)||page.page<1||page.page>100||!Number.isInteger(page.width)||!Number.isInteger(page.height)||page.width<1||page.height<1||page.width*page.height>2_000_000)throw new Error('invalid-pdf-page')
 return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onerror=()=>reject(new Error('pdf-image-read'));reader.onload=()=>typeof reader.result==='string'?resolve(reader.result):reject(new Error('pdf-image-read'));reader.readAsDataURL(page.blob)})
}
export function documentSource(element:{customData?:Record<string,any>|null}):{attachmentId:string;page:number;format:DocumentFormat}|null {
 const value=element.customData?.whiteboardDocument
 if(value&&['docx','pptx'].includes(value.format))return {attachmentId:value.attachmentId,page:value.page,format:value.format}
 const pdf=element.customData?.whiteboardPdf
 return pdf?{attachmentId:pdf.attachmentId,page:pdf.page,format:'pdf'}:null
}
export function replacePdfPage(api:ExcalidrawImperativeAPI,id:string,version:number,page:PdfPageImage,dataURL:string,anchorSelection?:{id:string;version:number}){
 const elements=api.getSceneElementsIncludingDeleted(),old=elements.find(e=>e.id===id&&!e.isDeleted)
 const state=api.getAppState(),source=old&&documentSource(old)
 const note=anchorSelection&&elements.find(e=>e.id===anchorSelection.id&&!e.isDeleted),anchor=note&&note.customData?.whiteboardAnchor
 // Native selection updates are asynchronous: authorize against the selected note,
 // then commit the page and its selection together instead of reading a pending selection.
 const validSelection=anchorSelection
  ? !!note&&note.type==='text'&&note.version===anchorSelection.version&&!!state.selectedElementIds[note.id]&&anchor?.version===1&&anchor.targetId===id&&anchor.attachmentId===source?.attachmentId&&anchor.format===source?.format&&anchor.position===page.page
  : !!state.selectedElementIds[id]
 if(!old||old.type!=='image'||old.locked||old.version!==version||!source||state.viewModeEnabled||!validSelection)throw new Error('pdf-object-changed')
 const fileId=`whiteboard-pdf-raster-${crypto.randomUUID()}` as BinaryFileData['id']
 const next=newElementWith(old,{fileId,status:'saved',height:old.width*page.height/page.width,crop:null,customData:old.customData?.whiteboardDocument?{whiteboardDocument:{...old.customData.whiteboardDocument,page:page.page}}:{whiteboardPdf:{...old.customData?.whiteboardPdf,page:page.page}}})
 api.addFiles([{id:fileId,mimeType:'image/png',dataURL,created:Date.now()} as BinaryFileData])
 if(old.fileId)retainPdfRasterForUndo(old.fileId)
 api.updateScene({elements:elements.map(e=>e.id===id?next:e),...(anchorSelection?{appState:{selectedElementIds:{[id]:true},selectedGroupIds:{}}}:{}),captureUpdate:CaptureUpdateAction.IMMEDIATELY,historySource:{actor:'human',operationId:crypto.randomUUID()}})
}
export function insertPdfPage(api:ExcalidrawImperativeAPI,page:PdfPageImage,dataURL:string,attachmentId:string,format:DocumentFormat='pdf'){
 const state=api.getAppState()
 if(state.viewModeEnabled||state.editingTextElement||state.multiElement)throw new Error('editor-busy')
 const id=crypto.randomUUID(),fileId=`whiteboard-pdf-raster-${crypto.randomUUID()}` as BinaryFileData['id'],width=Math.min(600,page.width),height=page.height*width/page.width
 const x=state.width/(2*state.zoom.value)-state.scrollX-width/2,y=state.height/(2*state.zoom.value)-state.scrollY-height/2
 const [element]=convertToExcalidrawElements([{type:'image',id,fileId,x,y,width,height,status:'saved',customData:format==='pdf'?{whiteboardPdf:{version:1,attachmentId,page:page.page}}:{whiteboardDocument:{version:1,attachmentId,page:page.page,format}}}],{regenerateIds:false})
 const file={id:fileId,mimeType:'image/png',dataURL,created:Date.now()} as BinaryFileData
 api.addFiles([file])
 api.updateScene({elements:[...api.getSceneElementsIncludingDeleted(),element],appState:{selectedElementIds:{[id]:true},selectedGroupIds:{}},captureUpdate:CaptureUpdateAction.IMMEDIATELY,historySource:{actor:'human',operationId:crypto.randomUUID()}})
 return element
}
