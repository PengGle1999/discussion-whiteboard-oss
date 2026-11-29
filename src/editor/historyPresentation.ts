import type {HistoryImpact,HistoryImpactValue} from './historyImpact'
import {tableFromValues,validTableValues} from '../board/tableData'
export type HistoryStep={entryIds:readonly string[];impact:HistoryImpact;hasUnknownSource:boolean}
export type HistoryList={sessionId:string;revision:number;steps:HistoryStep[];truncated:boolean}
export type HistoryInspector={inspect:(direction:'undo'|'redo',limit?:number)=>HistoryList}
export function historyStepKey(step:HistoryStep){return step.entryIds.join('\0')}
function unpack(v:HistoryImpactValue):any {
 if(v.type==='object')return Object.fromEntries(v.entries.map(e=>[e.key,unpack(e.value)]))
 if(v.type==='array')return v.items.map(unpack)
 return 'value'in v?v.value:null
}
export function historyStepLabel(step:HistoryStep,direction:'undo'|'redo',en=false){
 const l=(zh:string,eng:string)=>en?eng:zh,impact=step.impact
 const fields=impact.elements.flatMap(e=>e.fields),paths=fields.map(f=>f.path)
 // Impacts describe the transition, so an undo removal represents an insertion.
 if(impact.elements.some(e=>e.kind===(direction==='undo'?'removed':'added')))return l('新增物件','Insert objects')
 if(impact.elements.some(e=>e.kind===(direction==='undo'?'added':'removed')))return l('刪除物件','Delete objects')
 const deleted=fields.find(f=>f.path==='isDeleted')
 if(deleted)return unpack(direction==='undo'?deleted.before:deleted.after)?l('刪除物件','Delete objects'):l('新增物件','Insert objects')
 for(const f of fields){
  const document=(v:HistoryImpactValue)=>{const raw=unpack(v)?.whiteboardTable;return raw?.version===2&&validTableValues(raw.values)?tableFromValues(raw.values):raw}
  const a=document(f.before),b=document(f.after)
  if(a&&b){
   if(JSON.stringify(a.rows)!==JSON.stringify(b.rows)||JSON.stringify(a.columns)!==JSON.stringify(b.columns)||a.cells?.length!==b.cells?.length)return l('調整表格結構','Change table structure')
   if(a.cells?.some((c:any,i:number)=>c.text!==b.cells?.[i]?.text))return l('編輯儲存格文字','Edit cell text')
   return l('調整儲存格格式','Format cells')
  }
 }
 if(paths.some(p=>['text','originalText'].includes(p)))return l('編輯文字','Edit text')
 if(paths.some(p=>['groupIds'].includes(p)))return l('變更群組','Change groups')
 if(paths.some(p=>['width','height'].includes(p)))return l('調整大小','Resize objects')
 if(paths.some(p=>['x','y'].includes(p)))return l('移動／排列物件','Move / arrange objects')
 if(paths.includes('angle'))return l('旋轉物件','Rotate objects')
 if(paths.includes('index'))return l('調整圖層','Change layer order')
 if(paths.some(p=>/color|font|opacity|fill|stroke|align|roughness/i.test(p)))return l('調整物件格式','Format objects')
 return l('更新畫布','Update canvas')
}
