import {useEffect,useRef,useState,type ReactNode} from 'react'
import {createPortal} from 'react-dom'
import {ToolbarPages} from './ToolbarPages'
import {TableCommandIcon} from './TableCommandIcon'
import {cellStyle,TABLE_FONTS,type TableDocument,type TableCell} from '../board/tableData'
import {expandRange,intersects,mergeCells,unmergeCells,splitCell,insertTracks,deleteTracks,clearCells,type CellRange} from './tableOperations'
type Props={historyControls?:ReactNode;value:TableDocument;onChange:(d:TableDocument)=>void;row:number;column:number;height:number;zoom:number;en:boolean;disabled:boolean;onDone:()=>void;onCommit?:(d:TableDocument)=>void;onHistory?:(back:boolean)=>void;commandsTarget?:HTMLElement|null;onSelection?:(range:CellRange)=>void}
export function TableGridEditor({historyControls,value,onChange,row,column,height,zoom,en,disabled,onDone,onCommit,onHistory,commandsTarget,onSelection}:Props){
 const initial=value.cells.find(c=>row>=c.row&&row<c.row+c.rowSpan&&column>=c.column&&column<c.column+c.columnSpan)??value.cells[0]
 const [selection,setSelection]=useState<CellRange>({r0:initial.row,c0:initial.column,r1:initial.row+initial.rowSpan-1,c1:initial.column+initial.columnSpan-1})
 const [editing,setEditing]=useState<string|null>(`${initial.row}:${initial.column}`),[split,setSplit]=useState(false),[rows,setRows]=useState('2'),[columns,setColumns]=useState('2'),[error,setError]=useState('')
 const drag=useRef<{r:number;c:number}|null>(null),host=useRef<HTMLDivElement>(null),undo=useRef<TableDocument[]>([]),redo=useRef<TableDocument[]>([])
 const l=(zh:string,english:string)=>en?english:zh
 const key=(c:TableCell)=>`${c.row}:${c.column}`
 const range=expandRange(value,{r0:Math.min(selection.r0,value.rows.length-1),r1:Math.min(selection.r1,value.rows.length-1),c0:Math.min(selection.c0,value.columns.length-1),c1:Math.min(selection.c1,value.columns.length-1)})
 const selected=value.cells.filter(c=>intersects(c,range))
 useEffect(()=>{onSelection?.(range)},[value,range.r0,range.r1,range.c0,range.c1])
 useEffect(()=>{const stop=()=>{drag.current=null};window.addEventListener('pointerup',stop);window.addEventListener('pointercancel',stop);return()=>{window.removeEventListener('pointerup',stop);window.removeEventListener('pointercancel',stop)}},[])
 useEffect(()=>{
  if(editing)host.current?.querySelector<HTMLTextAreaElement>(`textarea[data-cell="${editing}"]`)?.focus({preventScroll:true})
  else if(document.activeElement instanceof HTMLTextAreaElement&&host.current?.contains(document.activeElement))host.current.focus({preventScroll:true})
 },[editing])
 const commit=(next:TableDocument)=>{if(disabled||JSON.stringify(value)===JSON.stringify(next))return;undo.current=[...undo.current.slice(-99),value];redo.current=[];onChange(next);onCommit?.(next);setError('')}
 const action=(fn:()=>TableDocument)=>{setEditing(null);setSplit(false);try{commit(fn())}catch(e){setError(e instanceof Error?e.message:l('操作無法完成。','Operation failed.'))}}
 const history=(back:boolean)=>{if(onHistory){onHistory(back);setEditing(null);return}const source=back?undo:redo,target=back?redo:undo,next=source.current.pop();if(next&&!disabled){target.current.push(value);onChange(next);setEditing(null);setSplit(false);setError('');setSelection({r0:0,c0:0,r1:0,c1:0})}}
 const select=(s:CellRange)=>{setSelection(expandRange(value,s));setEditing(null);setSplit(false)}
 const command=(zh:string,enText:string,fn:()=>void,off=false)=><button type="button" disabled={disabled||off} onClick={fn} title={l(zh,enText)} aria-label={l(zh,enText)}><TableCommandIcon name={enText}/><span>{l(zh,enText)}</span></button>
 const offset=(weights:number[],i:number)=>weights.slice(0,i).reduce((s,n)=>s+n,0)*100
 const commands=<div className="table-context-tools" data-table-context="true" aria-label={l('表格編輯','Table editing')}>
   <span className="table-selection-status" role="status">{l(`已選 ${selected.length} 格` ,`${selected.length} cells selected`)}</span>
   <span className="table-selection-help" hidden>{l('拖曳選取多格；點列／欄標頭可整列選取；雙擊編輯文字。','Drag across cells to select; click headers for rows/columns; double-click to edit text.')}</span>
   <ToolbarPages en={en}>{command('上方插入列','Insert rows above',()=>action(()=>insertTracks(value,'row',range.r0,range.r1-range.r0+1)))}
   {command('下方插入列','Insert rows below',()=>action(()=>insertTracks(value,'row',range.r1+1,range.r1-range.r0+1)))}
   {command('左側插入欄','Insert columns left',()=>action(()=>insertTracks(value,'column',range.c0,range.c1-range.c0+1)))}
   {command('右側插入欄','Insert columns right',()=>action(()=>insertTracks(value,'column',range.c1+1,range.c1-range.c0+1)))}
   {command('刪除所選列','Delete selected rows',()=>action(()=>deleteTracks(value,'row',range.r0,range.r1-range.r0+1)),range.r0===0&&range.r1===value.rows.length-1)}
   {command('刪除所選欄','Delete selected columns',()=>action(()=>deleteTracks(value,'column',range.c0,range.c1-range.c0+1)),range.c0===0&&range.c1===value.columns.length-1)}
   {command('清除內容','Clear contents',()=>action(()=>clearCells(value,range)))}
   {command('合併儲存格','Merge cells',()=>action(()=>mergeCells(value,range)),selected.length<2)}
   {command('取消合併儲存格','Unmerge cells',()=>action(()=>unmergeCells(value,range)),!selected.some(c=>c.rowSpan>1||c.columnSpan>1))}
   {command('切割儲存格','Split cell',()=>{setEditing(null);setRows('2');setColumns('2');setSplit(true)},selected.length!==1)}
   {historyControls??<>{command('復原表格編輯','Undo table edit',()=>history(true),!onHistory&&!undo.current.length)}
   {command('重做表格編輯','Redo table edit',()=>history(false),!onHistory&&!redo.current.length)}</>}
   {command('完成','Done',()=>{onCommit?.(value);onDone()})}</ToolbarPages>
   {split&&<form className="table-split-form" onSubmit={e=>{e.preventDefault();action(()=>splitCell(value,selected[0],Number(rows),Number(columns)))}}><label>{l('切割列數','Split rows')}<input type="number" min="1" max="20" required value={rows} onChange={e=>setRows(e.target.value)}/></label><label>{l('切割欄數','Split columns')}<input type="number" min="1" max="20" required value={columns} onChange={e=>setColumns(e.target.value)}/></label><button type="submit">{l('套用切割','Apply split')}</button><button type="button" onClick={()=>setSplit(false)}>{l('取消切割','Cancel split')}</button></form>}
   {error&&<p role="alert">{error}</p>}
  </div>
 return <div ref={host} tabIndex={-1} className="table-grid-editor" onKeyDown={e=>{
  if(disabled||e.nativeEvent.isComposing)return
  if(e.key==='Escape'&&editing){e.preventDefault();e.stopPropagation();onCommit?.(value);setEditing(null)}
  else if((e.ctrlKey||e.metaKey)&&['z','y'].includes(e.key.toLowerCase())){e.preventDefault();e.stopPropagation();history(e.key.toLowerCase()==='z'&&!e.shiftKey)}
  else if(e.target instanceof HTMLTextAreaElement&&e.key==='Enter'&&e.altKey){
   e.preventDefault();const t=e.target,start=t.selectionStart,end=t.selectionEnd,c=value.cells.find(c=>key(c)===t.dataset.cell)!
   const text=c.text.slice(0,start)+'\n'+c.text.slice(end);if(text.length>2000)return
   onChange({...value,cells:value.cells.map(cell=>cell===c?{...cell,text}:cell)})
   requestAnimationFrame(()=>t.setSelectionRange(start+1,start+1))
  }
  else if((e.target instanceof HTMLTextAreaElement||e.target===e.currentTarget)&&['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Enter'].includes(e.key)&&!e.ctrlKey&&!e.metaKey&&!e.altKey){
   e.preventDefault();e.stopPropagation();onCommit?.(value)
   const c=value.cells.find(c=>key(c)===editing)??selected[0];if(!c)return
   let r=c.row,col=c.column
   if(e.key==='ArrowUp'||(e.key==='Enter'&&e.shiftKey))r--
   if(e.key==='ArrowDown'||(e.key==='Enter'&&!e.shiftKey))r+=c.rowSpan
   if(e.key==='ArrowLeft')col--
   if(e.key==='ArrowRight')col+=c.columnSpan
   const next=value.cells.find(c=>r>=c.row&&r<c.row+c.rowSpan&&col>=c.column&&col<c.column+c.columnSpan)
   if(next){select({r0:next.row,r1:next.row,c0:next.column,c1:next.column});setEditing(key(next))}
  }
  else if(e.key==='Delete'&&!editing){e.preventDefault();action(()=>clearCells(value,range))}
 }}>
  {commandsTarget===undefined?commands:commandsTarget?createPortal(commands,commandsTarget):null}
  <div className="table-column-headers">{value.columns.map((w,c)=><button key={c} aria-label={l(`選取第 ${c+1} 欄`,`Select column ${c+1}`)} style={{left:`${offset(value.columns,c)}%`,width:`${w*100}%`}} onClick={()=>select({r0:0,r1:value.rows.length-1,c0:c,c1:c})}>{c+1}</button>)}</div>
  <div className="table-row-headers" style={{height}}>{value.rows.map((h,r)=><button key={r} aria-label={l(`選取第 ${r+1} 列`,`Select row ${r+1}`)} style={{top:`${offset(value.rows,r)}%`,height:`${h*100}%`}} onClick={()=>select({r0:r,r1:r,c0:0,c1:value.columns.length-1})}>{r+1}</button>)}</div>
  <table aria-label={l('可編輯表格','Editable table')} style={{height}}><colgroup>{value.columns.map((w,c)=><col key={c} style={{width:`${w*100}%`}}/>)}</colgroup><tbody>{value.rows.map((h,r)=><tr key={r} style={{height:`${h*100}%`}}>{value.cells.filter(c=>c.row===r).sort((a,b)=>a.column-b.column).map(c=>{const style=cellStyle(value,c);return <td key={key(c)} rowSpan={c.rowSpan} colSpan={c.columnSpan} style={{backgroundColor:style.backgroundColor,borderColor:style.borderColor}} data-selected={intersects(c,range)} aria-selected={intersects(c,range)} onPointerDown={e=>{
   if(e.button!==0||disabled)return;drag.current={r:c.row,c:c.column};if(editing===key(c))return;e.preventDefault();select({r0:c.row,r1:c.row,c0:c.column,c1:c.column})
  }} onPointerEnter={()=>{const a=drag.current;if(a&&(a.r!==c.row||a.c!==c.column)){setEditing(null);setSelection(expandRange(value,{r0:Math.min(a.r,c.row),r1:Math.max(a.r,c.row+c.rowSpan-1),c0:Math.min(a.c,c.column),c1:Math.max(a.c,c.column+c.columnSpan-1)}))}}} onDoubleClick={()=>{select({r0:c.row,r1:c.row,c0:c.column,c1:c.column});setEditing(key(c))}}>
   <textarea data-cell={key(c)} aria-label={l(`第 ${c.row+1} 列第 ${c.column+1} 欄`,`Row ${c.row+1}, column ${c.column+1}`)} readOnly={editing!==key(c)||disabled} maxLength={2000} value={c.text} style={{fontSize:style.fontSize*zoom,fontFamily:TABLE_FONTS[style.fontFamily],color:style.textColor,fontWeight:style.bold?700:400,fontStyle:style.italic?'italic':'normal',textAlign:style.align,lineHeight:1.2,pointerEvents:editing===key(c)?'auto':'none'}} onBlur={()=>onCommit?.(value)} onChange={e=>onChange({...value,cells:value.cells.map(cell=>cell===c?{...cell,text:e.target.value}:cell)})}/>
  </td>})}</tr>)}</tbody></table>
 </div>
}
