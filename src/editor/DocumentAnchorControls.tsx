import {useEffect,useRef,useState,type RefObject} from 'react'
import {createPortal} from 'react-dom'
import {CaptureUpdateAction,sceneCoordsToViewportCoords} from '@excalidraw/excalidraw'
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types'
import {anchorSource,insertDocumentAnchor,readDocumentAnchor,resolveAnchorTarget,type DocumentAnchor} from './documentAnchor'
import {pdfPageDataUrl,replacePdfPage} from './insertPdfPage'
import {selectSpreadsheetSheet} from './spreadsheetElement'
type Target={id:string;version:number;left:number;top:number;anchor:DocumentAnchor|null;locked:boolean}
export function DocumentAnchorControls({root,api,load,mutate,disabled}:{root:RefObject<HTMLElement|null>;api:RefObject<ExcalidrawImperativeAPI|null>;load:(id:string)=>Promise<Blob>;mutate:(op:()=>Promise<void>)=>Promise<unknown>;disabled:boolean}){
 const [target,setTarget]=useState<Target|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),pending=useRef<AbortController|null>(null)
 useEffect(()=>{
  const node=root.current
  const refresh=()=>{
   const editor=api.current;if(!editor?.getAppState)return
   const state=editor.getAppState(),selected=editor.getSceneElements().filter(e=>!e.isDeleted&&state.selectedElementIds[e.id]),e=selected.length===1?selected[0]:null
   if(!e||state.activeTool.type!=='selection'||state.editingTextElement||(!readDocumentAnchor(e)&&!anchorSource(e))){setTarget(null);return}
   const point=sceneCoordsToViewportCoords({sceneX:e.x+e.width,sceneY:e.y},state)
   const next={id:e.id,version:e.version,left:Math.max(8,Math.min(window.innerWidth-240,point.x)),top:Math.max(8,point.y-36),anchor:readDocumentAnchor(e),locked:e.locked||state.viewModeEnabled}
   setTarget(old=>JSON.stringify(old)===JSON.stringify(next)?old:next)
  }
  refresh();node?.addEventListener('whiteboard-pdf-scene',refresh);window.addEventListener('resize',refresh)
  return()=>{node?.removeEventListener('whiteboard-pdf-scene',refresh);window.removeEventListener('resize',refresh);pending.current?.abort()}
 },[root,api])
 useEffect(()=>{pending.current?.abort();setBusy(false);setError('')},[target?.id])
 const create=()=>{if(!target||disabled||target.locked)return;void mutate(async()=>{if(!api.current)throw new Error();insertDocumentAnchor(api.current,target.id)}).catch(()=>setError('文件已變更，請重新選取。'))}
 const visit=async()=>{
  if(!target?.anchor||disabled||target.locked||pending.current)return
  const current=target,a=target.anchor,controller=new AbortController();pending.current=controller;setBusy(true);setError('')
  let close:(()=>void)|undefined
  try{
   const editor=api.current;if(!editor)throw new Error()
   const original=resolveAnchorTarget(editor.getSceneElements(),a),source=anchorSource(original)!
   if(original.locked)throw new Error('anchor-locked')
   let apply:((editor:ExcalidrawImperativeAPI)=>void)|undefined
   if(source.position!==a.position){
    const blob=await load(a.attachmentId)
    if(controller.signal.aborted)return
    if(a.format==='xlsx'){
     const book=await (await import('../preview/spreadsheetRuntime')).openSpreadsheet(blob,controller.signal),sheet=book.sheets[a.position]
     if(!sheet)throw new Error('anchor-source-missing')
     apply=editor=>selectSpreadsheetSheet(editor,a.targetId,a.position,sheet)
    }else{
     const session=await (await import('../preview/documentRuntime')).openDocument(blob,a.format,controller.signal);close=()=>session.close()
     if(controller.signal.aborted)return
     const page=await session.render(a.position),url=await pdfPageDataUrl(page)
     apply=editor=>replacePdfPage(editor,a.targetId,original.version,page,url,{id:current.id,version:current.version})
    }
   }
   if(controller.signal.aborted)return
   await mutate(async()=>{
    const editor=api.current;if(!editor||controller.signal.aborted)throw new Error()
    const state=editor.getAppState(),elements=editor.getSceneElements(),note=elements.find(e=>e.id===current.id),live=resolveAnchorTarget(elements,a)
    if(!note||note.version!==current.version||!state.selectedElementIds[current.id]||state.viewModeEnabled||state.editingTextElement||live.locked||live.version!==original.version)throw new Error('anchor-source-changed')
    apply?.(editor)
    editor.updateScene({appState:{selectedElementIds:{[live.id]:true},selectedGroupIds:{}},captureUpdate:CaptureUpdateAction.NEVER})
    const destination=editor.getSceneElements().find(e=>e.id===live.id)!
    editor.scrollToContent(destination,{fitToViewport:true,animate:false})
   })
  }catch(e){if(!controller.signal.aborted)setError(e instanceof Error&&e.message==='anchor-locked'?'來源物件已鎖定，請先解鎖。':'無法回到來源：原物件可能已刪除、變更或無法讀取。')}
  finally{close?.();if(pending.current===controller){pending.current=null;setBusy(false)}}
 }
 if(!target)return null
 return createPortal(<div style={{position:'fixed',left:target.left,top:target.top,zIndex:21,background:'white',border:'1px solid #d8dce5',borderRadius:6,padding:4,maxWidth:240}} onPointerDown={e=>{e.preventDefault();e.stopPropagation()}}>
  <button disabled={disabled||target.locked||busy} onClick={target.anchor?()=>void visit():create} title={target.anchor?`${target.anchor.format.toUpperCase()} · ${target.anchor.format==='xlsx'?'工作表':'頁碼'} ${target.anchor.position+(target.anchor.format==='xlsx'?1:0)}`:'新增固定連回目前頁面或工作表的文字註記'}>{busy?'定位中…':target.anchor?'回到來源':'新增註記'}</button>
  {error&&<div role="alert">{error}</div>}
 </div>,document.body)
}
