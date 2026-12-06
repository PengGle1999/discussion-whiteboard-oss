import JSZip from 'jszip'
import {parseXml,type XmlNode} from './spreadsheetXml'

const mediaPart=(name:string)=>/^xl\/(?:drawings|charts|media)\//i.test(name.replace(/^\//,''))
const mediaRelationship=(node:XmlNode)=>/\/(?:drawing|vmlDrawing|image|chart|chartEx)$/.test(node.attrs.Type??'')

/** Remove selected XML subtrees without reserializing retained cell text or namespaces. */
function omitElements(xml:string,omit:(node:XmlNode)=>boolean):string{
 parseXml(xml)
 let output='',start=0,skipDepth=0
 for(const match of xml.matchAll(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<[^>]*>/g)){
  const token=match[0],at=match.index!
  if(token.startsWith('<!')||token.startsWith('<?'))continue
  const closing=token.startsWith('</'),empty=token.endsWith('/>')
  if(skipDepth){
   if(closing)skipDepth--
   else if(!empty)skipDepth++
   if(!skipDepth)start=at+token.length
   continue
  }
  if(closing)continue
  const node=parseXml(empty?token:token.slice(0,-1)+'/>').children[0]
  if(omit(node)){
   output+=xml.slice(start,at)
   start=at+token.length
   if(!empty)skipDepth=1
  }
 }
 return output+xml.slice(start)
}

/** Input MUST already pass validateOfficePackage. The original is retained for media.
 * ExcelJS only owns cells: its prefix-sensitive drawing parser rejects valid OOXML.
 * Remove drawing payloads and their references from this disposable in-memory copy.
 */
export async function spreadsheetCellPackage(buffer:ArrayBuffer):Promise<ArrayBuffer>{
 const zip=await JSZip.loadAsync(buffer)
 for(const name of Object.keys(zip.files)){
  if(mediaPart(name)){zip.remove(name);continue}
  const entry=zip.file(name);if(!entry)continue
  let omit:((node:XmlNode)=>boolean)|undefined
  if(/^xl\/worksheets\/[^/]+\.xml$/i.test(name))omit=node=>['drawing','legacyDrawing','legacyDrawingHF','picture'].includes(node.name)
  else if(name.endsWith('.rels'))omit=node=>node.name==='Relationship'&&mediaRelationship(node)
  else if(name==='[Content_Types].xml')omit=node=>node.name==='Override'&&mediaPart(node.attrs.PartName??'')
  if(omit){const xml=await entry.async('string'),result=omitElements(xml,omit);if(result!==xml)zip.file(name,result)}
 }
 return zip.generateAsync({type:'arraybuffer',compression:'DEFLATE'})
}
