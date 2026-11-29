import {convertToExcalidrawElements,newElementWith} from '@excalidraw/excalidraw'
import type {ExcalidrawElement} from '@excalidraw/excalidraw/element/types'
export type FlowDirection='horizontal'|'vertical'
export function flowTargets(elements:readonly ExcalidrawElement[],ids:Readonly<Record<string,boolean>>,direction:FlowDirection){
 const active=elements.filter(e=>!e.isDeleted),byId=new Map(active.map(e=>[e.id,e]))
 // Selecting a bound label refers to its container, not a second flow node.
 const selected=new Set(active.filter(e=>ids[e.id]).map(e=>e.type==='text'&&e.containerId?e.containerId:e.id))
 const targets=[...selected].map(id=>byId.get(id)).filter((e):e is ExcalidrawElement=>!!e)
 if(targets.length<2)throw Error('selection')
 if(targets.some(e=>!['rectangle','ellipse','diamond','text','image'].includes(e.type)||e.angle||e.locked||e.frameId||e.groupIds.length||![e.x,e.y,e.width,e.height].every(Number.isFinite)||e.width<=0||e.height<=0))throw Error('unsupported')
 targets.sort((a,b)=>direction==='horizontal'?a.x-b.x||a.y-b.y:a.y-b.y||a.x-b.x)
 for(let i=1;i<targets.length;i++){
  const a=targets[i-1],b=targets[i]
  if(a.x<=b.x+b.width&&b.x<=a.x+a.width&&a.y<=b.y+b.height&&b.y<=a.y+a.height)throw Error('overlap')
 }
 return targets
}
export function flowPairs(elements:readonly ExcalidrawElement[],targets:readonly ExcalidrawElement[]){
 return targets.slice(1).flatMap((b,i)=>{
  const a=targets[i]
  return elements.some(e=>!e.isDeleted&&e.type==='arrow'&&e.startBinding?.elementId===a.id&&e.endBinding?.elementId===b.id)?[]:[{a,b}]
 })
}
export function buildFlow(elements:readonly ExcalidrawElement[],ids:Readonly<Record<string,boolean>>,direction:FlowDirection){
 const targets=flowTargets(elements,ids,direction),pairs=flowPairs(elements,targets)
 const edge=(e:ExcalidrawElement,toward:ExcalidrawElement):[number,number]=>{
  const cx=e.x+e.width/2,cy=e.y+e.height/2,dx=toward.x+toward.width/2-cx,dy=toward.y+toward.height/2-cy,rx=e.width/2+1,ry=e.height/2+1
  const scale=e.type==='ellipse'?1/Math.sqrt(dx*dx/(rx*rx)+dy*dy/(ry*ry)):e.type==='diamond'?1/(Math.abs(dx)/rx+Math.abs(dy)/ry):Math.min(dx?rx/Math.abs(dx):Infinity,dy?ry/Math.abs(dy):Infinity)
  return [cx+dx*scale,cy+dy*scale]
 }
 const arrows=pairs.map(({a,b})=>{
  const p=edge(a,b),q=edge(b,a)
  const arrow=convertToExcalidrawElements([{type:'arrow',x:p[0],y:p[1],points:[[0,0],[q[0]-p[0],q[1]-p[1]]],startArrowhead:null,endArrowhead:'arrow'}])[0]
  return {...arrow,startBinding:{elementId:a.id,focus:0,gap:1},endBinding:{elementId:b.id,focus:0,gap:1}}
 })
 // Update both ends in the same transaction, retaining existing labels and arrows.
 const updated=elements.map(e=>{
  const attached=arrows.filter(a=>a.startBinding.elementId===e.id||a.endBinding.elementId===e.id)
  return attached.length?newElementWith(e,{boundElements:[...(e.boundElements??[]),...attached.map(a=>({id:a.id,type:'arrow' as const}))]}):e
 })
 return {elements:[...updated,...arrows],added:arrows.length}
}
