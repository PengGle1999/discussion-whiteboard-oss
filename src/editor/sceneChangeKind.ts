import type {AppState,BinaryFiles} from '@excalidraw/excalidraw/types'

const contentKeys=['viewBackgroundColor','gridSize','gridStep','gridModeEnabled','zenModeEnabled','viewModeEnabled','theme'] as const
type ElementVersion={id:string;version:number;versionNonce:number}
/** Native element versions change even when the editor mutates an element in
 * place. Retain scalar versions, not just the previous array reference. */
export function createSceneChangeClassifier(){
 let previous:ReturnType<typeof capture>|undefined
 function capture(elements:readonly ElementVersion[],state:AppState,files:BinaryFiles){
  return {elements:elements.map(e=>({element:e,id:e.id,version:e.version,nonce:e.versionNonce})),
   files:Object.entries(files).map(([id,file])=>[id,{...file}] as const),
   content:contentKeys.map(key=>state[key]),x:state.scrollX,y:state.scrollY,zoom:state.zoom.value}
 }
 return (elements:readonly ElementVersion[],state:AppState,files:BinaryFiles):'content'|'viewport'|'none'=>{
  // Incomplete adapter state must still reach the strict snapshot validator,
  // not throw from onChange or be mistaken for an ignorable viewport update.
  if(!state.zoom||!Number.isFinite(state.zoom.value)||!Number.isFinite(state.scrollX)||!Number.isFinite(state.scrollY)){
   previous=undefined;return 'content'
  }
  const next=capture(elements,state,files),old=previous;previous=next
  if(!old||next.elements.length!==old.elements.length||next.files.length!==old.files.length||
   next.content.some((value,i)=>value!==old.content[i])||
   next.elements.some((e,i)=>e.element!==old.elements[i].element||e.id!==old.elements[i].id||e.version!==old.elements[i].version||e.nonce!==old.elements[i].nonce)||
   next.files.some(([id,file],i)=>{
    const [oldId,oldFile]=old.files[i]
    return id!==oldId||Object.keys(file).length!==Object.keys(oldFile).length||Object.entries(file).some(([key,value])=>value!==oldFile[key as keyof typeof oldFile])
   }))return 'content'
  return next.x!==old.x||next.y!==old.y||next.zoom!==old.zoom?'viewport':'none'
 }
}
