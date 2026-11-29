import type {BinaryFileData} from '@excalidraw/excalidraw/types'
import {tableFromValues,validTableDocument,cellStyle,TABLE_FONTS,type TableDocument} from '../board/tableData'
import {TABLE_FILE_PREFIX} from './tableFiles'
import {cellRect} from './tableOperations'

// A native image carries one table, so transforms, z-order and export use the same bounds.
// The editable source is the bounded cell matrix, never this disposable raster.
export function rasterTable(values:string[][]|TableDocument,bounds?:{width:number;height:number}):BinaryFileData {
 const doc=Array.isArray(values)?tableFromValues(values):values
 if(!validTableDocument(doc))throw Error('table-size')
 const canvas=document.createElement('canvas'),totalWidth=Math.max(1,Math.min(2048,bounds?.width??doc.columns.length*160)),totalHeight=Math.max(1,Math.min(2048,bounds?.height??doc.rows.length*64))
 canvas.width=totalWidth*2;canvas.height=totalHeight*2
 const context=canvas.getContext('2d');if(!context)throw Error('table-render')
 context.scale(2,2);context.textBaseline='top';context.lineWidth=1
 doc.cells.forEach(cell=>{
  const style=cellStyle(doc,cell)
  context.font=`${style.italic?'italic ':''}${style.bold?'bold ':''}${style.fontSize}px ${TABLE_FONTS[style.fontFamily]}`;context.textAlign=style.align;context.strokeStyle=style.borderColor
  const rect=cellRect(doc,cell),x=rect.x*totalWidth,y=rect.y*totalHeight,width=rect.width*totalWidth,height=rect.height*totalHeight,value=cell.text
  context.fillStyle=style.backgroundColor;context.fillRect(x,y,width,height)
  context.strokeRect(x+.5,y+.5,width-1,height-1)
  context.save();context.beginPath();context.rect(x+6,y+4,width-12,height-8);context.clip();context.fillStyle=style.textColor
  const lines:string[]=[];let line=''
  for(const char of value){if(char==='\n'){lines.push(line);line='';continue}if(context.measureText(line+char).width>width-16){lines.push(line);line=''}line+=char}lines.push(line)
  const count=Math.max(1,Math.floor((height-16)/(style.fontSize*1.2))),textX=style.align==='center'?x+width/2:style.align==='right'?x+width-8:x+8
  lines.slice(0,count).forEach((text,i)=>context.fillText(i===count-1&&lines.length>count?text.slice(0,-1)+'…':text,textX,y+8+i*style.fontSize*1.2));context.restore()
 })
 return {id:(TABLE_FILE_PREFIX+crypto.randomUUID()) as BinaryFileData['id'],mimeType:'image/png',dataURL:canvas.toDataURL('image/png') as BinaryFileData['dataURL'],created:Date.now()}
}
