import {expect,it} from 'vitest';
import {convertToExcalidrawElements,newElementWith} from '@excalidraw/excalidraw';
import {BoardStore} from '../board/boardStore';
import {createUndoJournal,buildUndoRecord,planBatchUndo} from './meetingUndoJournal';
const scene=()=>convertToExcalidrawElements([{id:'a',type:'rectangle',x:0,y:0,width:80,height:80},{id:'b',type:'rectangle',x:300,y:0,width:80,height:80}],{regenerateIds:false});
const state=(elements=scene())=>({elements,board:new BoardStore().getBoard(),files:{}});
it('restores one modification while retaining unrelated human edits, across journal reload',async()=>{
 const before=state();const after=state([newElementWith(before.elements[0],{x:90}),before.elements[1]]);
 const record=await buildUndoRecord('modify','one',before,after);
 const values=new Map<string,string>(), storage={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{values.set(k,v)}};
 const journal=createUndoJournal(storage,'w','g');journal.insert(record);journal.mark(record.id,'ready');
 const fresh=createUndoJournal(storage,'w','g').read()[0];
 const current=state([after.elements[0],newElementWith(after.elements[1],{y:200})]);
 const plan=await planBatchUndo(fresh,current);
 expect(plan.elements[0].x).toBe(0);expect(plan.elements[1]).toBe(current.elements[1]);
 expect(plan.elements[0].version).toBeGreaterThan(after.elements[0].version);
});
it('rejects the whole batch when a target changes, including edit-back versions',async()=>{
 const before=state(),after=state([newElementWith(before.elements[0],{x:90}),before.elements[1]]);
 const r={...await buildUndoRecord('modify','one',before,after),status:'ready' as const};
 await expect(planBatchUndo(r,state([newElementWith(newElementWith(after.elements[0],{x:100}),{x:90}),after.elements[1]]))).rejects.toThrow('batch-conflict');
});
it('rejects a newly attached relation instead of leaving dangling bindings',async()=>{
 const before=state(),after=state([newElementWith(before.elements[0],{x:90}),before.elements[1]]);
 const r={...await buildUndoRecord('modify','one',before,after),status:'ready' as const};
 const arrow=convertToExcalidrawElements([{id:'arrow',type:'arrow',x:0,y:0,points:[[0,0],[100,100]]}],{regenerateIds:false})[0];
 const current=state([{...after.elements[0],boundElements:[{id:'arrow',type:'arrow'}]} as any,after.elements[1],{...arrow,index:'a2',startBinding:{elementId:'a',focus:0,gap:1}} as any]);
 await expect(planBatchUndo(r,current)).rejects.toThrow('batch-conflict');
});
it('withdraws added objects with tombstones and never drops unrelated objects',async()=>{
 const before=state([]),after=state();
 const r={...await buildUndoRecord('add','one',before,after),status:'ready' as const};
 const p=await planBatchUndo(r,after);
 expect(p.elements.every(e=>e.isDeleted)).toBe(true);expect(p.board.attachments).toEqual(after.board.attachments);
});
it('accepts the native reload normalization of an empty binding list without ignoring versions',async()=>{
 const before=state([]),after=state(scene().map(e=>({...e,boundElements:null})));
 const r={...await buildUndoRecord('add','reload',before,after),status:'ready' as const};
 const restored=state(after.elements.map(e=>({...e,boundElements:[]})));
 expect((await planBatchUndo(r,restored)).elements.every(e=>e.isDeleted)).toBe(true);
 await expect(planBatchUndo(r,state(restored.elements.map(e=>newElementWith(e,{x:e.x+1}))))).rejects.toThrow('batch-conflict');
});
it('rejects invalid display timestamps and more than 256 related objects',async()=>{
 const r=await buildUndoRecord('add','one',state([]),state());
 const journal=createUndoJournal({getItem:()=>JSON.stringify([{...r,eventTime:Number.MAX_SAFE_INTEGER,writtenTime:Number.MAX_SAFE_INTEGER}]),setItem(){}},'w','g');
 expect(()=>journal.read()).toThrow('undo-journal-invalid');
 const group=convertToExcalidrawElements(Array.from({length:257},(_,i)=>({id:'g'+i,type:'rectangle' as const,x:i*90,y:0,width:80,height:80,groupIds:['shared']})),{regenerateIds:false});
 const before=state(group),after=state([newElementWith(group[0],{y:10}),...group.slice(1)]);
 await expect(buildUndoRecord('modify','large',before,after)).rejects.toThrow('undo-batch-limit');
});
it('rejects malformed and oversized journal data, and keeps generation scopes separate',()=>{
 const m=new Map<string,string>();const s={getItem:(k:string)=>m.get(k)??null,setItem:(k:string,v:string)=>{m.set(k,v)}};
 const j=createUndoJournal(s,'w','g');
 expect(j.read()).toEqual([]);m.set(j.key,'[{"id":"fake"}]');expect(()=>j.read()).toThrow();
 expect(createUndoJournal(s,'w','other').read()).toEqual([]);
 m.set(j.key,' '.repeat(4*1024*1024+1));expect(()=>j.read()).toThrow('undo-journal-limit');
});
