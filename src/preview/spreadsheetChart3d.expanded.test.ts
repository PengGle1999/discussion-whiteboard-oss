import {describe,it,expect} from 'vitest'
import {parseChart3d,render3d} from './spreadsheetChart3d'
const cache=(xs:(string|number)[],t='num')=>`<${t}Lit><ptCount val="${xs.length}"/>${xs.map((x,i)=>`<pt idx="${i}"><v>${x}</v></pt>`).join('')}</${t}Lit>`
const fixture=(kind:string,settings='',view='',rows=[[2,4],[3,1]])=>`<chartSpace><chart><view3D><rotX val="30"/><rotY val="20"/>${view}</view3D><plotArea><${kind}>${settings}${rows.map(xs=>`<ser><cat>${cache(['A','B'],'str')}</cat><val>${cache(xs)}</val></ser>`).join('')}</${kind}></plotArea></chart></chartSpace>`
const render=(xml:string)=>render3d(parseChart3d(xml)!,600,400)
describe('expanded cached chart geometry',()=>{
 it.each(['box','cylinder','cone','pyramid'])('draws %s with horizontal stacked values',shape=>{const xml=fixture('bar3DChart',`<barDir val="bar"/><grouping val="stacked"/><shape val="${shape}"/>`);expect(parseChart3d(xml)?.kind).toBe('bar3D');expect(render(xml)).toContain(`data-shape="${shape}"`);expect(render(xml)).toContain('data-end="5"');expect(render(xml)).not.toMatch(/NaN|Infinity/)})
 it('normalizes percent stacks and separates standard depth layers',()=>{expect(render(fixture('bar3DChart','<grouping val="percentStacked"/>'))).toContain('data-end="1"');expect(render(fixture('bar3DChart','<grouping val="standard"/>'))).not.toEqual(render(fixture('bar3DChart','<grouping val="clustered"/>')))})
 it.each(['line3DChart','area3DChart','pie3DChart','surface3DChart','surfaceChart'])('draws %s as explicit geometry',kind=>{const xml=fixture(kind,'','',kind==='pie3DChart'?[[2,4]]:undefined);expect(parseChart3d(xml)?.kind).toBe(kind.replace('Chart',''));expect(render(xml)).toContain('data-primitive=');expect(render(xml)).toContain('簡化');expect(render(xml)).not.toMatch(/NaN|Infinity/)})
 it('produces distinct filled contour bands and wireframe isolines',()=>{const filled=render(fixture('surfaceChart')),wire=render(fixture('surfaceChart','<wireframe val="1"/>'));expect(filled).toContain('data-band=');expect(wire).toContain('data-isoline=');expect(wire).not.toContain('data-band=')})
 it('honors zero/reverse rotation, dimensions and perspective',()=>{const base=fixture('bar3DChart');for(const xml of [base.replace('rotX val="30"','rotX val="0"'),base.replace('rotY val="20"','rotY val="220"'),base.replace('</view3D>','<hPercent val="200"/><depthPercent val="200"/></view3D>'),base.replace('</view3D>','<perspective val="100"/></view3D>')]){expect(parseChart3d(xml)?.kind).toBe('bar3D');expect(render(xml)).not.toEqual(render(base));expect(render(xml)).not.toMatch(/NaN|Infinity/)}})
 it('keeps right-angle front edges perpendicular and ignores perspective',()=>{const xml=fixture('bar3DChart','','<rAngAx val="1"/>'),svg=render(xml),doc=new DOMParser().parseFromString(svg,'image/svg+xml'),front=doc.querySelector('[data-face="front"]')!,pairs=[...front.getAttribute('d')!.matchAll(/[ML]([-\d.]+),([-\d.]+)/g)].map(m=>[Number(m[1]),Number(m[2])]);expect(pairs[0][1]).toBe(pairs[1][1]);expect(pairs[1][0]).toBe(pairs[2][0]);expect(render(xml.replace('</view3D>','<perspective val="200"/></view3D>'))).toBe(svg)})
 it.each(['coneToMax','pyramidToMax'])('renders a truncated %s at its cached value',shape=>{const xml=fixture('bar3DChart',`<shape val="${shape}"/>`);expect(parseChart3d(xml)?.kind).toBe('bar3D');expect(render(xml)).toContain(`data-shape="${shape}"`);expect(render(xml)).not.toMatch(/NaN|Infinity/)})
 it('uses absolute totals for signed stacks',()=>{
  const svg=render(fixture('bar3DChart','<grouping val="percentStacked"/>','',[[-2,4],[3,1]]))
  expect(svg).toContain('data-end="-0.4"')
  expect(Number(/data-start="0" data-end="(0[.]6[^"]*)"/.exec(svg)?.[1])).toBeCloseTo(.6)
 })
 it('keeps ambiguous pies unsupported and joins stacked ToMax segments',()=>{
  expect(parseChart3d(fixture('pie3DChart'))?.kind).toBe('')
  for(const shape of ['coneToMax','pyramidToMax']){
   const svg=render(fixture('bar3DChart','<shape val="'+shape+'"/><grouping val="stacked"/>'))
   expect(svg).toContain('data-start="2" data-end="5"')
   const faces=(s:number)=>Array.from(new DOMParser().parseFromString(svg,'image/svg+xml').querySelectorAll('[data-category="0"][data-series="'+s+'"]'),p=>p.getAttribute('d'))
   expect(faces(0).some(d=>faces(1).includes(d))).toBe(true)
  }
 })
})

