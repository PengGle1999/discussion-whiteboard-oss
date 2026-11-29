import {useRef,type Dispatch,type SetStateAction} from 'react'
import type {CustomToolGroup} from './toolbarGroups'
import {ToolIcon} from './ToolIcon'
import {DEFAULT_TOOLS,FAVORITES,TOOLS,TOOL_GROUPS,moveTool,dropTool,type FavoriteId} from './toolbarPreferences'

const categories:{label:string;en:string;items:FavoriteId[]}[]=[
 {label:'繪圖與基本操作',en:'Drawing and basic tools',items:[...TOOLS.filter(t=>!['image','embeddable','mermaid'].includes(t.id)).map(t=>t.id),'tool-lock']},
 {label:'插入與素材',en:'Insert and materials',items:['image','embeddable','mermaid','table','library']},
 {label:'對齊與等距',en:'Alignment and spacing',items:[...TOOL_GROUPS[0].items]},
 {label:'圖層與群組',en:'Layers and grouping',items:[...TOOL_GROUPS[1].items,...TOOL_GROUPS[2].items]},
 {label:'圖片尺寸',en:'Image sizing',items:[...TOOL_GROUPS[3].items]},
 {label:'陣列與串接',en:'Layout and connections',items:[...TOOL_GROUPS[4].items]},
 {label:'檢視與縮放',en:'View and zoom',items:[...TOOL_GROUPS[5].items]},
]
export function ToolbarSettings({tools,setTools,en,showLabels,setShowLabels,editing,onEditingChange,customGroups=[]}:{tools:FavoriteId[];setTools:Dispatch<SetStateAction<FavoriteId[]>>;en:boolean;showLabels:boolean;setShowLabels:Dispatch<SetStateAction<boolean>>;customGroups?:CustomToolGroup[];editing:boolean;onEditingChange:(value:boolean)=>void}){
 const dragged=useRef<FavoriteId|null>(null)
 const l=(zh:string,english:string)=>en?english:zh
 const row=(id:FavoriteId,ordering=false)=>{
  const group=customGroups.find(g=>g.id===id),item=FAVORITES.find(t=>t.id===(group?.items[0]??id))!,name=(en?item.en:item.label)+(group?l('群組',' group'):''),index=tools.indexOf(id)
  return <div className="toolbar-preference" key={id} draggable={id!=='selection'} onDragStart={e=>{dragged.current=id;e.dataTransfer.setData('text/plain',id);e.dataTransfer.effectAllowed='move'}} onDragEnd={()=>{dragged.current=null}} onDragOver={e=>{if(ordering&&id!=='selection')e.preventDefault()}} onDrop={e=>{e.preventDefault();const source=dragged.current;if(ordering&&source)setTools(old=>dropTool(old,source,id));dragged.current=null}}>
   {ordering?<span className="favorite-order-name"><span aria-hidden="true">⠿</span>{name}</span>:<label><input type="checkbox" checked={index>=0} disabled={id==='selection'} onChange={e=>setTools(old=>e.target.checked?[...old,id]:old.filter(x=>x!==id))}/>{name}</label>}
   {ordering&&<><button aria-label={name+l('前移',' move earlier')} disabled={index<2} onClick={()=>setTools(old=>moveTool(old,id,-1))}><ToolIcon name="up"/></button><button aria-label={name+l('後移',' move later')} disabled={index<1||index===tools.length-1} onClick={()=>setTools(old=>moveTool(old,id,1))}><ToolIcon name="down"/></button></>}
  </div>
 }
 return <section className="toolbar-popover toolbar-settings" aria-label={l('自訂工具列','Customize toolbar')}>
  <h3>{l('自訂常用工具','Customize Home')}</h3>
  <label className="ribbon-label-toggle"><input type="checkbox" checked={showLabels} onChange={e=>setShowLabels(e.target.checked)}/>{l('顯示工具文字','Show tool labels')}</label>
  <label className="ribbon-label-toggle"><input type="checkbox" checked={editing} onChange={e=>onEditingChange(e.target.checked)}/>{l('編輯工具列','Edit toolbar')}</label>
  <fieldset className="favorite-order"><legend>{l('常用順序','Home order')}</legend><p>{l('拖曳或用箭頭排序；下方依分類勾選功能。','Drag or use arrows to reorder; choose commands by category below.')}</p><div className="favorite-order-list">{tools.map(id=>row(id,true))}</div>
  <div className="favorite-drop-zone" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const source=dragged.current;if(source)setTools(old=>dropTool(old,source));dragged.current=null}}>{l('拖曳到這裡加入常用末端','Drop here to append to Home')}</div></fieldset>
  <fieldset><legend>{l('整組選單','Grouped menus')}</legend><p>{l('一個按鈕，展開多項功能。','One button opens a group of commands.')}</p>{['shapes',...TOOL_GROUPS.map(g=>g.id)].map(id=>row(id as FavoriteId))}</fieldset>
  {!!customGroups.length&&<fieldset><legend>{l('自訂群組','Custom groups')}</legend>{customGroups.map(g=>row(g.id))}</fieldset>}
  <h4>{l('個別功能','Individual commands')}</h4>
  {categories.map(category=><fieldset key={category.en}><legend>{en?category.en:category.label}</legend>{category.items.map(id=>row(id))}</fieldset>)}
  <button onClick={()=>setTools([...DEFAULT_TOOLS])}>{l('恢復預設','Restore defaults')}</button>
 </section>
}
