import type {ExcalidrawElement} from '@excalidraw/excalidraw/element/types'
export type SizeMode='width'|'height'|'both'
export function selectedImages(elements:readonly ExcalidrawElement[],ids:Readonly<Record<string,boolean>>){return elements.filter(e=>e.type==='image'&&!e.isDeleted&&ids[e.id])}
// Preserve arrival order, discard deselected images, append new selections.
// Simultaneous selections have no click order, so use their stable scene order.
export function nextImageSelectionOrder(previous:readonly string[],selected:readonly string[]){
 const active=new Set(selected),known=new Set(previous)
 return [...previous.filter(id=>active.has(id)),...selected.filter(id=>!known.has(id))]
}
export function planImageMatch(elements:readonly ExcalidrawElement[],ids:Readonly<Record<string,boolean>>,order:readonly string[],mode:SizeMode){
 const images=selectedImages(elements,ids)
 const reference=images.find(e=>e.id===order.find(id=>images.some(image=>image.id===id)))
 if(!reference)throw new Error('reference')
 return planImageSizes(elements,ids,mode,reference.width,reference.height)
}
export function imageSelectionStamp(elements:readonly ExcalidrawElement[],ids:Readonly<Record<string,boolean>>){return JSON.stringify(elements.filter(e=>!e.isDeleted&&ids[e.id]).map(e=>[e.id,e.version,e.versionNonce]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))))}
export function planImageSizes(elements:readonly ExcalidrawElement[],ids:Readonly<Record<string,boolean>>,mode:SizeMode,width:number,height:number){
 const images=selectedImages(elements,ids)
 if(images.length<2)throw new Error('selection')
 if(images.some(e=>e.locked||e.boundElements?.length))throw new Error('linked')
 const valid=(n:number)=>Number.isFinite(n)&&n>=1&&n<=10000
 if((mode!=='height'&&!valid(width))||(mode!=='width'&&!valid(height)))throw new Error('size')
 return images.flatMap(e=>{
  if(!valid(e.width)||!valid(e.height))throw new Error('size')
  const w=mode==='height'?e.width*height/e.height:width
  const h=mode==='width'?e.height*width/e.width:height
  if(!valid(w)||!valid(h))throw new Error('size')
  return w===e.width&&h===e.height?[]:[{id:e.id,x:e.x+(e.width-w)/2,y:e.y+(e.height-h)/2,width:w,height:h}]
 })
}
