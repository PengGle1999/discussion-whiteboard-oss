import {buildUndoRecord,canonicalUndoState,createUndoJournal,undoKey,undoProjection,type UndoState} from './meetingUndoJournal';

export type UndoTicket={
 begin():void;
 captureApplied():void;
 finishApplied():Promise<void>;
 saved():void;
};
export type UndoRecorder={prepare(kind:'add'|'modify',operationId:string,after:UndoState):Promise<UndoTicket>};
/** The write-ahead entry blocks undo until both the real native result and save
 * are confirmed. Interrupted or quota-failed records are never guessed ready. */
export function createUndoRecorder(journal:ReturnType<typeof createUndoJournal>,getState:()=>UndoState):UndoRecorder {
 return {async prepare(kind,operationId,after){
  const before=canonicalUndoState(getState());
  const record=await buildUndoRecord(kind,operationId,before,after);
  const guard=(s:UndoState)=>{
   const p=undoProjection(canonicalUndoState(s),record.sceneIds,record.cardIds);
   const files=Object.fromEntries(p.elements.filter(e=>e.type==='image').map(e=>[(e as any).fileId,s.files[(e as any).fileId]]));
   return undoKey({p,files});
  };
  const beforeKey=guard(before);let applied:UndoState|null=null;
  return {
   begin(){if(guard(getState())!==beforeKey)throw Error('undo-recording-conflict');journal.insert(record)},
   captureApplied(){applied=canonicalUndoState(getState())},
   async finishApplied(){
    if(!applied)throw Error('undo-result-unconfirmed');
    const actual=await buildUndoRecord(kind,operationId,before,applied,record);
    journal.replace({...actual,eventTime:record.eventTime});
   },
   saved(){journal.mark(record.id,'ready')}
  };
 }};
}
