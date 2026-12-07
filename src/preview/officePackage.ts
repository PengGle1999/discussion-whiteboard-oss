import JSZip from 'jszip'
import {checkOfficeSvg} from './officeSvg'
export type OfficeFormat = 'docx' | 'pptx'
export const OFFICE_LIMITS = {input:5*1024*1024,entries:2000,entry:8*1024*1024,total:32*1024*1024,pages:100} as const
const fail=(code:string):never=>{throw new Error(code)}
/** Inspect the central directory before allowing a ZIP library to allocate output. */
export function inspectOfficeZip(buffer:ArrayBuffer):Map<string,number>{
 if(buffer.byteLength>OFFICE_LIMITS.input||buffer.byteLength<22)fail('office-size')
 const view=new DataView(buffer),bytes=new Uint8Array(buffer)
 let end=-1
 for(let i=buffer.byteLength-22;i>=Math.max(0,buffer.byteLength-65557);i--){
  if(view.getUint32(i,true)===0x06054b50&&i+22+view.getUint16(i+20,true)===buffer.byteLength){end=i;break}
 }
 if(end<0||view.getUint16(end+4,true)||view.getUint16(end+6,true))fail('office-format')
 const count=view.getUint16(end+10,true),size=view.getUint32(end+12,true),offset=view.getUint32(end+16,true)
 if(count<1||count>OFFICE_LIMITS.entries||count!==view.getUint16(end+8,true)||offset+size!==end)fail('office-size')
 const names=new Map<string,number>();let cursor=offset,total=0
 for(let i=0;i<count;i++){
  if(cursor+46>end||view.getUint32(cursor,true)!==0x02014b50)fail('office-format')
  const flags=view.getUint16(cursor+8,true),method=view.getUint16(cursor+10,true),compressed=view.getUint32(cursor+20,true),expanded=view.getUint32(cursor+24,true)
  const length=view.getUint16(cursor+28,true),extra=view.getUint16(cursor+30,true),comment=view.getUint16(cursor+32,true),local=view.getUint32(cursor+42,true)
  if(flags&1||![0,8].includes(method)||expanded>OFFICE_LIMITS.entry||(total+=expanded)>OFFICE_LIMITS.total)fail('office-size')
  if(cursor+46+length+extra+comment>end||local+30>offset||view.getUint32(local,true)!==0x04034b50)fail('office-format')
  const name=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(cursor+46,cursor+46+length))
  if(!name||name.startsWith('/')||name.includes('\\')||name.includes(':')||name.split('/').some(p=>p==='.'||p==='..')||/[\x00-\x1f]/.test(name)||names.has(name))fail('office-format')
  const localNameLength=view.getUint16(local+26,true),localExtra=view.getUint16(local+28,true)
  if(local+30+localNameLength+localExtra+compressed>offset||view.getUint16(local+6,true)!==flags||view.getUint16(local+8,true)!==method)fail('office-format')
  const localName=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(local+30,local+30+localNameLength))
  if(localName!==name)fail('office-format')
  names.set(name,expanded);cursor+=46+length+extra+comment
 }
 if(cursor!==end)fail('office-format')
 return names
}
function checkRaster(data:Uint8Array){
 const view=new DataView(data.buffer,data.byteOffset,data.byteLength)
 let width=0,height=0
 if(data.length>=24&&[137,80,78,71,13,10,26,10].every((v,i)=>data[i]===v)){width=view.getUint32(16);height=view.getUint32(20)}
 else if(data.length>=10&&new TextDecoder().decode(data.subarray(0,3))==='GIF'){width=view.getUint16(6,true);height=view.getUint16(8,true)}
 else if(data[0]===255&&data[1]===216){
  let at=2
  while(at+4<data.length){
   if(data[at++]!==255)break
   while(data[at]===255)at++
   const marker=data[at++];if(marker===217||marker===218)break
   const length=view.getUint16(at);if(length<2||at+length>data.length)break
   if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)&&length>=7){height=view.getUint16(at+3);width=view.getUint16(at+5);break}
   at+=length
  }
 }else fail('office-unsupported-content')
 if(!width||!height||width>8192||height>8192||width*height>16_000_000)fail('office-size')
 return width*height
}
function boundedEntry(entry:JSZip.JSZipObject,expected:number):Promise<Uint8Array>{
 return new Promise((resolve,reject)=>{
  const chunks:Uint8Array[]=[];let size=0,done=false
  const stream=(entry as JSZip.JSZipObject & {internalStream:(type:string)=>{on:(event:string,handler:(value:any)=>void)=>unknown;pause:()=>void;resume:()=>void}}).internalStream('uint8array')
  stream.on('data',(chunk:Uint8Array)=>{if(done)return;size+=chunk.length;if(size>expected||size>OFFICE_LIMITS.entry){done=true;stream.pause();reject(new Error('office-size'));return}chunks.push(chunk)})
  stream.on('error',(error:Error)=>{if(!done){done=true;reject(error)}})
  stream.on('end',()=>{if(done)return;done=true;if(size!==expected){reject(new Error('office-format'));return}const all=new Uint8Array(size);let at=0;for(const chunk of chunks){all.set(chunk,at);at+=chunk.length}resolve(all)})
  stream.resume()
 })
}
/** Runs in a terminable worker in production; never execute embedded content. */
export async function validateOfficePackage(buffer:ArrayBuffer,format:OfficeFormat|'xlsx'):Promise<void>{
 const sizes=inspectOfficeZip(buffer),zip=await JSZip.loadAsync(buffer)
 const main=format==='xlsx'?'xl/workbook.xml':format==='docx'?'word/document.xml':'ppt/presentation.xml'
 if(!sizes.has(main)||!sizes.has('[Content_Types].xml')||sizes.has(format==='docx'?'ppt/presentation.xml':'word/document.xml'))fail('office-format')
 let contentTypes='',xmlNodes=0,totalPixels=0
 for(const [name,size] of sizes){
  if(name.endsWith('/'))continue
  // XLSX/PPTX printer settings are bounded inert device metadata, not embedded objects.
  // The preview never applies them; retain all byte bounds and reject other binaries.
  const printerSettings=(format==='xlsx'&&/^xl\/printerSettings\/printerSettings[1-9]\d*\.bin$/.test(name))
   ||(format==='pptx'&&/^ppt\/printerSettings\/printerSettings[1-9]\d*\.bin$/.test(name))
  const svg=format==='pptx'&&/^ppt\/media\/[^/]+\.svg$/i.test(name)
  if(/(?:vbaProject|activeX|oleObject|afchunk)/i.test(name)||(!printerSettings&&!svg&&/\.(?:bin|html?|svg|svgz|js|exe|dll|wmf|emf)$/i.test(name)))fail('office-unsupported-content')
  const entry=zip.file(name);if(!entry)fail('office-format')
  const data=await boundedEntry(entry!,size)
  // Bounded opaque WDP edit layers are removed before PPT rendering; no WDP decoder runs.
  const wdp=format==='pptx'&&/^ppt\/media\/[^/]+\.wdp$/i.test(name)
  if(svg||(format==='pptx'&&/^ppt\/media\/[^/]+\.png$/i.test(name)&&new TextDecoder().decode(data.subarray(0,5))==='<svg ')){totalPixels+=checkOfficeSvg(data);if(totalPixels>32_000_000)fail('office-size')}
  else if(wdp){if(data.length<8||![73,73,188,1].every((v,i)=>data[i]===v))fail('office-unsupported-content')}
  else if(/^(?:word|ppt)\/media\//i.test(name)){totalPixels+=checkRaster(data);if(totalPixels>32_000_000)fail('office-size')}
  if(/\.(?:xml|rels)$/i.test(name)){
   const xml=new TextDecoder('utf-8',{fatal:true}).decode(data)
   if(xml.includes('\0')||/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(xml))fail('office-unsafe-xml')
   xmlNodes+=(xml.match(/</g)||[]).length;if(xmlNodes>100_000)fail('office-size')
   const normalized=xml.replace(/&#(x[0-9a-f]+|[0-9]+);/gi,(_,n:string)=>String.fromCodePoint(n[0].toLowerCase()==='x'?parseInt(n.slice(1),16):parseInt(n,10)))
   if(format==='xlsx'&&/^xl\/worksheets\/.*\.xml$/i.test(name)){
    for(const match of normalized.matchAll(/\b(?:r|ref)\s*=\s*['"]([^'"]+)['"]/g)){
     for(const address of match[1].split(':')){
      const cell=/^\$?([A-Z]+)\$?(\d+)$/i.exec(address)
      if(cell){let col=0;for(const letter of cell[1].toUpperCase())col=col*26+letter.charCodeAt(0)-64;if(col>256||Number(cell[2])>10000)fail('spreadsheet-limit')}
      else if(/^\d+$/.test(address)&&Number(address)>10000)fail('spreadsheet-limit')
     }
    }
   }
   // Hyperlinks are inert navigation, not fetched media. The rendered anchors
   // are stripped before snapshotting; all other external relationships fail.
   const resourceXml=name.endsWith('.rels')?normalized.replace(/<(?:\w+:)?Relationship\b[^<>]*\/>/g,tag=>{
    const type=tag.match(/\sType\s*=\s*(["'])(.*?)\1/)
    return type&&/^https?:\/\/(?:schemas\.openxmlformats\.org\/officeDocument\/2006|purl\.oclc\.org\/ooxml\/officeDocument)\/relationships\/hyperlink$/.test(type[2])?'':tag
   }):normalized
   if(/\bTargetMode\s*=\s*['"]External['"]/i.test(resourceXml)||/<(?:\w+:)?altChunk\b/i.test(normalized))fail('office-external-content')
   if(name==='[Content_Types].xml')contentTypes=xml
  }
 }
 const type=format==='xlsx'?'spreadsheetml.sheet':format==='docx'?'wordprocessingml.document':'presentationml.presentation'
 if(!contentTypes.includes(`application/vnd.openxmlformats-officedocument.${type}.main+xml`)||/macroEnabled/i.test(contentTypes))fail('office-format')
 if(format==='pptx'&&[...sizes.keys()].filter(name=>/^ppt\/slides\/slide\d+\.xml$/.test(name)).length>OFFICE_LIMITS.pages)fail('office-pages')
}
