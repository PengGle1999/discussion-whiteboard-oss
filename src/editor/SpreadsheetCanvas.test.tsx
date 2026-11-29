import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {SpreadsheetGrid,Workbook} from './SpreadsheetCanvas'
import type {SheetView} from '../preview/spreadsheet'
afterEach(cleanup)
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
