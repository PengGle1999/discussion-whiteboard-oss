import {useEffect,useRef,useState,type RefObject} from 'react'
import {createPortal} from 'react-dom'
import {CaptureUpdateAction} from '@excalidraw/excalidraw'
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types'
import {arrayStamp} from './arrayPlan'
import {buildFlow,flowTargets,flowPairs,type FlowDirection} from './flowPlan'
type Props={root:RefObject<HTMLElement|null>;api:RefObject<ExcalidrawImperativeAPI|null>;disabled:boolean;en:boolean;showLabels:boolean;only?:FlowDirection}
export function FlowConnect({root,api,disabled,en,showLabels,only}:Props){
 const [count,setCount]=useState(0),[direction,setDirection]=useState<FlowDirection|null>(null),[error,setError]=useState('')
 const snapshot=useRef<{elements:ReturnType<ExcalidrawImperativeAPI['getSceneElements']>;ids:Record<string,boolean>;stamp:string}|null>(null)
 const dialog=useRef<HTMLDialogElement>(null),opener=useRef<HTMLButtonElement|null>(null),applied=useRef(false)
 const label=(zh:string,enText:string)=>en?enText:zh
 const busy=(s:ReturnType<ExcalidrawImperativeAPI['getAppState']>)=>s.viewModeEnabled||s.multiElement||s.editingTextElement
 useEffect(()=>{const editor=api.current;if(!editor)return;const refresh=()=>{const state=editor.getAppState();setCount(busy(state)?0:editor.getSceneElements().filter(e=>!e.isDeleted&&state.selectedElementIds[e.id]).length)};refresh();return editor.onChange?.(refresh)},[api])
 useEffect(()=>{if(!direction)return;dialog.current?.showModal();return()=>{dialog.current?.close();(applied.current?root.current?.querySelector<HTMLElement>('.excalidraw'):opener.current)?.focus({preventScroll:true})}},[direction,root])
 const begin=(kind:FlowDirection,button:HTMLButtonElement)=>{
  const editor=api.current;if(!editor||disabled||busy(editor.getAppState()))return
  const elements=editor.getSceneElementsIncludingDeleted(),ids={...editor.getAppState().selectedElementIds}
  snapshot.current={elements,ids,stamp:arrayStamp(elements,ids)};opener.current=button;applied.current=false;setError('');setDirection(kind)
 }
 let targets:ReturnType<typeof flowTargets>=[],pairs:ReturnType<typeof flowPairs>=[],problem=''
 const explain=(e:unknown)=>e instanceof Error&&e.message==='overlap'?label('相鄰物件重疊或貼合，請先拉開再串接。','Separate overlapping or touching nodes before connecting.'):label('請選取至少兩個未旋轉、未鎖定且不在群組或框架內的圖片、文字、矩形、橢圓或菱形。','Select at least two unrotated, unlocked image, text, rectangle, ellipse or diamond nodes outside groups and frames.')
 if(direction&&snapshot.current){try{targets=flowTargets(snapshot.current.elements,snapshot.current.ids,direction);pairs=flowPairs(snapshot.current.elements,targets)}catch(e){problem=explain(e)}}
 const apply=()=>{
  const editor=api.current,saved=snapshot.current;if(!editor||!saved||!direction||disabled)return
  const elements=editor.getSceneElementsIncludingDeleted(),state=editor.getAppState()
  if(busy(state)||arrayStamp(elements,state.selectedElementIds)!==saved.stamp){setError(label('畫布或選取已變更，請關閉後重新開啟。','Canvas or selection changed. Close and reopen.'));return}
  try{const result=buildFlow(elements,state.selectedElementIds,direction);if(result.added)editor.updateScene({elements:result.elements,captureUpdate:CaptureUpdateAction.IMMEDIATELY,historySource:{actor:'human',operationId:crypto.randomUUID()}});applied.current=true;setDirection(null)}catch(e){setError(explain(e))}
 }
 return <>{(['horizontal','vertical'] as const).filter(kind=>!only||kind===only).map(kind=><button key={kind} aria-label={label(kind==='horizontal'?'橫向串接':'直向串接',kind==='horizontal'?'Connect horizontally':'Connect vertically')} title={label(kind==='horizontal'?'依左到右串接選取物件':'依上到下串接選取物件',kind==='horizontal'?'Connect selected nodes left to right':'Connect selected nodes top to bottom')} disabled={disabled||count<2} onClick={e=>begin(kind,e.currentTarget)}><svg aria-hidden="true" viewBox="0 0 24 24"><path d={kind==='horizontal'?'M1 8h6v8H1ZM17 8h6v8h-6ZM7 12h9M12 9l3 3-3 3':'M8 1h8v6H8ZM8 17h8v6H8ZM12 7v9M9 12l3 3 3-3'}/></svg>{showLabels&&<span>{label(kind==='horizontal'?'橫向串接':'直向串接',kind==='horizontal'?'Connect horizontally':'Connect vertically')}</span>}</button>)}
 {direction&&createPortal(<dialog ref={dialog} className="image-size-dialog" aria-labelledby="flow-title" onCancel={()=>setDirection(null)} onKeyDown={e=>e.stopPropagation()}><h2 id="flow-title">{label(direction==='horizontal'?'橫向串接':'直向串接',direction==='horizontal'?'Connect horizontally':'Connect vertically')}</h2><p>{label('只新增箭頭，不移動物件。箭頭綁定物件邊緣，移動物件時會跟隨。','Add bound arrows without moving nodes. Arrows follow node movement.')}</p><ol aria-label={label('串接順序','Connection order')}>{targets.map((e,i)=>{const text=e.type==='text'?e.text:snapshot.current?.elements.find(t=>t.type==='text'&&t.containerId===e.id);return <li key={e.id}>{typeof text==='string'?text:text?.type==='text'?text.text:label(`物件 ${i+1}（${Math.round(e.x)}, ${Math.round(e.y)}）`,`Node ${i+1} (${Math.round(e.x)}, ${Math.round(e.y)})`)}</li>})}</ol><p>{label(`將新增 ${pairs.length} 條箭頭；已存在的同方向連線不重複新增。`,`${pairs.length} new arrows. Existing connections in the same direction are skipped.`)}</p>{(error||problem)&&<p role="alert">{error||problem}</p>}<footer><button autoFocus onClick={()=>setDirection(null)}>{label('取消','Cancel')}</button><button disabled={disabled||!!problem||!pairs.length} onClick={apply}>{label('套用','Apply')}</button></footer></dialog>,document.body)}</>
}
