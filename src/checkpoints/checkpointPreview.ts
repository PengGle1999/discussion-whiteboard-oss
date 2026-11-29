import { exportToBlob } from '@excalidraw/excalidraw'
import { decodeWorkspaceSnapshot } from '../board/workspaceCodec'
export type CheckpointPreviewExporter = typeof exportToBlob
export type CheckpointPreview =
  | { readonly kind:'image'; readonly objectUrl:string; readonly dispose:()=>void }
  | { readonly kind:'empty'; readonly summary:string; readonly dispose:()=>void }
export async function createCheckpointPreview(snapshot:unknown,
  exporter:CheckpointPreviewExporter=exportToBlob):Promise<CheckpointPreview> {
  try {
    const body = await decodeWorkspaceSnapshot(snapshot)
    const elements = body.scene.elements.filter(element => element.isDeleted === false)
    if (elements.length === 0) {
      const board = body.boardState
      return { kind:'empty',
        summary:`空白畫布；重點卡 ${board.elements.length} 張、來源卡 ${board.sourceCards.length} 張、附件 ${board.attachments.length} 份`,
        dispose:()=>{} }
    }
    type Options = Parameters<CheckpointPreviewExporter>[0]
    // Validated canonical shapes bridge the public API's branded types only here.
    const blob = await exporter({elements:elements as unknown as Options['elements'],
      appState:body.scene.appState as unknown as Options['appState'],
      files:body.scene.files as unknown as Options['files'],
      mimeType:'image/png',maxWidthOrHeight:1024,exportPadding:16})
    if (!(blob instanceof Blob) || blob.type !== 'image/png' || blob.size === 0) throw new Error('checkpoint-preview-failed')
    const objectUrl = URL.createObjectURL(blob)
    let disposed = false
    return {kind:'image',objectUrl,dispose:()=>{
      if (disposed) return
      disposed = true
      URL.revokeObjectURL(objectUrl)
    }}
  } catch { throw new Error('checkpoint-preview-failed') }
}
