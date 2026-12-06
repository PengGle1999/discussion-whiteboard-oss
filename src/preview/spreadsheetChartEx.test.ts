import {describe,it,expect} from 'vitest'
import {parseChartEx,chartExSvg} from './spreadsheetChartEx'
import JSZip from 'jszip'
import {attachSpreadsheetMedia,type SheetMedia} from './spreadsheetMedia'
const level=(values:(number|string)[])=>`<cx:lvl ptCount="${values.length}">${values.map((v,i)=>`<cx:pt idx="${i}">${v}</cx:pt>`).join('')}</cx:lvl>`
const fixture=(kind:string,values:number[],extra='',labels=['A','B','C'])=>`<cx:chartSpace xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex"><cx:chartData><cx:data id="7"><cx:strDim type="cat">${level(labels)}</cx:strDim><cx:numDim type="val">${level(values)}</cx:numDim></cx:data></cx:chartData><cx:chart><cx:plotArea><cx:plotAreaRegion><cx:series layoutId="${kind}"><cx:dataId val="7"/>${extra}</cx:series></cx:plotAreaRegion></cx:plotArea></cx:chart></cx:chartSpace>`
describe('chartEx cached preview',()=>{
 it('distinguishes unsupported embedded map cache from absent geometry',()=>{
  const xml=fixture('regionMap',[3,2,1]);
  expect(parseChartEx(xml).warnings.join(' ')).toContain('未包含地理快取');
  expect(parseChartEx(xml.replace('</cx:series>','<cx:layoutPr><cx:geography><cx:geoCache><cx:binary>AA==</cx:binary></cx:geoCache></cx:geography></cx:layoutPr></cx:series>')).warnings.join(' ')).toContain('已有內嵌地理快取');
 });
 it('resolves chartEx drawing relationships and applies the shared SVG budget',async()=>{
  const zip=new JSZip(),rel=(target:string)=>`<Relationships><Relationship Id="r1" Target="${target}"/></Relationships>`
  zip.file('xl/workbook.xml','<workbook><sheet name="Data" r:id="r1"/></workbook>');zip.file('xl/_rels/workbook.xml.rels',rel('worksheets/sheet1.xml'))
  zip.file('xl/worksheets/sheet1.xml','<worksheet><drawing r:id="r1"/></worksheet>');zip.file('xl/worksheets/_rels/sheet1.xml.rels',rel('../drawings/drawing1.xml'))
  const anchor='<oneCellAnchor><from><col>0</col><row>0</row></from><ext cx="3810000" cy="2857500"/><graphicFrame><cx:chart r:id="r1"/></graphicFrame></oneCellAnchor>'
  zip.file('xl/drawings/drawing1.xml',`<wsDr>${anchor}</wsDr>`);zip.file('xl/drawings/_rels/drawing1.xml.rels',rel('../charts/chartEx1.xml'));zip.file('xl/charts/chartEx1.xml',fixture('funnel',[100,50,25]))
  const sheet:{name:string;rows:number[];columns:number[];media?:SheetMedia[]}={name:'Data',rows:[],columns:[]}
  await attachSpreadsheetMedia(await zip.generateAsync({type:'arraybuffer'}),[sheet]);expect(decodeURIComponent(sheet.media![0].dataUrl)).toContain('width="160"')
  zip.file('xl/charts/chartEx1.xml','<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex"><c:chart><c:plotArea/></c:chart></c:chartSpace>')
  await attachSpreadsheetMedia(await zip.generateAsync({type:'arraybuffer'}),[sheet]);expect(decodeURIComponent(sheet.media![0].dataUrl)).not.toContain('新版圖表')
  zip.file('xl/charts/chartEx1.xml',fixture('funnel',[100,50,25]))
  zip.file('xl/drawings/drawing1.xml',`<wsDr>${anchor.replace('3810000','15240000').replace('2857500','11430000').repeat(17)}</wsDr>`)
  await expect(attachSpreadsheetMedia(await zip.generateAsync({type:'arraybuffer'}),[sheet])).rejects.toThrow('spreadsheet-media-limit')
 })
 it('preserves cumulative changes and zero-based totals',()=>{const c=parseChartEx(fixture('waterfall',[10,-4,6],'<cx:layoutPr><cx:subtotals><cx:idx val="2"/></cx:subtotals></cx:layoutPr>'));expect(c.bars).toEqual([{start:0,end:10},{start:10,end:6},{start:0,end:6}]);expect(chartExSvg(c,400,300)).toContain('data-start="10" data-end="6"')})
 it('preserves funnel order and proportional widths',()=>{const svg=chartExSvg(parseChartEx(fixture('funnel',[100,50,25])),400,300);expect(svg).toContain('width="320"');expect(svg).toContain('width="160"');expect(svg).toContain('width="80"')})
 it.each(['treemap','sunburst'])('renders positive single-level %s safely',kind=>{const c=parseChartEx(fixture(kind,[3,2,1],'',['&lt;script&gt;','B','C']));expect(c.kind).toBe(kind);const svg=chartExSvg(c,400,300);expect(svg).toContain('&lt;script&gt;');expect(svg).not.toContain('<script>');expect(svg).not.toMatch(/NaN|Infinity/)})
 it.each(['clusteredColumn','paretoLine','boxWhisker','regionMap'])('keeps %s explicit instead of inventing configuration',kind=>{const c=parseChartEx(fixture(kind,[3,2,1]));expect(c.kind).toBe('');expect(c.warnings.length).toBeGreaterThan(0)})
 it('computes inclusive and exclusive median halves and actual outliers',()=>{const values=[1,2,3,4,5,6,100],labels=values.map(()=>'Sample'),extra=(method:string)=>`<cx:layoutPr><cx:statistics quartileMethod="${method}"/></cx:layoutPr>`;const a=parseChartEx(fixture('boxWhisker',values,extra('inclusive'),labels)),b=parseChartEx(fixture('boxWhisker',values,extra('exclusive'),labels));expect(a.boxes[0]).toMatchObject({q1:2.5,median:4,q3:5.5,low:1,high:6,outliers:[100]});expect(b.boxes[0]).toMatchObject({q1:2,median:4,q3:6,low:1,high:6,outliers:[100]});expect(chartExSvg(a,400,300)).toContain('data-median="4"')})
 it('bins boundary samples according to explicit interval closure',()=>{const extra=(side:string)=>`<cx:layoutPr><cx:binning intervalClosed="${side}"><cx:binSize>2</cx:binSize></cx:binning></cx:layoutPr>`;const xml=fixture('clusteredColumn',[0,1,2,3,4],extra('right'),['a','b','c','d','e']);expect(parseChartEx(xml).values).toEqual([3,2]);expect(parseChartEx(xml.replace('right','left')).values).toEqual([2,3]);expect(chartExSvg(parseChartEx(xml),400,300)).toContain('直方圖')})
 it('rejects bin edges below floating-point resolution',()=>{const c=parseChartEx(fixture('clusteredColumn',[1e100,1e100,1e100],'<cx:layoutPr><cx:binning intervalClosed="right"><cx:binSize>1</cx:binSize></cx:binning></cx:layoutPr>'));expect(c.kind).toBe('');expect(c.warnings.join()).toContain('精確表示')})
 it.each([
  ['right',[1,0,1,0,0,1]],
  ['left',[1,0,0,1,0,1]],
 ] as const)('uses actual floating-point edges for %s closure', (side,expected)=>{
  const c=parseChartEx(fixture('clusteredColumn',[0,0.30000000000000004,0.6],`<cx:layoutPr><cx:binning intervalClosed="${side}"><cx:binSize>0.1</cx:binSize></cx:binning></cx:layoutPr>`))
  expect(c.kind).toBe('clusteredColumn');expect(c.values).toEqual(expected)
  expect(c.labels[2]).toContain('0.30000000000000004')
 })
 it('sorts aggregated Pareto categories and calculates cumulative percentages',()=>{const xml=fixture('clusteredColumn',[1,3,2],'<cx:layoutPr><cx:aggregation/></cx:layoutPr>',['A','B','A']).replace('</cx:plotAreaRegion>','<cx:series layoutId="paretoLine" ownerIdx="0"/></cx:plotAreaRegion>');const c=parseChartEx(xml);expect(c.kind).toBe('pareto');expect(c.labels).toEqual(['A','B']);expect(c.values).toEqual([3,3]);expect(chartExSvg(c,400,300)).toContain('100%')})
 it('rejects partial caches and invalid indices',()=>{expect(parseChartEx(fixture('waterfall',[1,2,3]).replace('<cx:pt idx="1">2</cx:pt>','')).kind).toBe('');expect(()=>parseChartEx(fixture('waterfall',[1,2,3]).replace('ptCount="3"','ptCount="2001"'))).toThrow('spreadsheet-chart-limit')})
 it('refuses negative area/width and incomplete hierarchy',()=>{expect(parseChartEx(fixture('treemap',[-1,2,3])).kind).toBe('');expect(parseChartEx(fixture('sunburst',[1,2,3]).replace('</cx:strDim>',level(['X','','Y'])+'</cx:strDim>')).kind).toBe('')})
 it.each(['waterfall','funnel','treemap','sunburst'])('keeps bounded huge and subnormal %s geometry finite',kind=>{for(const values of [[1e100,2e99,1e99],[1e-320,2e-320,3e-320]])expect(chartExSvg(parseChartEx(fixture(kind,values)),1600,1200)).not.toMatch(/NaN|Infinity/)})
 it('preserves XML bounds, hidden-series and explicit-scale guards',()=>{expect(()=>parseChartEx('<!DOCTYPE chart>'+fixture('funnel',[3,2,1]))).toThrow('office-unsafe-xml');expect(parseChartEx(fixture('funnel',[3,2,1]).replace('layoutId="funnel"','layoutId="funnel" hidden="1"')).kind).toBe('');expect(parseChartEx(fixture('waterfall',[3,2,1]).replace('</cx:plotArea>','<cx:axis id="0"><cx:valScaling min="4"/></cx:axis></cx:plotArea>')).kind).toBe('')})
 it.each(['treemap','sunburst'])('keeps parent aggregation and repeated leaf identity for %s',kind=>{const c=parseChartEx(fixture(kind,[3,2,1],'',['Leaf','Other','Leaf']).replace('</cx:strDim>',level(['Parent A','Parent A','Parent B'])+'</cx:strDim>'));expect(c.tree.children.map(n=>[n.label,n.value])).toEqual([['Parent A',5],['Parent B',1]]);expect(c.tree.children.map(n=>n.children.map(n=>n.value))).toEqual([[3,2],[1]]);const svg=chartExSvg(c,400,300);expect(svg).toContain('data-depth="0" data-value="5"');expect(svg).toContain('data-depth="1" data-value="3"');expect(svg).not.toMatch(/NaN|Infinity/)})
})
