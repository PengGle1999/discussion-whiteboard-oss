import type {WorkbookView} from './spreadsheet'
export async function openSpreadsheet(blob:Blob,signal:AbortSignal):Promise<WorkbookView>{
 if(blob.size>5*1024*1024)throw new Error('spreadsheet-limit')
 const buffer=await blob.arrayBuffer()
 if(signal.aborted)throw new Error('spreadsheet-aborted')
 return new Promise((resolve,reject)=>{
  const worker=new Worker(new URL('./spreadsheet.worker.ts',import.meta.url),{type:'module'})
  const finish=(error?:Error,value?:WorkbookView)=>{clearTimeout(timer);signal.removeEventListener('abort',abort);worker.terminate();error?reject(error):resolve(value!)}
  const abort=()=>finish(new Error('spreadsheet-aborted'))
  const timer=setTimeout(()=>finish(new Error('spreadsheet-timeout')),20000)
  signal.addEventListener('abort',abort,{once:true})
  worker.onmessage=e=>e.data?.ok?finish(undefined,e.data.value):finish(new Error(e.data?.code??'spreadsheet-invalid'))
  worker.onerror=()=>finish(new Error('spreadsheet-worker'))
  worker.postMessage(buffer,[buffer])
 })
}
