import {useEffect,useRef,useState,type RefObject} from 'react'
import {createPortal} from 'react-dom'
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types'
import {ToolIcon} from './ToolIcon'
import {historyStepKey,historyStepLabel,type HistoryInspector,type HistoryList} from './historyPresentation'
type Direction='undo'|'redo'
type Props={root:RefObject<HTMLElement|null>;api:RefObject<ExcalidrawImperativeAPI|null>;en:boolean;disabled:boolean;showLabels?:boolean;run:(back:boolean)=>void}
export function HistoryControls({root,api,en,disabled,showLabels=false,run}:Props){
 const [available,setAvailable]=useState({undo:false,redo:false}),[next,setNext]=useState({undo:'',redo:''})
 const [menu,setMenu]=useState<{direction:Direction;list:HistoryList;x:number;y:number}|null>(null)
 const [hover,setHover]=useState(0),[busy,setBusy]=useState(false),[message,setMessage]=useState('')
 const timer=useRef<ReturnType<typeof setTimeout>|null>(null),long=useRef(false),popup=useRef<HTMLDivElement>(null),alive=useRef(true)
 const l=(zh:string,eng:string)=>en?eng:zh
 const inspector=()=>api.current?.history as unknown as HistoryInspector|undefined
 const inspect=(direction:Direction,limit=1)=>inspector()?.inspect?.(direction,limit)
 const refresh=()=>{
  const flags={undo:false,redo:false},names={undo:'',redo:''}
  for(const d of ['undo','redo'] as const){try{
   const list=inspect(d)
   flags[d]=list?list.steps.length>0:!!root.current?.querySelector(`.excalidraw button[aria-label="${d==='undo'?'Undo':'Redo'}"]:not(:disabled),.excalidraw button[aria-label="${d==='undo'?'復原':'重做'}"]:not(:disabled)`)
   names[d]=list?.steps[0]?historyStepLabel(list.steps[0],d,en):''
  }catch{/* Active native drawing is not a safe history boundary. */}}
  const draft={dirty:false};root.current?.dispatchEvent(new CustomEvent('whiteboard-table-dirty',{detail:draft}))
  if(draft.dirty){flags.undo=true;flags.redo=false;names.undo=l('編輯儲存格文字','Edit cell text');names.redo=''}
  setAvailable(old=>old.undo===flags.undo&&old.redo===flags.redo?old:flags)
  setNext(old=>old.undo===names.undo&&old.redo===names.redo?old:names)
 }
 useEffect(()=>{
  alive.current=true;let off:(()=>void)|undefined,frame=0
  const update=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{if(!off)off=api.current?.onChange?.(update);refresh()})}
  const node=root.current,observer=new MutationObserver(update)
  if(node){observer.observe(node,{subtree:true,childList:true,attributes:true,attributeFilter:['disabled']});node.addEventListener('whiteboard-table-draft',update);node.addEventListener('keyup',update);node.addEventListener('click',update)}
  update();return()=>{alive.current=false;off?.();observer.disconnect();cancelAnimationFrame(frame);if(timer.current)clearTimeout(timer.current);node?.removeEventListener('whiteboard-table-draft',update);node?.removeEventListener('keyup',update);node?.removeEventListener('click',update)}
 },[api,root,en])
 useEffect(()=>{if(!menu)return;const close=(e:PointerEvent)=>{if(!popup.current?.contains(e.target as Node))setMenu(null)};document.addEventListener('pointerdown',close);return()=>document.removeEventListener('pointerdown',close)},[menu])
 const flush=()=>root.current?.dispatchEvent(new CustomEvent('whiteboard-table-flush',{cancelable:true}))!==false
 const open=async(d:Direction,button:HTMLButtonElement)=>{
  if(disabled||busy||!flush())return
  const rect=button.getBoundingClientRect()
  await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()))
  if(!alive.current)return
  try{const list=inspect(d,50);if(list){setHover(0);setMenu({direction:d,list,x:Math.max(8,Math.min(rect.left,window.innerWidth-300)),y:Math.min(rect.bottom+6,Math.max(8,window.innerHeight-340))});setMessage('')}else setMessage(l('此版本尚未提供歷程清單。','History list is unavailable in this version.'))}catch{setMessage(l('請先完成目前操作。','Finish the current operation first.'))}
 }
 const clearTimer=()=>{if(timer.current)clearTimeout(timer.current);timer.current=null}
 const waitForChange=(before:number)=>new Promise<boolean>(resolve=>{
  const start=performance.now();const check=()=>{
   if(!alive.current){resolve(false);return}
   if(api.current?.history.getCursor().revision!==before){resolve(true);return}
   if(performance.now()-start>1200){resolve(false);return}
   requestAnimationFrame(check)
  };requestAnimationFrame(check)
 })
 const jump=async(index:number)=>{
  if(!menu||disabled||busy||!flush())return
  const chosen=menu;setMenu(null);setBusy(true);setMessage('')
  try{
   let current=inspect(chosen.direction,1)
   if(!current||current.sessionId!==chosen.list.sessionId||current.revision!==chosen.list.revision)throw Error('stale')
   let expectedRevision=current.revision
   for(let i=0;i<=index;i++){
    current=inspect(chosen.direction,1)
    if(!alive.current||!current?.steps[0]||current.sessionId!==chosen.list.sessionId||current.revision!==expectedRevision||historyStepKey(current.steps[0])!==historyStepKey(chosen.list.steps[i])||JSON.stringify(current.steps[0].impact)!==JSON.stringify(chosen.list.steps[i].impact))throw Error('stale')
    const cursor=api.current!.history.getCursor()
    run(chosen.direction==='undo')
    if(!await waitForChange(cursor.revision))throw Error('blocked')
    const after=api.current!.history.getCursor()
    if(after.sessionId!==cursor.sessionId||after.latestSequence!==cursor.latestSequence)throw Error('stale')
    expectedRevision=after.revision
   }
  }catch{if(alive.current)setMessage(l('已停止：歷程已變動或需要確認，請重新開啟清單。','Stopped: history changed or needs confirmation. Reopen the list.'))}
  finally{if(alive.current){setBusy(false);refresh()}}
 }
 return <>
  {(['undo','redo'] as const).map(d=><button key={d} type="button" disabled={disabled||busy||!available[d]} aria-label={d==='undo'?l('復原','Undo'):l('重做','Redo')} title={`${d==='undo'?l('復原','Undo'):l('重做','Redo')}${next[d]?`：${next[d]}`:''} — ${l('長按或 Alt+↓ 開啟歷程','Hold or Alt+↓ for history')}`} aria-haspopup="dialog" onPointerDown={e=>{if(e.button!==0)return;long.current=false;const button=e.currentTarget;timer.current=setTimeout(()=>{long.current=true;open(d,button)},500)}} onPointerUp={clearTimer} onPointerCancel={()=>{clearTimer();long.current=false}} onPointerLeave={clearTimer} onClick={()=>{if(long.current){long.current=false;return}run(d==='undo')}} onKeyDown={e=>{if((e.altKey&&e.key==='ArrowDown')||e.key==='ContextMenu'){e.preventDefault();open(d,e.currentTarget)}}}><ToolIcon name={d}/>{showLabels&&<span>{d==='undo'?l('復原','Undo'):l('重做','Redo')}</span>}</button>)}
  {message&&<span role="status" className="history-message">{message}</span>}
  {menu&&createPortal(<div ref={popup} className="history-list" data-table-context="true" role="dialog" aria-label={menu.direction==='undo'?l('復原歷程','Undo history'):l('重做歷程','Redo history')} style={{left:menu.x,top:menu.y}} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();setMenu(null)}}}>
   <div className="history-list-header"><strong>{menu.direction==='undo'?l('復原歷程','Undo history'):l('重做歷程','Redo history')}</strong><button autoFocus aria-label={l('關閉歷程','Close history')} onClick={()=>setMenu(null)}>×</button></div>
   <div className="history-list-items">{menu.list.steps.map((step,i)=><button key={historyStepKey(step)} data-included={i<=hover} onPointerEnter={()=>setHover(i)} onFocus={()=>setHover(i)} onClick={()=>void jump(i)}>{i+1}. {historyStepLabel(step,menu.direction,en)}</button>)}</div>
   <small>{menu.list.steps.length?l(`將${menu.direction==='undo'?'復原':'重做'}最近 ${hover+1} 個步驟（包含所選步驟）` ,`${hover+1} steps, including the selected step`):l('沒有可操作的紀錄','No history available')}{menu.list.truncated&&l('；僅列出最近 50 步','; showing the latest 50 steps')}</small>
  </div>,root.current??document.body)}
 </>
}
