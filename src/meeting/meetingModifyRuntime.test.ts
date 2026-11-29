import {it,expect,vi} from 'vitest';
import {convertToExcalidrawElements} from '@excalidraw/excalidraw';
import {BoardStore} from '../board/boardStore';
import {createMeetingModifyRuntime} from './meetingModifyRuntime';
import {parseBoardModifyInput} from './meetingModifyTypes';
function setup(values=new Map<string,string>(), failure?:'save'|'commit'|'capture'){
 let elements=convertToExcalidrawElements([{type:'rectangle',id:'a',x:0,y:0,width:80,height:60},{type:'rectangle',id:'b',x:300,y:0,width:80,height:60}],{regenerateIds:false});
 let busy:string|null='a',locked=false,saves=0;
 const api={getSceneElementsIncludingDeleted:()=>elements,getFiles:()=>({}),getAppState:()=>({editingTextElement:busy?{id:busy}:null,selectedElementIds:{}}),updateScene:(v:any)=>{elements=v.elements}};
 const saved=vi.fn();
 const recorder={prepare:async()=>({begin(){},captureApplied(){throw Error('capture-failed')},finishApplied:async()=>{},saved})};
 const history={getAiWriteExpectation:()=>({}),applyLocalAiChange:async(_e:any,_o:any,_i:any,apply:any,capture?:()=>void)=>{apply({actor:'ai'});let postCommitError=false;try{capture?.()}catch{postCommitError=true}return {ok:failure!=='commit',postCommitError}}};
 const locks={request:async(_name:any,_options:any,run:any)=>{if(locked)return run(null);locked=true;try{return await run({})}finally{locked=false}}};
 const runtime=createMeetingModifyRuntime({workspaceId:'w',generationId:'g',store:new BoardStore(),api:()=>api as any,history:()=>history as any,undoRecorder:failure==='capture'?recorder:undefined,
  storage:{getItem:k=>values.get(k)??null,setItem:(k,v)=>{values.set(k,v)}},locks:locks as any,available:()=>true,save:async()=>{saves++;if(failure==='save')throw Error('quota');return 'saved'},verifyLatest:async()=>true,run:async op=>op(),changed:()=>{}});
 runtime.handler.setEnabled(true);
 const req=(id:string,op=id)=>parseBoardModifyInput({meetingId:'m',operationId:op,snapshotId:'s',dependencySetIds:['d'],changes:[{id,type:'scene',patch:{x:id==='a'?20:320}}]});
 const context={authorize:()=>true,validate:async()=>()=>true};
 return {runtime,req,context,values,saved,elements:()=>elements,saves:()=>saves,locked:()=>locked,setBusy:(id:string|null)=>{busy=id;runtime.signal()}};
}
it('does not hold the workspace lock while waiting, preserves independent commits, and deduplicates',async()=>{
 const e=setup();const first=e.runtime.handler.execute(e.req('a'),e.context);
 expect(e.runtime.status().waiting).toEqual(['a']);expect(e.locked()).toBe(false);
 const second=await e.runtime.handler.execute(e.req('b'),e.context);expect(second).toMatchObject({status:'saved'});
 e.setBusy(null);expect(await first).toMatchObject({status:'saved'});
 expect(e.elements().map(v=>v.x)).toEqual([20,320]);
 e.setBusy('a');
 expect(await e.runtime.handler.execute(e.req('a'),e.context)).toEqual(await first);expect(e.saves()).toBe(2);
 e.runtime.dispose();
});
it('cancels a waiting modification when consent stops and does not mutate',async()=>{
 const e=setup();const pending=e.runtime.handler.execute(e.req('a'),e.context);e.runtime.handler.setEnabled(false);
 expect(await pending).toMatchObject({status:'rejected',reason:'cancelled'});expect(e.elements()[0].x).toBe(0);expect(e.saves()).toBe(0);
});
it('owner change cannot commit',async()=>{
 const e=setup();e.setBusy(null);e.values.set('discussion-whiteboard:add-owner:v1:w','different-owner');
 expect(await e.runtime.handler.execute(e.req('b'),e.context)).toMatchObject({status:'rejected'});expect(e.saves()).toBe(0);
});
it.each(['save','commit'] as const)('preserves applied changes and refuses to replay after %s uncertainty',async failure=>{
 const e=setup(new Map(),failure);e.setBusy(null);
 const receipt=await e.runtime.handler.execute(e.req('b'),e.context);
 expect(receipt).toMatchObject({status:failure==='save'?'applied-unsaved':'unknown'});
 expect(e.elements()[1].x).toBe(320);
 expect(await e.runtime.handler.execute(e.req('b'),e.context)).toMatchObject({status:receipt!.status,operationId:'b'});
 expect(e.saves()).toBe(failure==='save'?1:0);
});
it('does not save or mark ready when native committed-state capture fails',async()=>{
 const e=setup(new Map(),'capture');e.setBusy(null);
 expect(await e.runtime.handler.execute(e.req('b'),e.context)).toMatchObject({status:'unknown'});
 expect(e.elements()[1].x).toBe(320);expect(e.saves()).toBe(0);expect(e.saved).not.toHaveBeenCalled();
});
it('rechecks related versions after waiting before committing',async()=>{
 const e=setup();const validate=vi.fn(async()=>{throw Error('dependency-changed')});
 const pending=e.runtime.handler.execute(e.req('a'),{authorize:()=>true,validate});e.setBusy(null);
 expect(await pending).toMatchObject({status:'rejected'});expect(validate).toHaveBeenCalled();expect(e.elements()[0].x).toBe(0);
});
it('a second page consent fences the first page instead of adopting its owner token',async()=>{
 const shared=new Map<string,string>();const first=setup(shared),second=setup(shared);
 first.setBusy(null);second.setBusy(null);
 expect(first.runtime.status().enabled).toBe(false);
 expect(await first.runtime.handler.execute(first.req('a'),first.context)).toMatchObject({status:'rejected'});
 expect(await second.runtime.handler.execute(second.req('a'),second.context)).toMatchObject({status:'saved'});
});
