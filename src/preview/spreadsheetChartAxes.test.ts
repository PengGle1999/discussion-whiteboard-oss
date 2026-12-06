import {describe,it,expect} from 'vitest'
import {parseChart,chartSvg} from './spreadsheetChart'
const ser=(values:number[])=>`<ser><val><numLit>${values.map((v,i)=>`<pt idx="${i}"><v>${v}</v></pt>`).join('')}</numLit></val></ser>`
const axis=(id:number,kind='valAx',pos='l',scaling='',cross=1)=>`<${kind}><axId val="${id}"/><scaling>${scaling}</scaling><axPos val="${pos}"/><crossAx val="${cross}"/></${kind}>`
const group=(id:number,values:number[],kind='lineChart')=>`<${kind}>${ser(values)}<axId val="1"/><axId val="${id}"/></${kind}>`
const chart=(groups:string,axes:string)=>parseChart(`<chart><plotArea>${groups}${axes}</plotArea></chart>`)
const cat=axis(1,'catAx','b','',2)
describe('chart axis mapping and geometry',()=>{
 it('rejects finite normalized values that overflow pixel coordinates',()=>{
  const model=chart(group(2,[1e100]),cat+axis(2,'valAx','l','<min val="0"/><max val="1e-207"/>'))
  expect(model.groups).toEqual([])
  expect(chartSvg(model,1600,1200)).not.toMatch(/NaN|Infinity/)
  expect(model.warnings.join()).toContain('未繪製')
 })
 it('rejects logarithmic bounds indistinguishable at floating-point precision',()=>{
  const model=chart(group(2,[1e-200]),cat+axis(2,'valAx','l','<logBase val="10"/><min val="1e-200"/><max val="1.0000000000000001e-200"/>'))
  expect(model.groups).toEqual([]);expect(chartSvg(model,1600,1200)).not.toMatch(/NaN|Infinity/)
 })
 it('retains distinct tiny logarithmic bounds without losing the midpoint',()=>{
  const model=chart(group(2,[1e-202,1e-201,1e-200]),cat+axis(2,'valAx','l','<logBase val="10"/><min val="1e-202"/><max val="1e-200"/>'))
  expect(model.groups).toHaveLength(1)
  const svg=chartSvg(model,480,320),ys=[...svg.matchAll(/<circle[^>]+cy="([^"]+)"/g)].map(m=>Number(m[1]))
  expect(ys).toHaveLength(3);expect(ys[1]).toBeCloseTo(149,8);expect(svg).not.toMatch(/NaN|Infinity/)
 })
 it('maps shuffled axis definitions by ID and scales the right axis independently',()=>{
  const model=chart(group(2,[5,10])+group(3,[500,1000]),axis(3,'valAx','r','',1)+cat+axis(2))
  expect(model.groups).toHaveLength(2)
  const svg=chartSvg(model,480,320)
  expect(svg.match(/cy="149"/g)).toHaveLength(2)
  expect(svg.match(/cy="42"/g)).toHaveLength(2)
  expect(svg).toContain('>1000</text>')
 })
 it('places logarithmic decades at equal distances and reverses the value scale',()=>{
  const model=chart(group(2,[1,10,100]),cat+axis(2,'valAx','l','<logBase val="10"/><min val="1"/><max val="100"/><orientation val="maxMin"/>'))
  expect(model.groups).toHaveLength(1)
  const svg=chartSvg(model,480,320)
  for(const y of [42,149,256])expect(svg).toContain(`cy="${y}"`)
 })
 it('uses explicit linear bounds and clips rather than extrapolating outside the plot',()=>{
  const model=chart(group(2,[10,15,20,30]),cat+axis(2,'valAx','l','<min val="10"/><max val="20"/>'))
  const svg=chartSvg(model,480,320)
  expect(svg).toContain('cy="149"');expect(svg).toContain('clip-path="url(#chart-plot)"')
 })
 it.each([
  cat+axis(2,'valAx','l','<min val="20"/><max val="10"/>'),
  cat+axis(2,'valAx','l','<logBase val="1"/>'),
  cat+axis(2)+axis(2),
  cat+axis(9),
  cat+axis(2).replace('</valAx>','<crossesAt val="4"/></valAx>'),
  cat+axis(2).replace('</valAx>','<dispUnits><builtInUnit val="thousands"/></dispUnits></valAx>'),
 ])('rejects invalid or ambiguous axes instead of silently flattening them',axes=>{
  const model=chart(group(2,[1,2]),axes);expect(model.groups).toEqual([]);expect(model.warnings.join()).toContain('未繪製')
 })
 it('does not draw nonpositive values on log scales',()=>{
  const model=chart(group(2,[0,10]),cat+axis(2,'valAx','l','<logBase val="10"/>'))
  expect(model.groups).toEqual([])
 })
 it('reverses category positions without reversing the cached series order',()=>{
  const model=chart(group(2,[5,10]),axis(1,'catAx','b','<orientation val="maxMin"/>',2)+axis(2))
  const svg=chartSvg(model,480,320)
  expect(svg).toContain('cx="356.5" cy="149"');expect(svg).toContain('cx="157.5" cy="42"')
 })
 it('renders upper category labels in the requested axis position',()=>{
  const model=chart(group(2,[5,10]),axis(1,'catAx','t','',2)+axis(2))
  expect(chartSvg(model,480,320)).toContain('x="157.5" y="34" text-anchor="middle">1</text>')
 })
 it('maps numeric X by its position and ID even when references are reversed',()=>{
  const points=ser([5,10]).replace('</ser>','<xVal><numLit><pt idx="0"><v>1</v></pt><pt idx="1"><v>100</v></pt></numLit></xVal></ser>')
  const model=chart(`<scatterChart>${points}<axId val="2"/><axId val="1"/></scatterChart>`,axis(2)+axis(1,'valAx','b','<logBase val="10"/><orientation val="maxMin"/>',2))
  expect(model.groups).toHaveLength(1)
  const svg=chartSvg(model,480,320);expect(svg).toContain('cx="456" cy="149"');expect(svg).toContain('cx="58" cy="42"')
 })
 it('rejects a numeric X axis crossing itself instead of the paired Y axis',()=>{
  const points=ser([5,10]).replace('</ser>','<xVal><numLit><pt idx="0"><v>1</v></pt><pt idx="1"><v>2</v></pt></numLit></xVal></ser>')
  const model=chart(`<scatterChart>${points}<axId val="1"/><axId val="2"/></scatterChart>`,axis(2)+axis(1,'valAx','b','',1))
  expect(model.groups).toEqual([]);expect(model.warnings.join()).toContain('未繪製')
 })
 it('preserves basic radar with explicit default axes but rejects advanced polar scales',()=>{
  expect(chart(group(2,[5,10],'radarChart'),cat+axis(2)).groups).toHaveLength(1)
  expect(chart(group(2,[5,10],'radarChart'),cat+axis(2,'valAx','l','<logBase val="10"/>')).groups).toEqual([])
 })
 it('renders the explicit-bound bar endpoint independently of its clipped baseline',()=>{
  const svg=chartSvg(chart(group(2,[15],'barChart'),cat+axis(2,'valAx','l','<min val="10"/><max val="20"/>')),480,320)
  expect(svg).toContain('y="149" width="298.5" height="107"')
 })
 it.each([1e100,-1e100])('keeps constant large numeric X values finite (%s)',v=>{
  const points=ser([5,10]).replace('</ser>',`<xVal><numLit><pt idx="0"><v>${v}</v></pt><pt idx="1"><v>${v}</v></pt></numLit></xVal></ser>`)
  const model=chart(`<scatterChart>${points}<axId val="1"/><axId val="2"/></scatterChart>`,axis(2)+axis(1,'valAx','b','',2))
  expect(model.groups).toHaveLength(1);expect(chartSvg(model,480,320)).not.toMatch(/NaN|Infinity/)
 })
})
