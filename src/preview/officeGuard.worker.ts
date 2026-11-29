import {validateOfficePackage,type OfficeFormat} from './officePackage'
self.onmessage=async(event:MessageEvent<{buffer:ArrayBuffer;format:OfficeFormat}>)=>{
 try{await validateOfficePackage(event.data.buffer,event.data.format);self.postMessage({ok:true})}
 catch(error){const code=error instanceof Error&&/^office-[a-z-]+$/.test(error.message)?error.message:'office-format';self.postMessage({ok:false,code})}
}
