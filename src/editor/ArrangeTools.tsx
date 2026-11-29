import {useEffect,useState,type RefObject} from 'react'
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types'

export const ARRANGE_ACTIONS = [
 ['靠左對齊','Align left','對齊左側',2,'M4 3v18M7 5h12v5H7ZM7 14h8v5H7Z'],
 ['水平置中','Center horizontally','水平置中',2,'M12 2v20M4 5h16v5H4ZM7 14h10v5H7Z'],
 ['靠右對齊','Align right','對齊右側',2,'M20 3v18M5 5h12v5H5ZM9 14h8v5H9Z'],
 ['靠上對齊','Align top','對齊頂部',2,'M3 4h18M5 7h5v12H5ZM14 7h5v8h-5Z'],
 ['垂直置中','Center vertically','垂直置中',2,'M2 12h20M5 4h5v16H5ZM14 7h5v10h-5Z'],
 ['靠下對齊','Align bottom','對齊底部',2,'M3 20h18M5 5h5v12H5ZM14 9h5v8h-5Z'],
 ['水平等距','Distribute horizontally','水平分布',3,'M3 3v18M21 3v18M7 8h3v8H7ZM14 5h3v14h-3Z'],
 ['垂直等距','Distribute vertically','垂直分布',3,'M3 3h18M3 21h18M8 7h8v3H8ZM5 14h14v3H5Z'],
 ['移到最上層','Bring to front','置於最頂層',1,'M4 3h16M12 20V7M7 12l5-5 5 5M5 17H3v5h18v-5h-2'],
 ['上移一層','Bring forward','上移一層',1,'M12 20V4M7 9l5-5 5 5M4 17H2v5h20v-5h-2'],
 ['下移一層','Send backward','往後移一層',1,'M12 4v16M7 15l5 5 5-5M4 7H2V2h20v5h-2'],
 ['移到最下層','Send to back','移到最底層',1,'M4 21h16M12 4v13M7 12l5 5 5-5M5 7H3V2h18v5h-2'],
 ['建立群組','Group selection','建立群組',2,'M3 3h18v18H3ZM6 6h6v6H6ZM12 12h6v6h-6Z'],
 ['取消群組','Ungroup selection','取消群組',1,'M2 7V2h5M17 2h5v5M22 17v5h-5M7 22H2v-5M6 6h6v6H6ZM12 12h6v6h-6Z'],
] as const

// Hidden panel ancestors are intentional; an action's own hidden flag is not.
export function findArrangeControl(root:HTMLElement,action:typeof ARRANGE_ACTIONS[number]){
 return Array.from(root.querySelectorAll<HTMLButtonElement>('.excalidraw button')).find(button=>{
  const name=button.getAttribute('aria-label')||button.title.split(' — ')[0]
  return (name===action[2]||name===action[1])&&!button.hidden&&!button.disabled&&!button.classList.contains('ToolIcon_type_button--hide')
 })
}
export function ArrangeTools({root,api,disabled,en,showLabels,only}:{root:RefObject<HTMLElement|null>;api:RefObject<ExcalidrawImperativeAPI|null>;disabled:boolean;en:boolean;showLabels:boolean;only?:string}){
 const [available,setAvailable]=useState<boolean[]>([])
 const canRun=(action:typeof ARRANGE_ACTIONS[number])=>{
  const editor=api.current,node=root.current
  if(!editor||!node||disabled)return false
  const state=editor.getAppState()
  if(state.viewModeEnabled||state.multiElement||state.editingTextElement)return false
  const selected=editor.getSceneElements().filter(e=>!e.isDeleted&&!e.locked&&state.selectedElementIds[e.id])
  return selected.length>=action[3]&&!!findArrangeControl(node,action)
 }
 useEffect(()=>{
  const node=root.current;if(!node)return
  let frame=0
  const refresh=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{
   // Mobile mounts action controls through its native Edit toggle.
   const edit=node.querySelector<HTMLButtonElement>('.excalidraw--mobile .App-toolbar button[aria-label="編輯"], .excalidraw--mobile .App-toolbar button[aria-label="Edit"]')
   if(edit&&!node.querySelector('.App-mobile-menu')&&!edit.classList.contains('ToolIcon--selected'))edit.click()
   const next=ARRANGE_ACTIONS.map(canRun)
   setAvailable(old=>old.length===next.length&&old.every((v,i)=>v===next[i])?old:next)
  })}
  const observer=new MutationObserver(refresh)
  observer.observe(node,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','disabled','aria-label','title']})
  const unsubscribe=api.current?.onChange?.(refresh)
  refresh()
  return()=>{cancelAnimationFrame(frame);observer.disconnect();unsubscribe?.()}
 },[root,api,disabled])
 return <>{[[0,6,'對齊','Alignment'],[6,8,'等距','Distribution'],[8,12,'圖層','Layers'],[12,14,'群組','Grouping']].map(([start,end,zh,english],group)=><div key={english} className="arrange-group" role="group" aria-label={en?String(english):String(zh)}>{group>0&&!only&&<span className="tool-separator"/>}{ARRANGE_ACTIONS.slice(Number(start),Number(end)).map((action,offset)=>!only||only===action[1]?<button key={action[1]} title={en?action[1]:action[0]} aria-label={en?action[1]:action[0]} disabled={disabled||!available[Number(start)+offset]} onClick={()=>{if(canRun(action)){findArrangeControl(root.current!,action)?.click();root.current?.querySelector<HTMLElement>('.excalidraw')?.focus({preventScroll:true})}}}><svg aria-hidden="true" viewBox="0 0 24 24"><path d={action[4]}/></svg>{showLabels&&<span>{en?action[1]:action[0]}</span>}</button>:null)}</div>)}</>
}
