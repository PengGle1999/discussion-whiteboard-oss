import {describe,it,expect} from 'vitest'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import {parseChart,chartSvg} from './spreadsheetChart'
import {parseSpreadsheet} from './spreadsheet'
import {parseXml} from './spreadsheetXml'
const cache=(tag:string,values:(string|number)[])=>`<c:${tag}><c:numRef><c:numCache><c:ptCount val="${values.length}"/>${values.map((v,i)=>`<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join('')}</c:numCache></c:numRef></c:${tag}>`
const series=`<c:ser><c:tx><c:v>Alpha &amp; beta</c:v></c:tx>${cache('cat',['One','Two','Three'])}${cache('val',[2,-1,5])}${cache('xVal',[1,3,6])}${cache('yVal',[2,-1,5])}${cache('bubbleSize',[1,4,9])}</c:ser>`
const chart=(kind:string,extra='')=>`<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart><c:title><a:t xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">Safe &lt;script&gt;</a:t></c:title><c:plotArea><c:${kind}>${extra}${series}</c:${kind}></c:plotArea></c:chart></c:chartSpace>`
describe('cached OOXML charts',()=>{
 it.each(['barChart','lineChart','areaChart','pieChart','doughnutChart','scatterChart','bubbleChart','radarChart'])('renders %s from numeric caches and escapes labels',kind=>{
  const model=parseChart(chart(kind)),svg=chartSvg(model,480,320)
  expect(model.groups[0].series[0].values).toEqual([2,-1,5]);expect(model.groups[0].series[0].name).toBe('Alpha & beta')
  expect(svg).toContain('Safe &lt;script&gt;');expect(svg).not.toMatch(/NaN|Infinity|<script|https?:\/\/(?!www.w3.org)/)
  expect(parseXml(svg).children[0].name).toBe('svg');expect(svg).toMatch(/<(?:path|circle|rect) /)
 })
 it('maps known scatter values to numeric axis coordinates and does not invent X values',()=>{
  const model=parseChart(chart('scatterChart')),svg=chartSvg(model,480,320)
  expect(svg).toContain('cx="58"');expect(svg).toContain('cx="456"');expect(svg).toContain('cy="42"')
  const missing=parseChart(chart('scatterChart').replace(/<c:xVal>[\s\S]*?<\/c:xVal>/,''))
  expect(chartSvg(missing,480,320)).not.toContain('<circle');expect(missing.warnings.join()).toContain('缺少 X')
 })
 it('draws stock high-low-close and open-high-low-close values with actual ranges',()=>{
  const one=(vs:number[])=>`<c:ser>${cache('val',vs)}</c:ser>`
  const xml=chart('stockChart').replace(series,one([10,20])+one([7,15])+one([9,18]))
  expect(parseChart(xml).groups[0].kind).toBe('stock');expect(chartSvg(parseChart(xml),480,320)).toContain('stroke="#334155"')
  expect(chartSvg(parseChart(xml.replace('<c:stockChart>','<c:stockChart>'+one([8,17]))),480,320)).toContain('fill="#fff" stroke="#334155"')
 })
 it('does not draw logarithmic or reversed data on a linear axis',()=>{
  const xml=chart('lineChart').replace('</c:plotArea>','<c:valAx><c:scaling><c:logBase val="10"/></c:scaling></c:valAx></c:plotArea>')
  const model=parseChart(xml);expect(model.groups).toEqual([]);expect(chartSvg(model,480,320)).toContain('未繪製')
 })
 it('scales bubbles across all series using one shared magnitude scale',()=>{
  const model=parseChart(chart('bubbleChart'));const first=model.groups[0].series[0];first.values=[1];first.x=[1];first.sizes=[1]
  model.groups[0].series.push({...first,name:'large',sizes:[100]})
  const svg=chartSvg(model,480,320);expect(svg).toContain('r="2"');expect(svg).toContain('r="20"')
 })
 it('does not invent bubbles when size cache is absent',()=>{
  const xml=chart('bubbleChart').replace(/<c:bubbleSize>[\s\S]*?<\/c:bubbleSize>/g,'')
  const model=parseChart(xml)
  expect(chartSvg(model,480,320)).not.toContain('<circle')
  expect(model.warnings.join()).toContain('缺少大小')
 })
 it('keeps five doughnut rings outside their holes without inverted bands',()=>{
  const model=parseChart(chart('doughnutChart'));model.groups[0].series=Array.from({length:5},()=>({...model.groups[0].series[0]}))
  const svg=chartSvg(model,480,320),paths=[...svg.matchAll(/<path d="([^"]+)"/g)]
  expect(paths).toHaveLength(15)
  for(const path of paths){const radii=[...path[1].matchAll(/A([\d.]+),/g)].map(m=>Number(m[1]));expect(radii).toHaveLength(2);expect(radii[0]).toBeGreaterThan(radii[1]);expect(radii[1]).toBeGreaterThan(0)}
 })
 it('preserves sparse cache indices rather than shifting categories',()=>{
  const model=parseChart(chart('lineChart').replace('<c:pt idx="1"><c:v>-1</c:v></c:pt>',''))
  expect(model.groups[0].series[0].values).toEqual([2,null,5])
 })
 it('renders stacked and percent-stacked series and rejects unbounded cache counts',()=>{
  const xml=chart('barChart','<c:grouping val="percentStacked"/><c:barDir val="bar"/>').replace(series,series+series)
  expect(parseChart(xml).groups[0]).toMatchObject({horizontal:true,grouping:'percentStacked'})
  expect(chartSvg(parseChart(xml),480,320)).not.toMatch(/NaN|Infinity/)
  expect(()=>parseChart(xml.replace('val="3"','val="200000000"'))).toThrow('spreadsheet-chart-limit')
 })
 it('reports unsupported types and missing caches without inventing data',()=>{
  expect(parseChart(chart('surface3DChart')).warnings).toContain('未支援圖表類型：surface3DChart')
  expect(parseChart(chart('lineChart').replace(/<c:numCache>[\s\S]*?<\/c:numCache>/g,'')).warnings.join()).toContain('沒有保存數值快取')
  expect(()=>parseXml('<!DOCTYPE chart [<!ENTITY evil "x">]><chart/>')).toThrow('office-unsafe-xml')
 })
 it('retains combo groups and makes secondary-axis limitations explicit',()=>{
  const xml=chart('lineChart').replace('</c:plotArea>',`<c:barChart>${series}</c:barChart><c:valAx/><c:valAx/></c:plotArea>`)
  expect(parseChart(xml.replace('<c:valAx/><c:valAx/>','')).groups.map(g=>g.kind)).toEqual(['line','bar']);expect(parseChart(xml).groups).toEqual([]);expect(parseChart(xml).warnings.join()).toContain('未繪製')
 })
})
describe('embedded workbook media',()=>{
 it('budgets generated chart decode pixels across repeated anchors, below the object-count limit',async()=>{
  const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('chart budget')
  const id=book.addImage({base64:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZQAAAABJRU5ErkJggg==',extension:'png'})
  sheet.addImage(id,{tl:{col:0,row:0},ext:{width:1,height:1}})
  const zip=await JSZip.loadAsync(await book.xlsx.writeBuffer())
  const drawing=await zip.file('xl/drawings/drawing1.xml')!.async('string')
  const chartAnchor=`<xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:row>0</xdr:row></xdr:from><xdr:ext cx="15240000" cy="11430000"/><xdr:graphicFrame><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rChart"/></a:graphicData></a:graphic></xdr:graphicFrame></xdr:oneCellAnchor>`
  const relations=await zip.file('xl/drawings/_rels/drawing1.xml.rels')!.async('string')
  zip.file('xl/drawings/_rels/drawing1.xml.rels',relations.replace('</Relationships>','<Relationship Id="rChart" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/></Relationships>'))
  zip.file('xl/charts/chart1.xml',chart('barChart'))
  const withCount=async(count:number)=>{zip.file('xl/drawings/drawing1.xml',drawing.replace(/<xdr:oneCellAnchor\b[^>]*>[\s\S]*?<\/xdr:oneCellAnchor>/,chartAnchor.repeat(count)));return zip.generateAsync({type:'arraybuffer'})}
  // 16 * 1600 * 1200 = 30.72MP is allowed; 17 = 32.64MP exceeds the 32MP budget.
  const within=await parseSpreadsheet(await withCount(16))
  expect(within.sheets[0].media).toHaveLength(16)
  expect(within.sheets[0].media?.every(m=>m.kind==='chart'&&m.width===1600&&m.height===1200)).toBe(true)
  await expect(parseSpreadsheet(await withCount(17))).rejects.toThrow('spreadsheet-media-limit')
 })

 it('maps sheet relationships rather than numeric filenames, including image-only sheets',async()=>{
  const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('media'),second=book.addWorksheet('other');second.getCell('A1').value='untouched'
  const id=book.addImage({base64:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZQAAAABJRU5ErkJggg==',extension:'png'})
  sheet.addImage(id,{tl:{col:1,row:2},ext:{width:120,height:80}})
  const zip=await JSZip.loadAsync(await book.xlsx.writeBuffer())
  const drawing=await zip.file('xl/drawings/drawing1.xml')!.async('string')
  zip.file('xl/drawings/drawing1.xml',drawing.replace('</xdr:wsDr>',`<xdr:oneCellAnchor><xdr:from><xdr:col>2</xdr:col><xdr:row>3</xdr:row></xdr:from><xdr:ext cx="4572000" cy="3048000"/><xdr:graphicFrame><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rChart"/></a:graphicData></a:graphic></xdr:graphicFrame></xdr:oneCellAnchor></xdr:wsDr>`))
  const relations=await zip.file('xl/drawings/_rels/drawing1.xml.rels')!.async('string')
  zip.file('xl/drawings/_rels/drawing1.xml.rels',relations.replace('</Relationships>','<Relationship Id="rChart" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart7.xml"/></Relationships>'));zip.file('xl/charts/chart7.xml',chart('lineChart'))
  const result=await parseSpreadsheet(await zip.generateAsync({type:'arraybuffer'}))
  expect(result.sheets[0].media).toHaveLength(2)
  expect(result.sheets[0].media?.[0]).toMatchObject({kind:'image',x:84,y:40,width:120,height:80})
  expect(result.sheets[0].media?.[1]).toMatchObject({kind:'chart',width:480,height:320,title:'Safe <script>'})
  expect(result.sheets[1].media).toEqual([])
  const originalSheet=await zip.file('xl/worksheets/sheet1.xml')!.async('string')
  zip.file('xl/worksheets/sheet1.xml',originalSheet.replace('<sheetData/>','<sheetData><row r="2" ht="30" customHeight="1"/></sheetData>'))
  const custom=await parseSpreadsheet(await zip.generateAsync({type:'arraybuffer'}))
  expect(custom.sheets[0].media?.[0].y).toBe(60)
  zip.file('xl/worksheets/sheet1.xml',originalSheet)
  const data=new Uint8Array(await zip.file('xl/media/image1.png')!.async('uint8array'));new DataView(data.buffer).setUint32(16,100000)
  zip.file('xl/media/image1.png',data)
  await expect(parseSpreadsheet(await zip.generateAsync({type:'arraybuffer'}))).rejects.toThrow('spreadsheet-image-format-or-limit')
 })
})
