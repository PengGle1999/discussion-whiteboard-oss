import { describe, expect, it } from 'vitest';
import { createAdditionMaterialStage, prepareAdditionMaterials } from './meetingAddMaterials';
import { MemoryAttachmentRepository } from '../attachments/attachmentRepository';
import { BoardStore } from '../board/boardStore';
import type { BoardAddInput } from './meetingAddTypes';

describe('designated addition materials', () => {
  const file = (bytes: Uint8Array, name: string, type = '') => Object.assign(new File([bytes as BlobPart], name, {type}), {
    arrayBuffer: async () => bytes.slice().buffer,
  });
  const makeInput = (materialId: string, count = 1): BoardAddInput => ({ meetingId:'m',operationId:'o',snapshotId:'s',dependencySetIds:['d'],
    items:Array.from({length:count},(_,i)=>({key:`k${i}`,type:'source-card' as const,materialId,x:0,y:0})) });
  it('prepares designated bytes without changing the board and compensates only its own blobs', async () => {
    const stage=createAdditionMaterialStage();
    const id=stage.add(file(new TextEncoder().encode('hello'),'specified.txt','text/plain'));
    const repo=new MemoryAttachmentRepository(); const store=new BoardStore(); let seq=0;
    const prepared=await prepareAdditionMaterials(makeInput(id),{stage,repository:repo,board:store.getBoard(),createId:()=>`f${++seq}`,now:()=>new Date(1000)});
    expect(prepared.imports[0].metadata).toMatchObject({fileName:'specified.txt',size:5});
    expect(store.getBoard().attachments).toHaveLength(0);
    expect(await repo.has('f1')).toBe(true); await prepared.rollback(); expect(await repo.has('f1')).toBe(false);
  });
  it('rejects arbitrary paths and unstaged material IDs', async () => {
    const stage=createAdditionMaterialStage();
    await expect(prepareAdditionMaterials(makeInput('C:/private.txt'),{stage,repository:new MemoryAttachmentRepository(),board:new BoardStore().getBoard(),createId:()=> 'f',now:()=>new Date(1000)})).rejects.toThrow('material-not-authorized');
  });
  it('bounds total stored bytes even when the same material is repeated', async () => {
    const stage=createAdditionMaterialStage();
    const id=stage.add(file(new Uint8Array(17*1024*1024),'large.bin'));
    const repo=new MemoryAttachmentRepository();let seq=0;
    await expect(prepareAdditionMaterials(makeInput(id,2),{stage,repository:repo,board:new BoardStore().getBoard(),createId:()=>`f${++seq}`,now:()=>new Date(1000)})).rejects.toThrow('material-total-limit');
    expect(await repo.has('f1')).toBe(false);
  });
});
