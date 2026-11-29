import {it,expect,vi,afterEach} from 'vitest'
import {renderAsync} from 'docx-preview'
import {parseZip,buildPresentation,renderSlide} from '@aiden0z/pptx-renderer'
import {officeFixture} from './officeFixtures'
import {validateOfficePackage} from './officePackage'
afterEach(()=>{document.body.replaceChildren();vi.restoreAllMocks()})
it('uses the actual DOCX parser to retain Chinese content, explicit pages and table cells',async()=>{
 const bytes=await officeFixture('docx');await validateOfficePackage(bytes,'docx')
 const body=document.createElement('div'),style=document.createElement('div');document.body.append(style,body)
 await renderAsync(bytes,body,style,{inWrapper:false,useBase64URL:true,renderAltChunks:false,ignoreLastRenderedPageBreak:false})
 expect(body.querySelectorAll('section.docx')).toHaveLength(2)
 expect(body.textContent).toContain('中文測試 第一頁');expect(body.textContent).toContain('第二頁')
 expect(body.querySelector('td')?.textContent).toContain('儲存格')
})
it('uses the actual PPTX parser and renderer for two Chinese slides',async()=>{
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({measureText:()=>({width:80})} as any)
 const bytes=await officeFixture('pptx');await validateOfficePackage(bytes,'pptx')
 const presentation=buildPresentation(await parseZip(bytes))
 expect(presentation.slides).toHaveLength(2)
 for(let i=0;i<2;i++){
  const handle=renderSlide(presentation,presentation.slides[i],{externalMedia:'block',pdfjs:false})
  document.body.append(handle.element);await handle.ready
  expect(handle.element.textContent).toContain(`投影片 ${i+1} 中文`)
  handle.dispose()
 }
})