describe('percentage and camera numerical regressions',()=>{
 const doc=(xml:string)=>new DOMParser().parseFromString(render(xml),'image/svg+xml')
 it('normalizes each percentage category before summing extreme magnitudes',()=>{
  const xml=fixture('bar3DChart','<grouping val="percentStacked"/>','',[[1e100,1e-320],[1e100,1e-320]]),d=doc(xml)
  for(const category of [0,1]){
   const first=d.querySelector(`[data-face="front"][data-series="0"][data-category="${category}"]`)!,second=d.querySelector(`[data-face="front"][data-series="1"][data-category="${category}"]`)!
   expect(first.getAttribute('data-start')).toBe('0');expect(first.getAttribute('data-end')).toBe('0.5');expect(second.getAttribute('data-start')).toBe('0.5');expect(second.getAttribute('data-end')).toBe('1')
  }
 })
 it.each([[90,'top'],[-90,'bottom'],[0,'front']] as const)('paints the visible %s-degree face after its opposite', (angle,visible)=>{
  const xml=fixture('bar3DChart','','<perspective val="0"/>',[[4,4]]).replace('rotX val="30"',`rotX val="${angle}"`).replace('rotY val="20"','rotY val="0"'),faces=[...doc(xml).querySelectorAll('[data-face][data-category="0"]')].map(p=>p.getAttribute('data-face'))
  expect(faces.at(-1)).toBe(visible)
 })
 it('magnifies the nearer top face in perspective, consistent with painter depth',()=>{
  const xml=fixture('bar3DChart','','<perspective val="120"/>',[[4,4]]).replace('rotX val="30"','rotX val="90"').replace('rotY val="20"','rotY val="0"'),d=doc(xml)
  const width=(face:string)=>{const p=d.querySelector(`[data-face="${face}"][data-category="0"]`)!,xs=[...p.getAttribute('d')!.matchAll(/[ML]([-\d.]+),([-\d.]+)/g)].map(m=>Number(m[1]));return Math.max(...xs)-Math.min(...xs)}
  expect(width('top')).toBeGreaterThan(width('bottom'))
 })
})

describe('stacked area adjacency',()=>{
 it.each(['stacked','percentStacked'])('joins adjacent %s areas on the same projected edge',grouping=>{
  const xml=fixture('area3DChart',`<grouping val="${grouping}"/>`),doc=new DOMParser().parseFromString(render(xml),'image/svg+xml')
  const points=(series:number)=>[...doc.querySelector(`[data-primitive="area"][data-series="${series}"][data-category="0"]`)!.getAttribute('d')!.matchAll(/[ML]([-\d.]+),([-\d.]+)/g)].map(m=>[Number(m[1]),Number(m[2])])
  const lower=points(0),upper=points(1)
  expect([lower[0],lower[1]]).toEqual([upper[3],upper[2]])
 })
})
