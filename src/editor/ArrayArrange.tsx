import {useEffect,useRef,useState,type RefObject} from 'react'
import {createPortal} from 'react-dom'
import {CaptureUpdateAction,newElementWith} from '@excalidraw/excalidraw'
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types'
import {arrayStamp,planArray} from './arrayPlan'

type Props={root:RefObject<HTMLElement|null>;api:RefObject<ExcalidrawImperativeAPI|null>;selectionOrder:RefObject<string[]>;disabled:boolean;en:boolean;showLabels:boolean}
export function ArrayArrange({root,api,selectionOrder,disabled,en,showLabels}:Props){
 const [count,setCount]=useState(0),[open,setOpen]=useState(false),[columns,setColumns]=useState('2'),[gapX,setGapX]=useState('24'),[gapY,setGapY]=useState('24'),[error,setError]=useState('')
 const dialog=useRef<HTMLDialogElement>(null),trigger=useRef<HTMLButtonElement>(null),applied=useRef(false)
 const snapshot=useRef<{elements:ReturnType<ExcalidrawImperativeAPI['getSceneElements']>;ids:Record<string,boolean>;order:string[];stamp:string}|null>(null)
 const label=(zh:string,english:string)=>en?english:zh
 const busy=(state:ReturnType<ExcalidrawImperativeAPI['getAppState']>)=>state.viewModeEnabled||state.multiElement||state.editingTextElement
 const message=(e:unknown)=>e instanceof Error&&e.message==='unsupported'?label('此批包含群組、旋轉、鎖定、連線或框架內物件，暫不支援陣列排列。','Grouped, rotated, locked, connected or framed objects are not supported.'):label('請選取至少兩個物件；欄數不可超過物件數，間距須介於 0–10000。','Select at least two objects. Columns cannot exceed their count; gaps must be 0–10000.')
 useEffect(()=>{const editor=api.current;if(!editor)return;const refresh=()=>{const state=editor.getAppState();setCount(busy(state)?0:editor.getSceneElements().filter(e=>!e.isDeleted&&state.selectedElementIds[e.id]).length)};refresh();return editor.onChange?.(refresh)},[api])
 useEffect(()=>{if(!open)return;dialog.current?.showModal();return()=>{dialog.current?.close();(applied.current?root.current?.querySelector<HTMLElement>('.excalidraw'):trigger.current)?.focus({preventScroll:true})}},[open,root])
 const begin=()=>{
  const editor=api.current;if(!editor||disabled||busy(editor.getAppState()))return
  const elements=editor.getSceneElementsIncludingDeleted(),ids={...editor.getAppState().selectedElementIds}
  snapshot.current={elements,ids,order:[...selectionOrder.current],stamp:arrayStamp(elements,ids)}
  applied.current=false;setColumns('2');setGapX('24');setGapY('24');setError('');setOpen(true)
 }
 let preview:ReturnType<typeof planArray>|undefined,previewError=''
 if(open&&snapshot.current){try{preview=planArray(snapshot.current.elements,snapshot.current.ids,snapshot.current.order,Number(columns),Number(gapX),Number(gapY))}catch(e){previewError=message(e)}}
 const apply=()=>{
  const editor=api.current,saved=snapshot.current;if(!editor||!saved||disabled)return
  const state=editor.getAppState(),elements=editor.getSceneElementsIncludingDeleted()
  if(busy(state)||arrayStamp(elements,state.selectedElementIds)!==saved.stamp){setError(label('畫布或選取已變更，請關閉後重新開啟。','Canvas or selection changed. Close and reopen.'));return}
  try{
   const {changes}=planArray(elements,state.selectedElementIds,saved.order,Number(columns),Number(gapX),Number(gapY)),byId=new Map(changes.map(c=>[c.id,c]))
   if(changes.length)editor.updateScene({elements:elements.map(e=>{const change=byId.get(e.id);return change?newElementWith(e,{x:change.x,y:change.y}):e}),captureUpdate:CaptureUpdateAction.IMMEDIATELY,historySource:{actor:'human',operationId:crypto.randomUUID()}})
   applied.current=true;setOpen(false)
  }catch(e){setError(message(e))}
 }
 const items=preview?.items??[],x=Math.min(...items.map(e=>e.x)),y=Math.min(...items.map(e=>e.y)),w=Math.max(...items.map(e=>e.x+e.width))-x,h=Math.max(...items.map(e=>e.y+e.height))-y
 return <><button ref={trigger} title={label('陣列排列：依選取順序排成網格','Grid layout in selection order')} aria-label={label('陣列排列','Grid layout')} disabled={disabled||count<2} onClick={begin}><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z"/></svg>{showLabels&&<span>{label('陣列排列','Grid layout')}</span>}</button>
 {open&&createPortal(<dialog ref={dialog} className="image-size-dialog" aria-labelledby="array-title" onCancel={()=>setOpen(false)} onKeyDown={e=>e.stopPropagation()}><form onSubmit={e=>{e.preventDefault();apply()}}><h2 id="array-title">{label('陣列排列','Grid layout')}</h2><p>{label('依選取順序由左至右填入，保留大小；同時框選時沿用場景順序。','Fill left to right in selection order; keep sizes. Marquee selection uses scene order.')}</p><label>{label('欄數','Columns')}<input autoFocus type="number" min="1" max={count} step="1" required value={columns} onChange={e=>{setColumns(e.target.value);setError('')}}/></label><label>{label('水平間距','Horizontal gap')}<input type="number" min="0" max="10000" step="any" required value={gapX} onChange={e=>{setGapX(e.target.value);setError('')}}/></label><label>{label('垂直間距','Vertical gap')}<input type="number" min="0" max="10000" step="any" required value={gapY} onChange={e=>{setGapY(e.target.value);setError('')}}/></label>
 {items.length>0&&<svg className="array-preview" role="img" aria-label={label('排列預覽，數字代表選取順序','Layout preview, numbers show selection order')} viewBox={`${x-8} ${y-8} ${w+16} ${h+16}`}>{items.map((e,i)=><g key={e.id}><rect x={e.x} y={e.y} width={e.width} height={e.height} fill="#eeecff" stroke="#7871c9"/><text x={e.x+e.width/2} y={e.y+e.height/2} textAnchor="middle" dominantBaseline="central" fontSize={Math.min(e.width,e.height)*.4} fill="#302c67">{i+1}</text></g>)}</svg>}
 <p>{label('預覽僅顯示外框，不更動畫布。間距以每欄／列最大物件尺寸計算。','Preview shows bounds without changing the canvas. Gaps separate columns/rows sized to their largest item.')}</p>{(error||previewError)&&<p role="alert">{error||previewError}</p>}<footer><button type="button" onClick={()=>setOpen(false)}>{label('取消','Cancel')}</button><button type="submit" disabled={disabled||!preview}>{label('套用','Apply')}</button></footer></form></dialog>,document.body)}</>
}
