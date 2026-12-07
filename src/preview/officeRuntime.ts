import {preparePptxFallback} from './pptxFallback'
import {toBlob,getFontEmbedCSS} from 'html-to-image'
import {OFFICE_LIMITS,type OfficeFormat} from './officePackage'
import {pdfPageSize,type PdfPageImage} from './pdfLimits'
import type {DocumentSession} from './documentRuntime'
import {paginateDocxSections} from './docxPagination'
const TIMEOUT=20_000
const officeError=(error:unknown)=>error instanceof Error&&/^office-[a-z-]+$/.test(error.message)?error:new Error('office-format')
export function checkOfficeInWorker(buffer:ArrayBuffer,format:OfficeFormat,signal:AbortSignal):Promise<void>{
 return new Promise((resolve,reject)=>{
  if(signal.aborted){reject(new Error('office-aborted'));return}
  const worker=new Worker(new URL('./officeGuard.worker.ts',import.meta.url),{type:'module'})
  const finish=(error?:Error)=>{clearTimeout(timer);signal.removeEventListener('abort',abort);worker.terminate();error?reject(error):resolve()}
  const abort=()=>finish(new Error('office-aborted'))
  const timer=setTimeout(()=>finish(new Error('office-timeout')),TIMEOUT)
  signal.addEventListener('abort',abort,{once:true})
  worker.onmessage=(event:MessageEvent)=>finish(event.data?.ok===true?undefined:new Error(/^office-[a-z-]+$/.test(event.data?.code)?event.data.code:'office-format'))
  worker.onerror=()=>finish(new Error('office-format'))
  worker.postMessage({buffer:buffer.slice(0),format})
 })
}
// Snapshot clones lose CSS counter scope. Resolve simple decimal lists before pagination.
export function materializeDecimalLists(content:HTMLElement,styles:HTMLElement){
 const css=styles.textContent??''
 const counters=new Map<string,number>()
 for(const match of css.matchAll(/counter-reset:\s*([^;{}]+)/g)){
  for(const item of match[1].matchAll(/(docx-num-\d+-0)\s+(-?\d+)/g))counters.set(item[1],Number(item[2]))
 }
 const suffixes=new Map<string,string>()
 for(const rule of css.matchAll(/p\.(docx-num-\d+-0):before\s*\{([^{}]*)\}/g)){
  const token=/content:\s*""counter\((docx-num-\d+-0), decimal\)"\.(\\9|\\a0)?"/.exec(rule[2])
  if(token&&token[1]===rule[1])suffixes.set(rule[1],token[2]==='\\9'?'\t':token[2]?'\u00a0':'')
 }
 for(const p of content.querySelectorAll('p')){
  const key=[...p.classList].find(k=>suffixes.has(k)&&counters.has(k))
  if(!key)continue
  const n=counters.get(key)!+1;counters.set(key,n)
  const marker=p.ownerDocument.createElement('span')
  marker.style.whiteSpace='pre';marker.style.tabSize='4'
  marker.textContent=String(n)+'.'+suffixes.get(key)
  p.prepend(marker);p.setAttribute('data-docx-decimal','')
 }
 const style=content.ownerDocument.createElement('style')
 style.textContent='p[data-docx-decimal]::before{content:none!important}'
 styles.append(style)
}
const localUrl=(value:string)=>/^(?:data:|blob:|#)/i.test(value)
export function disableOfficeLinks(root:HTMLElement){
 for(const anchor of root.querySelectorAll('a')){
  for(const name of ['href','xlink:href','target','download','ping'])anchor.removeAttribute(name)
  anchor.setAttribute('aria-disabled','true')
 }
}
/** Block requests made by the snapshot library, which runs outside the iframe CSP. */
export function assertLocalOfficeDom(root:HTMLElement){
 const nodes=[root,...root.querySelectorAll<HTMLElement>('*')]
 if(nodes.length>30_000)throw new Error('office-size')
 const checkCss=(css:string)=>{
  // docx-preview emits a CSS tab or nonbreaking-space escape immediately before a closing quote
  // in numbering content. Normalize only that escape for inspection; every
  // other escape remains rejected and URL/import checks still run.
  css=css.replace(/\\(?:9|a0)(?=")/g,'\t')
  if(/@import|\\/i.test(css))throw new Error('office-external-content')
  for(const match of css.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi))if(!localUrl(match[2].trim()))throw new Error('office-external-content')
 }
 for(const node of nodes){
  if(['SCRIPT','IFRAME','OBJECT','EMBED','LINK','VIDEO','AUDIO'].includes(node.tagName.toUpperCase()))throw new Error('office-unsupported-content')
  for(const attribute of [...node.attributes]){
   if(/^on/i.test(attribute.name)||attribute.name==='srcset')throw new Error('office-unsupported-content')
   if(['src','href','xlink:href'].includes(attribute.name)&&attribute.value&&!localUrl(attribute.value))throw new Error('office-external-content')
  }
  checkCss(node.getAttribute('style')??'')
  if(node.tagName.toLowerCase()==='style')checkCss(node.textContent??'')
 }
 for(const style of root.ownerDocument.querySelectorAll('style'))checkCss(style.textContent??'')
}
async function renderFrame(signal:AbortSignal):Promise<HTMLIFrameElement>{
 const frame=document.createElement('iframe')
 frame.title='文件預覽處理';frame.setAttribute('aria-hidden','true');frame.tabIndex=-1
 frame.setAttribute('sandbox','allow-same-origin')
 frame.style.cssText='position:fixed;left:-20000px;top:0;width:1800px;height:1800px;border:0;pointer-events:none;'
 frame.srcdoc=`<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; connect-src 'none'; img-src data: blob:; font-src data: blob:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><style>html,body{margin:0;padding:0;background:white}</style></head><body></body></html>`
 await new Promise<void>((resolve,reject)=>{
  const abort=()=>{clearTimeout(timer);signal.removeEventListener('abort',abort);frame.remove();reject(new Error('office-aborted'))}
  const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);frame.remove();reject(new Error('office-timeout'))},TIMEOUT)
  signal.addEventListener('abort',abort,{once:true})
  frame.onload=()=>{clearTimeout(timer);signal.removeEventListener('abort',abort);resolve()}
  document.body.append(frame)
  if(signal.aborted)abort()
 })
 return frame
}
export async function openOffice(blob:Blob,format:OfficeFormat,signal:AbortSignal):Promise<DocumentSession>{
 if(blob.size>OFFICE_LIMITS.input)throw new Error('office-size')
 const buffer=await blob.arrayBuffer();await checkOfficeInWorker(buffer,format,signal)
 const frame=await renderFrame(signal),doc=frame.contentDocument!
 let closed=false,disposePage:(()=>void)|undefined
 const close=()=>{if(closed)return;closed=true;signal.removeEventListener('abort',close);disposePage?.();frame.remove()}
 signal.addEventListener('abort',close,{once:true})
 const bounded=async<T,>(work:Promise<T>):Promise<T>=>{
  let timer:ReturnType<typeof setTimeout>|undefined
  let abort=()=>{}
  try{const value=await Promise.race([work,new Promise<never>((_,reject)=>{
   abort=()=>reject(new Error('office-aborted'));signal.addEventListener('abort',abort,{once:true})
   if(signal.aborted)abort()
   timer=setTimeout(()=>{close();reject(new Error('office-timeout'))},TIMEOUT)
  })]);if(closed||signal.aborted)throw new Error('office-aborted');return value}finally{clearTimeout(timer);signal.removeEventListener('abort',abort)}
 }
 let count=0,getPage:(page:number)=>Promise<{node:HTMLElement;width:number;height:number;fontCss?:string}>
 try{
  if(format==='docx'){
   const {renderAsync}=await import('docx-preview')
   const content=doc.createElement('div'),styles=doc.createElement('div');doc.body.append(styles,content)
   await bounded(renderAsync(buffer,content,styles,{inWrapper:false,useBase64URL:true,renderAltChunks:false,renderComments:false,renderChanges:false,ignoreLastRenderedPageBreak:false,breakPages:true}))
   materializeDecimalLists(content,styles)
   await bounded(Promise.resolve(doc.fonts?.ready))
   await bounded(Promise.all([...content.querySelectorAll('img')].map(image=>typeof image.decode==='function'?image.decode():Promise.resolve())))
   const pages=paginateDocxSections([...doc.body.querySelectorAll<HTMLElement>('section.docx')]);count=pages.length
   getPage=async(page)=>{
    const node=pages[page-1];disableOfficeLinks(node);assertLocalOfficeDom(node)
    await doc.fonts?.ready
    await Promise.all([...node.querySelectorAll('img')].map(image=>typeof image.decode==='function'?image.decode():Promise.resolve()))
    const width=node.offsetWidth,height=node.offsetHeight
    return {node,width,height}
   }
  }else{
   const {parseZip,buildPresentation,renderSlide}=await import('@aiden0z/pptx-renderer')
   const files=await bounded(parseZip(await bounded(preparePptxFallback(buffer)),{maxEntries:OFFICE_LIMITS.entries,maxEntryUncompressedBytes:OFFICE_LIMITS.entry,maxTotalUncompressedBytes:OFFICE_LIMITS.total,maxMediaBytes:16*1024*1024,maxConcurrency:2}))
   const presentation=buildPresentation(files,{lazySlides:true});count=presentation.slides.length
   const fontCss=(presentation.embeddedFonts??[]).map(font=>{
    if(/[\x00-\x1f"\\{};<>]/.test(font.renderFamily))throw new Error('office-format')
    let binary='';for(const byte of font.data)binary+=String.fromCharCode(byte)
    return `@font-face{font-family:"${font.renderFamily}";src:url(data:font/ttf;base64,${btoa(binary)});font-weight:${font.weight};font-style:${font.style}}`
   }).join('\n')
   const fontStyle=doc.createElement('style');fontStyle.textContent=fontCss;doc.head.append(fontStyle)
   getPage=async(page)=>{
    disposePage?.();doc.body.replaceChildren()
    let nodeFailed=false
    const handle=renderSlide(presentation,presentation.slides[page-1],{externalMedia:'block',pdfjs:false,onNodeError:()=>{nodeFailed=true}})
    disposePage=()=>handle.dispose();doc.body.append(handle.element)
    await bounded(handle.ready)
    if(nodeFailed)throw new Error('office-unsupported-content')
    await doc.fonts?.ready;disableOfficeLinks(handle.element);assertLocalOfficeDom(handle.element)
    // SVG media stays in the renderer's inert image context. Wait for image
    // decoding before snapshotting, including SVG-only pictures without PNG.
    await bounded(Promise.all([...handle.element.querySelectorAll('img')].map(image=>typeof image.decode==='function'?image.decode():Promise.resolve())))
    return {node:handle.element,width:presentation.width,height:presentation.height,fontCss}
   }
  }
  if(count<1||count>OFFICE_LIMITS.pages)throw new Error('office-pages')
 }catch(error){close();throw officeError(error)}
 let rendering=false
 const cache=new Map<number,PdfPageImage>();let cacheBytes=0
 let embeddedCss:string|undefined
 return {pages:count,close,async readPlainText(page:number):Promise<string>{
  if(closed||signal.aborted||rendering||!Number.isInteger(page)||page<1||page>count)throw new Error('office-page')
  rendering=true
  try{return await bounded((async()=>{
   const {node}=await getPage(page)
   assertLocalOfficeDom(node)
   const text=node.innerText??node.textContent??''
   if(text.length>100_000)throw new Error('office-text-limit')
   return text
  })())}catch(error){close();throw officeError(error)}finally{rendering=false}
 },async render(page:number):Promise<PdfPageImage>{
  if(closed||signal.aborted||rendering||!Number.isInteger(page)||page<1||page>count)throw new Error('office-page')
  const cached=cache.get(page);if(cached){cache.delete(page);cache.set(page,cached);return cached}
  rendering=true
  try{return await bounded((async()=>{
   const {node,width,height,fontCss}=await getPage(page),size=pdfPageSize(width,height)
   assertLocalOfficeDom(node)
   const css=fontCss??(embeddedCss??=await getFontEmbedCSS(node,{fetchRequestInit:{credentials:'omit',redirect:'error'}}))
   const image=await toBlob(node,{width,height,canvasWidth:size.width,canvasHeight:size.height,pixelRatio:1,backgroundColor:'white',fontEmbedCSS:css,fetchRequestInit:{credentials:'omit',redirect:'error'},style:{margin:'0',boxShadow:'none',transform:'none'}})
   if(!image||image.size>8*1024*1024)throw new Error('office-image')
   const rendered={blob:image,page,width:size.width,height:size.height}
   cache.set(page,rendered);cacheBytes+=image.size
   while(cache.size>6||cacheBytes>24*1024*1024){const oldest=cache.keys().next().value!;cacheBytes-=cache.get(oldest)!.blob.size;cache.delete(oldest)}
   return rendered
  })())}catch(error){close();throw officeError(error)}finally{rendering=false}
 }}
}
