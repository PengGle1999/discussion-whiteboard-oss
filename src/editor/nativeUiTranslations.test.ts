import {expect,it} from 'vitest'
import {translateNativeUi} from './nativeUiTranslations'
it('translates exact native labels and preserves editable user text',()=>{
  const el=document.createElement('div')
  el.innerHTML='<span>Find on canvas</span><textarea>Find on canvas</textarea><div contenteditable="true">Find on canvas</div>'
  translateNativeUi(el,'zh-TW')
  expect(el.querySelector('span')!.textContent).toBe('搜尋畫布')
  expect(el.querySelector('textarea')!.textContent).toBe('Find on canvas')
  expect(el.querySelector('[contenteditable]')!.textContent).toBe('Find on canvas')
  translateNativeUi(el,'en')
  expect(el.querySelector('span')!.textContent).toBe('Find on canvas')
})
