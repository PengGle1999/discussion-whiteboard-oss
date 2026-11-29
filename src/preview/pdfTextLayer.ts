import {TextLayer} from 'pdfjs-dist/legacy/build/pdf.mjs'
import type {PdfTextPage} from './pdfText'
export function mountPdfTextLayer(container:HTMLElement,data:PdfTextPage){
 container.style.setProperty('--total-scale-factor',String(data.viewport.scale*data.viewport.userUnit))
 const layer=new TextLayer({container,textContentSource:data.content,viewport:data.viewport})
 return {done:layer.render(),cancel:()=>{layer.cancel();container.replaceChildren()}}
}
