import type {PreviewAdapter} from './previewTypes'
export const pdfPreviewAdapter:PreviewAdapter={
 id:'local-pdf',version:'1',
 supports:(_metadata,bytes)=>[37,80,68,70,45].every((value,i)=>bytes[i]===value),
 async createPreview(blob,_metadata,limits,signal){
  if(signal.aborted)throw new Error('preview-aborted')
  if(blob.size>limits.maxInputBytes)throw new Error('preview-input-too-large')
  return {kind:'pdf',blob}
 },
 dispose(){/* No URLs or workers until the mounted PDF viewer opens the document. */},
}
