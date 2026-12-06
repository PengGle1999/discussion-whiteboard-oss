import {expect,it} from 'vitest'
import {checkOfficeSvg} from './officeSvg'
const check=(text:string)=>checkOfficeSvg(new TextEncoder().encode(text))
const wrap=(content:string,attrs='width="320" height="180"')=>`<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${content}</svg>`
it('accepts static Office-style vectors, local paint/clip references and text',()=>{
 expect(check('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+wrap('<defs><linearGradient id="shade"><stop offset="0%" stop-color="#fff"/><stop offset="100%" stop-color="#888"/></linearGradient><clipPath id="clip"><rect width="320" height="180"/></clipPath></defs><g clip-path="url(#clip)" transform="translate(2 3)"><path d="M0 0 L20 0 L10 10 Z" style="fill:url(#shade);stroke:#123;stroke-width:2"/><text x="20" y="30" font-family="Arial">靜態 SVG</text></g>','width="320px" height="180px" version="1.1" overflow="hidden"'))).toBe(57600)
})
it.each([
 '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///private">]><svg/>',
 '<?xml-stylesheet href="https://example.test/x.css"?><svg/>',
 wrap('<rect style="fill:u\\72l(https://example.test/x)"/>'),
 wrap('<rect style="fill:red; background-image:url(https://example.test/x)"/>'),
 wrap('<a href="https://example.test/"><text>link</text></a>'),
 wrap('<set attributeName="fill" to="red"/>'),
 wrap('<image href="data:image/svg+xml,payload"/>'),
 wrap('<filter id="f"><feTurbulence/></filter>'),
 wrap('<rect fill="url(#a) red"/>'),
 wrap('<g xml:base="https://example.test/"/>'),
 wrap('<g xmlns:x="https://example.test/"/>'),
 wrap('<rect width="1" width="2"/>'),
 wrap('<g></rect>'), wrap('<svg:rect/>'), wrap('<rect/><'),
 wrap('<![CDATA[hello]]>'),
 wrap('', 'width="100%" height="100%"'),
 wrap('', 'viewBox="0 0 NaN 3"'),
])('rejects non-static or malformed SVG without repair: %s',text=>expect(()=>check(text)).toThrow())
it.each([
 wrap('', 'width="8193" height="1"'),
 wrap('', 'width="2001" height="2000"'),
 wrap('', 'viewBox="0 0 100000 100000"'),
 wrap('<g>'.repeat(32)+'</g>'.repeat(32)),
 wrap('<rect/>'.repeat(3001)),
 wrap('<path d="'+'M1 1 '.repeat(13000)+'"/>'),
 wrap('x'.repeat(256*1024)),
])('bounds SVG resources: %s',text=>expect(()=>check(text)).toThrow('office-size'))
it('bounds dimensions inferred from viewBox and counts the default viewport',()=>{
 expect(check(wrap('','viewBox="0 0 1000 500"'))).toBe(500000)
 expect(check(wrap('',''))).toBe(45000)
})
it('allows bounded inert generator comments while rejecting malformed comment delimiters',()=>{
 expect(check('<!-- generator metadata -->'+wrap('<!-- shape metadata --><rect width="30" height="20"/>')+'<!-- end -->')).toBe(57600)
 for(const text of [wrap('<!-- invalid -- comment -->'),wrap('<!-- unclosed'),wrap('<rect width="2<!-- comment -->3"/>')])expect(()=>check(text)).toThrow()
})
it('allows predefined and numeric references without interpreting decoded text as markup',()=>{
 const source=wrap('<title>R&amp;D &quot;title&quot; &apos;text&apos;</title><text>&lt;script&gt;literal&lt;/script&gt; &#65; &#x4E2D; &#x1F600; &amp;lt;</text><rect width="&#51;0" fill="&#35;008080" style="fill:&#117;rl(#shade)"/>')
 expect(check(source)).toBe(57600)
 const doc=new DOMParser().parseFromString(source,'image/svg+xml')
 expect(doc.querySelector('parsererror')).toBeNull()
 expect(doc.querySelector('script')).toBeNull()
 expect(doc.querySelector('title')?.textContent).toBe('R&D "title" \'text\'')
 expect(doc.querySelector('text')?.textContent).toBe('<script>literal</script> A 中 😀 &lt;')
 expect(doc.querySelector('rect')?.getAttribute('fill')).toBe('#008080')
})
it.each([
 '<rect fill="&#117;rl(https://example.test/a)"/>',
 '<rect style="fill:&#117;rl(&quot;https://example.test/a&quot;)"/>',
 '<rect style="fill:red&#59;background-image:url(https://example.test/a)"/>',
 '<rect fill="u&#92;72l(https://example.test/a)"/>',
 '<rect fill="&amp;#117;rl(https://example.test/a)"/>',
 '<rect fill="&#x0;"/>', '<text>&unknown;</text>', '<text>&#0;</text>',
 '<text>&#xD800;</text>', '<text>&#x110000;</text>', '<text>&#xFFFF;</text>',
 '<text>&#x1f;</text>', '<text>&#NaN;</text>', '<text>&#65</text>', '<text>R&D</text>',
])('rejects encoded unsafe attributes and invalid references: %s',content=>expect(()=>check(wrap(content))).toThrow())
