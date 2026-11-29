import {afterEach,it,expect,vi} from 'vitest'
import {openSpreadsheet} from './spreadsheetRuntime'
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers()})
it('terminates parser worker on cancellation and on timeout',async()=>{
 vi.useFakeTimers()
 const instances:any[]=[]
 vi.stubGlobal('Worker',class {terminate=vi.fn();postMessage=vi.fn();onmessage:any;onerror:any;constructor(){instances.push(this)}})
 const blob={size:4,arrayBuffer:async()=>new ArrayBuffer(4)} as Blob
 const controller=new AbortController(),pending=openSpreadsheet(blob,controller.signal)
 const aborted=expect(pending).rejects.toThrow('spreadsheet-aborted');await Promise.resolve();controller.abort();await aborted
 expect(instances[0].terminate).toHaveBeenCalledOnce()
 const timeout=openSpreadsheet(blob,new AbortController().signal),expired=expect(timeout).rejects.toThrow('spreadsheet-timeout')
 await vi.advanceTimersByTimeAsync(20000);await expired;expect(instances[1].terminate).toHaveBeenCalledOnce()
})
