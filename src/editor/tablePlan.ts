import {convertToExcalidrawElements,newElementWith} from '@excalidraw/excalidraw'
import type {ExcalidrawElement} from '@excalidraw/excalidraw/element/types'
import {validTableValues,validTableDocument,tableFromValues,type TableDocument} from '../board/tableData'

type CellMark={version:1;row:number;column:number;rows:number;columns:number}
export type TablePlan={group:string;x:number;y:number;values:string[][];cells:ExcalidrawElement[][];members:ExcalidrawElement[];single?:ExcalidrawElement;document?:TableDocument}
const mark=(e:ExcalidrawElement)=>e.customData?.whiteboardTable as CellMark|undefined

// Native group IDs are regenerated on duplication; coordinates contain no shared table ID.
export function readLegacyTable(elements:readonly ExcalidrawElement[],ids:Readonly<Record<string,boolean>>):TablePlan|null {
 const active=elements.filter(e=>!e.isDeleted),selected=active.filter(e=>ids[e.id])
 if(!selected.length)return null
 const first=selected.find(e=>e.type==='rectangle'&&mark(e))
 if(!first||first.groupIds.length!==1)return null
 const group=first.groupIds[0],members=active.filter(e=>e.groupIds.includes(group))
 if(selected.some(e=>!members.includes(e))||members.some(e=>e.locked||e.angle||e.frameId||e.groupIds.length!==1))return null
 const meta=mark(first)!,rows=meta.rows,columns=meta.columns
 if(meta.version!==1||!Number.isInteger(rows)||!Number.isInteger(columns)||rows<1||columns<1||rows>20||columns>20||rows*columns>100)return null
 const cells:ExcalidrawElement[][]=Array.from({length:rows},()=>Array(columns))
 const values:string[][]=Array.from({length:rows},()=>Array(columns).fill(''))
 for(const cell of members.filter(e=>e.type==='rectangle')){
  const m=mark(cell)
  if(!m||m.version!==1||m.rows!==rows||m.columns!==columns||!Number.isInteger(m.row)||!Number.isInteger(m.column)||m.row<0||m.column<0||m.row>=rows||m.column>=columns||cells[m.row][m.column])return null
  if(![cell.x,cell.y,cell.width,cell.height].every(Number.isFinite)||cell.width<=0||cell.height<=0||(cell.boundElements??[]).some(b=>b.type!=='text'))return null
  cells[m.row][m.column]=cell
  const texts=members.filter(e=>e.type==='text'&&e.containerId===cell.id)
  if((cell.boundElements??[]).some(b=>!texts.some(t=>t.id===b.id)))return null
  if(texts.length>1||texts.some(t=>!cell.boundElements?.some(b=>b.type==='text'&&b.id===t.id)))return null
  values[m.row][m.column]=texts[0]?.type==='text'?texts[0].originalText:''
 }
 if(cells.some(row=>Array.from(row).some(c=>!c)))return null
 if(members.some(e=>e.type!=='rectangle'&&(e.type!=='text'||!cells.flat().some(c=>c.id===e.containerId))))return null
 if(active.some(e=>e.type==='arrow'&&(cells.flat().some(c=>c.id===e.startBinding?.elementId||c.id===e.endBinding?.elementId))))return null
 return {group,x:Math.min(...cells.flat().map(e=>e.x)),y:Math.min(...cells.flat().map(e=>e.y)),values,cells,members}
}

export function tableValues(e:ExcalidrawElement):string[][]|null {
 const data=e.customData?.whiteboardTable
 if(e.type==='image'&&validTableDocument(data)){const values=data.rows.map(()=>data.columns.map(()=>''));data.cells.forEach(c=>values[c.row][c.column]=c.text);return values}
 return e.type==='image'&&data?.version===2&&validTableValues(data.values)?data.values:null
}
export function tableDocument(e:ExcalidrawElement):TableDocument|null {
 const data=e.customData?.whiteboardTable
 if(e.type==='image'&&validTableDocument(data))return structuredClone(data)
 const values=tableValues(e);return values?tableFromValues(values):null
}
export function readTable(elements:readonly ExcalidrawElement[],ids:Readonly<Record<string,boolean>>):TablePlan|null {
 const selected=elements.filter(e=>!e.isDeleted&&ids[e.id])
 if(selected.length===1){
  const e=selected[0],values=tableValues(e)
  if(values&&!e.locked&&!e.angle&&!e.frameId&&!e.groupIds.length)return {group:'',x:e.x,y:e.y,values,cells:[],members:[e],single:e,document:tableDocument(e)!}
 }
 return readLegacyTable(elements,ids)
}
export function buildTable(elements:readonly ExcalidrawElement[],values:string[][],origin:{x:number;y:number},previous?:TablePlan,fileId:string=crypto.randomUUID(),document?:TableDocument){
 if(!(document?validTableDocument(document):validTableValues(values))||![origin.x,origin.y].every(Number.isFinite))throw Error('table-size')
 const data={whiteboardTable:document?structuredClone(document):{version:2,values:values.map(row=>[...row])}}
 const old=previous?.single
 const table=old?newElementWith(old,{customData:data,...(old.type==='image'?{fileId:fileId as typeof old.fileId}:{})}):convertToExcalidrawElements([{type:'image',x:origin.x,y:origin.y,width:values[0].length*160,height:values.length*64,fileId:fileId as any,status:'saved'}])[0]
 const replacement={...table,customData:data}
 const legacyIds=new Set(old?[]:previous?.members.map(e=>e.id)??[])
 const updated=elements.map(e=>old&&e.id===old.id?replacement:legacyIds.has(e.id)?newElementWith(e,{isDeleted:true}):e)
 return {elements:old?updated:[...updated,replacement],ids:{[replacement.id]:true} as Record<string,true>,group:''}
}
