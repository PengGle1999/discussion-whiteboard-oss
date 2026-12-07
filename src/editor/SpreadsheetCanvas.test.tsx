import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {SpreadsheetGrid,Workbook} from './SpreadsheetCanvas'
import type {SheetView} from '../preview/spreadsheet'
afterEach(()=>{cleanup();localStorage.clear();vi.restoreAllMocks()})
vi.mock('../preview/spreadsheetRuntime',()=>({openSpreadsheet:async()=>({sheets:[{name:'Sheet',rows:[24],columns:[100],cells:[]}]})}))
it('requires explicit browsing and scales the content-sized sheet viewport like its raster',async()=>{
 const load=vi.fn(async()=>new Blob()),change=vi.fn()
 const target={id:'book',source:{version:1 as const,attachmentId:'file',sheet:0},left:100,top:200,width:1400,height:132,angle:0,zoom:.5,interactive:true}
 const {container}=render(<Workbook target={target} load={load} change={change}/>)
 expect(screen.queryByRole('region')).toBeNull();expect(load).not.toHaveBeenCalled()
 fireEvent.click(screen.getByRole('button',{name:'瀏覽工作表'}))
 await screen.findByRole('region')
 const view=container.querySelector<HTMLElement>('.spreadsheet-view')!
 expect(view.style.width).toBe('700px');expect(view.style.height).toBe('66px')
 expect(view.style.transform).toBe('rotate(0rad) scale(1,1)')
 fireEvent.click(screen.getByRole('button',{name:'結束瀏覽'}))
 expect(screen.queryByRole('region')).toBeNull()
 expect(screen.getByRole('button',{name:'瀏覽工作表'})).toBeTruthy()
})
it('renders inert cell text and virtualizes rows when scrolling',()=>{
 const sheet:SheetView={name:'Sheet',rows:Array(1000).fill(24),columns:[100],cells:Array.from({length:1000},(_,row)=>({row,col:0,text:row===0?'<img src=x onerror=alert(1)>':String(row),rowSpan:1,colSpan:1,bold:false,italic:false,size:14,align:'left',wrap:false}))}
 const {container}=render(<SpreadsheetGrid sheet={sheet} height={200}/>)
 expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeTruthy();expect(container.querySelector('img')).toBeNull()
 expect(screen.getAllByRole('cell').length).toBeLessThan(20)
 fireEvent.scroll(screen.getByRole('region'),{target:{scrollTop:12000,scrollLeft:0}})
 expect(screen.queryByText('<img src=x onerror=alert(1)>')).toBeNull();expect(screen.getByText('500')).toBeTruthy()
})

it('shows an English parser error while browsing without changing the source',async()=>{
 localStorage.setItem('discussion-whiteboard.canvas-language.v1','en')
 const change=vi.fn(),load=vi.fn(async()=>{throw new Error('size-limit')})
 const target={id:'book',source:{version:1 as const,attachmentId:'file',sheet:0},left:100,top:200,width:700,height:132,angle:0,zoom:1,interactive:true}
 render(<Workbook target={target} load={load} change={change}/>)
 fireEvent.click(screen.getByRole('button',{name:'瀏覽工作表'}))
 expect(await screen.findByText('Workbook exceeds preview limits; the original is retained.')).toBeVisible()
 expect(change).not.toHaveBeenCalled()
})

it('keeps workbook actions inside a 1440x900 viewport and follows a smaller canvas',()=>{
 vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockReturnValue({width:240,height:40,left:0,top:0,right:240,bottom:40,x:0,y:0,toJSON:()=>({})})
 const target={id:'book',source:{version:1 as const,attachmentId:'file',sheet:0},left:1370,top:870,width:700,height:132,angle:0,zoom:1,interactive:true}
 const props={target,load:vi.fn(async()=>new Blob()),change:vi.fn()}
 const view=render(<Workbook {...props} bounds={{width:1440,height:900}}/>)
 const controls=screen.getByRole('button',{name:'瀏覽工作表'}).parentElement!
 expect(parseFloat(controls.style.left)+240).toBeLessThanOrEqual(1432)
 expect(parseFloat(controls.style.top)+40).toBeLessThanOrEqual(892)
 view.rerender(<Workbook {...props} bounds={{width:1000,height:650}}/>)
 expect(parseFloat(controls.style.left)+240).toBeLessThanOrEqual(992)
 expect(parseFloat(controls.style.top)+40).toBeLessThanOrEqual(642)
})

it('shows embedded media at its anchor with accessible labels',()=>{
 const sheet={name:'Media',columns:[100],rows:[24],cells:[],media:[{kind:'chart' as const,x:140,y:80,width:300,height:200,dataUrl:'data:image/png;base64,AA==',title:'Quarterly revenue'}]}
 render(<SpreadsheetGrid sheet={sheet} height={350}/>)
 const image=screen.getByRole('img',{name:'Quarterly revenue'})
 expect(image.style.left).toBe('140px')
 expect(image.style.top).toBe('80px')
 expect(image.parentElement?.style.width).toBe('440px')
})

it('keeps controls inside the viewport when the canvas extends below it',()=>{
 const target={id:'book',source:{version:1 as const,attachmentId:'file',sheet:0},left:0,top:950,width:700,height:200,angle:0,zoom:1,interactive:true}
 render(<Workbook target={target} bounds={{top:180,left:0,width:1200,height:1500}} load={vi.fn()} change={vi.fn()}/>)
 const controls=screen.getByRole('button',{name:'瀏覽工作表'}).parentElement!
 expect(parseFloat(controls.style.top)+180).toBeLessThanOrEqual(window.innerHeight-8)
})

it('reveals a workbook below the fold only on explicit browse',()=>{
 const scroll=vi.spyOn(window,'scrollBy').mockImplementation(()=>{})
 const target={id:'book',source:{version:1 as const,attachmentId:'file',sheet:0},left:0,top:750,width:700,height:300,angle:0,zoom:1,interactive:true}
 render(<Workbook target={target} bounds={{top:180,width:1200,height:1500}} load={vi.fn(async()=>new Blob())} change={vi.fn()}/>)
 expect(scroll).not.toHaveBeenCalled()
 fireEvent.click(screen.getByRole('button',{name:'瀏覽工作表'}))
 expect(scroll).toHaveBeenCalledOnce()
})
