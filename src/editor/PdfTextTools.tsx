import {useEffect,useRef,useState,type RefObject} from 'react'
import {createPortal} from 'react-dom'
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types'
import type {PdfSession} from '../preview/pdfRuntime'
import {PDF_TEXT_LIMIT,type PdfTextPage} from '../preview/pdfText'
import {insertPdfText} from './insertPdfText'
import {attachPdfPointerSelection} from './pdfPointerSelection'
import './PdfTextTools.css'

export type PdfTextTarget={id:string;page:number;attachmentId:string;cx:number;cy:number;width:number;height:number;angle:number;flipX:number;flipY:number;cropped:boolean;clip?:{left:number;top:number;width:number;height:number}}
export function PdfTextTools({target,session,api,mutate,disabled}:{target:PdfTextTarget;session:PdfSession|null;api:RefObject<ExcalidrawImperativeAPI|null>;mutate:(op:()=>Promise<void>)=>Promise<unknown>;disabled:boolean}){
 const [mode,setMode]=useState<'select'|'page'|null>(null),[data,setData]=useState<PdfTextPage|null>(null),[selected,setSelected]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
 const layerRef=useRef<HTMLDivElement>(null)
 useEffect(()=>{
  if(!mode||!session?.readText)return
  let stale=false;setData(null);setError('');setNotice('');setSelected('');setBusy(true)
  void session.readText(target.page).then(value=>{if(!stale)setData(value)},reason=>{if(!stale)setError(reason instanceof Error&&reason.message==='pdf-text-limit'?'此頁文字超出擷取上限。':'文字擷取失敗，請重新選取 PDF 後再試。')}).finally(()=>{if(!stale)setBusy(false)})
  return()=>{stale=true}
 },[mode,session,target.page])
 useEffect(()=>{
  if(mode!=='select'||!data?.text||!layerRef.current)return
  const node=layerRef.current;let stale=false,handle:{cancel:()=>void}|undefined
  void import('../preview/pdfTextLayer').then(module=>{
   if(stale)return
   const rendered=module.mountPdfTextLayer(node,data);handle=rendered
   return rendered.done
  }).catch(()=>{if(!stale)setError('文字選取層無法顯示，請改用整頁文字。')})
  const selection=()=>{const value=window.getSelection();setSelected(value&&node.contains(value.anchorNode)&&node.contains(value.focusNode)?value.toString().slice(0,PDF_TEXT_LIMIT):'')}
  document.addEventListener('selectionchange',selection)
  const detachPointer=attachPdfPointerSelection(node)
  return()=>{stale=true;detachPointer();document.removeEventListener('selectionchange',selection);const value=window.getSelection();if(value&&node.contains(value.anchorNode)&&node.contains(value.focusNode))value.removeAllRanges();handle?.cancel()}
 },[mode,data])
 useEffect(()=>{const escape=(e:KeyboardEvent)=>{if(e.key==='Escape')setMode(null)};window.addEventListener('keydown',escape);return()=>window.removeEventListener('keydown',escape)},[])
 useEffect(()=>{if(disabled)setMode(null)},[disabled])
 const text=mode==='page'?data?.text??'':selected
 const clip=target.clip??{left:0,top:0,width:window.innerWidth,height:window.innerHeight}
 const copy=async()=>{try{await navigator.clipboard.writeText(text);setNotice('已複製')}catch{setError('無法使用剪貼簿；請選取文字後按 Ctrl／⌘＋C。')}}
 const insert=async()=>{setBusy(true);setError('');try{await mutate(async()=>{if(!api.current)throw new Error();insertPdfText(api.current,target,text)})}catch{setError('頁面或選取已變更，請重新選取 PDF 後再試。')}finally{setBusy(false)}}
 return <>
  <button title={target.cropped?'裁切頁面請使用整頁文字':'在 PDF 頁面拖選文字'} aria-label="選取 PDF 文字" aria-pressed={mode==='select'} disabled={disabled||!session?.readText||target.cropped} onClick={()=>setMode(mode==='select'?null:'select')}>選字</button>
  <button title="擷取 PDF 整頁文字" aria-label="PDF 整頁文字" aria-pressed={mode==='page'} disabled={disabled||!session?.readText} onClick={()=>setMode(mode==='page'?null:'page')}>整頁文字</button>
  {mode&&createPortal(<section className="pdf-text-panel" aria-label="PDF 文字擷取" onPointerDown={e=>e.stopPropagation()}>
   <header><strong>{mode==='select'?'拖選頁面文字':'整頁文字'} · 第 {target.page} 頁</strong><button aria-label="關閉文字擷取" onClick={()=>setMode(null)}>×</button></header>
   {busy&&!data&&<p role="status">正在讀取文字…</p>}
   {data&&!data.text&&<p role="status">此頁沒有可擷取的文字層，可能是掃描圖片；目前不提供 OCR。</p>}
   {data?.text&&(mode==='page'?<textarea readOnly aria-label="PDF 頁面文字" value={data.text}/>:<p>{selected?`已選取 ${selected.length} 個字元`:'在頁面上拖選文字；按 Esc 可離開。'}</p>)}
   <footer><button disabled={!text||busy} onPointerDown={e=>e.preventDefault()} onClick={()=>void copy()}>複製文字</button><button disabled={!text||busy||disabled} onPointerDown={e=>e.preventDefault()} onClick={()=>void insert()}>加入畫布文字</button></footer>
   {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
  </section>,document.body)}
  {mode==='select'&&data?.text&&!target.cropped&&createPortal(<div className="pdf-text-clip" style={clip}><div className="pdf-text-overlay" aria-label="PDF 頁面選字區" onPointerDown={e=>e.stopPropagation()} style={{left:target.cx-target.width/2-clip.left,top:target.cy-target.height/2-clip.top,width:target.width,height:target.height,transform:`rotate(${target.angle}rad) scale(${target.flipX},${target.flipY})`}}>
   <div style={{width:data.viewport.width,height:data.viewport.height,transformOrigin:'0 0',transform:`scale(${target.width/data.viewport.width},${target.height/data.viewport.height})`}}><div ref={layerRef} className="pdf-selectable-text"/></div>
  </div></div>,document.body)}
 </>
}
