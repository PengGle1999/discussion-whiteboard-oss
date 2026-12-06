import {afterEach,expect,it,vi} from 'vitest'
import {spreadsheetRaster} from './spreadsheetRaster'
import {spreadsheetPreviewScale,spreadsheetPreviewLayout} from './spreadsheetLayout'
import type {SheetView} from '../preview/spreadsheet'
afterEach(()=>vi.restoreAllMocks())
it('includes far-right and bottom cells in the complete preview',()=>{
 const sheet:SheetView={name:'Full',columns:[800,800],rows:[500,500],cells:[{row:1,col:1,text:'last cell',rowSpan:1,colSpan:1,bold:false,italic:false,size:14,align:'left',wrap:false}]}
 const fillText=vi.fn(),scale=vi.fn()
 const ctx=new Proxy({fillText,scale},{get:(t,k)=>k in t?t[k as keyof typeof t]:()=>{}})
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
 vi.spyOn(HTMLCanvasElement.prototype,'toDataURL').mockReturnValue('data:image/png;base64,AA==')
 spreadsheetRaster(sheet)
 expect(fillText).toHaveBeenCalledWith('last cell',804,502)
 expect(spreadsheetPreviewScale(sheet)).toBe(.382)
 expect(scale).toHaveBeenCalledWith(.382,.382)
})

it('trims unused height while retaining a bounded full-sheet preview',()=>{
 const sheet:SheetView={name:'Short',columns:[800,800],rows:[24,24],cells:[]}
 expect(spreadsheetPreviewLayout(sheet)).toEqual({width:700,height:63,bodyHeight:25,scale:.4375})
 expect(spreadsheetPreviewLayout({...sheet,rows:Array(10000).fill(300)}).height).toBeLessThanOrEqual(424)
})

it('includes media beyond the populated cells in the full-sheet fit',()=>{
 const sheet={name:'Media',columns:[100],rows:[24],cells:[],media:[{kind:'image' as const,x:200,y:400,width:300,height:200,dataUrl:'data:image/png;base64,AA=='}]}
 const layout=spreadsheetPreviewLayout(sheet)
 expect(layout.scale).toBeCloseTo(382/600)
 expect(layout.bodyHeight).toBeCloseTo(386)
})
