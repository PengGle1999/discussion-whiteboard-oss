import {describe,expect,it} from 'vitest'
import {SavedAttachmentFailure,isSavedAttachmentFailure,savedAttachmentFailureMessage} from './savedAttachmentFailure'

describe('saved attachment outcomes',()=>{
 it('distinguishes real saved outcomes from errors and forged error names',()=>{
  expect(isSavedAttachmentFailure(new SavedAttachmentFailure('preview',new Error('pdf-pages')))).toBe(true)
  expect(isSavedAttachmentFailure(new Error('attachment-saved-preview-unavailable'))).toBe(false)
  expect(isSavedAttachmentFailure({name:'SavedAttachmentFailure',stage:'preview'})).toBe(false)
 })
 it('does not invoke a rejected object prototype trap',()=>{
  const {proxy,revoke}=Proxy.revocable({},{});revoke()
  expect(isSavedAttachmentFailure(proxy)).toBe(false)
  expect(savedAttachmentFailureMessage(new SavedAttachmentFailure('preview',proxy))).toContain('附件已保存')
 })
 it('reports a canvas placement failure without misreporting storage failure',()=>{
  const result=savedAttachmentFailureMessage(new SavedAttachmentFailure('canvas',new Error('editor-busy')))
  expect(result).toContain('預覽已產生，但未能加入畫布')
  expect(result).not.toContain('editor-busy')
 })
 it('uses the known preview limit reason and translates visible wording',()=>{
  const result=savedAttachmentFailureMessage(new SavedAttachmentFailure('preview',new Error('pdf-pages')),text=>`translated[${text}]`)
  expect(result).toContain('translated[附件已保存')
  expect(result).toContain('100 頁')
 })
})
