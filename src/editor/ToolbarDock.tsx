import { preferenceStorage } from '../shared/preferenceStorage'
import {useEffect,useRef,useState,type ReactNode} from 'react'
import {clampPanel,type Position} from './layoutPreferences'
import {ToolIcon} from './ToolIcon'

const KEY='discussion-whiteboard.toolbar-dock.v1'
function readPreference(){
  try {
    const value=JSON.parse(preferenceStorage.getItem(KEY)??'{}')
    return {pinned:value.pinned!==false,position:value.position&&Number.isFinite(value.position.x)&&Number.isFinite(value.position.y)?value.position as Position:null}
  } catch {return {pinned:true,position:null}}
}
export function ToolbarDock({children,holdOpen=false,en=false}:{children:ReactNode;holdOpen?:boolean;en?:boolean}){
  const [preference,setPreference]=useState(readPreference)
  const [expanded,setExpanded]=useState(false)
  const [preview,setPreview]=useState<Position|null>(null)
  const [width,setWidth]=useState<number>()
  const slot=useRef<HTMLDivElement>(null),panel=useRef<HTMLDivElement>(null)
  const drag=useRef<{x:number;y:number;start:Position;next:Position}|null>(null)
  const position=preview??preference.position
  const visible=preference.pinned||expanded||holdOpen||!!preview
  const label=(zh:string,english:string)=>en?english:zh
  useEffect(()=>{try{preferenceStorage.setItem(KEY,JSON.stringify(preference))}catch{/* session only */}},[preference])
  useEffect(()=>{
    const measure=()=>{
      setWidth(slot.current?.getBoundingClientRect().width)
      if(panel.current)setPreference(old=>{
        if(!old.position)return old
        const rect=panel.current!.getBoundingClientRect()
        const next=clampPanel(old.position,{width:innerWidth,height:innerHeight},{width:Math.min(slot.current?.getBoundingClientRect().width??rect.width,innerWidth-16),height:Math.max(56,rect.height)})
        return next.x===old.position.x&&next.y===old.position.y?old:{...old,position:next}
      })
    }
    measure()
    const observer=typeof ResizeObserver==='function'?new ResizeObserver(measure):null
    if(slot.current)observer?.observe(slot.current)
    window.addEventListener('resize',measure)
    return()=>{observer?.disconnect();window.removeEventListener('resize',measure)}
  },[])
  const move=(p:Position)=>clampPanel(p,{width:innerWidth,height:innerHeight},{width:Math.min(width??0,innerWidth-16),height:Math.max(56,panel.current?.getBoundingClientRect().height??0)})
  return <div ref={slot} className="toolbar-dock-slot">
    <div ref={panel} data-testid="toolbar-dock" className={`toolbar-dock-panel${position?' toolbar-floating':''}${visible?'':' toolbar-retracted'}`}
      style={position?{left:position.x,top:position.y,width:Math.min(width??900,innerWidth-16)}:undefined}
      onMouseEnter={()=>setExpanded(true)} onMouseLeave={()=>{if(!drag.current)setExpanded(false)}}
      onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setExpanded(false)}}>
      <div className="toolbar-dock-handles">
        <button type="button" className="toolbar-grip" onFocus={()=>setExpanded(true)} title={label('拖移工具列；方向鍵移動','Move toolbar; arrow keys to move')} aria-label={visible?label('拖移工具列；方向鍵移動','Move toolbar; arrow keys to move'):label('展開工具列','Show toolbar')}
          onPointerDown={e=>{if(e.button!==0)return;e.preventDefault();const r=panel.current!.getBoundingClientRect();drag.current={x:e.clientX,y:e.clientY,start:{x:r.x,y:r.y},next:{x:r.x,y:r.y}};e.currentTarget.setPointerCapture(e.pointerId)}}
          onPointerMove={e=>{const d=drag.current;if(!d)return;d.next=move({x:d.start.x+e.clientX-d.x,y:d.start.y+e.clientY-d.y});setPreview(d.next)}}
          onPointerUp={e=>{const d=drag.current;if(!d)return;if(d.next.x!==d.start.x||d.next.y!==d.start.y)setPreference(old=>({...old,position:d.next}));drag.current=null;setPreview(null);e.currentTarget.releasePointerCapture(e.pointerId)}}
          onPointerCancel={()=>{drag.current=null;setPreview(null)}}
          onKeyDown={e=>{const delta:Record<string,Position>={ArrowUp:{x:0,y:-20},ArrowDown:{x:0,y:20},ArrowLeft:{x:-20,y:0},ArrowRight:{x:20,y:0}};const d=delta[e.key];if(!d)return;e.preventDefault();e.stopPropagation();const r=panel.current!.getBoundingClientRect();setPreference(old=>({...old,position:move({x:r.x+d.x,y:r.y+d.y})}))}}><ToolIcon name="grip"/></button>
        {position&&<button type="button" aria-label={label('工具列回到上方','Dock toolbar at top')} title={label('工具列回到上方','Dock toolbar at top')} onClick={()=>{setPreview(null);setPreference(old=>({...old,position:null}))}}><ToolIcon name="dock"/></button>}
      </div>
      <div className="toolbar-dock-content" hidden={!visible}>{children}</div>
      {visible&&<button type="button" className="toolbar-pin" aria-label={label(preference.pinned?'取消固定工具列':'固定顯示工具列',preference.pinned?'Unpin toolbar':'Pin toolbar')} title={label(preference.pinned?'固定顯示；按一下改為移開收合':'移開收合；按一下固定顯示',preference.pinned?'Unpin to auto-hide':'Pin to keep visible')} aria-pressed={preference.pinned} onClick={()=>{setExpanded(true);setPreference(old=>({...old,pinned:!old.pinned}))}}><ToolIcon name={preference.pinned?'lock':'unlock'}/></button>}
    </div>
  </div>
}
