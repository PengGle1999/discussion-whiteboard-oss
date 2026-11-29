import type {ExcalidrawElement} from '@excalidraw/excalidraw/element/types'

export function arrayStamp(elements:readonly ExcalidrawElement[],ids:Readonly<Record<string,boolean>>) {
 // Include relations outside selection so a stale preview cannot overwrite a new binding.
 return JSON.stringify([elements.map(e=>[e.id,e.version,e.versionNonce,e.isDeleted]),Object.keys(ids).filter(id=>ids[id]).sort()])
}

export function planArray(elements:readonly ExcalidrawElement[],ids:Readonly<Record<string,boolean>>,order:readonly string[],columns:number,gapX:number,gapY:number) {
 const active=elements.filter(e=>!e.isDeleted),byId=new Map(active.map(e=>[e.id,e]))
 const roots=active.filter(e=>ids[e.id]&&!(e.type==='text'&&e.containerId&&ids[e.containerId]))
 const rank=new Map(order.map((id,i)=>[id,i]))
 roots.sort((a,b)=>(rank.get(a.id)??Infinity)-(rank.get(b.id)??Infinity))
 if(roots.length<2)throw new Error('selection')
 if(!Number.isInteger(columns)||columns<1||columns>roots.length||![gapX,gapY].every(n=>Number.isFinite(n)&&n>=0&&n<=10000))throw new Error('options')
 const supported=new Set(['rectangle','ellipse','diamond','text','image'])
 const units=roots.map(e=>{
  if(!supported.has(e.type)||e.locked||e.angle||e.groupIds?.length||e.frameId||(e.type==='text'&&e.containerId))throw new Error('unsupported')
  const members=[e]
  for(const binding of e.boundElements??[]){
   const child=byId.get(binding.id)
   if(binding.type!=='text'||!child||child.type!=='text'||child.containerId!==e.id||child.locked||child.groupIds?.length||child.frameId||child.angle)throw new Error('unsupported')
   members.push(child)
  }
  // Reject unpaired / incoming arrow relationships instead of leaving broken anchors.
  if(active.some(other=>((other.type==='arrow')&&(other.startBinding?.elementId===e.id||other.endBinding?.elementId===e.id))||(other.type==='text'&&other.containerId===e.id&&!members.includes(other))))throw new Error('unsupported')
  if(members.some(m=>![m.x,m.y,m.width,m.height].every(Number.isFinite)||m.width<=0||m.height<=0))throw new Error('geometry')
  const x=Math.min(...members.map(m=>m.x)),y=Math.min(...members.map(m=>m.y))
  return {id:e.id,x,y,width:Math.max(...members.map(m=>m.x+m.width))-x,height:Math.max(...members.map(m=>m.y+m.height))-y,members}
 })
 const originX=Math.min(...units.map(e=>e.x)),originY=Math.min(...units.map(e=>e.y))
 const widths=Array.from({length:columns},()=>0),heights=Array.from({length:Math.ceil(units.length/columns)},()=>0)
 units.forEach((u,i)=>{widths[i%columns]=Math.max(widths[i%columns],u.width);heights[Math.floor(i/columns)]=Math.max(heights[Math.floor(i/columns)],u.height)})
 const offset=(sizes:number[],index:number,gap:number)=>sizes.slice(0,index).reduce((a,b)=>a+b+gap,0)
 const items=units.map((u,i)=>({...u,x:originX+offset(widths,i%columns,gapX),y:originY+offset(heights,Math.floor(i/columns),gapY)}))
 const changes=items.flatMap((item,i)=>item.members.flatMap(m=>{
  const x=m.x+item.x-units[i].x,y=m.y+item.y-units[i].y
  if(!Number.isFinite(x)||!Number.isFinite(y))throw new Error('geometry')
  return x===m.x&&y===m.y?[]:[{id:m.id,x,y}]
 }))
 return {items,changes}
}
