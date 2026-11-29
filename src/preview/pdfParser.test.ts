// @vitest-environment node
import {expect,it,vi} from 'vitest'
import {readPdfPageText} from './pdfText'

it('extracts actual embedded PDF text using the pinned parser',async()=>{
 vi.stubGlobal('DOMMatrix',class {})
 try{
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs')
  const stream='BT /F1 18 Tf 20 200 Td (Selectable PDF text) Tj ET'
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  let source='%PDF-1.7\n';const offsets:number[]=[]
  objects.forEach((object,i)=>{offsets.push(source.length);source+=`${i+1} 0 obj\n${object}\nendobj\n`})
  const xref=source.length
  source+=`xref\n0 6\n0000000000 65535 f \n${offsets.map(n=>`${String(n).padStart(10,'0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  const task=getDocument({data:new TextEncoder().encode(source),useSystemFonts:false,disableFontFace:true})
  try{const pdf=await task.promise;expect((await readPdfPageText(await pdf.getPage(1))).text).toBe('Selectable PDF text')}finally{await task.destroy()}
 }finally{vi.unstubAllGlobals()}
})

it('parses a real two-page PDF and reads drawing operators with the pinned parser',async()=>{
 // The browser renderer supplies DOMMatrix; this metadata/operator test does not
 // paint pixels or call matrix methods. It is not a browser rendering acceptance.
 vi.stubGlobal('DOMMatrix',class {})
 try{
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs')
  const objects=[
   '<< /Type /Catalog /Pages 2 0 R >>',
   '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
   '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Resources << >> /Contents 5 0 R >>',
   '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 600] /Resources << >> /Contents 5 0 R >>',
   '<< /Length 19 >>\nstream\n10 10 50 50 re S\n\n\n\nendstream',
  ]
  let source='%PDF-1.7\n';const offsets=[0]
  objects.forEach((object,i)=>{offsets.push(source.length);source+=`${i+1} 0 obj\n${object}\nendobj\n`})
  const xref=source.length
  source+=`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(n=>`${String(n).padStart(10,'0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  const task=getDocument({data:new TextEncoder().encode(source),useSystemFonts:false,disableFontFace:true})
  try{
   const pdf=await task.promise
   expect(pdf.numPages).toBe(2)
   const page=await pdf.getPage(2)
   expect(page.getViewport({scale:1})).toMatchObject({width:500,height:600})
   expect((await page.getOperatorList()).fnArray.length).toBeGreaterThan(0)
  }finally{await task.destroy()}
 }finally{vi.unstubAllGlobals()}
})
