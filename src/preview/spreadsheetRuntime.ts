import {prepareSpreadsheetMedia} from './spreadsheetMediaImages'
import type {WorkbookView} from './spreadsheet'
export async function openSpreadsheet(blob:Blob,signal:AbortSignal):Promise<WorkbookView>{
 if(blob.size>5*1024*1024)throw new Error('spreadsheet-limit')
 const buffer=await blob.arrayBuffer()
 if(signal.aborted)throw new Error('spreadsheet-aborted')
 return new Promise((resolve,reject)=>{
  const worker=new Worker(new URL('./spreadsheet.worker.ts',import.meta.url),{type:'module'})
  let settled=false
  const decoding=new AbortController()
  const finish=(error?:Error,value?:WorkbookView)=>{if(settled)return;settled=true;clearTimeout(timer);signal.removeEventListener('abort',abort);worker.terminate();decoding.abort();error?reject(error):resolve(value!)}
  const abort=()=>finish(new Error('spreadsheet-aborted'))
  const timer=setTimeout(()=>finish(new Error('spreadsheet-timeout')),20000)
  signal.addEventListener('abort',abort,{once:true})
  worker.onmessage=e=>{
   if(!e.data?.ok){finish(new Error(e.data?.code??'spreadsheet-invalid'));return}
   void prepareSpreadsheetMedia(e.data.value,decoding.signal).then(()=>finish(undefined,e.data.value),error=>finish(error))
  }
  worker.onerror=()=>finish(new Error('spreadsheet-worker'))
  worker.postMessage(buffer,[buffer])
 })
}
