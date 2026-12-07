import { useUiLanguage } from '../i18n/language'
import {memo,useEffect,useLayoutEffect,useMemo,useRef,useState,type RefObject} from 'react'
import {createPortal} from 'react-dom'
import {sceneCoordsToViewportCoords} from '@excalidraw/excalidraw'
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types'
import type {WorkbookView,SheetView} from '../preview/spreadsheet'
import {spreadsheetSource,selectSpreadsheetSheet,type SpreadsheetSource} from './spreadsheetElement'
import './SpreadsheetCanvas.css'
import {placeDocumentControls} from './pdfInteractionGeometry'
import {spreadsheetContentSize,spreadsheetPreviewLayout} from './spreadsheetLayout'
type Target={id:string;source:SpreadsheetSource;left:number;top:number;width:number;height:number;angle:number;zoom:number;interactive:boolean}
const offsets=(sizes:number[])=>{let sum=0;return sizes.map(size=>{const at=sum;sum+=size;return at})}
export const SpreadsheetGrid=memo(function SpreadsheetGrid({sheet,height,width=700}:{sheet:SheetView;height:number;width?:number}){
 const [scroll,setScroll]=useState({x:0,y:0,width})
 const ys=useMemo(()=>offsets(sheet.rows),[sheet]),xs=useMemo(()=>offsets(sheet.columns),[sheet]),{height:totalHeight,width:totalWidth}=spreadsheetContentSize(sheet)
 return <div className="spreadsheet-scroll" role="region" aria-label="唯讀工作表" tabIndex={0} style={{height}} onScroll={e=>{const n=e.currentTarget;setScroll({x:n.scrollLeft,y:n.scrollTop,width:n.clientWidth})}}>
  <div role="table" aria-label={sheet.name} style={{position:'relative',height:totalHeight,width:totalWidth,minWidth:'100%',minHeight:'100%'}}>
   {sheet.cells.filter(c=>{
    const bottom=ys[c.row]+sheet.rows.slice(c.row,c.row+c.rowSpan).reduce((a,b)=>a+b,0),right=xs[c.col]+sheet.columns.slice(c.col,c.col+c.colSpan).reduce((a,b)=>a+b,0)
    return bottom>scroll.y&&ys[c.row]<scroll.y+height+100&&right>scroll.x&&xs[c.col]<scroll.x+scroll.width+100
   }).map(c=><div key={`${c.row}:${c.col}`} role="cell" title={c.text} style={{position:'absolute',left:xs[c.col],top:ys[c.row],width:sheet.columns.slice(c.col,c.col+c.colSpan).reduce((a,b)=>a+b,0),height:sheet.rows.slice(c.row,c.row+c.rowSpan).reduce((a,b)=>a+b,0),fontWeight:c.bold?'bold':undefined,fontStyle:c.italic?'italic':undefined,color:c.color,background:c.background??'white',fontSize:c.size,textAlign:c.align,whiteSpace:c.wrap?'pre-wrap':'pre'}}>{c.text}</div>)}
   {(sheet.media??[]).map((media,index)=><img key={`media-${index}`} src={media.dataUrl} alt={media.title??(media.kind==='chart'?'Excel chart':'Excel image')} draggable={false} style={{position:'absolute',left:media.x,top:media.y,width:media.width,height:media.height,objectFit:'contain',pointerEvents:'none'}}/>)}
  </div>
 </div>
})
export function Workbook({target,load,change,refresh,bounds}:{bounds?:{width:number;height:number;left?:number;top?:number};target:Target;load:(id:string)=>Promise<Blob>;change:(id:string,sheet:number,view:SheetView)=>void;refresh?:(id:string,source:SpreadsheetSource)=>Promise<unknown>}){
 const { t } = useUiLanguage()
 const [refreshing,setRefreshing]=useState(false)
 const [book,setBook]=useState<WorkbookView|null>(null),[error,setError]=useState(''),[browsing,setBrowsing]=useState(false)
 useEffect(()=>{if(!browsing)return;const controller=new AbortController();setBook(null);setError('');void load(target.source.attachmentId).then(async blob=>(await import('../preview/spreadsheetRuntime')).openSpreadsheet(blob,controller.signal)).then(value=>{if(!controller.signal.aborted)setBook(value)}).catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error&&/limit|size/.test(e.message)?'工作簿超出預覽限制；原檔保留。':'工作簿無法預覽；可能含不支援的內容或已損壞，原檔保留。')});return()=>controller.abort()},[target.source.attachmentId,load,browsing])
 useEffect(()=>{if(!target.interactive)setBrowsing(false)},[target.interactive])
 useEffect(()=>{if(!browsing)return;const escape=(event:KeyboardEvent)=>{if(event.key==='Escape')setBrowsing(false)};window.addEventListener('keydown',escape);return()=>window.removeEventListener('keydown',escape)},[browsing])
 const controlsRef=useRef<HTMLDivElement>(null)
 const availableWidth=bounds?.width??window.innerWidth,availableHeight=bounds?.height??window.innerHeight
 useLayoutEffect(()=>{
  const node=controlsRef.current;if(!node)return
  const place=()=>{
   const size=node.getBoundingClientRect()
   const x=bounds?.left??0,y=bounds?.top??0
   const dx=Math.max(0,-x),dy=Math.max(0,-y)
   const position=placeDocumentControls(target.left+target.width/2-target.width*target.zoom/2-dx,target.top+target.height/2+target.height*target.zoom/2+8-dy,size.width,size.height,Math.min(availableWidth,window.innerWidth-x)-dx,Math.min(availableHeight,window.innerHeight-y)-dy,null)
   node.style.left=`${position.left+dx}px`;node.style.top=`${position.top+dy}px`
  }
  place();const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(place)
  observer?.observe(node)
  window.addEventListener('resize',place)
  return()=>{observer?.disconnect();window.removeEventListener('resize',place)}
 },[target.left,target.top,target.width,target.height,target.zoom,availableWidth,availableHeight,browsing,bounds?.left,bounds?.top])
 const toggleBrowse=()=>{
  if(!browsing){
   const center=(bounds?.top??0)+target.top+target.height/2
   const half=target.height*target.zoom/2
   const bottom=window.innerHeight-64
   if(center+half>bottom||center-half<0){
    const offset=Math.min(center+half-bottom,center-half-12)
    window.scrollBy(0,Math.round(center-half<0?center-half-12:offset))
   }
  }
  setBrowsing(!browsing)
 }
 const controls=<div ref={controlsRef} style={{position:'absolute',display:'flex',alignItems:'flex-start',gap:4,flexWrap:'wrap',maxWidth:Math.max(1,availableWidth-16),maxHeight:Math.max(1,availableHeight-16),overflow:'auto',pointerEvents:'auto'}} onPointerDown={e=>{e.preventDefault();e.stopPropagation()}}><button disabled={!target.interactive} onClick={toggleBrowse}>{browsing?'結束瀏覽':'瀏覽工作表'}</button>{refresh&&<button disabled={!target.interactive||refreshing} onClick={()=>{setRefreshing(true);setError('');void refresh(target.id,target.source).catch(()=>setError('無法更新預覽，請重新選取工作簿後再試。')).finally(()=>setRefreshing(false))}}>{refreshing?'更新中…':'更新完整預覽'}</button>}{!browsing&&error&&<span role="alert">{t(error)}</span>}{book?.sheets[target.source.sheet]?.warnings?.length ? <details style={{maxWidth:420,background:'white',padding:4}}><summary>{t('部分內容未呈現')}</summary><ul>{book.sheets[target.source.sheet].warnings!.map((warning,index)=><li key={index}>{t(warning)}</li>)}</ul></details>:null}</div>
 if(!browsing)return controls
 const sheet=book?.sheets[target.source.sheet]
 const layout=sheet?spreadsheetPreviewLayout(sheet):{width:700,height:target.height*700/target.width,bodyHeight:Math.max(1,target.height*700/target.width-38),scale:1}
 const {scale}=layout
 return <><div className="spreadsheet-view" style={{position:'absolute',left:target.left+target.width/2-350,top:target.top+target.height/2-layout.height/2,width:700,height:layout.height,transform:`rotate(${target.angle}rad) scale(${target.zoom*target.width/700},${target.zoom*target.height/layout.height})`,transformOrigin:'center center',pointerEvents:'none'}}>
  <header><span title="拖曳此處移動整個工作簿；取消選取顯示完整工作表預覽">Excel · 唯讀</span><select aria-label="工作表" style={{pointerEvents:target.interactive?'auto':'none'}} disabled={!book||!target.interactive} value={target.source.sheet} onPointerDown={e=>e.stopPropagation()} onChange={e=>{const index=Number(e.target.value);if(book?.sheets[index])change(target.id,index,book.sheets[index])}}>{book?.sheets.map((s,i)=><option key={i} value={i}>{s.name}</option>)}</select></header>
  <div style={{pointerEvents:target.interactive?'auto':'none'}} onKeyDown={e=>{if(!(e.ctrlKey||e.metaKey))e.stopPropagation()}} onPointerDown={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()} onWheel={e=>e.stopPropagation()}>
   {sheet?<div style={{width:700/scale,height:layout.bodyHeight/scale,transform:`scale(${scale})`,transformOrigin:'0 0'}}><SpreadsheetGrid key={target.source.sheet} sheet={sheet} height={layout.bodyHeight/scale} width={700/scale}/></div>:<p role="status">{t(error||(!book?'正在讀取工作簿…':'找不到這個工作表。'))}</p>}
  </div>
 </div>{controls}</>
}
export function SpreadsheetCanvas({root,api,load,mutate,disabled}:{root:RefObject<HTMLElement|null>;api:RefObject<ExcalidrawImperativeAPI|null>;load:(id:string)=>Promise<Blob>;mutate:(op:()=>Promise<void>)=>Promise<unknown>;disabled:boolean}){
 const { t } = useUiLanguage()
 const [targets,setTargets]=useState<Target[]>([]),[clip,setClip]=useState({left:0,top:0,width:0,height:0}),[error,setError]=useState('')
 useEffect(()=>{const node=root.current;const refresh=()=>{
  const editor=api.current;if(!editor?.getAppState||!editor.getSceneElements)return
  const bounds=node?.querySelector('.canvas-wrap')?.getBoundingClientRect();if(!bounds)return
  const state=editor.getAppState();setClip({left:bounds.left,top:bounds.top,width:bounds.width,height:bounds.height})
  const next=editor.getSceneElements().flatMap(e=>{const source=spreadsheetSource(e);if(!source||e.isDeleted||!state.selectedElementIds[e.id]||e.type!=='image'||e.crop)return []
   const p=sceneCoordsToViewportCoords({sceneX:e.x+e.width/2,sceneY:e.y+e.height/2},state)
   if(p.x+e.width*state.zoom.value/2<bounds.left||p.y+e.height*state.zoom.value/2<bounds.top||p.x-e.width*state.zoom.value/2>bounds.right||p.y-e.height*state.zoom.value/2>bounds.bottom)return []
   return [{id:e.id,source,left:p.x-bounds.left-e.width/2,top:p.y-bounds.top-e.height/2,width:e.width,height:e.height,angle:e.angle,zoom:state.zoom.value,interactive:!!state.selectedElementIds[e.id]&&!disabled&&!e.locked&&!state.viewModeEnabled&&state.activeTool.type==='selection'}]
  });setTargets(old=>JSON.stringify(old)===JSON.stringify(next)?old:next)
 };refresh();node?.addEventListener('whiteboard-pdf-scene',refresh);window.addEventListener('resize',refresh);window.addEventListener('scroll',refresh,true);return()=>{window.removeEventListener('scroll',refresh,true);node?.removeEventListener('whiteboard-pdf-scene',refresh);window.removeEventListener('resize',refresh)}},[root,api,disabled])
 const change=(id:string,sheet:number,view:SheetView)=>{void mutate(async()=>{if(!api.current||disabled)return;selectSpreadsheetSheet(api.current,id,sheet,view)}).catch(()=>setError('工作簿已變更，請重新選取。'))}
 const refresh=async(id:string,source:SpreadsheetSource)=>{
  const {openSpreadsheet}=await import('../preview/spreadsheetRuntime'),book=await openSpreadsheet(await load(source.attachmentId),new AbortController().signal)
  if(!book.sheets[source.sheet])throw new Error('spreadsheet-object-changed')
  return mutate(async()=>{if(!api.current||disabled)throw new Error('editor-busy');selectSpreadsheetSheet(api.current,id,source.sheet,book.sheets[source.sheet],source)})
 }
 return createPortal(<div className="spreadsheet-clip" style={{position:'fixed',...clip,pointerEvents:'none',overflow:'hidden',zIndex:17}}>{targets.map(target=><Workbook key={target.id} target={target} bounds={clip} load={load} change={change} refresh={refresh}/>)}{error&&<span role="alert">{t(error)}</span>}</div>,document.body)
}
