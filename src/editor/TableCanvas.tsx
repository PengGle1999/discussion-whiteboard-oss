import {tableGeometry,formatCells,type TableFormatRequest} from './tableOperations'
import {useEffect,useRef,useState,type RefObject} from 'react'
import {createPortal} from 'react-dom'
import {CaptureUpdateAction,sceneCoordsToViewportCoords,viewportCoordsToSceneCoords} from '@excalidraw/excalidraw'
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types'
import {buildTable,readTable,tableValues,tableDocument,type TablePlan} from './tablePlan'
import {rasterTable} from './tableRaster'
import type {TableDocument} from '../board/tableData'
import {TableGridEditor} from './TableGridEditor'
import {HistoryControls} from './HistoryControls'
type Props={root:RefObject<HTMLElement|null>;api:RefObject<ExcalidrawImperativeAPI|null>;disabled:boolean;en:boolean}
type Session={table:TablePlan;version:number;nonce:number;document:TableDocument;row:number;column:number}

export function TableCanvas({root,api,disabled,en}:Props){
 const [session,setSession]=useState<Session|null>(null),[view,setView]=useState({left:0,top:0,width:0,height:0,zoom:1,stale:false}),[error,setError]=useState('')
 const current=useRef(session);current.current=session
 useEffect(()=>{root.current?.dispatchEvent(new CustomEvent('whiteboard-table-draft'))},[session,root])
 const overlay=useRef<HTMLDivElement>(null),finishRef=useRef<(save:boolean)=>void>(()=>{})
 const l=(zh:string,english:string)=>en?english:zh
 const [commandsTarget,setCommandsTarget]=useState<HTMLElement|null>(null)
 const publishRef=useRef<(document:TableDocument)=>boolean>(()=>false)
 const historyRequested=useRef(false),historyRef=useRef<(back:boolean)=>void>(()=>{})
 const publish=(document:TableDocument)=>{
  const active=current.current,editor=api.current;if(!active||!editor)return false
  const elements=editor.getSceneElementsIncludingDeleted(),old=elements.find(e=>e.id===active.table.single!.id&&!e.isDeleted)
  if(disabled||editor.getAppState().viewModeEnabled||!old||old.locked||old.version!==active.version||old.versionNonce!==active.nonce){setError(l('表格已被更動，請關閉後重新編輯。','Table changed. Close and reopen.'));return false}
  if(JSON.stringify(document)===JSON.stringify(active.table.document))return true
  try{
   const file=rasterTable(document,old),result=buildTable(elements,active.table.values,active.table,active.table,file.id,document)
   const table=readTable(result.elements,result.ids)!
   const next={...active,table,version:table.single!.version,nonce:table.single!.versionNonce,document}
   editor.addFiles([file]);current.current=next;setSession(next)
   editor.updateScene({elements:result.elements,captureUpdate:CaptureUpdateAction.IMMEDIATELY,historySource:{actor:'human',operationId:crypto.randomUUID()}})
   setError('');return true
  }catch{const pending={...active,document};current.current=pending;setSession(pending);setError(l('表格未能保存，編輯內容仍保留。','Could not save. Your draft is retained.'));return false}
 }
 publishRef.current=publish
 const finish=(save:boolean)=>{
  const active=current.current;if(!active)return
  if(save&&!publish(active.document))return
  current.current=null;setSession(null);setError('');root.current?.querySelector<HTMLElement>('.excalidraw')?.focus({preventScroll:true})
 }
 const history=(back:boolean)=>{
  const active=current.current;if(!active||disabled)return
  // A pending cell edit is its own operation; undo it before older operations.
  if(JSON.stringify(active.document)!==JSON.stringify(active.table.document)){
   if(!publish(active.document))return
   requestAnimationFrame(()=>history(back));return
  }
  const names=back?['Undo','復原']:['Redo','重做']
  const button=root.current?.querySelector<HTMLButtonElement>(names.map(n=>`.excalidraw button[aria-label="${n}"]`).join(','))
  if(!button||button.disabled)return
  historyRequested.current=true;button.click()
  requestAnimationFrame(()=>{historyRequested.current=false})
 }
 historyRef.current=history
 finishRef.current=finish
 useEffect(()=>{
  const node=root.current;if(!node)return
   const dirtyRequest=(event:Event)=>{const active=current.current;(event as CustomEvent<{dirty:boolean}>).detail.dirty=!!active&&JSON.stringify(active.document)!==JSON.stringify(active.table.document)}
   node.addEventListener('whiteboard-table-dirty',dirtyRequest)
  const open=(id:string,row=0,column=0)=>{
   const editor=api.current;if(!editor||disabled||editor.getAppState().viewModeEnabled||current.current)return
   const table=readTable(editor.getSceneElements(),{[id]:true});if(!table?.single)return
   setError('');const next={table,version:table.single.version,nonce:table.single.versionNonce,document:structuredClone(table.document!),row,column};current.current=next;setSession(next);node.dispatchEvent(new CustomEvent('whiteboard-table-editing',{detail:true}))
  }
  const finishRequest=(event:Event)=>{finishRef.current(true);if(current.current)event.preventDefault()}
  node.addEventListener('whiteboard-table-finish',finishRequest)
  const flushRequest=(event:Event)=>{const active=current.current;if(active&&!publishRef.current(active.document))event.preventDefault()}
  const formatRequest=(event:Event)=>{
   const detail=(event as CustomEvent<TableFormatRequest>).detail,active=current.current
   if(!active||active.table.single?.id!==detail.id)return
   detail.handled=true
   if(tableGeometry(active.document)!==detail.geometry)return
   // Preserve pending text as its own history step before applying formatting.
   if(!publishRef.current(active.document))return
   try{detail.ok=publishRef.current(formatCells(current.current!.document,detail.range,detail.patch))}catch{setError(l('格式未能套用，請重新選取。','Could not apply format. Select the cells again.'))}
  }
  node.addEventListener('whiteboard-table-flush',flushRequest)
  node.addEventListener('whiteboard-table-format',formatRequest)
  const historyRequest=(event:Event)=>historyRef.current(!!(event as CustomEvent).detail)
  node.addEventListener('whiteboard-table-history',historyRequest)
  const request=(event:Event)=>open((event as CustomEvent<string>).detail)
  const doubleClick=(event:MouseEvent)=>{
   const editor=api.current;if(!editor||!(event.target instanceof Element)||!event.target.closest('canvas')||editor.getAppState().activeTool.type!=='selection')return
   const point=viewportCoordsToSceneCoords({clientX:event.clientX,clientY:event.clientY},editor.getAppState())
   // Topmost bounding hit only: never edit a table hidden underneath another object.
   const hit=[...editor.getSceneElements()].reverse().find(e=>!e.isDeleted&&point.x>=e.x&&point.x<=e.x+e.width&&point.y>=e.y&&point.y<=e.y+e.height)
   if(!hit||!tableValues(hit))return
   event.preventDefault();event.stopImmediatePropagation()
   const doc=tableDocument(hit)!
   const track=(weights:number[],fraction:number)=>{let total=0;const index=weights.findIndex(w=>{total+=w;return fraction<total});return index<0?weights.length-1:index}
   open(hit.id,track(doc.rows,(point.y-hit.y)/hit.height),track(doc.columns,(point.x-hit.x)/hit.width))
  }
  const key=(event:KeyboardEvent)=>{
   const editor=api.current;if(event.key!=='Enter'||current.current||!editor||!(event.target instanceof Element)||event.target.closest('input,textarea,[contenteditable="true"]'))return
   const table=readTable(editor.getSceneElements(),editor.getAppState().selectedElementIds)
   if(table?.single){event.preventDefault();event.stopImmediatePropagation();open(table.single.id)}
  }
  node.addEventListener('whiteboard-table-edit',request);node.addEventListener('dblclick',doubleClick,true);node.addEventListener('keydown',key,true)
   return()=>{node.removeEventListener('whiteboard-table-dirty',dirtyRequest);node.removeEventListener('whiteboard-table-flush',flushRequest);node.removeEventListener('whiteboard-table-format',formatRequest);node.removeEventListener('whiteboard-table-finish',finishRequest);node.removeEventListener('whiteboard-table-history',historyRequest);node.removeEventListener('whiteboard-table-edit',request);node.removeEventListener('dblclick',doubleClick,true);node.removeEventListener('keydown',key,true)}
 },[root,api,disabled])
 useEffect(()=>{
  if(!session)return
  const editor=api.current;if(!editor)return
  const refresh=()=>{
   const active=current.current;if(!active)return
   const state=editor.getAppState(),e=editor.getSceneElements().find(e=>e.id===active.table.single!.id&&!e.isDeleted)
   if(historyRequested.current){
    const table=e&&readTable(editor.getSceneElements(),{[e.id]:true})
    if(!table?.single){current.current=null;setSession(null);return}
    const next={...active,table,document:structuredClone(table.document!),version:table.single.version,nonce:table.single.versionNonce};current.current=next;setSession(next)
   }
   // Native whole-object properties may change while cells remain open. Rebase
   // only when editable content is identical; external content edits stay stale.
   if(e&&!historyRequested.current&&(e.version!==active.version||e.versionNonce!==active.nonce)){
    const table=readTable(editor.getSceneElements(),{[e.id]:true})
    if(table?.single&&JSON.stringify(table.document)===JSON.stringify(active.table.document)){
     const next={...active,table,version:e.version,nonce:e.versionNonce};current.current=next;setSession(next)
    }
   }
   const baseline=current.current!
   const anchor=e??active.table.single!,point=sceneCoordsToViewportCoords({sceneX:anchor.x,sceneY:anchor.y},state)
   setView({left:point.x,top:point.y,width:anchor.width*state.zoom.value,height:anchor.height*state.zoom.value,zoom:state.zoom.value,stale:!e||e.version!==baseline.version||e.versionNonce!==baseline.nonce})
  }
  const locate=()=>setCommandsTarget(root.current?.querySelector<HTMLElement>('[data-table-context-slot]')??null);locate();const observer=new MutationObserver(locate);if(root.current)observer.observe(root.current,{childList:true,subtree:true})
  refresh();const unsub=editor.onChange(refresh);window.addEventListener('resize',refresh);window.addEventListener('scroll',refresh,true)
  const outside=(e:PointerEvent)=>{if(overlay.current?.contains(e.target as Node)||(e.target instanceof Element&&root.current?.contains(e.target)&&e.target.closest('.ribbon-toolbar,.ribbon-properties,.history-list')))return;e.preventDefault();e.stopImmediatePropagation();finishRef.current(true)}
  document.addEventListener('pointerdown',outside,true)
  overlay.current?.querySelector<HTMLTextAreaElement>(`textarea[data-cell="${session.row}:${session.column}"]`)?.focus({preventScroll:true})
  return()=>{observer.disconnect();root.current?.dispatchEvent(new CustomEvent('whiteboard-table-editing',{detail:false}));unsub();window.removeEventListener('resize',refresh);window.removeEventListener('scroll',refresh,true);document.removeEventListener('pointerdown',outside,true)}
 },[!!session,api])
 if(!session)return null

 return createPortal(<div ref={overlay} className="table-inline-editor" style={{left:view.left,top:view.top,width:view.width}} onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape'){e.preventDefault();finish(true)}else if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();finish(true)}}}>
  <TableGridEditor historyControls={<HistoryControls root={root} api={api} en={en} disabled={disabled||view.stale} showLabels run={history}/>} onSelection={range=>root.current?.dispatchEvent(new CustomEvent('whiteboard-table-range',{detail:{id:session.table.single!.id,range,geometry:tableGeometry(session.document)}}))} value={session.document} onChange={document=>{const active=current.current;if(active){const next={...active,document};current.current=next;setSession(next)}}} onCommit={publish} onHistory={history} commandsTarget={commandsTarget} row={session.row} column={session.column} height={view.height} zoom={view.zoom} en={en} disabled={disabled||view.stale} onDone={()=>finish(true)} />
  {(error||view.stale)&&<div role="alert"><p>{error||l('表格已被更動，請關閉後重新編輯。','Table changed. Close and reopen.')}</p><button onClick={()=>finish(false)}>{l('關閉編輯（捨棄未儲存內容）','Close editor (discard unsaved changes)')}</button></div>}
 </div>,document.body)
}
