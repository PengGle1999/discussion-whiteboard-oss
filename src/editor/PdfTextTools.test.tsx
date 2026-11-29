import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {PdfTextTools} from './PdfTextTools'
const mocks=vi.hoisted(()=>({insert:vi.fn(),cancel:vi.fn()}))
vi.mock('./insertPdfText',()=>({insertPdfText:mocks.insert}))
vi.mock('../preview/pdfTextLayer',()=>({mountPdfTextLayer:(node:HTMLElement,data:any)=>{const span=document.createElement('span');span.textContent=data.text;node.append(span);return {done:Promise.resolve(),cancel:()=>{node.replaceChildren();mocks.cancel()}}}}))
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.clearAllMocks();window.getSelection()?.removeAllRanges()})
const target={id:'pdf',page:1,attachmentId:'original',cx:200,cy:300,width:200,height:300,angle:0,flipX:1,flipY:1,cropped:false}
const data={text:'中文 <script>\n第二行',content:{items:[],styles:{},lang:null},viewport:{width:600,height:900}} as any
function props(readText=vi.fn(async()=>data)){
 return {target,session:{pages:2,render:vi.fn(),close:vi.fn(),readText},api:{current:{}} as any,mutate:vi.fn(async(op:()=>Promise<void>)=>op()),disabled:false}
}
it('shows whole-page text as inert text and only inserts after the user requests it',async()=>{
 const p=props();render(<PdfTextTools {...p}/>);fireEvent.click(screen.getByLabelText('PDF 整頁文字'))
 await waitFor(()=>expect(screen.getByLabelText('PDF 頁面文字')).toHaveValue(data.text))
 expect(document.querySelector('script')).toBeNull();expect(mocks.insert).not.toHaveBeenCalled()
 fireEvent.click(screen.getByRole('button',{name:'加入畫布文字'}))
 await waitFor(()=>expect(mocks.insert).toHaveBeenCalledWith(p.api.current,target,data.text))
})
it('copies only text selected inside the page layer and clears owned selection on exit',async()=>{
 const writeText=vi.fn(async()=>{});vi.stubGlobal('navigator',{...navigator,clipboard:{writeText}})
 const p=props();render(<PdfTextTools {...p}/>);fireEvent.click(screen.getByLabelText('選取 PDF 文字'))
 await waitFor(()=>expect(document.querySelector('.pdf-selectable-text span')).not.toBeNull())
 const text=document.querySelector('.pdf-selectable-text span')!.firstChild!,range=document.createRange()
 range.setStart(text,0);range.setEnd(text,2)
 act(()=>{window.getSelection()!.addRange(range);document.dispatchEvent(new Event('selectionchange'))})
 fireEvent.click(screen.getByRole('button',{name:'複製文字'}));await waitFor(()=>expect(writeText).toHaveBeenCalledWith('中文'))
 fireEvent.click(screen.getByLabelText('關閉文字擷取'));expect(window.getSelection()!.toString()).toBe('');expect(mocks.cancel).toHaveBeenCalled()
 vi.unstubAllGlobals()
})
it('does not publish late extraction after closing and explains scanned pages',async()=>{
 let resolve!:(value:any)=>void;const p=props(vi.fn(()=>new Promise(done=>{resolve=done})))
 render(<PdfTextTools {...p}/>);fireEvent.click(screen.getByLabelText('PDF 整頁文字'));fireEvent.click(screen.getByLabelText('關閉文字擷取'))
 await act(async()=>{resolve(data)})
 expect(screen.queryByLabelText('PDF 頁面文字')).toBeNull()
 cleanup();render(<PdfTextTools {...props(vi.fn(async()=>({...data,text:''})))}/>);fireEvent.click(screen.getByLabelText('PDF 整頁文字'))
 await screen.findByText(/沒有可擷取的文字層/);expect(screen.getByRole('button',{name:'加入畫布文字'})).toBeDisabled()
})
it('keeps whole-page extraction available for cropped documents',()=>{
 render(<PdfTextTools {...props()} target={{...target,cropped:true}}/> )
 expect(screen.getByLabelText('選取 PDF 文字')).toBeDisabled();expect(screen.getByLabelText('PDF 整頁文字')).toBeEnabled()
})
