import {afterEach,expect,it,vi} from 'vitest'
const mocks=vi.hoisted(()=>({getDocument:vi.fn(),create:vi.fn()}))
vi.mock('pdfjs-dist/legacy/build/pdf.mjs',()=>({getDocument:mocks.getDocument,PDFWorker:{create:mocks.create}}))
import {openPdf} from './pdfRuntime'
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();vi.clearAllMocks()})
function pendingTask(){
 const terminate=vi.fn(),destroy=vi.fn(),task={promise:new Promise<never>(()=>{}),destroy:vi.fn(async()=>{}),onPassword:undefined as undefined|(()=>void)}
 vi.stubGlobal('Worker',class {terminate=terminate})
 mocks.create.mockReturnValue({destroy});mocks.getDocument.mockReturnValue(task)
 return {task,terminate,destroy}
}
it('settles password rejection immediately and terminates the native worker',async()=>{
 const {task,terminate}=pendingTask()
 const opened=openPdf(new Blob(['%PDF-1.7']),new AbortController().signal)
 const rejected=expect(opened).rejects.toThrow('pdf-password')
 await vi.waitFor(()=>expect(task.onPassword).toBeTypeOf('function'))
 task.onPassword!()
 await rejected;expect(terminate).toHaveBeenCalledTimes(1)
})
it('aborts pending parsing without relying on PDF.js to reject its loading promise',async()=>{
 const {task,terminate}=pendingTask(),controller=new AbortController()
 const opened=openPdf(new Blob(['%PDF-1.7']),controller.signal)
 const rejected=expect(opened).rejects.toThrow('pdf-aborted')
 await vi.waitFor(()=>expect(task.onPassword).toBeTypeOf('function'))
 controller.abort();await rejected;expect(terminate).toHaveBeenCalledTimes(1)
})
it('uses only bundled resources and rejects traversal or document-provided resource URLs',async()=>{
 pendingTask();const controller=new AbortController()
 const opened=openPdf(new Blob(['%PDF-1.7']),controller.signal).catch(()=>{})
 await vi.waitFor(()=>expect(mocks.getDocument).toHaveBeenCalled())
 const options=mocks.getDocument.mock.calls[0][0],factory=new options.BinaryDataFactory()
 expect(options).toMatchObject({useWorkerFetch:false,enableXfa:false,disableFontFace:false,useSystemFonts:false})
 const fetchMock=vi.fn(async()=>({ok:true,arrayBuffer:async()=>new ArrayBuffer(1)}));vi.stubGlobal('fetch',fetchMock)
 await expect(factory.fetch({kind:'cMapUrl',filename:'../secret'})).rejects.toThrow('pdf-resource')
 await expect(factory.fetch({kind:'https://example.test',filename:'a'})).rejects.toThrow('pdf-resource')
 expect(fetchMock).not.toHaveBeenCalled()
 await factory.fetch({kind:'standardFontDataUrl',filename:'FoxitSerif.pfb'})
 expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('FoxitSerif'),expect.objectContaining({credentials:'omit',redirect:'error'}))
 controller.abort();await opened
})
it('stops a parser that never completes after the configured time limit',async()=>{
 vi.useFakeTimers();const {terminate}=pendingTask()
 const opened=openPdf(new Blob(['%PDF-1.7']),new AbortController().signal)
 const rejected=expect(opened).rejects.toThrow('pdf-timeout')
 await vi.advanceTimersByTimeAsync(15001)
 await rejected;expect(terminate).toHaveBeenCalledTimes(1)
})
it('rejects invalid text page requests and aborts pending text extraction',async()=>{
 const {task}=pendingTask(),getPage=vi.fn(()=>new Promise(()=>{})),controller=new AbortController()
 mocks.getDocument.mockReturnValue({...task,promise:Promise.resolve({numPages:2,getPage})})
 const session=await openPdf(new Blob(['%PDF-1.7']),controller.signal)
 await expect(session.readText!(0)).rejects.toThrow('pdf-page');expect(getPage).not.toHaveBeenCalled()
 const pending=session.readText!(1),rejected=expect(pending).rejects.toThrow('pdf-aborted')
 controller.abort();await rejected
})
