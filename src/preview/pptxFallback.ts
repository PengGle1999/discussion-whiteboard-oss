import JSZip from 'jszip'
const relNs='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const drawingNs='http://schemas.openxmlformats.org/drawingml/2006/main'
const editNs='http://schemas.microsoft.com/office/drawing/2010/main'
const unsupported=():never=>{throw new Error('office-unsupported-content')}
const xml=(text:string)=>{const doc=new DOMParser().parseFromString(text,'application/xml');if(doc.querySelector('parsererror'))unsupported();return doc}
/** Called only after bounded package validation. Never decodes WDP or changes original bytes. */
export async function preparePptxFallback(buffer:ArrayBuffer):Promise<ArrayBuffer>{
 const zip=await JSZip.loadAsync(buffer)
 const wdp=new Set(Object.keys(zip.files).filter(name=>/^ppt\/media\/[^/]+\.wdp$/i.test(name)))
 // Some writers put identical SVG bytes in the PNG fallback. Use the validated SVG part.
 const aliases=new Map<string,string>()
 for(const path of Object.keys(zip.files).filter(n=>/^ppt\/media\/[^/]+\.png$/i.test(n))){
  const bytes=await zip.file(path)!.async('uint8array')
  if(new TextDecoder().decode(bytes.subarray(0,5))!=='<svg ')continue
  const svg=path+'.svg'
  if(zip.files[svg])unsupported()
  zip.file(svg,bytes);aliases.set(path,svg)
 }
 if(!wdp.size&&!aliases.size)return buffer
 for(const name of Object.keys(zip.files).filter(name=>name.endsWith('.rels'))){
  const relDoc=xml(await zip.file(name)!.async('string'))
  const source=name.replace('/_rels/','/').replace(/\.rels$/,'')
  const targets=new Map<string,Element>()
  for(const rel of [...relDoc.getElementsByTagNameNS('*','Relationship')]){
   const id=rel.getAttribute('Id');if(!id||targets.has(id))unsupported();targets.set(id!,rel)
  }
  const resolve=(rel:Element)=>{
   if(rel.getAttribute('TargetMode')==='External')return ''
   const target=rel.getAttribute('Target')??''
   const url=new URL(target,'https://preview.invalid/'+source)
   return url.origin==='https://preview.invalid'?decodeURIComponent(url.pathname.slice(1)):''
  }
  let changed=false
  for(const rel of targets.values()){
   if(!aliases.has(resolve(rel)))continue
   if(rel.getAttribute('Type')!==relNs+'/image')unsupported()
   rel.setAttribute('Target',rel.getAttribute('Target')!+'.svg');changed=true
  }
  if(changed)zip.file(name,new XMLSerializer().serializeToString(relDoc))
  const affected=[...targets].filter(([,rel])=>wdp.has(resolve(rel)))
  if(!affected.length)continue
  const part=zip.file(source);if(!part)unsupported()
  const doc=xml(await part!.async('string'))
  const edits=new Set<Element>()
  for(const [id,rel] of affected){
   if(rel.getAttribute('Type')!=='http://schemas.microsoft.com/office/2007/relationships/hdphoto')unsupported()
   for(const node of [...doc.getElementsByTagName('*')]){
    for(const attr of [...node.attributes]){
     if(attr.namespaceURI!==relNs||attr.value!==id)continue
     if(node.namespaceURI!==editNs||node.localName!=='imgLayer'||attr.localName!=='embed')unsupported()
     const props=node.parentElement,ext=props?.parentElement,list=ext?.parentElement,blip=list?.parentElement
     if(props?.namespaceURI!==editNs||props.localName!=='imgProps'||ext?.localName!=='ext'||ext.namespaceURI!==drawingNs||list?.localName!=='extLst'||blip?.localName!=='blip'||blip.namespaceURI!==drawingNs)unsupported()
     const fallback=targets.get(blip!.getAttributeNS(relNs,'embed')??'')
     if(!fallback||fallback.getAttribute('Type')!=='http://schemas.openxmlformats.org/officeDocument/2006/relationships/image')unsupported()
     const path=resolve(fallback!)
     if(!/^ppt\/media\/[^/]+\.(png|jpe?g|gif)$/i.test(path)||!zip.file(path))unsupported()
     edits.add(props!)
    }
   }
   rel.remove()
  }
  for(const props of edits)props.remove()
  zip.file(source,new XMLSerializer().serializeToString(doc))
  zip.file(name,new XMLSerializer().serializeToString(relDoc))
 }
 // The renderer never receives these opaque image-editing resources.
 for(const name of wdp)zip.remove(name)
 return zip.generateAsync({type:'arraybuffer',compression:'DEFLATE'})
}
