import {expect,it} from 'vitest';
import {convertToExcalidrawElements,newElementWith} from '@excalidraw/excalidraw';
import {BoardStore} from '../board/boardStore';
import {buildUndoRecord} from './meetingUndoJournal';
import {createMeetingUndoRuntime} from './meetingUndoRuntime';
import {createUndoRecorder} from './meetingUndoRecorder';
async function setup(fail?:'save'|'commit'){
 const store=new BoardStore(),values=new Map<string,string>();let saves=0,allowed=true,busy=false;
 const before=convertToExcalidrawElements([{id:'a',type:'rectangle',x:0,y:0,width:80,height:80}],{regenerateIds:false});
 let elements=[newElementWith(before[0],{x:100})];
 const api={getSceneElementsIncludingDeleted:()=>elements,getFiles:()=>({}),updateScene:(next:any)=>{elements=next.elements}};
 const history={getAiWriteExpectation:()=>({}),applyLocalAiChange:async(_e:any,_id:any,_impact:any,apply:any)=>{apply({actor:'ai'});return {ok:fail!=='commit'}}};
 const runtime=createMeetingUndoRuntime({workspaceId:'w',generationId:'g',ownerToken:'owner',store,api:()=>api as any,history:()=>history as any,
  storage:{getItem:k=>values.get(k)??null,setItem:(k,v)=>{values.set(k,v)}},locks:{request:async(_n:any,_o:any,run:any)=>run(busy?null:{})} as any,
  available:()=>allowed,verifyLatest:async()=>true,save:async()=>{saves++;if(fail==='save')throw Error('quota');return 'saved'},run:async op=>op(),changed:()=>{}});
 const record=await buildUndoRecord('modify','one',{elements:before,board:store.getBoard(),files:{}},{elements,board:store.getBoard(),files:{}});
 runtime.journal.insert(record);runtime.journal.mark(record.id,'ready');
 return {runtime,values,store,before,get:()=>elements,set:(e:typeof elements)=>{elements=e},saves:()=>saves,block:()=>{allowed=false},busy:()=>{busy=true}};
}
it('preview is read-only; explicit confirmation saves once and cannot replay',async()=>{
 const s=await setup(),raw=JSON.stringify([...s.values]);
 const p=await s.runtime.preview('modify:one');
 expect(s.get()[0].x).toBe(100);expect(JSON.stringify([...s.values])).toBe(raw);
 expect(await s.runtime.confirm(p.token)).toEqual({status:'saved'});expect(s.get()[0].x).toBe(0);
 expect(await s.runtime.confirm(p.token)).toMatchObject({status:'rejected'});expect(s.saves()).toBe(1);
 expect(s.runtime.list().records[0].status).toBe('undone');
});
it('a changed target after preview rejects atomically and keeps its newer contents',async()=>{
 const s=await setup(),p=await s.runtime.preview('modify:one');
 s.set([newElementWith(s.get()[0],{x:200})]);
 expect(await s.runtime.confirm(p.token)).toMatchObject({status:'rejected',reason:'batch-conflict'});
 expect(s.get()[0].x).toBe(200);expect(s.saves()).toBe(0);
});
it('rejects a preview after another page claims the owner fence',async()=>{
 const s=await setup(),p=await s.runtime.preview('modify:one');
 s.values.set('discussion-whiteboard:add-owner:v1:w','other-page');
 expect(await s.runtime.confirm(p.token)).toMatchObject({status:'rejected'});
 expect(s.values.get('discussion-whiteboard:add-owner:v1:w')).toBe('other-page');
 expect(s.get()[0].x).toBe(100);expect(s.saves()).toBe(0);
});
it('cancel, authority loss, and a competing writer never mutate',async()=>{
 for(const how of ['cancel','block','busy'] as const){
  const s=await setup(),p=await s.runtime.preview('modify:one');
  if(how==='cancel')s.runtime.cancel();else s[how]();
  expect(await s.runtime.confirm(p.token)).toMatchObject({status:'rejected'});expect(s.get()[0].x).toBe(100);
 }
});
it.each(['save','commit'] as const)('marks %s uncertainty without replaying or rolling back applied content',async fail=>{
 const s=await setup(fail),p=await s.runtime.preview('modify:one');
 expect(await s.runtime.confirm(p.token)).toMatchObject({status:fail==='save'?'applied-unsaved':'unknown'});
 expect(s.get()[0].x).toBe(0);
 await expect(s.runtime.preview('modify:one')).rejects.toThrow('batch-not-ready');
});
it('recorder writes ahead, captures real versions, requires save, and rejects storage failure before mutation',async()=>{
 const s=await setup();let elements=s.before;
 const get=()=>({elements,board:s.store.getBoard(),files:{}});
 const recorder=createUndoRecorder(s.runtime.journal,get);
 const after=[newElementWith(elements[0],{x:40})];
 const ticket=await recorder.prepare('modify','two',{...get(),elements:after});
 ticket.begin();expect(s.runtime.journal.read().find(r=>r.operationId==='two')?.status).toBe('recording');
 elements=after;ticket.captureApplied();await ticket.finishApplied();ticket.saved();
 expect(s.runtime.journal.read().find(r=>r.operationId==='two')?.status).toBe('ready');
 const failed=createUndoRecorder({...s.runtime.journal,insert(){throw Error('quota')}},get);
 const t=await failed.prepare('modify','three',{...get(),elements:[newElementWith(elements[0],{x:50})]});
 expect(()=>t.begin()).toThrow('quota');expect(elements[0].x).toBe(40);
});
