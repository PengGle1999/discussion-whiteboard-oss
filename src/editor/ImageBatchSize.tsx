import {useEffect,useRef,useState,type RefObject} from 'react'
import {createPortal} from 'react-dom'
import {CaptureUpdateAction,newElementWith} from '@excalidraw/excalidraw'
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types'
import {imageSelectionStamp,planImageSizes,planImageMatch,selectedImages,type SizeMode} from './imageSizePlan'

export function ImageBatchSize({root,api,selectionOrder,disabled,en,showLabels,only}:{root:RefObject<HTMLElement|null>;api:RefObject<ExcalidrawImperativeAPI|null>;selectionOrder:RefObject<string[]>;disabled:boolean;en:boolean;showLabels:boolean;only?:string}){
 const [count,setCount]=useState(0),[open,setOpen]=useState(false),[mode,setMode]=useState<SizeMode>('width'),[width,setWidth]=useState(''),[height,setHeight]=useState(''),[error,setError]=useState('')
 const applied=useRef(false)
 const stamp=useRef(''),dialog=useRef<HTMLDialogElement>(null),trigger=useRef<HTMLButtonElement>(null)
 const label=(zh:string,english:string)=>en?english:zh
 const reportError=(err:unknown)=>setError(err instanceof Error&&err.message==='linked'?label('選取包含鎖定或已連線的圖片，請先解鎖或解除連線。','Unlock or disconnect linked images first.'):label('請選取至少兩張圖片，尺寸及縮放結果須介於 1–10000。','Select at least two images; dimensions and results must be 1–10000.'))
 const commit=(editor:ExcalidrawImperativeAPI,elements:ReturnType<ExcalidrawImperativeAPI['getSceneElementsIncludingDeleted']>,changes:ReturnType<typeof planImageSizes>)=>{
  const byId=new Map(changes.map(c=>[c.id,c]))
  if(changes.length)editor.updateScene({elements:elements.map(e=>{const c=byId.get(e.id);return c?newElementWith(e,{x:c.x,y:c.y,width:c.width,height:c.height}):e}),captureUpdate:CaptureUpdateAction.IMMEDIATELY,historySource:{actor:'human',operationId:crypto.randomUUID()}})
 }
 const match=(kind:SizeMode)=>{
  const editor=api.current;if(!editor||disabled)return
  const state=editor.getAppState();if(state.viewModeEnabled||state.multiElement||state.editingTextElement)return
  setError('')
  try{const elements=editor.getSceneElementsIncludingDeleted();commit(editor,elements,planImageMatch(elements,state.selectedElementIds,selectionOrder.current,kind));root.current?.querySelector<HTMLElement>('.excalidraw')?.focus({preventScroll:true})}catch(err){reportError(err)}
 }
 useEffect(()=>{const editor=api.current;if(!editor)return;const refresh=()=>{const state=editor.getAppState();setCount(state.viewModeEnabled||state.multiElement||state.editingTextElement?0:selectedImages(editor.getSceneElements(),state.selectedElementIds).length)};refresh();return editor.onChange?.(refresh)},[api])
 useEffect(()=>{if(open){dialog.current?.showModal();return()=>{dialog.current?.close();applied.current?root.current?.querySelector<HTMLElement>('.excalidraw')?.focus({preventScroll:true}):trigger.current?.focus()}}},[open])
 const begin=()=>{
  const editor=api.current;if(!editor||disabled)return
  const state=editor.getAppState(),elements=editor.getSceneElements(),images=selectedImages(elements,state.selectedElementIds)
  if(images.length<2||state.viewModeEnabled||state.multiElement||state.editingTextElement)return
  stamp.current=imageSelectionStamp(elements,state.selectedElementIds)
  applied.current=false
  setWidth(String(Math.round(images[0].width*100)/100));setHeight(String(Math.round(images[0].height*100)/100));setMode('width');setError('');setOpen(true)
 }
 const apply=()=>{
  const editor=api.current;if(!editor||disabled)return
  const state=editor.getAppState(),elements=editor.getSceneElementsIncludingDeleted()
  if(state.viewModeEnabled||state.multiElement||state.editingTextElement||stamp.current!==imageSelectionStamp(elements,state.selectedElementIds)){setError(label('選取或圖片已變更，請關閉後重新開啟。','Selection or images changed. Close and reopen.'));return}
  try{
   commit(editor,elements,planImageSizes(elements,state.selectedElementIds,mode,Number(width),Number(height)))
   applied.current=true;setOpen(false)
  }catch(err){reportError(err)}
 }
 return <>{([
  ['width','依寬度統一','Match width','M3 4v16M21 4v16M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4'],
  ['height','依高度統一','Match height','M4 3h16M4 21h16M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4'],
  ['both','依寬高變形','Match width and height','M4 4h16v16H4ZM8 16l8-8M8 8h8v8'],
 ] as const).filter(([kind])=>!only||only===kind).map(([kind,zh,english,path])=><button key={kind} title={label(zh+'：以第一張選取圖片為基準'+(kind==='both'?'，允許變形':'，保留比例'),english+' using the first selected image')} aria-label={label(zh,english)} disabled={disabled||count<2} onClick={()=>match(kind)}><svg aria-hidden="true" viewBox="0 0 24 24"><path d={path}/></svg>{showLabels&&<span>{label(zh,english)}</span>}</button>)}{!open&&error&&createPortal(<div className="image-size-message" role="alert">{error}<button onClick={()=>setError('')}>{label('關閉','Close')}</button></div>,document.body)}{(!only||only==='custom')&&<button ref={trigger} title={label('指定圖片尺寸','Set image dimensions')} aria-label={label('指定圖片尺寸','Set image dimensions')} disabled={disabled||count<2} onClick={begin}><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 7h7v10H3ZM14 7h7v10h-7ZM3 3h18M3 21h18M6 10l2 2-2 2M18 10l-2 2 2 2"/></svg>{showLabels&&<span>{label('指定圖片尺寸','Set image dimensions')}</span>}</button>}
 {open&&createPortal(<dialog ref={dialog} className="image-size-dialog" aria-labelledby="image-size-title" onCancel={()=>setOpen(false)} onKeyDown={e=>e.stopPropagation()}><form onSubmit={e=>{e.preventDefault();apply()}}><h2 id="image-size-title">{label('指定圖片尺寸','Set image dimensions')}</h2><p>{label('只調整選取圖片的顯示尺寸，保持中心位置；不更動原圖。','Resize selected images around their centers. Original files stay unchanged.')}</p><label>{label('方式','Mode')}<select value={mode} onChange={e=>setMode(e.target.value as SizeMode)}><option value="width">{label('統一寬度・保留比例','Same width · keep ratio')}</option><option value="height">{label('統一高度・保留比例','Same height · keep ratio')}</option><option value="both">{label('指定寬高・允許變形','Exact size · may stretch')}</option></select></label>{mode!=='height'&&<label>{label('寬度（畫布單位）','Width (canvas units)')}<input autoFocus type="number" min="1" max="10000" step="any" required value={width} onChange={e=>setWidth(e.target.value)}/></label>}{mode!=='width'&&<label>{label('高度（畫布單位）','Height (canvas units)')}<input type="number" min="1" max="10000" step="any" required value={height} onChange={e=>setHeight(e.target.value)}/></label>}<p>{label('初始數值取自選取圖片中最底層的一張，可自行修改。','Initial values use the backmost selected image; edit as needed.')}</p>{error&&<p role="alert">{error}</p>}<footer><button type="button" onClick={()=>setOpen(false)}>{label('取消','Cancel')}</button><button type="submit" disabled={disabled}>{label('套用','Apply')}</button></footer></form></dialog>,document.body)}</>
}
