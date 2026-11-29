import {newElementWith} from '@excalidraw/excalidraw';
import type {ExcalidrawElement} from '@excalidraw/excalidraw/element/types';
import type {BoardState} from '../board/boardStore';
import type {SourceCard} from '../attachments/attachmentTypes';
import {prepareWorkspaceSnapshot} from '../board/workspaceCodec';
import {digestAddition} from './meetingAddLedger';

export type UndoState={elements:readonly ExcalidrawElement[];board:BoardState;files:Record<string,any>};
export type UndoStatus='recording'|'ready'|'undoing'|'undone'|'applied-unsaved'|'unknown';
export type UndoRecord={
 id:string;kind:'add'|'modify';operationId:string;eventTime:number;writtenTime:number;status:UndoStatus;
 sceneIds:string[];cardIds:string[];before:ExcalidrawElement[];beforeCards:SourceCard[];
 after:ExcalidrawElement[];afterCards:SourceCard[];guard:string;fileHashes:Record<string,string>;
};
const LIMIT=4*1024*1024, BATCH_LIMIT=256*1024, MAX=128;
const statuses=new Set(['recording','ready','undoing','undone','applied-unsaved','unknown']);
/** Stable comparisons retain versions, but are independent of JSON property order. */
export function undoKey(value:unknown):string {
 if(Array.isArray(value))return '['+value.map(undoKey).join(',')+']';
 if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+undoKey((value as any)[k])).join(',')+'}';
 return JSON.stringify(value)??'null';
}
export function canonicalUndoState(state:UndoState):UndoState {
 const body=prepareWorkspaceSnapshot({elements:state.elements,boardState:state.board,files:state.files,appState:{
  viewBackgroundColor:'#ffffff',gridSize:null,gridStep:5,gridModeEnabled:false,zenModeEnabled:false,
  viewModeEnabled:false,scrollX:0,scrollY:0,zoom:{value:1},theme:'light'},
  reason:'autosave',snapshotId:'undo-validation',parentSnapshotId:null,sequence:0,now:new Date(0)}).body;
 // Native restore turns null bindings into []; both mean no relation. Retain
 // every version and actual binding so later edits still invalidate the batch.
 const elements=(body.scene.elements as unknown as ExcalidrawElement[]).map(e=>({...e,boundElements:e.boundElements?.length?e.boundElements:null}));
 return {elements,board:body.boardState,files:body.scene.files};
}
function links(e:any):string[]{return [e.containerId,e.frameId,e.startBinding?.elementId,e.endBinding?.elementId,
 ...(e.boundElements??[]).map((v:any)=>v.id),...(e.groupIds??[]).map((id:string)=>'group:'+id)].filter(Boolean)}
