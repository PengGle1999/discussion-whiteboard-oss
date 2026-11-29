import {CaptureUpdateAction} from '@excalidraw/excalidraw';
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types';
import type {BoardStore} from '../board/boardStore';
import type {createEditorHistoryAdapter} from '../editor/editorHistoryAdapter';
import {createMeetingAddController,type AddReceipt} from './meetingAddController';
import {createStoredAddLedger,digestAddition} from './meetingAddLedger';
import {createModificationWaiter} from './meetingModifyWaiter';
import {modificationClosure,planSceneModification} from './meetingModifyElements';
import type {BoardModifyInput} from './meetingModifyTypes';
import {meetingAdditionLockName} from './meetingAdditionFence';
import type {UndoRecorder,UndoTicket} from './meetingUndoRecorder';
export type ModificationContext={authorize():boolean;validate():Promise<()=>boolean>};
export function createMeetingModifyRuntime(options:{
 workspaceId:string;generationId:string;store:BoardStore;api():ExcalidrawImperativeAPI|null;history():ReturnType<typeof createEditorHistoryAdapter>|null;
 storage:Pick<Storage,'getItem'|'setItem'>;locks?:Pick<LockManager,'request'>;ownerToken?:string;available():boolean;
 undoRecorder?:UndoRecorder;
 save():Promise<string>;verifyLatest():Promise<boolean>;run<T>(op:()=>Promise<T>):Promise<T>;changed():void;
}){
 const ledger=createStoredAddLedger(options.storage,JSON.stringify(['modify',options.workspaceId,options.generationId]));
 const fenceKey=`discussion-whiteboard:add-owner:v1:${encodeURIComponent(options.workspaceId)}`;
 const token=options.ownerToken??crypto.randomUUID();
 let enabled=false,stopped=false,epoch=0,lastResult:Pick<AddReceipt,'operationId'|'status'|'reason'>|null=null;
 // The transport has two active slots: leave one available for unrelated work.
 const waiter=createModificationWaiter({maxPending:1,timeoutMs:25000,changed:options.changed});
 const owned=()=>{try{return enabled&&!stopped&&options.available()&&!!token&&options.storage.getItem(fenceKey)===token}catch{return false}};
 const roots=(i:BoardModifyInput)=>i.changes.flatMap(c=>[c.id,c.patch.startId,c.patch.endId].filter((v):v is string=>typeof v==='string'));
 const busy=(input:BoardModifyInput)=>{
  const api=options.api();if(!api)return true;
  const state=api.getAppState();
  const affected=new Set(modificationClosure(api.getSceneElementsIncludingDeleted(),roots(input)));
  const occupied=[state.newElement?.id,state.resizingElement?.id,state.multiElement?.id,state.editingTextElement?.id,state.editingLinearElement?.elementId,state.croppingElementId,...(state.selectedElementsAreBeingDragged?Object.keys(state.selectedElementIds):[])].filter(Boolean);
  return occupied.some(id=>affected.has(id!));
 };
 const fingerprint=(input:BoardModifyInput)=>{
  const elements=options.api()?.getSceneElementsIncludingDeleted()??[];
  const ids=new Set(modificationClosure(elements,roots(input)));
  return JSON.stringify({elements:elements.filter(e=>ids.has(e.id)),cards:options.store.getBoard().sourceCards.filter(c=>ids.has(c.id))});
 };
 const handler={
  setEnabled(value:boolean){epoch++;if(!value){enabled=false;waiter.signal();return true}if(stopped||!options.available()||!options.locks)return false;
   try{ledger.read();options.storage.setItem(fenceKey,token);enabled=true;return true}catch{enabled=false;return false}},
  status(operationId?:string){return {enabled:owned(),waiting:waiter.pending(),...(operationId?{receipt:ledger.read().find(r=>r.operationId===operationId)??null}:{lastResult})}},
  captureGuard(input:BoardModifyInput){const before=fingerprint(input);return ()=>owned()&&!busy(input)&&before===fingerprint(input)},
  async execute(input:BoardModifyInput,context:ModificationContext){
   const initialEpoch=epoch;const authorized=()=>owned()&&epoch===initialEpoch&&context.authorize();
   // A historical receipt is read-only and must not wait for a new human gesture.
   if(authorized())try{
    const previous=ledger.read().find(record=>record.operationId===input.operationId);
    if(previous){
     const digest=await digestAddition(input);
     if(!authorized())return {operationId:input.operationId,status:'rejected' as const,reason:'cancelled'};
     lastResult=previous.digest!==digest?{operationId:input.operationId,status:'rejected',reason:'operation-id-conflict'}:
      previous.status==='prepared'?{...previous,status:'unknown',reason:'interrupted-operation'}:previous;
     options.changed();return lastResult;
    }
   }catch{return {operationId:input.operationId,status:'rejected' as const,reason:'ledger-unavailable'}}
   const ready=await waiter.wait(input.operationId,authorized,()=>busy(input));
   if(ready!=='ready'){lastResult={operationId:input.operationId,status:'rejected',reason:ready};options.changed();return lastResult}
   let undoTicket:UndoTicket|undefined;
   const controller=createMeetingAddController<BoardModifyInput>({
    ledger,authorize:authorized,now:Date.now,digest:digestAddition,maxRecords:128,
    exclusive:async operation=>{
     if(!options.locks)throw Error('locks-unavailable');
     return options.locks.request(meetingAdditionLockName(options.workspaceId),{ifAvailable:true},async lock=>{
      if(!lock)throw Error('workspace-busy');
      return options.run(async()=>{if(!await options.verifyLatest())throw Error('workspace-changed-reload-required');return operation()});
     });
    },
    validate:context.validate,save:async()=>{const id=await options.save();undoTicket?.saved();return id},
    prepare:async()=>{
     // Preparation validates shape legality, but never captures a whole-board commit payload.
     const api=options.api();if(!api||!options.history())throw Error('editor-unavailable');
     const preparedPlan=planSceneModification(api.getSceneElementsIncludingDeleted(),input);
     for(const c of input.changes)if(c.type==='source-card'&&!options.store.getSourceCard(c.id))throw Error('missing-source-card');
     const predictedBoard=options.store.getBoard();
     for(const c of input.changes)if(c.type==='source-card'){
      const card=predictedBoard.sourceCards.find(card=>card.id===c.id)!;card.position={...card.position,...c.patch};
     }
     undoTicket=await options.undoRecorder?.prepare('modify',input.operationId,{elements:preparedPlan.elements,board:predictedBoard,files:api.getFiles()});
     return {rollback:async()=>{},commit:async()=>{
      if(!authorized()||busy(input))throw Error('modification-cancelled');
      const plan=planSceneModification(api.getSceneElementsIncludingDeleted(),input);
      const cardChanges=input.changes.filter(c=>c.type==='source-card');
      const updateCards=()=>{for(const c of cardChanges)options.store.moveSourceCard(c.id,c.patch)};
      undoTicket?.begin();
      if(plan.affectedIds.length){
       const history=options.history()!;
       const result=await history.applyLocalAiChange(history.getAiWriteExpectation(),input.operationId,{elements:plan.affectedIds.map(id=>({id,kind:'updated' as const,fields:[]})),appState:[]},source=>{
        updateCards();api.updateScene({elements:plan.elements,captureUpdate:CaptureUpdateAction.NEVER,historySource:source});
       },()=>undoTicket?.captureApplied());
       if(!result.ok||result.postCommitError)throw Error('modification-commit-unconfirmed');
      }else {updateCards();undoTicket?.captureApplied();}
      await undoTicket?.finishApplied();
      options.changed();return {status:'applied' as const,elementIds:[...plan.affectedIds,...cardChanges.map(c=>c.id)],materialIds:[]};
     }};
    }
   });
   try{lastResult=await controller.execute(input)}catch{lastResult={operationId:input.operationId,status:'rejected',reason:'workspace-busy'}}
   options.changed();return lastResult;
  },
 };
 return {handler,signal:waiter.signal,status:()=>({enabled:owned(),waiting:waiter.pending(),lastResult}),dispose(){enabled=false;stopped=true;epoch++;waiter.dispose()}};
}
