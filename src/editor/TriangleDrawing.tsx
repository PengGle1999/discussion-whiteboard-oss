import {useEffect,useRef,useState,type RefObject} from 'react'
import {createPortal} from 'react-dom'
import {CaptureUpdateAction,convertToExcalidrawElements} from '@excalidraw/excalidraw'
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types'

type Point={x:number;y:number}
export function triangleBounds(a:Point,b:Point,square=false){
  let dx=b.x-a.x,dy=b.y-a.y
  if(square){const size=Math.max(Math.abs(dx),Math.abs(dy));dx=Math.sign(dx||1)*size;dy=Math.sign(dy||1)*size}
  return {x:Math.min(a.x,a.x+dx),y:Math.min(a.y,a.y+dy),width:Math.abs(dx),height:Math.abs(dy)}
}
export function TriangleDrawing({root,api,onDone}:{root:RefObject<HTMLElement|null>;api:RefObject<ExcalidrawImperativeAPI|null>;onDone:()=>void}){
  const start=useRef<Point|null>(null)
  const [preview,setPreview]=useState<ReturnType<typeof triangleBounds>|null>(null)
  useEffect(()=>{const cancel=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();onDone()}};window.addEventListener('keydown',cancel,true);return()=>window.removeEventListener('keydown',cancel,true)},[onDone])
  const target=root.current?.querySelector('.canvas-wrap')
  if(!target)return null
  return createPortal(<div className="triangle-drawing" aria-label="拖曳繪製三角形；Esc 取消" onContextMenu={e=>{e.preventDefault();onDone()}}
    onPointerDown={e=>{if(e.button!==0)return;e.preventDefault();e.stopPropagation();start.current={x:e.clientX,y:e.clientY};e.currentTarget.setPointerCapture(e.pointerId)}}
    onPointerMove={e=>{if(start.current)setPreview(triangleBounds(start.current,{x:e.clientX,y:e.clientY},e.shiftKey))}}
    onPointerCancel={()=>onDone()} onPointerUp={e=>{
      const origin=start.current;start.current=null;if(!origin)return
      const bounds=triangleBounds(origin,{x:e.clientX,y:e.clientY},e.shiftKey),editor=api.current
      if(editor&&bounds.width>=4&&bounds.height>=4){
        const state=editor.getAppState()
        if(!state.viewModeEnabled&&!state.multiElement){
          const width=bounds.width/state.zoom.value,height=bounds.height/state.zoom.value
          const triangle=convertToExcalidrawElements([{type:'line',width,height,x:(bounds.x-state.offsetLeft)/state.zoom.value-state.scrollX,y:(bounds.y-state.offsetTop)/state.zoom.value-state.scrollY,
            points:[[0,height],[width/2,0],[width,height],[0,height]],strokeColor:state.currentItemStrokeColor,backgroundColor:state.currentItemBackgroundColor,fillStyle:state.currentItemFillStyle,strokeWidth:state.currentItemStrokeWidth,roughness:state.currentItemRoughness}])[0]
          editor.updateScene({elements:[...editor.getSceneElementsIncludingDeleted(),triangle],appState:{selectedElementIds:{[triangle.id]:true}},captureUpdate:CaptureUpdateAction.IMMEDIATELY,historySource:{actor:'human',operationId:crypto.randomUUID()}})
        }
      }
      onDone()
    }}>
      <span className="triangle-hint">拖曳繪製三角形 · Shift 等比例 · Esc 取消</span>
      {preview&&<svg className="triangle-preview" style={{left:preview.x,top:preview.y,width:preview.width,height:preview.height}} viewBox={`0 0 ${preview.width||1} ${preview.height||1}`}><path d={`M0 ${preview.height}L${preview.width/2} 0L${preview.width} ${preview.height}Z`}/></svg>}
    </div>,target)
}
