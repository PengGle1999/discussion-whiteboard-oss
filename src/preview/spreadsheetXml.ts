/** Small bounded XML reader for OOXML metadata; no DOM, DTD, entities or execution. */
export type XmlNode={name:string;attrs:Record<string,string>;children:XmlNode[];text:string}
const decode=(s:string)=>s.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi,v=>{const m:Record<string,string>={'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'"};if(m[v])return m[v];const n=v[2]==='x'?parseInt(v.slice(3,-1),16):Number(v.slice(2,-1));return Number.isInteger(n)&&n>0&&n<=0x10ffff?String.fromCodePoint(n):''})
export function parseXml(xml:string):XmlNode{
 if(xml.length>8*1024*1024||/<!DOCTYPE|<!ENTITY/i.test(xml))throw new Error('office-unsafe-xml')
 const root:XmlNode={name:'root',attrs:{},children:[],text:''},stack=[root];let count=0
 for(const token of xml.matchAll(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<[^>]*>|[^<]+/g)){
  const t=token[0];if(t.startsWith('<!--')||t.startsWith('<?'))continue
  if(t.startsWith('</')){if(stack.length<2||stack.at(-1)!.name!==t.slice(2,-1).trim().split(':').at(-1))throw new Error('office-format');stack.pop();continue}
  if(t.startsWith('<')&&!t.startsWith('<!')){
   if(++count>100000||stack.length>64)throw new Error('office-size')
   const name=/^<([^\s/>]+)/.exec(t)?.[1];if(!name)throw new Error('office-format')
   const node:XmlNode={name:name.split(':').at(-1)!,attrs:{},children:[],text:''}
   for(const a of t.matchAll(/([^\s=<>]+)\s*=\s*(["'])(.*?)\2/gs))node.attrs[a[1]]=decode(a[3])
   stack.at(-1)!.children.push(node);if(!t.endsWith('/>'))stack.push(node)
  }else stack.at(-1)!.text+=token[1]??decode(t)
 }
 if(stack.length!==1)throw new Error('office-format');return root
}
export const children=(n:XmlNode,name:string)=>n.children.filter(c=>c.name===name)
export const child=(n:XmlNode|undefined,name:string)=>n?.children.find(c=>c.name===name)
export const descendants=(n:XmlNode,name:string):XmlNode[]=>n.children.flatMap(c=>[...(c.name===name?[c]:[]),...descendants(c,name)])
export const content=(n:XmlNode|undefined):string=>n?n.text+n.children.map(content).join(''):''
export const val=(n:XmlNode|undefined,name:string,fallback='')=>child(n,name)?.attrs.val??fallback
