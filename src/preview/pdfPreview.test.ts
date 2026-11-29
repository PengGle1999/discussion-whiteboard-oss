import {expect,it} from 'vitest'
import {classifyContent} from './contentClassifier'
import {PreviewRegistry} from './previewRegistry'
import {pdfPreviewAdapter} from './pdfPreviewAdapter'
import {pdfPageSize,PDF_MAX_PIXELS} from './pdfLimits'
it('recognizes PDF bytes and rejects misleading PDF declarations',()=>{
 const bytes=new TextEncoder().encode('%PDF-1.7\n')
 expect(classifyContent({fileName:'a.pdf',mimeType:''},bytes,true)).toBe('pdf')
 expect(classifyContent({fileName:'a.pdf',mimeType:'application/pdf'},new Uint8Array([1,2,3]),true)).toBe('suspicious')
 expect(classifyContent({fileName:'a.html',mimeType:'text/html'},bytes,true)).toBe('suspicious')
})
it('caps raster dimensions without changing aspect ratio and rejects invalid geometry',()=>{
 const size=pdfPageSize(10000,20000)
 expect(size.width/size.height).toBe(0.5)
 expect(size.width*size.height).toBeLessThanOrEqual(PDF_MAX_PIXELS)
 expect(Math.max(size.width,size.height)).toBeLessThanOrEqual(1600)
 for(const width of [0,-1,Infinity,NaN,100001])expect(()=>pdfPageSize(width,100)).toThrow('pdf-page-size')
})
it('rejects oversized previews without discarding the caller-owned source',async()=>{
 const blob=new Blob(['%PDF-',new Uint8Array(5*1024*1024)],{type:'application/pdf'})
 const result=await new PreviewRegistry([pdfPreviewAdapter]).create({fileName:'large.pdf',mimeType:'application/pdf'} as any,blob)
 expect(result).toMatchObject({status:'failed',errorCode:'preview-input-too-large'})
 expect(blob.size).toBeGreaterThan(5*1024*1024)
})
it('retains the original PDF blob for a lazily opened local preview',async()=>{
 const blob=new Blob(['%PDF-1.7\n'],{type:'application/pdf'})
 const result=await new PreviewRegistry([pdfPreviewAdapter]).create({fileName:'a.pdf',mimeType:'application/pdf'} as any,blob)
 expect(result.status).toBe('ready')
 if(result.status==='ready')expect(result.preview).toEqual({kind:'pdf',blob})
})
