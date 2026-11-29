import {useEffect,type RefObject} from 'react'
import {CaptureUpdateAction} from '@excalidraw/excalidraw'
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types'

/** Anchor to pointer-down, not the last committed React state. A delayed
 * scene update must not discard intermediate mouse displacement. */
export function HandPan({root,api,disabled=false}:{root:RefObject<HTMLElement|null>;api:RefObject<ExcalidrawImperativeAPI|null>;disabled?:boolean}){
 useEffect(()=>{
  if(disabled)return
  let drag:{pointer:number;x:number;y:number;scrollX:number;scrollY:number;zoom:number;canvas:HTMLCanvasElement;cursor:string;editor:ExcalidrawImperativeAPI}|null=null
  let frame=0,latest:{x:number;y:number}|null=null
  const flush=()=>{
   cancelAnimationFrame(frame);frame=0
   if(!drag||!latest)return
   const state=drag.editor.getAppState()
   if(state.activeTool.type!=='hand'||state.zoom.value!==drag.zoom)return
   drag.editor.updateScene({appState:{scrollX:drag.scrollX+(latest.x-drag.x)/drag.zoom,scrollY:drag.scrollY+(latest.y-drag.y)/drag.zoom},captureUpdate:CaptureUpdateAction.NEVER})
   latest=null
  }
  const cancel=()=>{cancelAnimationFrame(frame);frame=0;if(drag)drag.canvas.style.cursor=drag.cursor;drag=null;latest=null}
  const down=(event:PointerEvent)=>{
   const editor=api.current,state=editor?.getAppState(),canvas=event.target
   if(drag||!editor||!state||event.button!==0||event.pointerType!=='mouse'||!(canvas instanceof HTMLCanvasElement)||!canvas.classList.contains('interactive')||!root.current?.contains(canvas)||state.activeTool.type!=='hand'||state.editingTextElement||!Number.isFinite(state.zoom.value)||state.zoom.value<=0)return
   event.preventDefault();event.stopImmediatePropagation()
   drag={pointer:event.pointerId,x:event.clientX,y:event.clientY,scrollX:state.scrollX,scrollY:state.scrollY,zoom:state.zoom.value,canvas,cursor:canvas.style.cursor,editor}
   canvas.closest<HTMLElement>('.excalidraw')?.focus({preventScroll:true});canvas.style.cursor='grabbing'
  }
  const move=(event:PointerEvent)=>{
   if(!drag||event.pointerId!==drag.pointer)return
   latest={x:event.clientX,y:event.clientY}
   if(!frame)frame=requestAnimationFrame(flush)
  }
  const up=(event:PointerEvent)=>{
   if(!drag||event.pointerId!==drag.pointer)return
   latest={x:event.clientX,y:event.clientY};flush();cancel()
  }
  const pointerCancel=(event:PointerEvent)=>{if(event.pointerId===drag?.pointer)cancel()}
  window.addEventListener('pointerdown',down,true)
  window.addEventListener('pointermove',move)
  window.addEventListener('pointerup',up)
  window.addEventListener('pointercancel',pointerCancel)
  window.addEventListener('blur',cancel)
  return()=>{cancel();window.removeEventListener('pointerdown',down,true);window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);window.removeEventListener('pointercancel',pointerCancel);window.removeEventListener('blur',cancel)}
 },[root,api,disabled])
 return null
}
