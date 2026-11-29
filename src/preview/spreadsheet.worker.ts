import {parseSpreadsheet} from './spreadsheet'
self.onmessage=async(event:MessageEvent<ArrayBuffer>)=>{
 try{self.postMessage({ok:true,value:await parseSpreadsheet(event.data)})}
 catch(error){self.postMessage({ok:false,code:error instanceof Error&&/^(office|spreadsheet)-[a-z-]+$/.test(error.message)?error.message:'spreadsheet-invalid'})}
}