function closure(elements:readonly ExcalidrawElement[],roots:readonly string[]){
 const ids=new Set(roots);let changed=true;
 while(changed){changed=false;for(const e of elements){if(e.isDeleted&&!ids.has(e.id))continue;
  const refs=links(e);if(ids.has(e.id)||refs.some(id=>ids.has(id)))for(const id of [e.id,...refs])if(!ids.has(id)){ids.add(id);changed=true}
 }}
 return elements.filter(e=>ids.has(e.id));
}
export function undoProjection(state:UndoState,sceneIds:readonly string[],cardIds:readonly string[]){
 const cards=state.board.sourceCards.filter(c=>cardIds.includes(c.id));
 const sourceIds=new Set([...cardIds,...cards.map(c=>c.attachmentId)]);
 return {elements:closure(state.elements,sceneIds),cards,
  selections:state.board.selections.filter(s=>sourceIds.has(s.sourceCardId)),
  keypoints:state.board.elements.filter(c=>c.sourceIds.some(id=>sourceIds.has(id))),
  attachments:state.board.attachments.filter(a=>sourceIds.has(a.id))};
}
async function fileHashes(state:UndoState,elements:readonly ExcalidrawElement[]){
 const result:Record<string,string>={};
 for(const e of elements)if(e.type==='image'&&e.fileId) {
  const f=state.files[e.fileId];if(!f)throw Error('batch-file-missing');
  // Retrieval time is a cache observation, not a content mutation.
  result[e.fileId]=await digestAddition({id:f.id,mimeType:f.mimeType,dataURL:f.dataURL,created:f.created,version:f.version??null});
 }
 return result;
}
function changedIds<T extends {id:string}>(a:readonly T[],b:readonly T[]){
 const old=new Map(a.map(e=>[e.id,e]));return b.filter(e=>undoKey(e)!==undoKey(old.get(e.id))).map(e=>e.id);
}
export async function buildUndoRecord(kind:'add'|'modify',operationId:string,beforeRaw:UndoState,afterRaw:UndoState,targets?:Pick<UndoRecord,'sceneIds'|'cardIds'>):Promise<UndoRecord>{
 const before=canonicalUndoState(beforeRaw),after=canonicalUndoState(afterRaw);
 const sceneIds=targets?.sceneIds??changedIds(before.elements,after.elements),cardIds=targets?.cardIds??changedIds(before.board.sourceCards,after.board.sourceCards);
 if(!sceneIds.length&&!cardIds.length)throw Error('empty-batch');
 const watched=undoProjection(after,sceneIds,cardIds);
 if(watched.elements.length>256)throw Error('undo-batch-limit');
 const timestamp=Date.now();
 const result:UndoRecord={id:kind+':'+operationId,kind,operationId,eventTime:timestamp,writtenTime:timestamp,status:'recording',
  sceneIds,cardIds,before:before.elements.filter(e=>sceneIds.includes(e.id)),beforeCards:before.board.sourceCards.filter(c=>cardIds.includes(c.id)),
  after:after.elements.filter(e=>sceneIds.includes(e.id)),afterCards:after.board.sourceCards.filter(c=>cardIds.includes(c.id)),
  guard:undoKey(watched),fileHashes:await fileHashes(after,watched.elements)};
 validateRecord(result);return result;
}
function validateRecord(r:any):asserts r is UndoRecord {
 const keys=['id','kind','operationId','eventTime','writtenTime','status','sceneIds','cardIds','before','beforeCards','after','afterCards','guard','fileHashes'];
 if(!r||typeof r!=='object'||Object.keys(r).length!==keys.length||Object.keys(r).some(k=>!keys.includes(k))||
  !['add','modify'].includes(r.kind)||typeof r.operationId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(r.operationId)||
  r.id!==r.kind+':'+r.operationId||!statuses.has(r.status)||!Number.isSafeInteger(r.eventTime)||r.eventTime<0||!Number.isFinite(new Date(r.eventTime).getTime())||
  !Number.isSafeInteger(r.writtenTime)||r.writtenTime<r.eventTime||typeof r.guard!=='string'||!r.fileHashes||Array.isArray(r.fileHashes)||
  typeof r.fileHashes!=='object'||Object.values(r.fileHashes).some(v=>typeof v!=='string'||!/^[a-f0-9]{64}$/.test(v)))throw Error('undo-journal-invalid');
 for(const k of ['sceneIds','cardIds'])if(!Array.isArray(r[k])||r[k].length>256||new Set(r[k]).size!==r[k].length||
  r[k].some((id:unknown)=>typeof id!=='string'||!id||id.length>256))throw Error('undo-journal-invalid');
 for(const [k,ids] of [['before','sceneIds'],['after','sceneIds'],['beforeCards','cardIds'],['afterCards','cardIds']]){
  if(!Array.isArray(r[k])||r[k].length>256||new Set(r[k].map((v:any)=>v?.id)).size!==r[k].length||
   r[k].some((v:any)=>!v||typeof v!=='object'||!r[ids].includes(v.id)))throw Error('undo-journal-invalid');
 }
 if(r.after.length!==r.sceneIds.length||r.afterCards.length!==r.cardIds.length)throw Error('undo-journal-invalid');
 if(new TextEncoder().encode(JSON.stringify(r)).length>BATCH_LIMIT)throw Error('undo-batch-limit');
}
export function createUndoJournal(storage:Pick<Storage,'getItem'|'setItem'>,workspaceId:string,generationId:string){
 const key='discussion-whiteboard:undo:v1:'+encodeURIComponent(JSON.stringify([workspaceId,generationId]));
 const read=():UndoRecord[]=>{
  const raw=storage.getItem(key);if(raw===null)return [];
  if(raw.length>LIMIT||new TextEncoder().encode(raw).length>LIMIT)throw Error('undo-journal-limit');
  const records=JSON.parse(raw);
  if(!Array.isArray(records)||records.length>MAX||new Set(records.map(r=>r?.id)).size!==records.length)throw Error('undo-journal-invalid');
  records.forEach(validateRecord);return records;
 };
 const write=(records:UndoRecord[])=>{
  records.forEach(validateRecord);const raw=JSON.stringify(records);
  if(records.length>MAX||new TextEncoder().encode(raw).length>LIMIT)throw Error('undo-journal-limit');
  storage.setItem(key,raw);
 };
 return {key,read,
  insert(record:UndoRecord){const records=read();if(records.some(r=>r.id===record.id))throw Error('undo-record-exists');write([...records,record])},
  replace(record:UndoRecord){const records=read();if(!records.some(r=>r.id===record.id))throw Error('undo-record-missing');write(records.map(r=>r.id===record.id?record:r))},
  mark(id:string,status:UndoStatus){const records=read();const r=records.find(r=>r.id===id);if(!r)throw Error('undo-record-missing');
   write(records.map(v=>v.id===id?{...v,status,writtenTime:Math.max(Date.now(),v.eventTime)}:v))}
 };
}
export async function planBatchUndo(record:UndoRecord,currentRaw:UndoState){
 validateRecord(record);if(record.status!=='ready')throw Error('batch-not-ready');
 const current=canonicalUndoState(currentRaw),watched=undoProjection(current,record.sceneIds,record.cardIds);
 if(undoKey(watched)!==record.guard||undoKey(await fileHashes(current,watched.elements))!==undoKey(record.fileHashes))throw Error('batch-conflict');
 const before=new Map(record.before.map(e=>[e.id,e]));
 const elements=currentRaw.elements.map(e=>{
  if(!record.sceneIds.includes(e.id))return e;
  const old=before.get(e.id);
  // Retain the live version and let native history increment it. Never resurrect
  // an old version, or capture this external write in the user's Undo stack.
  if(!old)return newElementWith(e,{isDeleted:true});
  const {version:_v,versionNonce:_n,updated:_u,...fields}=old;
  return newElementWith(e,fields);
 });
 const board=structuredClone(current.board),oldCards=new Map(record.beforeCards.map(c=>[c.id,c]));
 const removed=record.cardIds.filter(id=>!oldCards.has(id));
 if(board.selections.some(s=>removed.includes(s.sourceCardId))||board.elements.some(c=>c.sourceIds.some(id=>removed.includes(id))))throw Error('batch-conflict');
 board.sourceCards=board.sourceCards.flatMap(c=>!record.cardIds.includes(c.id)?[c]:oldCards.has(c.id)?[structuredClone(oldCards.get(c.id)!)]:[]);
 // Metadata, bytes, provenance checkpoints and unrelated cards are retained.
 canonicalUndoState({elements,board,files:currentRaw.files});
 return {elements,board};
}
