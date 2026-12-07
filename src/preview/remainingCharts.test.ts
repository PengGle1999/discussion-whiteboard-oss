// @ts-expect-error Node is supplied by the test runner, not browser types.
import {readFileSync} from 'node:fs'
import {describe,it,expect} from 'vitest'
import {parseSpreadsheet} from './spreadsheet'
const load=(name:string)=>Uint8Array.from(readFileSync('src/preview/fixtures/remaining-charts/'+name)).buffer
describe('remaining chart workbook packages',()=>{
 it('imports independently generated classic 3D and surface sheets',async()=>{
  const book=await parseSpreadsheet(load('advanced-3d.xlsx'))
  expect(book.sheets).toHaveLength(21)
  for(const sheet of book.sheets){
   expect(sheet.media,sheet.name).toHaveLength(1)
   const svg=decodeURIComponent(sheet.media![0].dataUrl)
   expect(svg,sheet.name).not.toMatch(/NaN|Infinity|無法預覽|未支援/)
   expect(svg,sheet.name).toContain('data-')
  }
 })
 it('imports clear geographic geometry and reports undecodable binary geometry separately',async()=>{
  const book=await parseSpreadsheet(load('synthetic-map.xlsx'))
  expect(book.sheets).toHaveLength(2)
  const svg=decodeURIComponent(book.sheets[0].media![0].dataUrl)
  expect(svg).toContain('data-entity="west" data-value="10"')
  expect(svg).toContain('data-entity="east" data-value="30"')
  expect(book.sheets[1].warnings!.join(' ')).toContain('二進位快取無法解壓')
 })
})

it('imports binary maps and independently written special 3D configurations',async()=>{for(const name of ['special-3d.xlsx','binary-map.xlsx']){const book=await parseSpreadsheet(load(name));for(const sheet of book.sheets.filter(s=>s.name!=='map_binary_unsupported'))expect(decodeURIComponent(sheet.media![0].dataUrl),sheet.name).not.toMatch(/NaN|Infinity|無法預覽|未支援/)}})
it('renders all ten axis variants from the writer package',async()=>{
 const book=await parseSpreadsheet(load('axis-gallery.xlsx'))
 expect(book.sheets).toHaveLength(10)
 for(const sheet of book.sheets){
  const svg=decodeURIComponent(sheet.media![0].dataUrl)
  expect(svg,sheet.name).toContain('data-primitive=')
  expect(svg).not.toMatch(/NaN|Infinity/)
  if(sheet.name==='trend_error'){
   expect(svg).toContain('data-primitive="trend"')
   expect(svg.match(/data-primitive="error"/g)).toHaveLength(4)
  }
  if(sheet.name==='area_and_line'){
   expect(svg).toContain('data-primitive="area"')
   expect(svg).toContain('data-primitive="line"')
  }
  if(sheet.name==='contour_range')expect(svg).toContain('色帶 12 ～ 32')
  if(sheet.name==='date_line')expect(svg).toContain('2025-01-11')
  if(sheet.name==='point_color')expect(svg).toContain('#e11d48')
  if(sheet.name==='units_cross')expect(svg).toContain('data-crossing="20"')
 }
})

it('draws secondary scales, missing calendar ticks, fitted curves and unequal error limits',async()=>{
 const {sheets}=await parseSpreadsheet(load('overlays.xlsx'))
 expect(sheets).toHaveLength(9)
 for(const sheet of sheets){
  const svg=decodeURIComponent(sheet.media![0].dataUrl)
  expect(svg,sheet.name).not.toMatch(/NaN|Infinity/)
  if(sheet.name==='dual_axis'){
   expect(svg.indexOf('data-primitive="line"')).toBeGreaterThan(svg.lastIndexOf('data-primitive="area"'))
  }
  const expected:Record<string,string>={dual_axis:'data-secondary-max="40"',months:'>03月<',years:'>2025<',asymmetric:'data-minus="9"'}
  expect(svg,sheet.name).toContain(expected[sheet.name]??('data-model="'+sheet.name+'"'))
 }
})

it('keeps column and line series visible in either group order',async()=>{
 const {sheets}=await parseSpreadsheet(load('columns.xlsx'))
 expect(sheets).toHaveLength(3)
 for(const sheet of sheets){
  const svg=decodeURIComponent(sheet.media![0].dataUrl)
  if(sheet.name==='line_first'){
   expect(svg).toContain('<circle')
   expect(svg.indexOf('<circle')).toBeGreaterThan(svg.lastIndexOf('<rect x=',svg.lastIndexOf('</g>',svg.lastIndexOf('<circle'))))
  }else{
   expect(svg,sheet.name).toContain('data-primitive="bar"')
   expect(svg.match(/data-primitive="line"/g)).toHaveLength(3)
   expect(svg.includes('data-secondary-max="40"')).toBe(sheet.name==='dual_columns')
  }
 }
})
