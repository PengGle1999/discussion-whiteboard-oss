import {expect,it,vi} from 'vitest'
import {readPdfPageText} from './pdfText'
function page(chunks:unknown[],cancel=vi.fn()){
 return {getViewport:()=>({width:600,height:800}),streamTextContent:()=>new ReadableStream({start(c){for(const chunk of chunks)c.enqueue(chunk);c.close()},cancel})} as any
}
it('preserves Chinese text and explicit line breaks without interpreting markup',async()=>{
 const result=await readPdfPageText(page([{items:[{str:'中文 <script>',hasEOL:true},{str:'第二行',hasEOL:false}],styles:{}}]))
 expect(result.text).toBe('中文 <script>\n第二行');expect(result.viewport.width).toBe(600)
})
it('returns empty text for scanned pages and rejects oversized text rather than truncating silently',async()=>{
 expect((await readPdfPageText(page([{items:[],styles:{}}]))).text).toBe('')
 await expect(readPdfPageText(page([{items:[{str:'x'.repeat(100001)}],styles:{}}]))).rejects.toThrow('pdf-text-limit')
 await expect(readPdfPageText(page([{items:Array.from({length:10001},()=>({str:''})),styles:{}}]))).rejects.toThrow('pdf-text-limit')
})
