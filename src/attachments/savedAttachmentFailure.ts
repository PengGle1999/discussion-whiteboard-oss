import {pdfError} from '../preview/pdfLimits'

const savedFailures = new WeakSet<object>()

/** Only created after attachment persistence succeeds. Never represents upload failure. */
export class SavedAttachmentFailure extends Error {
 constructor(readonly stage:'preview'|'canvas',cause:unknown){
  super('attachment-saved-preview-unavailable',{cause})
  this.name='SavedAttachmentFailure'
  savedFailures.add(this)
 }
}
export function savedAttachmentFailureMessage(error:SavedAttachmentFailure,t:(text:string)=>string=(text)=>text):string{
 const prefix=t('附件已保存，可從來源卡下載。')
 let reason:string
 try { reason=pdfError(error.cause) } catch { reason='文件預覽未完成，請確認格式；原檔仍保留。' }
 return error.stage==='canvas'
  ? `${prefix} ${t('預覽已產生，但未能加入畫布；請重新展開來源卡後再試。')}`
  : `${prefix} ${t('未能建立畫布預覽：')}${t(reason)}`
}

export function isSavedAttachmentFailure(value:unknown):value is SavedAttachmentFailure {
 return ((typeof value==='object' && value!==null)||typeof value==='function') && savedFailures.has(value as object)
}
