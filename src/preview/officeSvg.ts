/** A deliberately small static SVG grammar, usable in the terminable ZIP worker.
 * This is validation, not sanitization: unsupported constructs reject the file.
 * No DOM insertion, resources, animation, filters, reuse or custom entities.
 */
const elements=new Set('svg g defs path rect circle ellipse line polyline polygon text tspan title desc clipPath linearGradient radialGradient stop'.split(' '))
const geometry=new Set('id x y x1 y1 x2 y2 dx dy width height rx ry r cx cy d points viewBox preserveAspectRatio transform gradientUnits gradientTransform spreadMethod offset clipPathUnits'.split(' '))
const paint=new Set('fill fill-rule fill-opacity stroke stroke-width stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset stroke-opacity opacity clip-path clip-rule color font-family font-size font-weight font-style text-anchor dominant-baseline alignment-baseline text-decoration letter-spacing word-spacing stop-color stop-opacity display visibility overflow shape-rendering text-rendering vector-effect'.split(' '))
const unsupported=():never=>{throw new Error('office-unsupported-content')}
const size=():never=>{throw new Error('office-size')}
const number='[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?'
/** Decode once for validation only. Original SVG bytes still go to the browser.
 * Predefined/numeric references cannot expand recursively or introduce markup.
 */
function characterReferences(value:string):string{
 const predefined:Record<string,string>={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}
 return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);|&/g,(_match,reference:string|undefined)=>{
  if(!reference)unsupported()
  if(reference![0]!=='#')return predefined[reference!]
  const point=reference![1]==='x'?Number.parseInt(reference!.slice(2),16):Number(reference!.slice(1))
  // XML 1.0 Char production, including rejection of surrogate references.
  if(!([9,10,13].includes(point)||(point>=0x20&&point<=0xD7FF)||(point>=0xE000&&point<=0xFFFD)||(point>=0x10000&&point<=0x10FFFF)))unsupported()
  return String.fromCodePoint(point)
 })
}
function checkValue(name:string,value:string){
 if(value.length>64_000)size()
 // Ban CSS escapes, residual ampersands, functions other than paint-local references,
 // and syntax capable of introducing resources or another declaration.
 if(!/^[\w\s.,%#()+\-]*$/.test(value))unsupported()
 if(/url\s*\(/i.test(value)){
  if(!['fill','stroke','clip-path'].includes(name)||!/^url\(#[A-Za-z_][\w-]*\)$/.test(value))unsupported()
 }else if(/\(/.test(value)&&!['transform','gradientTransform','fill','stroke','color','stop-color'].includes(name))unsupported()
 if(/(?:expression|javascript|https?|data|blob)\s*\(/i.test(value))unsupported()
 for(const match of value.matchAll(new RegExp(number,'g')))if(Math.abs(Number(match[0]))>1_000_000)size()
}
export function checkOfficeSvg(data:Uint8Array):number{
 if(data.byteLength>256*1024)size()
 let text=new TextDecoder('utf-8',{fatal:true}).decode(data).replace(/^\uFEFF/,'')
 // Only an ordinary XML declaration is permitted; no other processing instructions.
 text=text.replace(/^\s*<\?xml\s+version=["']1\.0["'](?:\s+encoding=["']UTF-8["'])?(?:\s+standalone=["'](?:yes|no)["'])?\s*\?>/i,'')
 if(/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)||/<\?/.test(text))unsupported()
 const stack:string[]=[];let at=0,nodes=0,root=false,closed=false,pixels=0
 while(at<text.length){
  const next=text.indexOf('<',at),end=next<0?text.length:next
  const literal=text.slice(at,end)
  if(literal.includes('>')||(!stack.length&&literal.trim()))unsupported()
  characterReferences(literal) // Validate text references, never tokenize their decoded value.
  if(next<0)break
  if(text.startsWith('<!--',next)){
   const commentEnd=text.indexOf('-->',next+4)
   if(commentEnd<0||text.slice(next+4,commentEnd).includes('--'))unsupported()
   at=commentEnd+3;continue
  }
  const close=text.indexOf('>',next);if(close<0)unsupported()
  const tag=text.slice(next+1,close);at=close+1
  if(tag.startsWith('/')){if(tag.slice(1).trim()!==stack.pop())unsupported();if(!stack.length)closed=true;continue}
  if(closed)unsupported()
  const match=/^([A-Za-z]+)([\s\S]*?)(\/?)$/.exec(tag);if(!match)unsupported()
  const [,name,body,selfClosing]=match!
  if(!elements.has(name)||(++nodes>3000))nodes>3000?size():unsupported()
  if(!root&&name!=='svg'||root&&name==='svg')unsupported()
  const attrs=new Map<string,string>();let rest=body
  while(rest.trim()){
   const attr=/^\s+([A-Za-z][\w:-]*)\s*=\s*(["'])([^"'<>]*)\2/.exec(rest)
   if(!attr)unsupported()
   const [,key,,rawValue]=attr!,value=characterReferences(rawValue)
   if(attrs.has(key))unsupported();attrs.set(key,value);rest=rest.slice(attr![0].length)
   if(key==='xmlns'){if(root||value!=='http://www.w3.org/2000/svg')unsupported()}
   else if(key==='xmlns:xlink'){if(root||value!=='http://www.w3.org/1999/xlink')unsupported()}
   else if(key==='xml:space'){if(!['default','preserve'].includes(value))unsupported()}
   else if(key==='version'){if(root||!['1.0','1.1','2.0'].includes(value))unsupported()}
   else if(key==='style'){
    for(const decl of value.split(';').filter(s=>s.trim())){
     const parts=decl.split(':');if(parts.length!==2||!paint.has(parts[0].trim()))unsupported()
     checkValue(parts[0].trim(),parts[1].trim())
    }
   }else{if(!geometry.has(key)&&!paint.has(key))unsupported();checkValue(key,value)}
  }
  if(!root){
   if(attrs.get('xmlns')!=='http://www.w3.org/2000/svg')unsupported()
   const box=attrs.get('viewBox')?.trim().split(/[\s,]+/).map(Number)
   if(box&&(box.length!==4||box.some(v=>!Number.isFinite(v))||box[2]<=0||box[3]<=0))unsupported()
   const dimension=(key:string,index:number)=>{
    const value=attrs.get(key)
    if(value===undefined)return box?.[index]??(key==='width'?300:150)
    if(!new RegExp(`^${number}(?:px)?$`).test(value))unsupported()
    return Number(value.replace(/px$/,''))
   }
   const width=dimension('width',2),height=dimension('height',3)
   if(width<=0||height<=0||width>8192||height>8192||width*height>4_000_000)size()
   // With no intrinsic dimensions the browser uses a 300 x 150 viewport.
   pixels=Math.max(300*150,Math.ceil(width)*Math.ceil(height));root=true
  }
  if(!selfClosing){stack.push(name);if(stack.length>32)size()}else if(!stack.length)closed=true
 }
 if(!root||!closed||stack.length)unsupported()
 return pixels
}
