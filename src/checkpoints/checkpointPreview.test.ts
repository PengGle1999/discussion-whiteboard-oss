import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { exportToBlob } from '@excalidraw/excalidraw'
import { BoardStore } from '../board/boardStore'
import { encodeWorkspaceSnapshot } from '../board/workspaceCodec'
import { createCheckpointPreview, type CheckpointPreviewExporter } from './checkpointPreview'

vi.mock('@excalidraw/excalidraw',()=>({exportToBlob:vi.fn()}))
const png=()=>new Blob([new Uint8Array([137,80,78,71,13,10,26,10])],{type:'image/png'})
const createURL=vi.fn(), revokeURL=vi.fn()
function rectangle(id='rectangle',isDeleted=false) {
  return {id,type:'rectangle',x:1,y:2,strokeColor:'#1b1b1f',backgroundColor:'transparent',fillStyle:'solid',
    strokeWidth:1,strokeStyle:'solid',roundness:null,roughness:1,opacity:100,width:100,height:50,angle:0,
    seed:1,version:1,versionNonce:2,index:'a0',isDeleted,groupIds:[],frameId:null,boundElements:null,
    updated:1,link:null,locked:false}
}
async function snapshot(elements:unknown[]=[rectangle()]) {
  return encodeWorkspaceSnapshot({boardState:new BoardStore().getBoard(),elements,files:{},
    appState:{viewBackgroundColor:'#fff',gridSize:null,gridStep:5,gridModeEnabled:false,zenModeEnabled:false,
      viewModeEnabled:false,scrollX:0,scrollY:0,zoom:{value:1},theme:'light'},
    snapshotId:'preview-snapshot',parentSnapshotId:null,sequence:1,reason:'autosave',now:new Date('2026-08-31T00:00:00.000Z')})
}
beforeEach(()=>{
  vi.resetAllMocks()
  createURL.mockReturnValue('blob:checkpoint-preview')
  vi.spyOn(URL,'createObjectURL').mockImplementation(createURL)
  vi.spyOn(URL,'revokeObjectURL').mockImplementation(revokeURL)
  vi.mocked(exportToBlob).mockResolvedValue(png())
})
afterEach(()=>vi.restoreAllMocks())

describe('transient checkpoint preview',()=>{
  it('uses only the public PNG exporter and fixed thumbnail bounds',async()=>{
    const saved=await snapshot(); const result=await createCheckpointPreview(saved)
    expect(exportToBlob).toHaveBeenCalledExactlyOnceWith({elements:saved.body.scene.elements,
      appState:saved.body.scene.appState,files:saved.body.scene.files,mimeType:'image/png',maxWidthOrHeight:1024,exportPadding:16})
    expect(result).toMatchObject({kind:'image',objectUrl:'blob:checkpoint-preview'})
    expect(revokeURL).not.toHaveBeenCalled()
    result.dispose();result.dispose()
    expect(revokeURL).toHaveBeenCalledExactlyOnceWith('blob:checkpoint-preview')
  })
  it.each([false,true])('rejects corrupt snapshots before export (empty=%s)',async empty=>{
    const saved=await snapshot(empty?[]:[rectangle()])
    await expect(createCheckpointPreview({...saved,integrity:{algorithm:'SHA-256',sha256:'0'.repeat(64)}}))
      .rejects.toThrow('checkpoint-preview-failed')
    expect(exportToBlob).not.toHaveBeenCalled();expect(createURL).not.toHaveBeenCalled()
  })
  it.each([{elements:[]},{elements:[rectangle('deleted',true)]}])('uses text for empty/deleted-only scenes',async ({elements})=>{
    const result=await createCheckpointPreview(await snapshot(elements))
    expect(result).toMatchObject({kind:'empty',summary:'空白畫布；重點卡 0 張、來源卡 0 張、附件 0 份'})
    result.dispose();expect(exportToBlob).not.toHaveBeenCalled();expect(createURL).not.toHaveBeenCalled()
  })
  it('omits deleted elements from the public non-deleted API',async()=>{
    const saved=await snapshot([rectangle('visible'),rectangle('deleted',true)])
    const result=await createCheckpointPreview(saved)
    expect(vi.mocked(exportToBlob).mock.calls[0][0].elements).toEqual([saved.body.scene.elements[0]])
    result.dispose()
  })
  it.each(['empty','mime','throw','url'])('normalizes %s failures without allocating a usable preview',async fault=>{
    if(fault==='empty') vi.mocked(exportToBlob).mockResolvedValue(new Blob([],{type:'image/png'}))
    if(fault==='mime') vi.mocked(exportToBlob).mockResolvedValue(new Blob(['bad'],{type:'image/jpeg'}))
    if(fault==='throw') vi.mocked(exportToBlob).mockRejectedValue(new Error('C:\\private token=secret'))
    if(fault==='url') createURL.mockImplementation(()=>{throw new Error('private-path')})
    await expect(createCheckpointPreview(await snapshot())).rejects.toThrow(/^checkpoint-preview-failed$/)
    expect(revokeURL).not.toHaveBeenCalled()
  })
  it('does not mutate or persist the input even when an exporter mutates its copy',async()=>{
    const saved=await snapshot();const before=JSON.stringify(saved)
    const storageWrite=vi.spyOn(Storage.prototype,'setItem')
    const exporter:CheckpointPreviewExporter=async (options:Parameters<CheckpointPreviewExporter>[0])=>{
      ;(options.elements[0] as unknown as {x:number}).x=999
      return png()
    }
    const result=await createCheckpointPreview(saved,exporter);result.dispose()
    expect(JSON.stringify(saved)).toBe(before);expect(storageWrite).not.toHaveBeenCalled()
  })
})
