import type {SheetView,WorkbookView} from './spreadsheet'

// Decoded images are transient browser resources, never part of persisted board data.
const decoded=new WeakMap<SheetView,(HTMLImageElement|null)[]>()
export function spreadsheetMediaImages(sheet:SheetView){return decoded.get(sheet)}
export async function prepareSpreadsheetMedia(book:WorkbookView,signal:AbortSignal):Promise<void>{
 for(const sheet of book.sheets){
  const images:(HTMLImageElement|null)[]=[]
  for(const media of sheet.media??[]){
   if(signal.aborted)throw new Error('spreadsheet-aborted')
   const image=await new Promise<HTMLImageElement|null>((resolve,reject)=>{
    const img=new Image()
    const finish=(value:HTMLImageElement|null,error?:Error)=>{img.onload=null;img.onerror=null;signal.removeEventListener('abort',abort);error?reject(error):resolve(value)}
    const abort=()=>{img.removeAttribute('src');finish(null,new Error('spreadsheet-aborted'))}
    signal.addEventListener('abort',abort,{once:true})
    img.onload=()=>finish(img.naturalWidth>0&&img.naturalHeight>0?img:null)
    img.onerror=()=>finish(null)
    // The worker emits bounded local rasters and generated chart SVG only.
    if(!/^data:image\/(?:png|jpeg|gif);base64,|^data:image\/svg\+xml(?:;charset=utf-8)?,/i.test(media.dataUrl)){finish(null);return}
    img.src=media.dataUrl
   })
   images.push(image)
   if(!image)(sheet.warnings??=[]).push(`Image could not be decoded: ${media.title??media.kind}`)
  }
  decoded.set(sheet,images)
 }
}
