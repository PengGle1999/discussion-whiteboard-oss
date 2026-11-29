import {useEffect,type RefObject} from 'react'
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types'

// Alias Ctrl+left-click to native additive selection. Native hit testing,
// groups and selection history remain authoritative; no scene writes here.
export function CtrlSelection({root,api,disabled=false}:{root:RefObject<HTMLElement|null>;api:RefObject<ExcalidrawImperativeAPI|null>;disabled?:boolean}) {
 useEffect(()=>{
  if(disabled)return
  const forwarded=new WeakSet<Event>()
  let pointer:number|null=null
  const handle=(event:PointerEvent)=>{
   if(forwarded.has(event))return
   if(event.type==='pointerdown'){
    const state=api.current?.getAppState()
    if(!event.ctrlKey||event.altKey||event.metaKey||event.button!==0||event.pointerType!=='mouse'||!(event.target instanceof HTMLCanvasElement)||!event.target.classList.contains('interactive')||!root.current?.contains(event.target)||state?.activeTool.type!=='selection'||state.viewModeEnabled||state.editingTextElement||state.editingLinearElement||state.multiElement)return
    pointer=event.pointerId
   } else if(pointer!==event.pointerId)return
   if(event.type==='pointercancel'){pointer=null;return}
   // Only down/up use the alias: Ctrl-drag must not acquire Shift axis locking.
   if(event.type==='pointerup')pointer=null
   const next=new PointerEvent(event.type,{
    bubbles:event.bubbles,cancelable:event.cancelable,composed:event.composed,
    view:event.view,detail:event.detail,clientX:event.clientX,clientY:event.clientY,
    screenX:event.screenX,screenY:event.screenY,button:event.button,buttons:event.buttons,
    ctrlKey:false,shiftKey:true,altKey:event.altKey,metaKey:event.metaKey,
    pointerId:event.pointerId,pointerType:event.pointerType,isPrimary:event.isPrimary,
    pressure:event.pressure,width:event.width,height:event.height,
    tiltX:event.tiltX,tiltY:event.tiltY,twist:event.twist,
   })
   forwarded.add(next)
   event.stopImmediatePropagation()
   event.target?.dispatchEvent(next)
   if(next.defaultPrevented)event.preventDefault()
  }
  window.addEventListener('pointerdown',handle,true)
  window.addEventListener('pointerup',handle,true)
  window.addEventListener('pointercancel',handle,true)
  const clear=()=>{pointer=null}
  window.addEventListener('blur',clear)
  return()=>{window.removeEventListener('pointerdown',handle,true);window.removeEventListener('pointerup',handle,true);window.removeEventListener('pointercancel',handle,true);window.removeEventListener('blur',clear)}
 },[root,api,disabled])
 return null
}
