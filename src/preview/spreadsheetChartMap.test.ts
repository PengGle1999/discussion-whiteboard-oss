import {describe,it,expect} from 'vitest'
import {decodeMapRing,parseMap,renderMap} from './spreadsheetChartMap'
import {parseXml} from './spreadsheetXml'

// Independent forward encoder for synthetic geometry; production only decodes.
export function encodeRing(points:number[][]):string {
 let lat=0,lon=0,result='';const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'
 for(const [a,b] of points){const y=Math.round(a*1e5),x=Math.round(b*1e5),dy=y-lat,dx=x-lon;lat=y;lon=x;const u=dy<0?-2*dy-1:2*dy,v=dx<0?-2*dx-1:2*dx;let n=(u+v)*(u+v+1)/2+u;do{const r=n%32;n=Math.floor(n/32);result+=alphabet[r+(n?32:0)]}while(n)}return result
}
export function mapFixture(extra=''):string {
 const lvl=(vs:string[])=>`<cx:lvl ptCount="${vs.length}">${vs.map((v,i)=>`<cx:pt idx="${i}">${v}</cx:pt>`).join('')}</cx:lvl>`
 const polygon=(id:string,points:number[][])=>`<cx:geoDataEntityQueryResult><cx:geoData entityId="${id}"><cx:geoPolygons><cx:geoPolygon polygonId="p-${id}" numPoints="${points.length}" pcaRings="${encodeRing(points)}"/></cx:geoPolygons></cx:geoData></cx:geoDataEntityQueryResult>`
 return `<cx:chartSpace xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex"><cx:chartData><cx:data id="0"><cx:strDim type="cat">${lvl(['West','East'])}</cx:strDim><cx:strDim type="entityId">${lvl(['w','e'])}</cx:strDim><cx:numDim type="val">${lvl(['10','30'])}</cx:numDim></cx:data></cx:chartData><cx:chart><cx:plotArea><cx:plotAreaRegion><cx:series layoutId="regionMap"><cx:dataId val="0"/><cx:layoutPr><cx:geography><cx:geoCache><cx:clear><cx:geoDataEntityQueryResults>${polygon('e',[[0,2],[0,4],[2,4],[2,2],[0,2]])}${polygon('w',[[0,0],[0,2],[2,2],[2,0],[0,0]])}</cx:geoDataEntityQueryResults></cx:clear></cx:geoCache></cx:geography></cx:layoutPr>${extra}</cx:series></cx:plotAreaRegion></cx:plotArea></cx:chart></cx:chartSpace>`
}
describe('offline map cache',()=>{
 it('decodes the published Bing algorithm vector without network',()=>expect(decodeMapRing('vx1vilihnM6hR7mEl2Q',4)).toEqual([[35.89431,-110.72522],[35.89393,-110.72578],[35.89374,-110.72606],[35.89337,-110.72662]]))
 it('matches entity identifiers rather than geometry order',()=>{const m=parseMap(parseXml(mapFixture()));expect(m.regions.map(r=>[r.label,r.value,r.entityId])).toEqual([['West',10,'w'],['East',30,'e']]);const svg=renderMap(m,600,400);expect(svg).toContain('data-entity="w" data-value="10"');expect(svg).not.toMatch(/NaN|Infinity|<script|https?:\/\/(?!www.w3.org)/)})
 it.each(['_','!','-------------------A'])('rejects invalid or unbounded point encodings %s',s=>expect(()=>decodeMapRing(s,4)).toThrow())
 it('checks point counts and latitude range',()=>{expect(()=>decodeMapRing('A',4)).toThrow();expect(()=>decodeMapRing(encodeRing([[91,0]]),1)).toThrow()})
 it('rejects ambiguous, missing, malformed and external-only geometry',()=>{
  for(const xml of [mapFixture().replace('type="entityId"','type="unknown"'),mapFixture().replace('entityId="w"','entityId="z"'),mapFixture().replace('numPoints="5"','numPoints="6"')]) expect(()=>parseMap(parseXml(xml))).toThrow()
 })
 it('escapes labels and leaves the original cache untouched',()=>{const xml=mapFixture().replace('West','&lt;script&gt;');const m=parseMap(parseXml(xml));expect(renderMap(m,600,400)).toContain('&lt;script&gt;');expect(xml).toContain('pcaRings')})
 it('rejects degenerate polygons instead of displaying an empty map',()=>{
  const xml=mapFixture().replace(/pcaRings="[^"]+"/,`pcaRings="${encodeRing([[0,0],[0,1],[0,2],[0,3],[0,0]])}"`)
  expect(()=>parseMap(parseXml(xml))).toThrow('退化')
 })
 it('bounds repeated date-line wrapping before rendering',()=>{
  const points=Array.from({length:19995},(_,i)=>[0,[0,120,-120][i%3]])
  const xml=mapFixture().replace(/numPoints="5" pcaRings="[^"]+"/,`numPoints="19995" pcaRings="${encodeRing(points)}"`)
  expect(()=>parseMap(parseXml(xml))).toThrow('半球')
 })
 it('preserves the direction of exact positive and negative 180 degree edges',()=>{
  const xml=mapFixture().replace(/pcaRings="[^"]+"/,`pcaRings="${encodeRing([[0,0],[0,180],[10,180],[10,0],[0,0]])}"`)
  expect(parseMap(parseXml(xml)).regions[1].rings[0].map(p=>p[1])).toEqual([0,180,180,0,0])
 })
})

it('accepts the observed single-ring prefix and explicit cached entity names',()=>{const xml=mapFixture().replace(/pcaRings="/g,'pcaRings="1,').replace(/<cx:strDim type="entityId">[\s\S]*?<\/cx:strDim>/,'').replace('entityId="w"','entityId="w" entityName="West"').replace('entityId="e"','entityId="e" entityName="East"').replace('type="val"','type="colorVal"');expect(parseMap(parseXml(xml)).regions.map(r=>r.entityId)).toEqual(['w','e'])})
