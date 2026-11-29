import { CaptureUpdateAction } from '@excalidraw/excalidraw';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import type { BoardStore } from '../board/boardStore';
import type { AttachmentRepository } from '../attachments/attachmentRepository';
import type { createEditorHistoryAdapter } from '../editor/editorHistoryAdapter';
import type { MeetingAdditionHandler } from './meetingReadHost';
import { createMeetingAddController } from './meetingAddController';
import { createStoredAddLedger, digestAddition } from './meetingAddLedger';
import { createAdditionMaterialStage, prepareAdditionMaterials } from './meetingAddMaterials';
import { buildAdditionElements } from './meetingAddElements';
import type { BoardAddInput } from './meetingAddTypes';
import { meetingAdditionLockName } from './meetingAdditionFence';
import type { UndoRecorder, UndoTicket } from './meetingUndoRecorder';

export function createMeetingAddRuntime(options: Readonly<{
  workspaceId: string; generationId: string; store: BoardStore; repository: AttachmentRepository;
  api(): ExcalidrawImperativeAPI | null;
  history(): ReturnType<typeof createEditorHistoryAdapter> | null;
  storage: Pick<Storage,'getItem'|'setItem'>;
  locks?: Pick<LockManager,'request'>;
  ownerToken?: string;
  undoRecorder?: UndoRecorder;
  available(): boolean;
  captureGuard(): () => boolean;
  save(): Promise<string>;
  verifyLatest(): Promise<boolean>;
  run<T>(operation: () => Promise<T>): Promise<T>;
  changed(): void;
}>) {
  const scope = JSON.stringify([options.workspaceId,options.generationId]);
  const fenceKey = `discussion-whiteboard:add-owner:v1:${encodeURIComponent(options.workspaceId)}`;
  const owner = options.ownerToken ?? crypto.randomUUID();
  const stage = createAdditionMaterialStage();
  const ledger = createStoredAddLedger(options.storage,scope);
  let enabled = false;
  let stopped = false;
  let lastResult: unknown = null;
  const owned = () => {
    try { return !stopped && enabled && options.available() && options.storage.getItem(fenceKey) === owner; }
    catch { return false; }
  };
  const handler: MeetingAdditionHandler = {
    setEnabled(value) {
      if (!value) { enabled=false; stage.clear(); return true; }
      if (stopped || !options.available() || !options.locks) return false;
      try { ledger.read(); options.storage.setItem(fenceKey,owner); enabled=true; return true; }
      catch { enabled=false; return false; }
    },
    status(operationId) {
      return { enabled:owned(), materials:stage.list(), ...(operationId ? {
        receipt: ledger.read().find(record=>record.operationId === operationId) ?? null,
      } : {lastResult}) };
    },
    captureGuard: options.captureGuard,
    async execute(input,context) {
      let materialGuard = () => true;
      let undoTicket: UndoTicket | undefined;
      const controller = createMeetingAddController<BoardAddInput>({
        ledger, authorize:()=>owned() && context.authorize(), now:Date.now, digest:digestAddition, maxRecords:128,
        exclusive: async operation => {
          if (!options.locks) throw new Error('workspace-lock-unavailable');
          return options.locks.request(meetingAdditionLockName(options.workspaceId),{ifAvailable:true},async lock => {
            if (!lock) throw new Error('addition-busy');
            return options.run(async()=>{
              if (!await options.verifyLatest()) throw new Error('workspace-changed-reload-required');
              return operation();
            });
          });
        },
        validate: async () => { const guard=await context.validate(); return ()=>guard() && materialGuard(); },
        save: async () => { const id=await options.save(); undoTicket?.saved(); return id; },
        prepare: async () => {
          const api=options.api(); const history=options.history();
          if (!api || !history) throw new Error('editor-not-ready');
          const board=options.store.getBoard();
          const materialIds=input.items.flatMap(item=>'materialId' in item ? [item.materialId] : []);
          const originalMaterials=JSON.stringify(board.attachments.filter(a=>materialIds.includes(a.id)));
          materialGuard=()=>JSON.stringify(options.store.getBoard().attachments.filter(a=>materialIds.includes(a.id))) === originalMaterials;
          const prepared=await prepareAdditionMaterials(input,{board,stage,repository:options.repository,createId:()=>crypto.randomUUID(),now:()=>new Date()});
          let elements;
          try { elements=buildAdditionElements(input,{createId:()=>crypto.randomUUID(),now:Date.now,imageFiles:prepared.imageFiles}); }
          catch(error) { await prepared.rollback(); throw error; }
          try {
            const predictedBoard=structuredClone(board);
            for(const entry of prepared.imports){
              predictedBoard.attachments.push(entry.metadata);predictedBoard.sourceCards.push(entry.card);
              predictedBoard.checkpoints.push({id:'checkpoint-'+entry.card.id,reason:'source-card-created',eventTime:entry.metadata.importedAt,writeTime:entry.metadata.writtenAt});
            }
            undoTicket=await options.undoRecorder?.prepare('add',input.operationId,{
              elements:[...api.getSceneElementsIncludingDeleted(),...elements],board:predictedBoard,
              files:{...api.getFiles(),...Object.fromEntries(prepared.files.map(f=>[f.id,f]))}
            });
          } catch(error){await prepared.rollback();throw error}
          return {
            rollback:prepared.rollback,
            commit: async () => {
              // No await before mutation: the controller just checked authority,
              // dependencies, gestures and the cross-page owner fence.
              const existing=api.getSceneElementsIncludingDeleted();
              if (elements.some(e=>existing.some(old=>old.id===e.id))) throw new Error('element-id-collision');
              undoTicket?.begin();
              const applyImports = () => {
                const imported: typeof prepared.imports = [];
                try {
                  for(const entry of prepared.imports) { options.store.addImportedAttachment(entry.metadata,entry.card); imported.push(entry); }
                } catch(error) {
                  for(const entry of imported) options.store.rollbackImportedAttachment(entry.metadata.id,entry.card.id);
                  throw error;
                }
              }
              if (elements.length) {
                const result=await history.applyLocalAiChange(history.getAiWriteExpectation(),input.operationId,
                  {elements:elements.map(e=>({id:e.id,kind:'added' as const,fields:[]})),appState:[]},source=>{
                    applyImports();
                    if (prepared.files.length) api.addFiles(prepared.files);
                    api.updateScene({elements:[...existing,...elements],captureUpdate:CaptureUpdateAction.NEVER,historySource:source});
                  },()=>undoTicket?.captureApplied());
                if (!result.ok || result.postCommitError) { options.changed(); throw new Error('addition-commit-unconfirmed'); }
              } else { applyImports(); undoTicket?.captureApplied(); }
              await undoTicket?.finishApplied();
              options.changed();
              return {status:'applied',elementIds:elements.map(e=>e.id),materialIds:prepared.imports.map(entry=>entry.metadata.id)};
            },
          };
        },
      });
      lastResult=await controller.execute(input);
      options.changed(); return lastResult;
    },
  };
  return {
    handler,
    stage(file:File) { if (!owned()) throw new Error('addition-not-authorized'); const id=stage.add(file); options.changed(); return id; },
    status:()=>handler.status(),
    dispose() { enabled=false; stopped=true; stage.clear(); },
  };
}
