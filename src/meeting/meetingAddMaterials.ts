import type { BoardAddInput } from './meetingAddTypes';
import type { AttachmentRepository } from '../attachments/attachmentRepository';
import { createAttachmentMetadata, createSourceCard } from '../attachments/attachmentTypes';
import type { BoardState } from '../board/boardStore';
import { inspectMeetingRaster } from './meetingReadAssets';
import type { BinaryFileData } from '@excalidraw/excalidraw/types';

const MAX_FILE = 25 * 1024 * 1024;
const MAX_TOTAL = 32 * 1024 * 1024;
export function createAdditionMaterialStage() {
  const files = new Map<string, File>();
  let total = 0;
  return {
    add(file: File): string {
      if (files.size >= 16 || file.size > MAX_FILE || total + file.size > MAX_TOTAL) throw new Error('staged-material-limit');
      const id = `staged-${crypto.randomUUID()}`;
      files.set(id, file); total += file.size; return id;
    },
    get: (id: string) => files.get(id),
    list: () => [...files].map(([materialId, file]) => ({ materialId, fileName: file.name, size: file.size, mimeType: file.type })),
    clear() { files.clear(); total = 0; },
  };
}
export type AdditionMaterialStage = ReturnType<typeof createAdditionMaterialStage>;
const sha = async (bytes: ArrayBuffer): Promise<string> => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n=>n.toString(16).padStart(2,'0')).join('');
const dataUrl = (blob: Blob): Promise<string> => new Promise((resolve,reject) => {
  const reader = new FileReader();
  reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('material-encoding-failed'));
  reader.onerror = () => reject(reader.error); reader.readAsDataURL(blob);
});

/** Prepare only new blobs. No board state is changed until the caller commits. */
export async function prepareAdditionMaterials(input: BoardAddInput, options: Readonly<{
  board: BoardState; stage: AdditionMaterialStage; repository: AttachmentRepository;
  createId(): string; now(): Date;
  verifyImage?: (blob: Blob, width: number, height: number) => Promise<void>;
}>) {
  const owned: string[] = [];
  const imports: {metadata: ReturnType<typeof createAttachmentMetadata>; card: ReturnType<typeof createSourceCard>}[] = [];
  const files: BinaryFileData[] = [];
  const imageFiles: Record<string,{fileId:string}> = Object.create(null);
  const sources = new Map<string,{blob:Blob;fileName:string;digest:string}>();
  let total = 0;
  let storedTotal = 0;
  const rollback = async () => {
    const results = await Promise.allSettled(owned.map(id=>options.repository.delete(id)));
    const failures = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failures.length) throw new AggregateError(failures.map(r=>r.reason),'material-rollback-failed');
  };
  try {
    for (const item of input.items) {
      if (item.type !== 'image' && item.type !== 'source-card') continue;
      let source = sources.get(item.materialId);
      if (!source) {
        const staged = options.stage.get(item.materialId);
        const existing = options.board.attachments.find(a=>a.id === item.materialId);
        if (!staged && !existing) throw new Error('material-not-authorized');
        const blob = staged ?? await options.repository.get(existing!.id);
        if (!blob || blob.size > MAX_FILE || (total += blob.size) > MAX_TOTAL) throw new Error('material-limit-or-missing');
        const digest = await sha(await blob.arrayBuffer());
        if (existing && !staged && (digest !== existing.sha256 || blob.size !== existing.size)) throw new Error('material-integrity-failed');
        source = {blob,fileName:staged?.name ?? existing!.fileName,digest}; sources.set(item.materialId,source);
      }
      if (item.type === 'image') {
        if (imageFiles[item.materialId]) continue;
        storedTotal += source.blob.size;
        if (storedTotal > MAX_TOTAL) throw new Error('material-total-limit');
        const bounds = inspectMeetingRaster(new Uint8Array(await source.blob.arrayBuffer()), source.blob.type);
        if (!bounds || bounds.width * bounds.height > 4_000_000) throw new Error('unsupported-or-large-image');
        if (options.verifyImage) await options.verifyImage(source.blob,bounds.width,bounds.height);
        else {
          const decoded = await createImageBitmap(source.blob);
          try { if (decoded.width !== bounds.width || decoded.height !== bounds.height) throw new Error('image-dimensions-mismatch'); }
          finally { decoded.close(); }
        }
        const fileId = options.createId();
        imageFiles[item.materialId] = {fileId};
        files.push({ id: fileId as BinaryFileData['id'], mimeType: source.blob.type as BinaryFileData['mimeType'],
          dataURL: await dataUrl(source.blob) as BinaryFileData['dataURL'], created: options.now().getTime() });
      } else {
        storedTotal += source.blob.size;
        if (storedTotal > MAX_TOTAL) throw new Error('material-total-limit');
        const id = options.createId();
        if (!await options.repository.putIfAbsent(id,source.blob)) throw new Error('material-id-collision');
        owned.push(id);
        const time = options.now().toISOString();
        const metadata = createAttachmentMetadata({id,fileName:source.fileName,mimeType:source.blob.type,size:source.blob.size,sha256:source.digest,importedAt:time,writtenAt:time});
        imports.push({metadata,card:createSourceCard(`source-${id}`,id,{x:item.x,y:item.y})});
      }
    }
    return { imports, files, imageFiles, rollback };
  } catch(error) {
    try { await rollback(); } catch(cleanup) { throw new AggregateError([error,cleanup],'material-preparation-and-cleanup-failed'); }
    throw error;
  }
}
