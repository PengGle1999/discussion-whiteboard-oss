import {useEffect,useState,type RefObject} from 'react'
import {CaptureUpdateAction} from '@excalidraw/excalidraw'
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types'
import {cellStyle,type TableStyle} from '../board/tableData'
import {readTable,buildTable,type TablePlan} from './tablePlan'
import {formatCells,intersects,tableGeometry,type TableCellSelection,type TableFormatRequest} from './tableOperations'
import {rasterTable} from './tableRaster'

export function TableAppearance({api,disabled,en,selection,root,editing=false}:{root?:RefObject<HTMLElement|null>;editing?:boolean;selection?:TableCellSelection|null;api:RefObject<ExcalidrawImperativeAPI|null>;disabled:boolean;en:boolean}){
 const [whole,setWhole]=useState(false)
 const [table,setTable]=useState<TablePlan|null>(null),[size,setSize]=useState('20'),[error,setError]=useState('')
 const l=(zh:string,english:string)=>en?english:zh
 useEffect(()=>{const editor=api.current;if(!editor)return
  const refresh=()=>{const next=readTable(editor.getSceneElements(),editor.getAppState().selectedElementIds);setTable(next?.single?next:null)}
  refresh();return editor.onChange?.(refresh)
 },[api])
 const hasRange=!!table?.single&&selection?.id===table.single.id
 const stale=!!hasRange&&selection!.geometry!==tableGeometry(table!.document!)
 const range=hasRange&&!whole?selection!.range:null
 const cells=table?.document?.cells.filter(c=>!range||intersects(c,range))??[]
 const styles=cells.map(c=>cellStyle(table!.document!,c))
 const style=styles[0]
 const mixedSize=styles.some(s=>s.fontSize!==style?.fontSize)
 useEffect(()=>{setSize(mixedSize?'':String(style?.fontSize??20))},[style?.fontSize,mixedSize,selection,whole])
 useEffect(()=>setWhole(false),[selection?.id,selection?.range])
 if(!table?.single||!style)return null
 const apply=(patch:Partial<TableStyle>)=>{
  const editor=api.current;if(!editor||disabled||editor.getAppState().viewModeEnabled)return
  const elements=editor.getSceneElementsIncludingDeleted(),latest=readTable(elements,editor.getAppState().selectedElementIds)
  if(!latest?.single||latest.single.id!==table.single!.id||latest.single.version!==table.single!.version||latest.single.versionNonce!==table.single!.versionNonce){setError(l('表格已變更，請重新選取後調整。','Table changed. Select it again.'));return}
  if(range&&(stale||tableGeometry(latest.document!)!==selection!.geometry)){setError(l('儲存格範圍已變更，請重新選取。','Cell range changed. Select it again.'));return}
  try{
   const d=latest.document!,target=range??{r0:0,c0:0,r1:d.rows.length-1,c1:d.columns.length-1}
   if(editing){
    const detail:TableFormatRequest={id:latest.single.id,geometry:tableGeometry(d),range:target,patch,handled:false,ok:false}
    root?.current?.dispatchEvent(new CustomEvent('whiteboard-table-format',{detail}))
    if(!detail.handled||!detail.ok){setError(l('格式未能套用，請確認表格編輯提示。','Could not apply format. Check the table editor.'));return}
    setTable(readTable(editor.getSceneElements(),editor.getAppState().selectedElementIds));setError('');return
   }
   const document=formatCells(d,target,patch)
   if(JSON.stringify(document)===JSON.stringify(d))return
   const file=rasterTable(document,latest.single),result=buildTable(elements,latest.values,latest,latest,file.id,document)
   editor.addFiles([file]);editor.updateScene({elements:result.elements,captureUpdate:CaptureUpdateAction.IMMEDIATELY,historySource:{actor:'human',operationId:crypto.randomUUID()}})
   setTable(readTable(result.elements,result.ids));setError('')
  }catch{setError(l('表格樣式未能保存，請重試。','Could not save table style. Try again.'))}
 }
 const locked=disabled||(!!range&&stale)||!!api.current?.getAppState().viewModeEnabled
 return <div className="table-appearance" role="group" aria-label={l('儲存格樣式','Cell styles')}>
  <select aria-label={l('格式套用範圍','Formatting scope')} title={l('編輯表格中選格，再切回此頁調整格式','Select cells in Table editing, then return here to format')} value={range?'selection':'all'} onChange={e=>setWhole(e.target.value==='all')}><option value="selection" disabled={!hasRange}>{l(`已選 ${cells.length} 格`,'Selected cells')}</option><option value="all">{l('整張表格','Whole table')}</option></select>
  <select title={l('字型','Font')} aria-label={l('表格字型','Table font')} disabled={locked} value={style.fontFamily} onChange={e=>apply({fontFamily:e.target.value as TableStyle['fontFamily']})}><option value="sans">{l('微軟正黑體','Microsoft JhengHei')}</option><option value="serif">{l('新細明體','PMingLiU')}</option><option value="mono">{'Consolas'}</option></select>
  <input type="number" min="8" max="144" step="1" title={l('字級','Font size')} aria-label={l('表格字級','Table font size')} disabled={locked} placeholder={mixedSize?l('混合','Mixed'):undefined} value={size} onChange={e=>{setSize(e.target.value);const n=Number(e.target.value);if(e.target.value&&Number.isInteger(n)&&n>=8&&n<=144)apply({fontSize:n})}} onBlur={()=>setSize(mixedSize?'':String(style.fontSize))}/>
  <button title={l('粗體','Bold')} aria-label={l('表格粗體','Table bold')} aria-pressed={styles.every(s=>s.bold)?true:styles.some(s=>s.bold)?'mixed':false} disabled={locked} onClick={()=>apply({bold:!styles.every(s=>s.bold)})}><b>B</b></button>
  <button title={l('斜體','Italic')} aria-label={l('表格斜體','Table italic')} aria-pressed={styles.every(s=>s.italic)?true:styles.some(s=>s.italic)?'mixed':false} disabled={locked} onClick={()=>apply({italic:!styles.every(s=>s.italic)})}><i>I</i></button>
  {([['textColor','字色','Text color'],['backgroundColor','底色','Background color'],['borderColor','框線','Border color']] as const).map(([key,zh,english])=><label key={key} title={l(zh+'',english+'')}><span>{l(zh,english)}</span><input type="color" aria-label={l('表格'+zh,'Table '+english.toLowerCase())} disabled={locked} value={style[key]} onInput={e=>apply({[key]:e.currentTarget.value})}/></label>)}
  <select title={l('文字對齊','Text alignment')} aria-label={l('表格文字對齊','Table text alignment')} disabled={locked} value={style.align} onChange={e=>apply({align:e.target.value as TableStyle['align']})}><option value="left">{l('靠左','Left')}</option><option value="center">{l('置中','Center')}</option><option value="right">{l('靠右','Right')}</option></select>
  {error&&<span role="alert">{error}</span>}
 </div>
}
