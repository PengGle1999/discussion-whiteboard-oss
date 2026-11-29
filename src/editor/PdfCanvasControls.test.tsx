import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {PdfCanvasControls} from './PdfCanvasControls'
const fixture=vi.hoisted(()=>({replace:vi.fn(),close:vi.fn()}))
vi.mock('./insertPdfPage',async original=>({...await original<typeof import('./insertPdfPage')>(),pdfPageDataUrl:async()=> 'data:image/png;base64,AA==',replacePdfPage:fixture.replace}))
vi.mock('../preview/pdfRuntime',()=>({openPdf:async()=>({pages:3,close:fixture.close,render:async(page:number)=>({page,width:100,height:200,blob:new Blob()})})}))
afterEach(()=>{cleanup();vi.clearAllMocks()})
it('shows paging only for the selected PDF and turns that object without inserting another',async()=>{
 const root=document.createElement('div');document.body.append(root)
 const selected:Record<string,boolean>={pdf:true}
 const editor={getSceneElements:()=>[{id:'pdf',type:'image',x:0,y:0,width:100,height:200,version:7,locked:false,customData:{whiteboardPdf:{attachmentId:'original',page:1}}}],getAppState:()=>({selectedElementIds:selected,zoom:{value:1},scrollX:0,scrollY:0,offsetLeft:0,offsetTop:0})}
 const load=vi.fn(async()=>new Blob(['%PDF-1.7'])),mutate=vi.fn(async(op:()=>Promise<void>)=>op())
 render(<PdfCanvasControls root={{current:root}} api={{current:editor} as any} load={load} mutate={mutate} disabled={false}/> )
 await waitFor(()=>expect(screen.getByLabelText('PDF 下一頁')).toBeEnabled())
 expect(screen.getByLabelText('PDF 上一頁')).toBeDisabled()
 fireEvent.click(screen.getByLabelText('PDF 下一頁'))
 await waitFor(()=>expect(fixture.replace).toHaveBeenCalledWith(editor,'pdf',7,expect.objectContaining({page:2}),expect.any(String)))
 delete selected.pdf
 act(()=>root.dispatchEvent(new Event('whiteboard-pdf-scene')))
 expect(screen.queryByLabelText('PDF 下一頁')).not.toBeInTheDocument()
 expect(fixture.close).toHaveBeenCalled()
 root.remove()
})
