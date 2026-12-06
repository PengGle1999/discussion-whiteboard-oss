import {spreadsheetMediaImages} from '../preview/spreadsheetMediaImages'
import type {SheetView} from '../preview/spreadsheet'
import {spreadsheetPreviewLayout} from './spreadsheetLayout'
export function spreadsheetRaster(sheet:SheetView):string{
 const layout=spreadsheetPreviewLayout(sheet)
 const canvas=document.createElement('canvas');canvas.width=layout.width*2;canvas.height=Math.ceil(layout.height*2)
 const ctx=canvas.getContext('2d');if(!ctx)throw new Error('spreadsheet-raster')
 ctx.scale(2,2);ctx.fillStyle='white';ctx.fillRect(0,0,layout.width,layout.height);ctx.fillStyle='#eef4f8';ctx.fillRect(0,0,700,38)
 ctx.fillStyle='#172e3c';ctx.font='14px Arial';ctx.fillText(`Excel · ${sheet.name} · 唯讀${sheet.warnings?.length?' · ⚠ '+sheet.warnings.length+' preview warnings':''}`,10,25)
 ctx.translate(0,38);const scale=layout.scale;ctx.scale(scale,scale)
 let sum=0;const ys=sheet.rows.map(n=>{const v=sum;sum+=n;return v});sum=0;const xs=sheet.columns.map(n=>{const v=sum;sum+=n;return v})
 for(const c of sheet.cells){
  const x=xs[c.col],y=ys[c.row]
  const w=sheet.columns.slice(c.col,c.col+c.colSpan).reduce((a,b)=>a+b,0),h=sheet.rows.slice(c.row,c.row+c.rowSpan).reduce((a,b)=>a+b,0)
  if(!w||!h)continue
  ctx.save();ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip();ctx.fillStyle=c.background??'white';ctx.fillRect(x,y,w,h)
  ctx.strokeStyle='#dde2e7';ctx.lineWidth=.5;ctx.strokeRect(x,y,w,h);ctx.fillStyle=c.color??'#172e3c';ctx.font=`${c.italic?'italic ':''}${c.bold?'bold ':''}${c.size}px Arial`;ctx.textBaseline='top';ctx.textAlign=c.align
  const lines=c.text.split('\n');let lineY=y+2
  for(const line of lines){ctx.fillText(line,x+(c.align==='right'?w-4:c.align==='center'?w/2:4),lineY);lineY+=c.size*1.2;if(lineY>y+h)break}
  ctx.restore()
 }
 const images=spreadsheetMediaImages(sheet)
 for(const [index,media] of (sheet.media??[]).entries()){
  const image=images?.[index]
  if(image)ctx.drawImage(image,media.x,media.y,media.width,media.height)
  else {ctx.fillStyle='#fff1db';ctx.fillRect(media.x,media.y,media.width,media.height);ctx.fillStyle='#713e00';ctx.font='14px Arial';ctx.fillText('Preview unavailable',media.x+8,media.y+20)}
 }
 return canvas.toDataURL('image/png')
}
