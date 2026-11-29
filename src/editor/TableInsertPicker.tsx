import {useEffect,useRef,useState,type RefObject} from 'react'
import {createPortal} from 'react-dom'

type Props={trigger:RefObject<HTMLButtonElement|null>;en:boolean;onChoose:(rows:number,columns:number)=>void;onCustom:()=>void;onClose:()=>void;error:string}
export function TableInsertPicker({trigger,en,onChoose,onCustom,onClose,error}:Props){
 const panel=useRef<HTMLDivElement>(null),[size,setSize]=useState({rows:1,columns:1})
 const [position,setPosition]=useState({left:8,top:8})
 const label=(rows:number,columns:number)=>en?`${columns} columns × ${rows} rows`:`${columns} 欄 × ${rows} 列`
 useEffect(()=>{
  const rect=trigger.current?.getBoundingClientRect();if(rect)setPosition({left:Math.max(8,Math.min(rect.left,innerWidth-286)),top:Math.max(8,Math.min(rect.bottom+6,innerHeight-310))})
  panel.current?.querySelector<HTMLButtonElement>('button')?.focus()
  const outside=(event:PointerEvent)=>{if(!panel.current?.contains(event.target as Node)&&!trigger.current?.contains(event.target as Node))onClose()}
  const close=()=>onClose()
  document.addEventListener('pointerdown',outside,true);window.addEventListener('resize',close)
  return()=>{document.removeEventListener('pointerdown',outside,true);window.removeEventListener('resize',close)}
 },[])
 return createPortal(<div ref={panel} role="dialog" aria-label={en?'Insert table options':'插入表格選項'} className="table-insert-picker" style={position} onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape'){e.preventDefault();onClose();trigger.current?.focus()}}}>
  <div role="status" aria-live="polite">{label(size.rows,size.columns)}</div>
  <div className="table-picker-grid" aria-label={en?'Quick table size':'快速選擇表格大小'}>{Array.from({length:80},(_,i)=>{
   const rows=Math.floor(i/10)+1,columns=i%10+1
   return <button key={i} type="button" aria-label={label(rows,columns)} tabIndex={rows===size.rows&&columns===size.columns?0:-1} data-highlight={rows<=size.rows&&columns<=size.columns} onMouseEnter={()=>setSize({rows,columns})} onFocus={()=>setSize({rows,columns})} onClick={()=>onChoose(rows,columns)} onKeyDown={e=>{
    const delta:Record<string,number>={ArrowLeft:-1,ArrowRight:1,ArrowUp:-10,ArrowDown:10}
    if(!(e.key in delta))return;e.preventDefault()
    const next=Math.max(0,Math.min(79,i+delta[e.key]));panel.current?.querySelectorAll<HTMLButtonElement>('.table-picker-grid button')[next]?.focus()
   }}/>
  })}</div>
  <button type="button" className="table-picker-custom" onClick={onCustom}>{en?'Insert table…':'插入表格…'}</button>
  {error&&<p role="alert">{error}</p>}
 </div>,document.body)
}
