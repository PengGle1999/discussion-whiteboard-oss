import {afterEach,expect,it,vi} from 'vitest'
import {prepareSpreadsheetMedia,spreadsheetMediaImages} from './spreadsheetMediaImages'
import type {SheetView} from './spreadsheet'
afterEach(()=>vi.unstubAllGlobals())
const sheet=():SheetView=>({name:'Media',columns:[100],rows:[24],cells:[],media:[{kind:'image',x:200,y:100,width:100,height:80,dataUrl:'data:image/png;base64,AA==',title:'Logo'}]})
it('decodes local media before a sheet can be rasterized',async()=>{
 vi.stubGlobal('Image',class {naturalWidth=100;naturalHeight=80;onload:any;onerror:any;set src(_:string){queueMicrotask(()=>this.onload?.())}})
 const view=sheet();await prepareSpreadsheetMedia({sheets:[view]},new AbortController().signal)
 expect(spreadsheetMediaImages(view)?.[0]?.naturalWidth).toBe(100)
 expect(view.warnings).toBeUndefined()
})
it('does not fetch external images and reports a decode failure',async()=>{
 const setSource=vi.fn();vi.stubGlobal('Image',class {onload:any;onerror:any;set src(value:string){setSource(value)}})
 const view=sheet();view.media![0].dataUrl='https://example.invalid/private.png'
 await prepareSpreadsheetMedia({sheets:[view]},new AbortController().signal)
 expect(setSource).not.toHaveBeenCalled();expect(view.warnings?.[0]).toContain('Logo')
 expect(spreadsheetMediaImages(view)).toEqual([null])
})
it('stops a pending decode when parsing is cancelled',async()=>{
 const remove=vi.fn();vi.stubGlobal('Image',class {onload:any;onerror:any;removeAttribute=remove;set src(_:string){}})
 const controller=new AbortController(),pending=prepareSpreadsheetMedia({sheets:[sheet()]},controller.signal)
 controller.abort();await expect(pending).rejects.toThrow('spreadsheet-aborted');expect(remove).toHaveBeenCalledWith('src')
})
