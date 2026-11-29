import type {PreviewAdapter} from './previewTypes'
import {documentFormat} from './documentFormat'
export const officePreviewAdapter:PreviewAdapter={
 id:'local-office',version:'1',
 supports:metadata=>['docx','pptx'].includes(documentFormat(metadata)??''),
 async createPreview(blob,metadata,limits,signal){
  if(signal.aborted)throw new Error('preview-aborted')
  const format=documentFormat(metadata)
  if(blob.size>limits.maxInputBytes)throw new Error('preview-input-too-large')
  if(format!=='docx'&&format!=='pptx')throw new Error('preview-failed')
  return {kind:'office',blob,format}
 },dispose(){},
}
