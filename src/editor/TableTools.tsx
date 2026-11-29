import {useEffect,useRef,useState,type RefObject} from 'react'
import {createPortal} from 'react-dom'
import {CaptureUpdateAction} from '@excalidraw/excalidraw'
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types'
import {arrayStamp} from './arrayPlan'
import {buildTable,readTable,type TablePlan} from './tablePlan'
import {rasterTable} from './tableRaster'
import {TableInsertPicker} from './TableInsertPicker'
type Props={root:RefObject<HTMLElement|null>;api:RefObject<ExcalidrawImperativeAPI|null>;disabled:boolean;en:boolean;showLabels:boolean;insert:boolean}
export function TableTools({root,api,disabled,en,showLabels,insert}:Props){
 const [picker,setPicker]=useState(false),trigger=useRef<HTMLButtonElement>(null)
 const [rows,setRows]=useState('3'),[columns,setColumns]=useState('3')
 const [legacy,setLegacy]=useState(false),[available,setAvailable]=useState(false),[values,setValues]=useState<string[][]|null>(null),[error,setError]=useState('')
 const saved=useRef<{stamp:string;table:TablePlan|null;x:number;y:number}|null>(null),dialog=useRef<HTMLDialogElement>(null),applied=useRef(false)
 const l=(zh:string,english:string)=>en?english:zh
 const busy=()=>{const s=api.current?.getAppState();return !s||s.viewModeEnabled||s.multiElement||s.editingTextElement}
 useEffect(()=>{const editor=api.current;if(!editor||insert)return;const refresh=()=>{const ids=editor.getAppState().selectedElementIds;setAvailable(editor.getSceneElements().some(e=>!e.isDeleted&&ids[e.id]&&!!e.customData?.whiteboardTable));setLegacy(editor.getSceneElements().some(e=>!e.isDeleted&&ids[e.id]&&e.customData?.whiteboardTable?.version===1));setError('')};refresh();return editor.onChange?.(refresh)},[api,insert])
 useEffect(()=>{if(!values)return;dialog.current?.showModal();return()=>{dialog.current?.close();if(applied.current)root.current?.querySelector<HTMLElement>('.excalidraw')?.focus({preventScroll:true})}},[!!values,root])
 const open=(quick=false)=>{
  const editor=api.current;if(!editor||disabled||busy())return
  const elements=editor.getSceneElementsIncludingDeleted(),state=editor.getAppState(),table=insert?null:readTable(elements,state.selectedElementIds)
  if(!insert&&!table){setError(l('表格結構已變更、已鎖定或含外部連線，無法編輯；可先復原剛才的操作。','Table structure changed, is locked, or has external connections. Undo the last change before editing.'));return}
  if(table?.single){root.current?.dispatchEvent(new CustomEvent('whiteboard-table-edit',{detail:table.single.id}));return}
  saved.current={stamp:arrayStamp(elements,state.selectedElementIds),table,x:table?.x??(-state.scrollX+80),y:table?.y??(-state.scrollY+80)}
  setRows('3');setColumns('3');applied.current=false;setError('');if(insert&&quick){setPicker(true);return};setPicker(false);setValues(table?table.values.map(r=>[...r]):[['',''],['','']])
 }
 const apply=(size?:{rows:number;columns:number})=>{
  const editor=api.current,snapshot=saved.current;if(!editor||!snapshot||(!values&&!size)||disabled||busy())return
  const elements=editor.getSceneElementsIncludingDeleted(),state=editor.getAppState()
  if(arrayStamp(elements,state.selectedElementIds)!==snapshot.stamp){setError(l('畫布或選取已變更，請關閉後重新開啟。','Canvas or selection changed. Close and reopen.'));return}
  if(snapshot.table?.single&&JSON.stringify(values)===JSON.stringify(snapshot.table.values)){setValues(null);return}
  try{
   const rowCount=size?.rows??Number(rows),columnCount=size?.columns??Number(columns)
   if(insert&&(!Number.isInteger(rowCount)||!Number.isInteger(columnCount)||rowCount<1||columnCount<1||rowCount>20||columnCount>20||rowCount*columnCount>100))throw Error('table-size')
   const matrix=insert?Array.from({length:rowCount},()=>Array(columnCount).fill('')):values!
   const file=rasterTable(matrix),result=buildTable(elements,matrix,snapshot,snapshot.table??undefined,file.id)
   editor.addFiles([file])
   editor.updateScene({elements:result.elements,appState:{selectedElementIds:result.ids,selectedGroupIds:{}},captureUpdate:CaptureUpdateAction.IMMEDIATELY,historySource:{actor:'human',operationId:crypto.randomUUID()}})
   applied.current=true;setValues(null);setPicker(false);if(size)root.current?.querySelector<HTMLElement>('.excalidraw')?.focus({preventScroll:true})
  }catch{setError(l('表格最多 100 格、每邊最多 20，單格文字最多 2000 字。','Maximum 100 cells, 20 rows/columns, and 2000 characters per cell.'))}
 }
 if(!insert&&!available&&!values)return null
 const name=l(insert?'插入表格':legacy?'轉換為新版表格':'編輯表格',insert?'Insert table':legacy?'Convert legacy table':'Edit table')
 return <><button ref={trigger} aria-haspopup={insert?'dialog':undefined} aria-expanded={insert?picker:undefined} title={name} aria-label={name} disabled={disabled||(!insert&&!available)} onClick={()=>picker?setPicker(false):open(insert)}><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 3h18v18H3ZM3 9h18M3 15h18M9 3v18M15 3v18"/></svg>{showLabels&&<span>{name}</span>}</button>{picker&&<TableInsertPicker trigger={trigger} en={en} error={error} onClose={()=>setPicker(false)} onCustom={()=>open()} onChoose={(rows,columns)=>apply({rows,columns})}/>}{error&&!values&&!picker&&<span role="status">{error}</span>}{values&&createPortal(<dialog ref={dialog} className="image-size-dialog table-dialog" aria-labelledby="table-title" onCancel={()=>setValues(null)} onKeyDown={e=>e.stopPropagation()}><h2 id="table-title">{name}</h2><p>{insert?l('輸入列數與欄數；插入後雙擊儲存格編輯內容。','Choose rows and columns, then double-click the table to edit cells.'):l('確認舊表格內容後轉換。','Review the legacy table before converting.')}</p>{insert?<div className="table-insert-dimensions"><label>{l('列數','Rows')}<input type="number" min="1" max="20" value={rows} onChange={e=>setRows(e.target.value)}/></label><label>{l('欄數','Columns')}<input type="number" min="1" max="20" value={columns} onChange={e=>setColumns(e.target.value)}/></label><p>{l('最多 100 格。','Up to 100 cells.')}</p></div>:<><div className="table-dimensions"><button disabled={values.length>=20||(values.length+1)*values[0].length>100} onClick={()=>setValues([...values,values[0].map(()=>'')])}>{l('新增一列','Add row')}</button><button disabled={values.length<=1} onClick={()=>setValues(values.slice(0,-1))}>{l('刪除末列','Remove last row')}</button><button disabled={values[0].length>=20||values.length*(values[0].length+1)>100} onClick={()=>setValues(values.map(row=>[...row,'']))}>{l('新增一欄','Add column')}</button><button disabled={values[0].length<=1} onClick={()=>setValues(values.map(row=>row.slice(0,-1)))}>{l('刪除末欄','Remove last column')}</button></div><div className="table-grid-scroll"><table><tbody>{values.map((row,r)=><tr key={r}>{row.map((value,c)=><td key={c}><textarea aria-label={l(`第 ${r+1} 列第 ${c+1} 欄`,`Row ${r+1}, column ${c+1}`)} maxLength={2000} value={value} onChange={e=>setValues(values.map((line,i)=>i===r?line.map((v,j)=>j===c?e.target.value:v):line))}/></td>)}</tr>)}</tbody></table></div></>}{error&&<p role="alert">{error}</p>}<footer><button onClick={()=>setValues(null)}>{l('取消','Cancel')}</button><button disabled={disabled} onClick={()=>apply()}>{l('套用','Apply')}</button></footer></dialog>,document.body)}</>
}
