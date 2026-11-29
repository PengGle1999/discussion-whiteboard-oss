import {describe,it,expect} from 'vitest'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import {parseSpreadsheet} from './spreadsheet'
const bytes=async(book:ExcelJS.Workbook)=>new Uint8Array(await book.xlsx.writeBuffer()).buffer
describe('local workbook projection',()=>{
 it('preserves sheets, merged cells, styles and cached formulas without executing links',async()=>{
  const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('摘要');book.addWorksheet('第二頁')
  sheet.getCell('A1').value='<script>literal</script>';sheet.getCell('A1').font={bold:true,color:{argb:'FFFF0000'}};sheet.mergeCells('A1:B1')
  sheet.getCell('A2').value={formula:'1+2',result:3};sheet.getCell('B2').value={formula:'NOW()'}
  sheet.getCell('A3').value=new Date('2026-10-23T00:00:00Z');sheet.getCell('A3').numFmt='yyyy-mm-dd'
  sheet.getCell('B3').value=.125;sheet.getCell('B3').numFmt='0.0%'
  const data=await parseSpreadsheet(await bytes(book))
  expect(data.sheets.map(s=>s.name)).toEqual(['摘要','第二頁'])
  expect(data.sheets[0].cells.find(c=>c.row===0&&c.col===0)).toMatchObject({text:'<script>literal</script>',bold:true,color:'#FF0000',colSpan:2})
  expect(data.sheets[0].cells.find(c=>c.row===1&&c.col===0)?.text).toBe('3')
  expect(data.sheets[0].cells.find(c=>c.row===1&&c.col===1)?.text).toBe('未保存計算結果')
  expect(data.sheets[0].cells.find(c=>c.row===2&&c.col===0)?.text).toBe('2026-10-23')
  expect(data.sheets[0].cells.find(c=>c.row===2&&c.col===1)?.text).toBe('12.5%')
 })
 it('rejects invalid packages and oversized worksheet coordinates',async()=>{
  await expect(parseSpreadsheet(new ArrayBuffer(10))).rejects.toThrow()
  const book=new ExcelJS.Workbook();book.addWorksheet('large').getCell('A10001').value='x'
  await expect(parseSpreadsheet(await bytes(book))).rejects.toThrow('spreadsheet-limit')
 })
 it('rejects active content and external resources before parsing',async()=>{
  const book=new ExcelJS.Workbook();book.addWorksheet('one').getCell('A1').value='safe'
  const zip=await JSZip.loadAsync(await bytes(book))
  zip.file('xl/_rels/workbook.xml.rels','<Relationships><Relationship TargetMode="External" Target="https://example.test/file" Type="externalLink"/></Relationships>')
  await expect(parseSpreadsheet(await zip.generateAsync({type:'arraybuffer'}))).rejects.toThrow('office-external-content')
  zip.remove('xl/_rels/workbook.xml.rels');zip.file('xl/vbaProject.bin','macro')
  await expect(parseSpreadsheet(await zip.generateAsync({type:'arraybuffer'}))).rejects.toThrow('office-unsupported-content')
 })
 it('ignores XLSX printer settings but still rejects other binary payloads',async()=>{
  const book=new ExcelJS.Workbook();book.addWorksheet('one').getCell('A1').value='print settings are not macros'
  const zip=await JSZip.loadAsync(await bytes(book))
  zip.file('xl/printerSettings/printerSettings1.bin',new Uint8Array([0,1,2,3]))
  expect((await parseSpreadsheet(await zip.generateAsync({type:'arraybuffer'}))).sheets[0].cells[0].text).toBe('print settings are not macros')
  zip.file('xl/embeddings/oleObject1.bin',new Uint8Array([0]))
  await expect(parseSpreadsheet(await zip.generateAsync({type:'arraybuffer'}))).rejects.toThrow('office-unsupported-content')
 })
})
