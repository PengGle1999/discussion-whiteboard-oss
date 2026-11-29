import {nearestBox} from './pdfInteractionGeometry'

// Use glyph geometry instead of Chromium's caret fallback for absolute-positioned
// text. That fallback can map a few pixels of line-end whitespace to later lines.
export function attachPdfPointerSelection(layer:HTMLElement){
 let anchor:{node:Text;offset:number}|null=null,pointer:number|null=null
 const caret=(x:number,y:number)=>{
  const spans=Array.from(layer.querySelectorAll<HTMLElement>('span')).filter(e=>e.firstChild?.nodeType===Node.TEXT_NODE&&e.textContent)
  const index=nearestBox(spans.map(e=>e.getBoundingClientRect()),x,y)
  const span=spans[index];if(!span)return null
  const node=span.firstChild as Text,range=document.createRange(),glyphs:{start:number;end:number;box:DOMRect}[]=[]
  let offset=0
  for(const char of node.data){range.setStart(node,offset);range.setEnd(node,offset+char.length);glyphs.push({start:offset,end:offset+char.length,box:range.getBoundingClientRect()});offset+=char.length}
  const glyph=glyphs[nearestBox(glyphs.map(g=>g.box),x,y)];if(!glyph)return null
  const center=(b:DOMRect)=>({x:(b.left+b.right)/2,y:(b.top+b.bottom)/2})
  const first=center(glyphs[0].box),last=center(glyphs[glyphs.length-1].box),mid=center(glyph.box)
  let dx=last.x-first.x,dy=last.y-first.y
  if(!dx&&!dy){
   // A one-character span still inherits page rotation and reflection.
   let m=new DOMMatrix()
   for(let e:HTMLElement|null=span;e;e=e.parentElement){const t=getComputedStyle(e).transform;if(t&&t!=='none')m=new DOMMatrix(t).multiply(m)}
   dx=m.a;dy=m.b
  }
  return {node,offset:(x-mid.x)*dx+(y-mid.y)*dy>=0?glyph.end:glyph.start}
 }
 const move=(e:PointerEvent)=>{if(e.pointerId!==pointer||!anchor)return;const end=caret(e.clientX,e.clientY);if(end){e.preventDefault();window.getSelection()?.setBaseAndExtent(anchor.node,anchor.offset,end.node,end.offset)}}
 const up=(e:PointerEvent)=>{if(e.pointerId!==pointer)return;move(e);anchor=null;pointer=null}
 const down=(e:PointerEvent)=>{
  if(e.button!==0||e.detail>1)return
  anchor=caret(e.clientX,e.clientY);if(!anchor)return
  pointer=e.pointerId;e.preventDefault();e.stopPropagation()
  window.getSelection()?.setBaseAndExtent(anchor.node,anchor.offset,anchor.node,anchor.offset)
 }
 const cancel=()=>{anchor=null;pointer=null}
 layer.addEventListener('pointerdown',down)
 document.addEventListener('pointermove',move);document.addEventListener('pointerup',up);document.addEventListener('pointercancel',cancel)
 return()=>{cancel();layer.removeEventListener('pointerdown',down);document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',up);document.removeEventListener('pointercancel',cancel)}
}
