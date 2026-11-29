import {describe,it,expect,vi} from 'vitest';
import {parseBoardModifyInput} from './meetingModifyTypes';
import {createModificationWaiter} from './meetingModifyWaiter';

const input={meetingId:'m',operationId:'op',snapshotId:'s',dependencySetIds:['d'],changes:[{id:'a',type:'scene',patch:{x:30,text:'new'}}]};
describe('modification boundaries',()=>{
 it('accepts bounded explicit patches, rejects deletion and getters',()=>{
  expect(parseBoardModifyInput(input).changes[0].id).toBe('a');
  expect(()=>parseBoardModifyInput({...input,changes:[{id:'a',type:'scene',patch:{isDeleted:true}}]})).toThrow();
  let read=false;expect(()=>parseBoardModifyInput({...input,changes:[{id:'a',type:'scene',patch:{get x(){read=true;return 2}}}]})).toThrow();expect(read).toBe(false);
  expect(()=>parseBoardModifyInput({...input,changes:[input.changes[0],input.changes[0]]})).toThrow();
 });
 it('waits only for occupied work, allows independent work and cancels before ready',async()=>{
  const waiter=createModificationWaiter({maxPending:4,timeoutMs:1000});let occupied=true,authorized=true;
  const first=waiter.wait('one',()=>authorized,()=>occupied);
  expect(waiter.pending()).toEqual(['one']);
  expect(await waiter.wait('two',()=>true,()=>false)).toBe('ready');
  authorized=false;occupied=false;waiter.signal();expect(await first).toBe('cancelled');expect(waiter.pending()).toEqual([]);
 });
 it('expires without polling the model and wakes on an activity event',async()=>{
  vi.useFakeTimers();try{
   const waiter=createModificationWaiter({maxPending:1,timeoutMs:100});
   const one=waiter.wait('one',()=>true,()=>true);expect(await waiter.wait('two',()=>true,()=>true)).toBe('capacity');
   await vi.advanceTimersByTimeAsync(101);expect(await one).toBe('timed-out');
   let busy=true;const next=waiter.wait('three',()=>true,()=>busy);busy=false;waiter.signal();expect(await next).toBe('ready');
  }finally{vi.useRealTimers()}
 });
});
