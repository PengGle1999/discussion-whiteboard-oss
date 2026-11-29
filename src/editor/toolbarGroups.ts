import {FAVORITES,TOOL_GROUPS,readToolbar,type FavoriteId,type CustomGroupId} from './toolbarPreferences'
export const LAYOUT_KEY='discussion-whiteboard.toolbar-layout.v1'
export type CustomToolGroup={id:CustomGroupId;items:FavoriteId[]}
export type ToolbarLayout={tools:FavoriteId[];groups:CustomToolGroup[]}
export function groupItems(layout:ToolbarLayout,id:FavoriteId):FavoriteId[]|undefined{
 if(id==='shapes')return ['rectangle','ellipse','diamond','triangle','arrow','line','freedraw']
 return layout.groups.find(g=>g.id===id)?.items??TOOL_GROUPS.find(g=>g.id===id)?.items.slice()
}
export function readToolbarLayout(storage:Pick<Storage,'getItem'>):ToolbarLayout{
 try{
  const raw=JSON.parse(storage.getItem(LAYOUT_KEY)??'null')
  if(raw&&Array.isArray(raw.tools)&&Array.isArray(raw.groups)){
   const allowed=new Set<string>(FAVORITES.map(t=>t.id)),seen=new Set<string>()
   const groups:CustomToolGroup[]=[]
   for(const g of raw.groups.slice(0,100)){
    if(!g||typeof g.id!=='string'||!/^custom-[\w-]{1,80}$/.test(g.id)||seen.has(g.id)||!Array.isArray(g.items))continue
    const items=[...new Set<FavoriteId>(g.items.filter((id:unknown)=>typeof id==='string'&&allowed.has(id)&&id!=='selection'&&id!=='shapes'&&!id.startsWith('menu-')))]
    if(items.length){groups.push({id:g.id as CustomGroupId,items});seen.add(g.id)}
   }
   const tools=['selection',...new Set(raw.tools.filter((id:unknown)=>typeof id==='string'&&id!=='selection'&&(allowed.has(id)||seen.has(id))))] as FavoriteId[]
   return {tools,groups}
  }
 }catch{/* retain legacy preferences */}
 return {tools:readToolbar(storage),groups:[]}
}
function clean(layout:ToolbarLayout):ToolbarLayout{
 const empty=new Set(layout.groups.filter(g=>!g.items.length).map(g=>g.id))
 return {tools:layout.tools.filter(id=>!empty.has(id as CustomGroupId)),groups:layout.groups.filter(g=>g.items.length)}
}
export function moveToolbarTool(layout:ToolbarLayout,source:FavoriteId,destination:CustomGroupId|null,before?:FavoriteId,origin?:CustomGroupId|null):ToolbarLayout{
 if(source==='selection'||source===before||before==='selection')return layout
 if(destination&&(!layout.groups.some(g=>g.id===destination)||groupItems(layout,source)))return layout
 const from=origin===undefined?(layout.tools.includes(source)?null:layout.groups.find(g=>g.items.includes(source))?.id):origin
 const tools=destination&&from?[...layout.tools]:layout.tools.filter(id=>id!==source)
 let groups=layout.groups.map(g=>({...g,items:g.id===from?g.items.filter(id=>id!==source):[...g.items]}))
 const list=destination?groups.find(g=>g.id===destination)!.items:tools
 const index=before?list.indexOf(before):-1
 list.splice(index<0?list.length:index,0,source)
 return clean({tools,groups})
}
export function mergeToolbarTools(layout:ToolbarLayout,source:FavoriteId,target:FavoriteId,newId:CustomGroupId,origin?:CustomGroupId|null):ToolbarLayout{
 if(source==='selection'||target==='selection'||source===target||!layout.tools.includes(target))return layout
 const sourceItems=groupItems(layout,source)??[source],targetItems=groupItems(layout,target)??[target]
 const existing=layout.groups.find(g=>g.id===target)
 const id=existing?.id??newId
 const items=[...new Set([...targetItems,...sourceItems])]
 const from=origin===undefined?(layout.tools.includes(source)?null:layout.groups.find(g=>g.items.includes(source))?.id):origin
 const groups=layout.groups.filter(g=>g.id!==source&&g.id!==target).map(g=>({...g,items:g.id===from?g.items.filter(item=>item!==source):[...g.items]}))
 groups.push({id,items})
 const tools=layout.tools.filter(tool=>from||tool!==source).map(tool=>tool===target?id:tool)
 return clean({tools,groups})
}
export function customizeGroup(layout:ToolbarLayout,id:FavoriteId,newId:CustomGroupId):ToolbarLayout{
 if(layout.groups.some(g=>g.id===id))return layout
 const items=groupItems(layout,id);if(!items)return layout
 return {...layout,tools:layout.tools.map(tool=>tool===id?newId:tool),groups:[...layout.groups,{id:newId,items}]}
}
