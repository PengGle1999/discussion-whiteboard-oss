import { useUiLanguage } from '../i18n/language'
import type {DocumentFormat} from '../preview/documentFormat'
import {useEffect,useLayoutEffect,useRef,useState,type RefObject} from 'react'
import {createPortal} from 'react-dom'
import {sceneCoordsToViewportCoords} from '@excalidraw/excalidraw'
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types'
import type {PdfSession} from '../preview/pdfRuntime'
import {pdfError} from '../preview/pdfLimits'
import {pdfPageDataUrl,replacePdfPage,documentSource} from './insertPdfPage'
import {PdfTextTools,type PdfTextTarget} from './PdfTextTools'
import {placeDocumentControls} from './pdfInteractionGeometry'
type Target={format:DocumentFormat;id:string;attachmentId:string;page:number;version:number;left:number;top:number;locked:boolean;textTarget:PdfTextTarget}
export function PdfCanvasControls({root,api,load,mutate,disabled}:{root:RefObject<HTMLElement|null>;api:RefObject<ExcalidrawImperativeAPI|null>;load:(id:string)=>Promise<Blob>;mutate:(operation:()=>Promise<void>)=>Promise<unknown>;disabled:boolean}){
 const { t } = useUiLanguage()
 const [target,setTarget]=useState<Target|null>(null),[session,setSession]=useState<PdfSession|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const controls=useRef<HTMLDivElement>(null)
 useLayoutEffect(()=>{
  const node=controls.current;if(!node||!target)return
  const bar=document.querySelector<HTMLElement>('.shared-board-bar')
  const place=()=>{const r=node.getBoundingClientRect();const p=placeDocumentControls(target.left,target.top,r.width,r.height,window.innerWidth,window.innerHeight,bar?.getBoundingClientRect()??null);node.style.left=`${p.left}px`;node.style.top=`${p.top}px`}
  place();const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(place)
  observer?.observe(node);if(bar)observer?.observe(bar)
  window.addEventListener('resize',place)
  return()=>{observer?.disconnect();window.removeEventListener('resize',place)}
 },[target,error,session])
 useEffect(()=>{
  const node=root.current
  const refresh=()=>{
   const editor=api.current;if(!editor?.getAppState||!editor.getSceneElements)return
   const state=editor.getAppState(),selected=editor.getSceneElements().filter(e=>state.selectedElementIds[e.id])
   const e=selected.length===1?selected[0]:null,pdf=e?documentSource(e):null
   if(!e||!pdf||e.type!=='image'){setTarget(null);return}
   const point=sceneCoordsToViewportCoords({sceneX:e.x,sceneY:e.y+e.height},state)
   const value={format:pdf.format,id:e.id,attachmentId:String(pdf.attachmentId),page:Number(pdf.page),version:e.version,left:Math.max(8,Math.min(window.innerWidth-280,point.x)),top:Math.max(8,Math.min(window.innerHeight-48,point.y+8)),locked:e.locked}
   const center=sceneCoordsToViewportCoords({sceneX:e.x+e.width/2,sceneY:e.y+e.height/2},state)
   const bounds=root.current?.querySelector('.canvas-wrap')?.getBoundingClientRect()
   const clip=bounds?{left:bounds.left,top:bounds.top,width:bounds.width,height:bounds.height}:undefined
   const next={...value,textTarget:{id:e.id,page:Number(pdf.page),attachmentId:String(pdf.attachmentId),cx:center.x,cy:center.y,width:e.width*state.zoom.value,height:e.height*state.zoom.value,angle:e.angle??0,flipX:e.scale?.[0]??1,flipY:e.scale?.[1]??1,cropped:!!e.crop,clip}}
   setTarget(old=>JSON.stringify(old)===JSON.stringify(next)?old:next)
  }
  refresh();node?.addEventListener('whiteboard-pdf-scene',refresh);window.addEventListener('resize',refresh);window.addEventListener('scroll',refresh,true)
  return()=>{node?.removeEventListener('whiteboard-pdf-scene',refresh);window.removeEventListener('resize',refresh);window.removeEventListener('scroll',refresh,true)}
 },[root,api])
 useEffect(()=>{
  setSession(null);setError('');setBusy(false)
  if(!target)return
  const controller=new AbortController();let opened:PdfSession|undefined
  void load(target.attachmentId).then(async blob=>(await import('../preview/documentRuntime')).openDocument(blob,target.format,controller.signal)).then(value=>{opened=value;if(controller.signal.aborted)value.close();else setSession(value)}).catch(e=>{if(!controller.signal.aborted)setError(pdfError(e))})
  return()=>{controller.abort();opened?.close()}
 },[target?.id,target?.attachmentId,target?.format,load])
 const turn=async(page:number)=>{
  if(!target||!session||busy||disabled||target.locked)return
  const current=target;setBusy(true);setError('')
  try{
   const rendered=await session.render(page),url=await pdfPageDataUrl(rendered)
   await mutate(async()=>{const editor=api.current;if(!editor)throw new Error('editor-busy');replacePdfPage(editor,current.id,current.version,rendered,url)})
  }catch(e){setError(e instanceof Error&&e.message==='pdf-object-changed'?'文件物件已變更，請重新選取後再試。':pdfError(e))}finally{setBusy(false)}
 }
 if(!target)return null
 const label=target.format==='pdf'?'PDF':target.format==='docx'?'Word':'PowerPoint'
 return createPortal(<div ref={controls} className="pdf-canvas-controls" style={{position:'fixed',left:target.left,top:target.top,zIndex:20,maxWidth:'calc(100vw - 16px)',boxSizing:'border-box'}} onPointerDown={e=>{e.preventDefault();e.stopPropagation()}}>
  <button disabled={disabled||busy||target.locked||!session||target.page<=1} onClick={()=>void turn(target.page-1)} aria-label={`${label} 上一頁`}>‹</button>
  <span>{busy?'翻頁中…':`${target.page} / ${session?.pages??'…'}`}</span>
  <button disabled={disabled||busy||target.locked||!session||target.page>=session.pages} onClick={()=>void turn(target.page+1)} aria-label={`${label} 下一頁`}>›</button>
  {target.format==='pdf'&&<PdfTextTools key={`${target.id}:${target.page}`} target={target.textTarget} session={session} api={api} mutate={mutate} disabled={disabled||busy}/>}
  {error&&<span role="alert">{t(error)}</span>}
 </div>,document.body)
}
