import {afterEach,it,expect,vi} from 'vitest'
import {officeFixture} from './officeFixtures'
import {validateOfficePackage} from './officePackage'
import {openOffice,assertLocalOfficeDom,checkOfficeInWorker,disableOfficeLinks} from './officeRuntime'
it('keeps link text and embedded images while removing navigation',()=>{
 const root=document.createElement('div')
 root.innerHTML='<a href="https://example.test" target="_blank" ping="https://example.test/ping">參考文字<img src="data:image/png;base64,AA=="></a>'
 disableOfficeLinks(root)
 expect(root.textContent).toBe('參考文字')
 expect(root.querySelector('a')?.hasAttribute('href')).toBe(false)
 expect(root.querySelector('a')?.hasAttribute('ping')).toBe(false)
 expect(root.querySelector('img')).not.toBeNull()
 expect(()=>assertLocalOfficeDom(root)).not.toThrow()
})
const raster=vi.hoisted(()=>({toBlob:vi.fn(async(_node:HTMLElement,_options?:unknown)=>new Blob(['png'],{type:'image/png'}))}))
vi.mock('html-to-image',()=>({toBlob:raster.toBlob,getFontEmbedCSS:async()=>''}))
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();vi.useRealTimers();document.body.replaceChildren();raster.toBlob.mockClear()})
function setup(){
 vi.stubGlobal('Worker',class{
  onmessage:((event:unknown)=>void)|null=null;onerror:((event:unknown)=>void)|null=null
  postMessage({buffer,format}:any){void validateOfficePackage(buffer,format).then(()=>this.onmessage?.({data:{ok:true}}),()=>this.onmessage?.({data:{ok:false,code:'office-format'}}))}
  terminate(){}
 })
 const append=document.body.append.bind(document.body)
 vi.spyOn(document.body,'append').mockImplementation((...nodes)=>{
  append(...nodes)
  for(const node of nodes)if(node instanceof HTMLIFrameElement){
   const doc=node.contentDocument!;doc.open();doc.write(node.srcdoc);doc.close()
   const prototype=(doc.defaultView as unknown as {HTMLElement:typeof HTMLElement}).HTMLElement.prototype
   vi.spyOn(prototype,'offsetWidth','get').mockReturnValue(800)
   vi.spyOn(prototype,'offsetHeight','get').mockReturnValue(1120)
   queueMicrotask(()=>node.dispatchEvent(new Event('load')))
  }
 })
 vi.spyOn(HTMLElement.prototype,'offsetWidth','get').mockReturnValue(800)
 vi.spyOn(HTMLElement.prototype,'offsetHeight','get').mockReturnValue(1120)
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({measureText:()=>({width:80})} as any)
}
it.each(['docx','pptx'] as const)('opens actual %s content, rasterizes pages with a mocked painter, and cleans its frame',async format=>{
 setup();const controller=new AbortController(),session=await openOffice(new Blob([await officeFixture(format)]),format,controller.signal)
 expect(session.pages).toBe(2)
 expect(await session.readPlainText!(2)).toContain(format==='docx'?'第二頁':'投影片 2 中文')
 expect(raster.toBlob).not.toHaveBeenCalled()
 await expect(session.readPlainText!(3)).rejects.toThrow('office-page')
 expect(document.querySelector('iframe')?.getAttribute('sandbox')).toBe('allow-same-origin')
 const frame=document.querySelector('iframe')!
 expect(frame.contentDocument?.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content')).toContain("connect-src 'none'")
 expect(await session.render(1)).toMatchObject({page:1})
 expect(await session.render(2)).toMatchObject({page:2})
 expect(raster.toBlob).toHaveBeenCalledTimes(2)
 await session.render(1)
 expect(raster.toBlob).toHaveBeenCalledTimes(2)
 const node=raster.toBlob.mock.calls[1][0] as HTMLElement
 expect(node.textContent).toContain(format==='docx'?'第二頁':'投影片 2 中文')
 controller.abort();expect(document.querySelector('iframe')).toBeNull()
 await expect(session.render(1)).rejects.toThrow('office-page')
},15000)
it('blocks snapshot requests to outside assets and active markup',()=>{
 for(const markup of ['<img src="https://example.test/a.png">','<div style="background:url(https://example.test/a)"></div>','<style>@import "https://example.test/a";</style>','<svg><image href="https://example.test/a"/></svg>','<iframe></iframe>','<div onclick="alert(1)"></div>']){
  const root=document.createElement('div');root.innerHTML=markup
  expect(()=>assertLocalOfficeDom(root)).toThrow()
 }
 const root=document.createElement('div');root.innerHTML='<img src="data:image/png;base64,AA==">'
 expect(()=>assertLocalOfficeDom(root)).not.toThrow()
})
it('terminates a stalled package worker on timeout and abort',async()=>{
 vi.useFakeTimers();const terminate=vi.fn()
 vi.stubGlobal('Worker',class{postMessage(){}terminate=terminate})
 const controller=new AbortController(),pending=checkOfficeInWorker(new ArrayBuffer(0),'docx',controller.signal)
 const rejected=expect(pending).rejects.toThrow('office-timeout')
 await vi.advanceTimersByTimeAsync(20_001);await rejected;expect(terminate).toHaveBeenCalledTimes(1)
 const second=checkOfficeInWorker(new ArrayBuffer(0),'pptx',controller.signal),aborted=expect(second).rejects.toThrow('office-aborted')
 controller.abort();await aborted;expect(terminate).toHaveBeenCalledTimes(2)
})
