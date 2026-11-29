import type {PDFPageProxy,TextContent} from 'pdfjs-dist/types/src/display/api'
export type PdfTextPage={text:string;content:TextContent;viewport:ReturnType<PDFPageProxy['getViewport']>}
export const PDF_TEXT_LIMIT=100_000
export async function readPdfPageText(page:PDFPageProxy):Promise<PdfTextPage>{
 const reader=page.streamTextContent({includeMarkedContent:false}).getReader()
 const content:TextContent={items:[],styles:Object.create(null),lang:null}
 let text='',finished=false
 try{
  for(;;){
   const result=await reader.read();if(result.done){finished=true;break}
   const chunk=result.value as TextContent
   if(content.items.length+chunk.items.length>10_000)throw new Error('pdf-text-limit')
   for(const item of chunk.items)if('str'in item){
    if(text.length+item.str.length+(item.hasEOL?1:0)>PDF_TEXT_LIMIT)throw new Error('pdf-text-limit')
    text+=item.str+(item.hasEOL?'\n':'')
   }
   content.items.push(...chunk.items);Object.assign(content.styles,chunk.styles);content.lang=chunk.lang??content.lang
   if(Object.keys(content.styles).length>10_000)throw new Error('pdf-text-limit')
  }
  return {text:text.trimEnd(),content,viewport:page.getViewport({scale:1})}
 }finally{if(!finished)await reader.cancel().catch(()=>{});reader.releaseLock()}
}
