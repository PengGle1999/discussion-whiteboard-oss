import { preferenceStorage } from '../shared/preferenceStorage'
import {useEffect,useState,type RefObject} from 'react'
export const MOUSE_KEY='discussion-whiteboard.mouse.v1'
export type WheelMode='pan'|'zoom'
export function readWheelMode():WheelMode {
  try{return preferenceStorage.getItem(MOUSE_KEY)==='zoom'?'zoom':'pan'}catch{return 'pan'}
}
export function MouseWheelBehavior({root,disabled=false}:{root?:RefObject<HTMLElement|null>;disabled?:boolean}){
  const [mode,setMode]=useState(readWheelMode)
  useEffect(()=>{const update=(e:Event)=>setMode((e as CustomEvent).detail==='zoom'?'zoom':'pan');window.addEventListener(MOUSE_KEY,update);return()=>window.removeEventListener(MOUSE_KEY,update)},[])
  useEffect(()=>{
    const node=root?.current;if(!node||mode!=='zoom'||disabled)return
    const forwarded=new WeakSet<Event>()
    const wheel=(event:WheelEvent)=>{
      // Only bare wheel over the drawing surface changes behavior. Native
      // modifier gestures and scrolling inside UI controls remain untouched.
      if(forwarded.has(event)||!(event.target instanceof HTMLCanvasElement)||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return
      event.preventDefault();event.stopImmediatePropagation()
      const next=new WheelEvent('wheel',{bubbles:true,cancelable:true,deltaX:event.deltaX,deltaY:event.deltaY,deltaZ:event.deltaZ,deltaMode:event.deltaMode,clientX:event.clientX,clientY:event.clientY,ctrlKey:true})
      forwarded.add(next)
      event.target.dispatchEvent(next)
    }
    node.addEventListener('wheel',wheel,{capture:true,passive:false})
    return()=>node.removeEventListener('wheel',wheel,true)
  },[root,mode,disabled])
  return null
}
export function MousePreferences(){
  const [mode,setMode]=useState(readWheelMode)
  const change=(mode:WheelMode)=>{setMode(mode);try{preferenceStorage.setItem(MOUSE_KEY,mode)}catch{/* session preference */}window.dispatchEvent(new CustomEvent(MOUSE_KEY,{detail:mode}))}
  return <label className="mouse-preference">滾輪操作 <select aria-label="滾輪操作" value={mode} onChange={e=>change(e.target.value==='zoom'?'zoom':'pan')}>
    <option value="pan">滾輪平移；Ctrl／⌘＋滾輪縮放</option>
    <option value="zoom">滾輪直接縮放</option>
  </select><span>直接縮放模式仍可用中鍵、空白鍵或手掌工具平移；Shift＋滾輪左右移動。</span></label>
}
