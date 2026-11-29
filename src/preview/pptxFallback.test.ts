import {it,expect} from 'vitest'
import JSZip from 'jszip'
import {preparePptxFallback} from './pptxFallback'
import {validateOfficePackage} from './officePackage'
import {officeFixture} from './officeFixtures'
async function sample(primary='rId1',type='hdphoto'){
 const z=await JSZip.loadAsync(await officeFixture('pptx'))
 const png=new Uint8Array(24);png.set([137,80,78,71,13,10,26,10]);const v=new DataView(png.buffer);v.setUint32(16,2);v.setUint32(20,2)
 z.file('ppt/media/image.png',png);z.file('ppt/media/hdphoto.wdp',new Uint8Array([73,73,188,1,8,0,0,0]))
 z.file('ppt/slides/_rels/slide1.xml.rels',`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image.png"/><Relationship Id="rId2" Type="http://schemas.microsoft.com/office/2007/relationships/${type}" Target="../media/hdphoto.wdp"/></Relationships>`)
 z.file('ppt/slides/slide1.xml',`<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><a:blip r:embed="${primary}"><a:extLst><a:ext><a14:imgProps><a14:imgLayer r:embed="rId2"/></a14:imgProps></a:ext></a:extLst></a:blip></p:sld>`)
 return z.generateAsync({type:'arraybuffer'})
}
it('uses the normal raster and removes only inert WDP editing data from a preview copy',async()=>{
 const input=await sample();await expect(validateOfficePackage(input,'pptx')).resolves.toBeUndefined()
 const output=await preparePptxFallback(input),z=await JSZip.loadAsync(output)
 expect(z.file('ppt/media/hdphoto.wdp')).toBeNull()
 expect(await z.file('ppt/slides/slide1.xml')!.async('string')).not.toContain('imgLayer')
 expect(await z.file('ppt/slides/slide1.xml')!.async('string')).toContain('rId1')
 expect((await JSZip.loadAsync(input)).file('ppt/media/hdphoto.wdp')).not.toBeNull()
})
it.each([['rId2','hdphoto'],['missing','hdphoto'],['rId1','image']])('rejects missing fallback or unsupported WDP usage %s %s',async(primary,type)=>{
 await expect(preparePptxFallback(await sample(primary,type))).rejects.toThrow('office-unsupported-content')
})

it('rejects a missing raster and primary WDP use outside edit layers',async()=>{
 for(const variant of ['missing','primary']){
  const z=await JSZip.loadAsync(await sample())
  if(variant==='missing')z.remove('ppt/media/image.png')
  else z.file('ppt/slides/slide1.xml',(await z.file('ppt/slides/slide1.xml')!.async('string')).replace('<a:extLst>','<a:blip r:embed="rId2"/><a:extLst>'))
  await expect(preparePptxFallback(await z.generateAsync({type:'arraybuffer'}))).rejects.toThrow('office-unsupported-content')
 }
})
it('keeps signature checks and refuses WDP for Word',async()=>{
 const z=await JSZip.loadAsync(await sample());z.file('ppt/media/hdphoto.wdp','not an image')
 await expect(validateOfficePackage(await z.generateAsync({type:'arraybuffer'}),'pptx')).rejects.toThrow('office-unsupported-content')
 const word=await JSZip.loadAsync(await officeFixture('docx'));word.file('word/media/image.wdp',new Uint8Array([73,73,188,1,8,0,0,0]))
 await expect(validateOfficePackage(await word.generateAsync({type:'arraybuffer'}),'docx')).rejects.toThrow('office-unsupported-content')
})
