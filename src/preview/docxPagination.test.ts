import {afterEach,expect,it,vi} from 'vitest'
import {paginateDocxSections} from './docxPagination'
afterEach(()=>{vi.restoreAllMocks();document.body.replaceChildren()})
function source(rows=20){
 const section=document.createElement('section');section.className='docx';section.style.cssText='min-height:300px;padding:20px;width:200px;'
 section.innerHTML=`<article><table><colgroup><col width="100"></colgroup><tbody>${Array.from({length:rows},(_,i)=>`<tr data-row="${i}"><td>row ${i}</td></tr>`).join('')}</tbody></table></article>`
 document.body.append(section)
 vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLElement){
  const index=Number(this.dataset.row??0),height=this.tagName==='TABLE'?rows*40:40
  return {x:0,y:index*40,top:index*40,bottom:index*40+height,left:0,right:200,width:200,height,toJSON(){}} as DOMRect
 })
 return section
}
it('splits a long table into fixed paper pages without losing or duplicating rows',()=>{
 const pages=paginateDocxSections([source()])
 expect(pages).toHaveLength(4)
 expect(pages.every(page=>page.style.height==='300px')).toBe(true)
 expect(pages.flatMap(page=>[...page.querySelectorAll('tr')].map(row=>row.textContent))).toEqual(Array.from({length:20},(_,i)=>`row ${i}`))
 expect(pages[0].querySelectorAll('tr')).toHaveLength(6)
})
it('keeps a merged row group on the same page',()=>{
 const section=source(8);section.querySelectorAll('td')[5].rowSpan=2
 const pages=paginateDocxSections([section])
 expect(pages[0].querySelectorAll('tr')).toHaveLength(5)
 expect(pages[1].textContent).toContain('row 5row 6')
})
it('bounds expanded page count',()=>{expect(()=>paginateDocxSections([source()],2)).toThrow('office-pages')})
