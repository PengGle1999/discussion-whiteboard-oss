import {afterEach,it,expect,vi} from 'vitest'
import {officeFixture} from './officeFixtures'
import {officeSvgFixture} from './officeSvgFixtures'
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

it('allows the renderer tab escape but keeps escaped URLs and imports blocked',()=>{
 const root=document.createElement('div')
 root.innerHTML=String.raw`<style>.bullet:before {content: "•\9";} .number:before {content: ""counter(list, decimal)".\9";}</style>`
 expect(()=>assertLocalOfficeDom(root)).not.toThrow()
 for(const css of [String.raw`a{background: \75rl(https://example.test/a)}`,String.raw`@\69mport "https://example.test/a";`,String.raw`a{background:url("https://example.test/a\9")}`,String.raw`a{background:url("https://example.test/\61")}`]){
  root.innerHTML=`<style>${css}</style>`
  expect(()=>assertLocalOfficeDom(root)).toThrow('office-external-content')
 }
})

it('renders SVG-only and SVG-with-PNG pictures in image context, waits for decode and disposes URLs',async()=>{
 setup()
 const media=new Map<string,Blob>(),revoked:string[]=[]
 vi.stubGlobal('URL',class extends URL{
  static createObjectURL(blob:Blob){const url=`blob:synthetic-${media.size}`;media.set(url,blob);return url}
  static revokeObjectURL(url:string){revoked.push(url)}
 })
 const decode=vi.fn(async()=>{})
 Object.defineProperty(HTMLImageElement.prototype,'decode',{configurable:true,value:decode})
 try{
  const session=await openOffice(new Blob([await officeSvgFixture()]),'pptx',new AbortController().signal)
  for(const page of [1,2]){
   await session.render(page)
   const node=raster.toBlob.mock.calls.at(-1)![0]
   const pictures=[...node.querySelectorAll('img')]
   expect(pictures.length).toBeGreaterThan(0)
   expect(pictures.some(image=>media.get(image.src)?.type==='image/svg+xml')).toBe(true)
   expect(node.querySelector('script,foreignObject')).toBeNull()
  }
  expect(decode).toHaveBeenCalled()
  session.close()
  expect(document.querySelector('iframe')).toBeNull()
  expect(revoked.length).toBeGreaterThan(0)
 }finally{Reflect.deleteProperty(HTMLImageElement.prototype,'decode')}
},15000)

it('preserves decimal starts and consecutive labels before snapshotting',async()=>{
 const {materializeDecimalLists}=await import('./officeRuntime')
 for(const sep of ['\\9','\\a0']){
  const styles=document.createElement('div'),body=document.createElement('div')
  styles.textContent='p.docx-num-5-0:before {content: ""counter(docx-num-5-0, decimal)".'+sep+'";} .docx {counter-reset: docx-num-5-0 3;}'
  body.innerHTML='<p class="docx-num-5-0">A</p><p class="docx-num-5-0">B</p>'
  materializeDecimalLists(body,styles)
  expect([...body.querySelectorAll('span')].map(n=>n.textContent?.trim())).toEqual(['4.','5.'])
 }
})
