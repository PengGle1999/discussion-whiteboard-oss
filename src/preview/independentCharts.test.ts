// @ts-expect-error Node is supplied by the test runner, not the browser type environment.
import {readFileSync} from 'node:fs'
// @ts-expect-error Node is supplied by the test runner, not the browser type environment.
import {resolve} from 'node:path'
import {describe,it,expect} from 'vitest'
import {parseSpreadsheet} from './spreadsheet'

const load=(name:string)=>Uint8Array.from(readFileSync(resolve('src/preview/fixtures/independent-charts',name))).buffer
describe('independently authored XLSX workbooks',()=>{
 it('loads all nine XlsxWriter sheets and their cached charts',async()=>{
  const book=await parseSpreadsheet(load('xlsxwriter-traditional.xlsx'))
  expect(book.sheets).toHaveLength(9)
  for(const sheet of book.sheets){
   expect(sheet.media).toHaveLength(1)
   const svg=decodeURIComponent(sheet.media![0].dataUrl)
   expect(svg).not.toMatch(/NaN|Infinity|無法完整預覽/)
   expect(sheet.warnings).toEqual([])
  }
 })
 it('loads openpyxl custom splits and full 3D matrices through the media pipeline',async()=>{
  const book=await parseSpreadsheet(load('openpyxl-projected-and-3d.xlsx'))
  expect(book.sheets).toHaveLength(6)
  for(const sheet of book.sheets){
   expect(sheet.media).toHaveLength(1)
   const svg=decodeURIComponent(sheet.media![0].dataUrl)
   expect(svg).not.toMatch(/NaN|Infinity|未支援|無法預覽/)
   if(sheet.name.includes('custom')){expect(svg).toContain('主圖（其他＝15）');expect(svg).toContain('data-fraction="0.6666666666666666"')}
   else if(sheet.name.startsWith('bar3d')){expect(svg.match(/data-face="front"/g)).toHaveLength(10);expect(svg).toContain('data-value="40"')}
   else {expect(svg).toContain('data-edge="series"');expect(svg.match(/<circle /g)).toHaveLength(10)}
  }
 })
})
