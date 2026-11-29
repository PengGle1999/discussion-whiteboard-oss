import {convertToExcalidrawElements,newElementWith} from '@excalidraw/excalidraw';
import type {ExcalidrawElement} from '@excalidraw/excalidraw/element/types';
import type {BoardModifyInput} from './meetingModifyTypes';
const relations=(e:any):string[]=>[e.containerId,e.frameId,e.startBinding?.elementId,e.endBinding?.elementId,...(e.boundElements??[]).map((v:any)=>v.id)].filter(Boolean);
export function modificationClosure(elements:readonly ExcalidrawElement[], roots:readonly string[]):string[]{
 const ids=new Set(roots);let changed=true;
 while(changed){changed=false;for(const e of elements){if(e.isDeleted)continue;const links=relations(e);if(ids.has(e.id)||links.some(id=>ids.has(id))){for(const id of [e.id,...links])if(!ids.has(id)){ids.add(id);changed=true}}}}
 return [...ids];
}
/** Detached copy of the affected relation component; unrelated elements retain identity. */
export function planSceneModification(elements:readonly ExcalidrawElement[],input:BoardModifyInput){
 const sceneChanges=input.changes.filter(c=>c.type==='scene');
 const roots=sceneChanges.flatMap(c=>[c.id,c.patch.startId,c.patch.endId].filter((v):v is string=>typeof v==='string'));
 const closure=modificationClosure(elements,roots);
 const original=new Map(elements.map(e=>[e.id,e]));const draft=new Map<string,any>();
 for(const id of closure){const e=original.get(id);if(!e||e.isDeleted||e.locked||!['text','rectangle','ellipse','diamond','arrow','image'].includes(e.type)||e.angle!==0)throw Error('unsupported-or-protected-relation');if(e.type==='arrow'&&(('elbowed' in e && e.elbowed)||e.points.length!==2))throw Error('unsupported-arrow');draft.set(id,structuredClone(e));}
 for(const c of sceneChanges){
  const e=draft.get(c.id);if(!e)throw Error('missing-modification-target');
  const p=c.patch;
  if(p.text!==undefined&&e.type!=='text')throw Error('text-requires-text-target');
  if(p.fontSize!==undefined&&e.type!=='text')throw Error('font-requires-text-target');
  if((p.startId!==undefined||p.endId!==undefined)&&e.type!=='arrow')throw Error('binding-requires-arrow');
  if(e.type==='text'&&e.containerId&&(p.x!==undefined||p.y!==undefined||p.width!==undefined||p.height!==undefined))throw Error('move-bound-text-via-container');
  if(e.type==='text'&&(p.width!==undefined||p.height!==undefined))throw Error('text-size-use-font');
  if(e.type==='arrow'&&(p.width!==undefined||p.height!==undefined||p.x!==undefined||p.y!==undefined))throw Error('arrow-layout-use-bindings');
  for(const[k,v]of Object.entries(p)){if(k==='startId'||k==='endId'){
   if(v!==null){const target=draft.get(v as string);if(!target||!['rectangle','ellipse','diamond'].includes(target.type)||target.id===e.id)throw Error('invalid-binding-target')}
   e[k==='startId'?'startBinding':'endBinding']=v===null?null:{elementId:v,focus:0,gap:1};
  }else e[k]=v;}
  if(e.type==='text'&&(p.text!==undefined||p.fontSize!==undefined)){
   const measured=convertToExcalidrawElements([{type:'text',text:e.text,x:e.x,y:e.y,fontSize:e.fontSize,fontFamily:e.fontFamily}],{regenerateIds:true})[0] as any;
   e.originalText=e.text;e.width=measured.width;e.height=measured.height;
  }
 }
 for(const e of draft.values()){
  if(e.type==='text'&&e.containerId){const parent=draft.get(e.containerId);if(!parent)throw Error('missing-container');
   if(parent.type==='arrow')throw Error('unsupported-arrow-label');
   const oldParent=original.get(parent.id)!;
   // Preserve the label's prior offset for pure moves, fit/recenter for resize or text edit.
   const textChanged=sceneChanges.some(c=>c.id===e.id&&(c.patch.text!==undefined||c.patch.fontSize!==undefined));
   const resized=parent.width!==oldParent.width||parent.height!==oldParent.height;
   if(textChanged||resized){
    const fit=parent.type==='diamond'?2:parent.type==='ellipse'?Math.SQRT2:1;
    parent.width=Math.max(parent.width,(e.width+20)*fit);parent.height=Math.max(parent.height,(e.height+20)*fit);e.x=parent.x+(parent.width-e.width)/2;e.y=parent.y+(parent.height-e.height)/2;
   }
   else{e.x+=parent.x-oldParent.x;e.y+=parent.y-oldParent.y;}
  }
 }
 const center=(e:any)=>[e.x+e.width/2,e.y+e.height/2];
 const edge=(e:any,toward:number[])=>{
  const c=center(e),dx=toward[0]-c[0],dy=toward[1]-c[1];if(!dx&&!dy)throw Error('coincident-binding-centers');
  const rx=e.width/2+1,ry=e.height/2+1;
  const scale=e.type==='ellipse'?1/Math.sqrt(dx*dx/(rx*rx)+dy*dy/(ry*ry)):e.type==='diamond'?1/(Math.abs(dx)/rx+Math.abs(dy)/ry):Math.min(dx?rx/Math.abs(dx):Infinity,dy?ry/Math.abs(dy):Infinity);
  return [c[0]+dx*scale,c[1]+dy*scale];
 };
 for(const e of draft.values())if(e.type==='arrow'){
  const old=original.get(e.id) as any;
  const start=e.startBinding?draft.get(e.startBinding.elementId):null,end=e.endBinding?draft.get(e.endBinding.elementId):null;
  const moved=(target:any)=>{if(!target)return false;const prior=original.get(target.id)!;return target.x!==prior.x||target.y!==prior.y||target.width!==prior.width||target.height!==prior.height};
  if(!moved(start)&&!moved(end)&&JSON.stringify(e.startBinding)===JSON.stringify(old.startBinding)&&JSON.stringify(e.endBinding)===JSON.stringify(old.endBinding))continue;
  if(!start&&!end&&JSON.stringify(e.startBinding)===JSON.stringify(old.startBinding)&&JSON.stringify(e.endBinding)===JSON.stringify(old.endBinding))continue;
  const a=start?center(start):[e.x+e.points[0][0],e.y+e.points[0][1]],b=end?center(end):[e.x+e.points[1][0],e.y+e.points[1][1]];
  const p=start?edge(start,b):a,q=end?edge(end,a):b;
  e.x=p[0];e.y=p[1];e.points=[[0,0],[q[0]-p[0],q[1]-p[1]]];e.width=Math.abs(q[0]-p[0]);e.height=Math.abs(q[1]-p[1]);
 }
 // Repair reciprocal arrow references only inside the validated relation component.
 for(const e of draft.values()){
  const attached=(arrow:any)=>arrow?.type==='arrow'&&(arrow.startBinding?.elementId===e.id||arrow.endBinding?.elementId===e.id);
  const bound=(e.boundElements??[]).filter((b:any)=>b.type!=='arrow'||!draft.has(b.id)||attached(draft.get(b.id)));
  for(const arrow of draft.values())if(attached(arrow)&&!bound.some((b:any)=>b.id===arrow.id))bound.push({type:'arrow',id:arrow.id});
  if(JSON.stringify(bound)!==JSON.stringify(e.boundElements??[]))e.boundElements=bound;
 }
 const updates=new Map<string,ExcalidrawElement>();
 for(const[id,e]of draft){const old=original.get(id)!;if(JSON.stringify(e)!==JSON.stringify(old))updates.set(id,newElementWith(old,e));}
 return {elements:elements.map(e=>updates.get(e.id)??e),affectedIds:[...updates.keys()],closure};
}
