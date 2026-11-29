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
