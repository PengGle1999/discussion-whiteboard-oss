import {CaptureUpdateAction} from '@excalidraw/excalidraw';
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types';
import type {createEditorHistoryAdapter} from '../editor/editorHistoryAdapter';
import type {BoardStore} from '../board/boardStore';
import {createUndoJournal,canonicalUndoState,planBatchUndo,undoKey,type UndoRecord} from './meetingUndoJournal';
import {meetingAdditionLockName} from './meetingAdditionFence';

export type UndoPreview={token:string;batchId:string;sceneCount:number;cardCount:number;kind:'add'|'modify';eventTime:number};
export type UndoResult={status:'saved'|'rejected'|'applied-unsaved'|'unknown';reason?:string};
export function createMeetingUndoRuntime(options:{
 workspaceId:string;generationId:string;ownerToken:string;store:BoardStore;
 api():ExcalidrawImperativeAPI|null;history():ReturnType<typeof createEditorHistoryAdapter>|null;
 storage:Pick<Storage,'getItem'|'setItem'>;locks?:Pick<LockManager,'request'>;
 available():boolean;verifyLatest():Promise<boolean>;save():Promise<string>;
 run<T>(op:()=>Promise<T>):Promise<T>;changed():void;
}){
 const journal=createUndoJournal(options.storage,options.workspaceId,options.generationId);
 const fenceKey='discussion-whiteboard:add-owner:v1:'+encodeURIComponent(options.workspaceId);
 let stopped=false,pending:{view:UndoPreview;recordKey:string;ownerFence:string|null}|null=null;
 const current=()=>{const api=options.api();if(!api)throw Error('editor-unavailable');
  return {elements:api.getSceneElementsIncludingDeleted(),board:options.store.getBoard(),files:api.getFiles()}};
 const available=()=>!stopped&&options.available()&&!!options.history()&&!!options.locks;
 const reason=(error:unknown)=>error instanceof Error?error.message:'undo-unavailable';
 return {
  journal,
  list():{records:UndoRecord[];error?:string}{try{return {records:journal.read().slice().reverse()}}catch(e){return {records:[],error:reason(e)}}},
  cancel(){pending=null},
  dispose(){stopped=true;pending=null},
  async preview(id:string):Promise<UndoPreview>{
   pending=null;if(!available())throw Error('editor-busy-or-unavailable');
   const r=journal.read().find(r=>r.id===id);if(!r)throw Error('batch-not-found');
   const ownerFence=options.storage.getItem(fenceKey);
   await planBatchUndo(r,current());
   if(!available()||options.storage.getItem(fenceKey)!==ownerFence)throw Error('editor-busy-or-unavailable');
   const view={token:crypto.randomUUID(),batchId:id,sceneCount:r.sceneIds.length,cardCount:r.cardIds.length,kind:r.kind,eventTime:r.eventTime};
   pending={view,recordKey:undoKey(r),ownerFence};return view;
  },
  async confirm(token:string):Promise<UndoResult>{
   const prepared=pending;pending=null; // Single-use, including failures.
   if(!prepared||prepared.view.token!==token||!available())return {status:'rejected',reason:'preview-expired'};
   let started=false,applied=false;
   try {
    return await options.locks!.request(meetingAdditionLockName(options.workspaceId),{ifAvailable:true},async lock=>{
     if(!lock)return {status:'rejected' as const,reason:'workspace-busy'};
     return options.run(async()=>{
      if(!available()||!await options.verifyLatest())throw Error('workspace-changed-reload-required');
      // This exact local confirmation is the only mutation entry point; read or
      // general AI modification consent does not invoke batch undo.
      if(options.storage.getItem(fenceKey)!==prepared.ownerFence)throw Error('preview-expired');
      options.storage.setItem(fenceKey,options.ownerToken);
      const valid=()=>available()&&options.storage.getItem(fenceKey)===options.ownerToken;
      const r=journal.read().find(r=>r.id===prepared.view.batchId);
      if(!r||undoKey(r)!==prepared.recordKey)throw Error('preview-expired');
      const live=current(), liveKey=undoKey(canonicalUndoState(live));
      const plan=await planBatchUndo(r,live);
      if(!valid()||undoKey(canonicalUndoState(current()))!==liveKey)throw Error('batch-conflict');
      journal.mark(r.id,'undoing');
      if(!valid())throw Error('undo-authority-changed');
      const api=options.api()!,history=options.history()!;
      started=true;
      const applyCards=()=>options.store.applySourceCardInverse(r.cardIds,r.beforeCards);
      if(r.sceneIds.length){
       const result=await history.applyLocalAiChange(history.getAiWriteExpectation(),'undo-'+crypto.randomUUID(),
        {elements:r.sceneIds.map(id=>({id,kind:'updated' as const,fields:[]})),appState:[]},source=>{
         applyCards();api.updateScene({elements:plan.elements,captureUpdate:CaptureUpdateAction.NEVER,historySource:source});
        });
       if(!result.ok)throw Error('undo-commit-unconfirmed');
      }else applyCards();
      applied=true;options.changed();
      try{await options.save();journal.mark(r.id,'undone');return {status:'saved' as const}}
      catch{try{journal.mark(r.id,'applied-unsaved')}catch{/* undoing remains fail-closed */}return {status:'applied-unsaved' as const,reason:'save-or-journal-failed'}}
     });
    });
   }catch(error){
    if(started)try{journal.mark(prepared.view.batchId,applied?'applied-unsaved':'unknown')}catch{/* preserved write-ahead marker blocks replay */}
    return {status:started?'unknown':'rejected',reason:reason(error)};
   }finally{options.changed()}
  }
 };
}
