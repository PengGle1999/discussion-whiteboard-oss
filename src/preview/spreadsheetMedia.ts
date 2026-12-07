import JSZip from 'jszip'
import {parseChart3d,render3d,type Chart3dView} from './spreadsheetChart3d'
import {child,children,content,descendants,parseXml,type XmlNode} from './spreadsheetXml'
import {chartSvg,parseChart,type ChartView} from './spreadsheetChart'
import {chartExSvg,parseChartExAsync,type ChartExView} from './spreadsheetChartEx'
export type SheetMedia={kind:'image'|'chart';x:number;y:number;width:number;height:number;dataUrl:string;title?:string}
type SheetTarget={name:string;rows:number[];columns:number[];media?:SheetMedia[];warnings?:string[]}
function resolve(base:string,target:string){
 if(typeof target!=='string'||!target||/[\\:\x00-\x1f]/.test(target)||target.startsWith('//'))throw new Error('office-format')
 const parts=target.startsWith('/')?[]:base.split('/').slice(0,-1)
 for(const p of target.split('/')){if(p==='..'){if(!parts.length)throw new Error('office-format');parts.pop()}else if(p&&p!=='.')parts.push(p)}return parts.join('/')
}
const ref=(n:XmlNode|undefined,key='id')=>n?Object.entries(n.attrs).find(([name])=>name.endsWith(':'+key))?.[1]??'':''
const relPath=(path:string)=>path.replace(/([^/]+)$/,'_rels/$1.rels')
function raster(data:Uint8Array):{mime:string;pixels:number}{
 const v=new DataView(data.buffer,data.byteOffset,data.byteLength);let width=0,height=0,mime=''
 if(data.length>=24&&[137,80,78,71,13,10,26,10].every((n,i)=>data[i]===n)){width=v.getUint32(16);height=v.getUint32(20);mime='image/png'}
 else if(data.length>=10&&/^GIF8[79]a$/.test(new TextDecoder().decode(data.slice(0,6)))){width=v.getUint16(6,true);height=v.getUint16(8,true);mime='image/gif'}
 else if(data[0]===255&&data[1]===216){let p=2;mime='image/jpeg';while(p+4<data.length){if(data[p++]!==255)break;while(data[p]===255)p++;const marker=data[p++];if(marker===217||marker===218)break;const length=v.getUint16(p);if(length<2||p+length>data.length)break;if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)&&length>=7){height=v.getUint16(p+3);width=v.getUint16(p+5);break}p+=length}}
 if(!width||!height||width>8192||height>8192||width*height>16000000)throw new Error('spreadsheet-image-format-or-limit')
 return {mime,pixels:width*height}
}
function position(n:XmlNode|undefined,rows:number[],columns:number[]){
 const axis=(key:string,offset:string,sizes:number[],fallback:number)=>{const i=Number(content(child(n,key))||0),off=Number(content(child(n,offset))||0)/9525;if(!Number.isInteger(i)||i<0||i>(key==='row'?10000:256)||!Number.isFinite(off)||off<0||off>200000)throw new Error('spreadsheet-limit');return sizes.slice(0,i).reduce((a,b)=>a+b,0)+Math.max(0,i-sizes.length)*fallback+off}
 return {x:axis('col','colOff',columns,84),y:axis('row','rowOff',rows,24)}
}
export async function attachSpreadsheetMedia(buffer:ArrayBuffer,sheets:SheetTarget[]):Promise<void>{
 const zip=await JSZip.loadAsync(buffer);let mediaCount=0,pixels=0,bytes=0
 const generatedChart=(model:ChartView|ChartExView|Chart3dView,width:number,height:number)=>{
  pixels+=Math.max(240,Math.min(1600,width))*Math.max(180,Math.min(1200,height))
  if(pixels>32000000)throw new Error('spreadsheet-media-limit')
  const dataUrl='data:image/svg+xml;charset=utf-8,'+encodeURIComponent('rotX' in model?render3d(model,width,height):'kind' in model?chartExSvg(model,width,height):chartSvg(model,width,height));bytes+=dataUrl.length
  if(bytes>16000000)throw new Error('spreadsheet-media-limit');return dataUrl
 }

 const xml=async(path:string)=>{const entry=zip.file(path);if(!entry)throw new Error('office-format');return parseXml(await entry.async('string'))}
 const rels=async(path:string)=>{const out=new Map<string,string>();if(!zip.file(relPath(path)))return out;for(const r of descendants(await xml(relPath(path)),'Relationship')){if(r.attrs.TargetMode==='External')continue;out.set(r.attrs.Id,resolve(path,r.attrs.Target))}return out}
 const workbook=await xml('xl/workbook.xml'),bookRels=await rels('xl/workbook.xml')
 for(const node of descendants(workbook,'sheet')){
  const sheet=sheets.find(s=>s.name===node.attrs.name);if(!sheet)continue
  const path=bookRels.get(ref(node));if(!path)continue
  const worksheet=await xml(path),sheetRels=await rels(path);sheet.media=[];sheet.warnings=[]
  // Drawing anchors can extend past the used cell range. Preserve explicit sizes there too.
  const format=descendants(worksheet,'sheetFormatPr')[0]
  const defaultRow=Math.min(300,Math.max(20,Number(format?.attrs.defaultRowHeight??18)*4/3)),defaultCol=Math.min(600,Math.max(30,Number(format?.attrs.defaultColWidth??12)*7))
  const anchorRows=Array.from({length:10000},(_,i)=>sheet.rows[i]??defaultRow),anchorCols=Array.from({length:256},(_,i)=>sheet.columns[i]??defaultCol)
  for(const row of descendants(worksheet,'row')){const i=Number(row.attrs.r)-1;if(Number.isInteger(i)&&i>=0&&i<10000){if(row.attrs.hidden==='1')anchorRows[i]=0;else if(row.attrs.ht&&Number.isFinite(Number(row.attrs.ht)))anchorRows[i]=Math.min(300,Math.max(20,Number(row.attrs.ht)*4/3))}}
  for(const col of descendants(worksheet,'col')){const start=Number(col.attrs.min),end=Number(col.attrs.max);if(!Number.isInteger(start)||!Number.isInteger(end)||start<1||end>256||end<start)throw new Error('spreadsheet-limit');for(let i=start-1;i<end;i++)anchorCols[i]=col.attrs.hidden==='1'?0:col.attrs.width&&Number.isFinite(Number(col.attrs.width))?Math.min(600,Math.max(30,Number(col.attrs.width)*7)):anchorCols[i]}

  for(const drawing of descendants(worksheet,'drawing')){
   const drawingPath=sheetRels.get(ref(drawing));if(!drawingPath)continue
   const drawingXml=await xml(drawingPath),drawingRels=await rels(drawingPath)
   for(const anchor of drawingXml.children.flatMap(n=>n.children).filter(n=>['twoCellAnchor','oneCellAnchor','absoluteAnchor'].includes(n.name))){
    if(++mediaCount>100)throw new Error('spreadsheet-media-limit')
    const p=anchor.name==='absoluteAnchor'?{x:Number(child(anchor,'pos')?.attrs.x??0)/9525,y:Number(child(anchor,'pos')?.attrs.y??0)/9525}:position(child(anchor,'from'),anchorRows,anchorCols)
    const end=child(anchor,'to'),ext=child(anchor,'ext'),q=end?position(end,anchorRows,anchorCols):null
    const width=q?q.x-p.x:Number(ext?.attrs.cx??0)/9525,height=q?q.y-p.y:Number(ext?.attrs.cy??0)/9525
    if(![p.x,p.y,width,height].every(Number.isFinite)||p.x<0||p.y<0||width<0||height<0||p.x+width>200000||p.y+height>300000)throw new Error('spreadsheet-media-limit')
    if(width===0||height===0)continue
    const pic=child(anchor,'pic'),chart=descendants(anchor,'chart')[0]
    const title=descendants(anchor,'cNvPr')[0]?.attrs.descr||descendants(anchor,'cNvPr')[0]?.attrs.name
    if(pic){const blip=descendants(pic,'blip')[0],imagePath=drawingRels.get(ref(blip,'embed'));if(!imagePath){sheet.warnings.push('圖片缺少內嵌資料');continue}
     const entry=zip.file(imagePath);if(!entry)throw new Error('office-format');const data=await entry.async('uint8array'),info=raster(data);pixels+=info.pixels;bytes+=data.length
     if(pixels>32000000||bytes>16000000)throw new Error('spreadsheet-media-limit')
     let binary='';for(let i=0;i<data.length;i+=8192)binary+=String.fromCharCode(...data.subarray(i,i+8192))
     sheet.media.push({kind:'image',...p,width,height,title,dataUrl:`data:${info.mime};base64,${btoa(binary)}`})
     if(descendants(pic,'srcRect').some(n=>Object.values(n.attrs).some(v=>Number(v)!==0))||descendants(pic,'xfrm').some(n=>n.attrs.rot||n.attrs.flipH||n.attrs.flipV))sheet.warnings.push('圖片裁切／旋轉以原圖預覽')
    }else if(chart){const chartPath=drawingRels.get(ref(chart));if(!chartPath||!zip.file(chartPath)){sheet.warnings.push('圖表缺少內嵌資料');continue}
     const chartXml=await zip.file(chartPath)!.async('string')
     const chartRoot=parseXml(chartXml).children[0]
     const rootTag=chartXml.replace(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>/g,'').trim().match(/^<([^\s/>]+)/)?.[1]??''
     const rootNamespace=rootTag.includes(':')?`xmlns:${rootTag.split(':')[0]}`:'xmlns'
     const chartEx=chartRoot?.name==='chartSpace'&&chartRoot.attrs[rootNamespace]==='http://schemas.microsoft.com/office/drawing/2014/chartex'
     const model=chartEx?await parseChartExAsync(chartXml):(parseChart3d(chartXml,['1','true'].includes(descendants(workbook,'workbookPr')[0]?.attrs.date1904))??parseChart(chartXml));sheet.warnings.push(...model.warnings)
     sheet.media.push({kind:'chart',...p,width,height,title:model.title||title||'圖表',dataUrl:generatedChart(model,width,height)})
    }else {const warning='未支援的繪圖物件（圖形或新版圖表）';sheet.warnings.push(warning);sheet.media.push({kind:'chart',...p,width,height,title:title||warning,dataUrl:generatedChart({title:title||warning,groups:[],warnings:[warning]},width,height)})}
   }
  }
  sheet.warnings=[...new Set(sheet.warnings)]
 }
}
