import {getDocument,PDFWorker,type PDFDocumentProxy,type RenderTask} from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.mjs?url'
import {PDF_MAX_PAGES,PDF_TIMEOUT_MS,pdfPageSize,type PdfPageImage} from './pdfLimits'
import {readPdfPageText,type PdfTextPage} from './pdfText'

// Only bundled PDF.js resources are reachable; document-controlled URLs are never fetched.
const resources=import.meta.glob<string>('/node_modules/pdfjs-dist/{cmaps,standard_fonts,wasm}/*',{query:'?url',import:'default',eager:true,exhaustive:true})
const folders:Record<string,string>={cMapUrl:'cmaps',standardFontDataUrl:'standard_fonts',wasmUrl:'wasm'}
export type PdfSession={pages:number;render:(page:number)=>Promise<PdfPageImage>;readText?:(page:number)=>Promise<PdfTextPage>;close:()=>void}
export async function openPdf(blob:Blob,signal:AbortSignal):Promise<PdfSession>{
 if(blob.size>5*1024*1024)throw new Error('preview-input-too-large')
 if(signal.aborted)throw new Error('pdf-aborted')
 const bytes=new Uint8Array(await blob.arrayBuffer())
 if(signal.aborted)throw new Error('pdf-aborted')
 if(![37,80,68,70,45].every((v,i)=>bytes[i]===v))throw new Error('pdf-invalid')
 const port=new Worker(workerUrl,{type:'module'})
 const worker=PDFWorker.create({port})
 const assetAbort=new AbortController()
 class LocalBinaryDataFactory {
  async fetch({kind,filename}:{kind:string;filename:string}){
   if(!folders[kind]||!/^[\w.-]+$/.test(filename))throw new Error('pdf-resource')
   const url=resources[`/node_modules/pdfjs-dist/${folders[kind]}/${filename}`]
   if(!url)throw new Error('pdf-resource')
   const response=await fetch(url,{signal:assetAbort.signal,credentials:'omit',redirect:'error'})
   if(!response.ok)throw new Error('pdf-resource')
   return new Uint8Array(await response.arrayBuffer())
  }
 }
 const task=getDocument({data:bytes,worker,useWorkerFetch:false,BinaryDataFactory:LocalBinaryDataFactory,
  stopAtErrors:true,enableXfa:false,disableFontFace:false,useSystemFonts:false,maxImageSize:2_000_000,
  canvasMaxAreaInBytes:8_000_000,disableAutoFetch:true,disableStream:true,disableRange:true})
 let closed=false,document:PDFDocumentProxy,renderTask:RenderTask|undefined
 let rejectStopped:(reason:Error)=>void=()=>{}
 const stopped=new Promise<never>((_,reject)=>{rejectStopped=reject})
 // PDF.js may leave loading pending while awaiting a password. Cancellation must
 // settle our caller independently of its internal loading promise.
 void stopped.catch(()=>{})
 const onAbort=()=>close()
 const close=(reason=new Error('pdf-aborted'))=>{if(closed)return;closed=true;rejectStopped(reason);signal.removeEventListener('abort',onAbort);assetAbort.abort();renderTask?.cancel();void task.destroy().catch(()=>{});worker.destroy();port.terminate()}
 const bounded=async <T,>(promise:Promise<T>):Promise<T>=>{
  let timer:ReturnType<typeof setTimeout>|undefined
  try{return await Promise.race([promise,stopped,new Promise<never>((_,reject)=>{timer=setTimeout(()=>{const error=new Error('pdf-timeout');close(error);reject(error)},PDF_TIMEOUT_MS)})])}
  finally{clearTimeout(timer)}
 }
 signal.addEventListener('abort',onAbort,{once:true})
 task.onPassword=()=>close(new Error('pdf-password'))
 try{
  document=await bounded(task.promise.catch(error=>{if(error?.name==='PasswordException')throw new Error('pdf-password');throw error}))
  if(document.numPages<1||document.numPages>PDF_MAX_PAGES)throw new Error('pdf-pages')
 }catch(error){close();throw error}
 return {pages:document.numPages,close,async readText(pageNumber){
  if(closed||!Number.isInteger(pageNumber)||pageNumber<1||pageNumber>document.numPages)throw new Error('pdf-page')
  return bounded((async()=>{
   const page=await document.getPage(pageNumber)
   return readPdfPageText(page)
  })())
 },async render(pageNumber){
  if(closed||!Number.isInteger(pageNumber)||pageNumber<1||pageNumber>document.numPages)throw new Error('pdf-page')
  try{return await bounded((async()=>{
   const page=await document.getPage(pageNumber),base=page.getViewport({scale:1}),size=pdfPageSize(base.width,base.height)
   const canvas=globalThis.document.createElement('canvas');canvas.width=size.width;canvas.height=size.height
   try{
    renderTask=page.render({canvas,viewport:page.getViewport({scale:size.scale}),background:'rgb(255,255,255)'})
    await renderTask.promise
    const image=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(new Error('pdf-image')),'image/png'))
    if(closed||image.size>8*1024*1024)throw new Error('pdf-image')
    return {blob:image,width:size.width,height:size.height,page:pageNumber}
   }finally{canvas.width=0;canvas.height=0;page.cleanup();renderTask=undefined}
  })())}catch(error){close();throw error}
 }}
}
