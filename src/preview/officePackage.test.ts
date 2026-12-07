import {describe,it,expect} from 'vitest'
import JSZip from 'jszip'
import {validateOfficePackage} from './officePackage'
async function fixture(format:'docx'|'pptx',extra:Record<string,string>={}){
 const zip=new JSZip(),word=format==='docx'
 zip.file('[Content_Types].xml',`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/${word?'word/document.xml':'ppt/presentation.xml'}" ContentType="application/vnd.openxmlformats-officedocument.${word?'wordprocessingml.document':'presentationml.presentation'}.main+xml"/></Types>`)
 zip.file(word?'word/document.xml':'ppt/presentation.xml','<root/>')
 for(const [name,value] of Object.entries(extra))zip.file(name,value)
 return zip.generateAsync({type:'arraybuffer',compression:'DEFLATE'})
}
describe('Office package boundary',()=>{
 it('allows navigation links but still rejects external images beside them',async()=>{
  const link='<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" TargetMode="External" Target="https://example.test/"/>'
  const path='word/_rels/document.xml.rels'
  await expect(validateOfficePackage(await fixture('docx',{[path]:`<Relationships>${link}</Relationships>`}),'docx')).resolves.toBeUndefined()
  const image='<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" TargetMode="External" Target="https://example.test/image.png"/>'
  await expect(validateOfficePackage(await fixture('docx',{[path]:`<Relationships>${link}${image}</Relationships>`}),'docx')).rejects.toThrow('office-external-content')
 })
 it('accepts both bounded Open XML formats',async()=>{for(const format of ['docx','pptx'] as const)await expect(validateOfficePackage(await fixture(format),format)).resolves.toBeUndefined()})
 it('rejects mismatched formats',async()=>{await expect(validateOfficePackage(await fixture('docx'),'pptx')).rejects.toThrow('office-format')})
 it.each([
  ['word/_rels/document.xml.rels','<Relationships><Relationship TargetMode="External" Target="https://example.test/image"/></Relationships>'],
  ['word/document.xml','<!DOCTYPE root [<!ENTITY x SYSTEM "file:///private">]><root>&x;</root>'],
  ['word/afchunk.html','<script>alert(1)</script>'],
  ['word/vbaProject.bin','macro'],
  ['word/media/unsafe.svg','<svg/>'],
 ])('rejects unsafe part %s',async(name,value)=>{await expect(validateOfficePackage(await fixture('docx',{[name]:value}),'docx')).rejects.toThrow()})
 it('rejects oversized declared expansion before decompression',async()=>{
  const buffer=await fixture('docx'),view=new DataView(buffer)
  for(let i=0;i<view.byteLength-46;i++)if(view.getUint32(i,true)===0x02014b50){view.setUint32(i+24,50*1024*1024,true);break}
  await expect(validateOfficePackage(buffer,'docx')).rejects.toThrow('office-size')
 })
 it('rejects oversized decoded image dimensions',async()=>{
  const zip=await JSZip.loadAsync(await fixture('docx'))
  const png=new Uint8Array(32);png.set([137,80,78,71,13,10,26,10])
  new DataView(png.buffer).setUint32(16,9000);new DataView(png.buffer).setUint32(20,100)
  zip.file('word/media/image.png',png)
  await expect(validateOfficePackage(await zip.generateAsync({type:'arraybuffer'}),'docx')).rejects.toThrow()
 })
})

it('allows bounded PPT printer metadata, but rejects arbitrary embedded binaries',async()=>{
 await expect(validateOfficePackage(await fixture('pptx',{'ppt/printerSettings/printerSettings1.bin':'printer metadata'}),'pptx')).resolves.toBeUndefined()
 for(const name of ['ppt/media/payload.bin','ppt/printerSettings/payload.bin','ppt/embeddings/oleObject1.bin','ppt/vbaProject.bin']){
  await expect(validateOfficePackage(await fixture('pptx',{[name]:'payload'}),'pptx')).rejects.toThrow('office-unsupported-content')
 }
})

it('accepts bounded inert PPT SVG media and counts its pixels',async()=>{
 const svg='<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100"><rect width="200" height="100" fill="#008080"/><text x="10" y="50">SVG</text></svg>'
 await expect(validateOfficePackage(await fixture('pptx',{'ppt/media/image.svg':svg}),'pptx')).resolves.toBeUndefined()
 await expect(validateOfficePackage(await fixture('pptx',{'ppt/media/image.svg':svg.replace('width="200"','width="9000"')}),'pptx')).rejects.toThrow('office-size')
})
it.each([
 '<script>alert(1)</script>', '<rect onload="alert(1)"/>', '<foreignObject/>',
 '<image href="https://example.test/image.png"/>', '<use href="#loop"/>',
 '<style>@import "https://example.test/style.css";</style>',
 '<rect style="fill:url(https://example.test/image.svg)"/>', '<rect fill="url(https://example.test/image.svg)"/>',
 '<animate attributeName="href"/>', '<rect fill="&#117;rl(https://example.test/x)"/>',
 '<rect xmlns="http://www.w3.org/1999/xhtml"/>', '<rect/><svg width="90000" height="90000"/>',
])('rejects active or resource-bearing SVG: %s',async(content)=>{
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100">${content}</svg>`
 await expect(validateOfficePackage(await fixture('pptx',{'ppt/media/image.svg':svg}),'pptx')).rejects.toThrow()
})
it('keeps the combined image pixel budget for SVG packages',async()=>{
 const images=Object.fromEntries(Array.from({length:9},(_,i)=>[`ppt/media/vector${i}.svg`,'<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="2000"><rect width="10" height="10"/></svg>']))
 await expect(validateOfficePackage(await fixture('pptx',images),'pptx')).rejects.toThrow('office-size')
})

it('validates SVG fallback bytes even under a PNG name',async()=>{
 const image=(body:string)=>fixture('pptx',{'ppt/media/fallback.png':'<svg xmlns="http://www.w3.org/2000/svg" width="200" height="95">'+body+'</svg>'})
 await expect(validateOfficePackage(await image('<rect width="200" height="95"/>'),'pptx')).resolves.toBeUndefined()
 await expect(validateOfficePackage(await image('<script/>'),'pptx')).rejects.toThrow()
})
