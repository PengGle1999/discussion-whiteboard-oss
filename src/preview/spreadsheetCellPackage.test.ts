// @ts-expect-error Node is supplied by Vitest; the browser project has no Node typings.
import {readFileSync} from 'node:fs'
// @ts-expect-error Node is supplied by Vitest; the browser project has no Node typings.
import {resolve} from 'node:path'
import {expect,it} from 'vitest'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import {parseSpreadsheet} from './spreadsheet'
import {spreadsheetCellPackage} from './spreadsheetCellPackage'

it('reads independently authored default-namespace drawings without losing cells or charts',async()=>{
 const buffer=Uint8Array.from(readFileSync(resolve('src/preview/fixtures/independent-charts/openpyxl-projected-and-3d.xlsx'))).buffer
 const before=Uint8Array.from(new Uint8Array(buffer))
 const result=await parseSpreadsheet(buffer)
 expect(result.sheets).toHaveLength(6)
 for(const sheet of result.sheets){
  expect(sheet.cells.find(cell=>cell.row===1&&cell.col===1)?.text).toBe('40')
  expect(sheet.media).toHaveLength(1)
 }
 expect(new Uint8Array(buffer)).toEqual(before)
})

it('preserves hyperlinks, tables, formatting and merged cells around an incompatible drawing',async()=>{
 const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('Data')
 sheet.getCell('A1').value={text:'Example',hyperlink:'https://example.com/'}
 sheet.getCell('A1').font={bold:true}
 sheet.mergeCells('A2:B2');sheet.getCell('A2').value='Merged'
 sheet.addTable({name:'Amounts',ref:'A4',headerRow:true,columns:[{name:'Category'},{name:'Value'}],rows:[['Alpha',40],['Beta',25]]})
 const zip=await JSZip.loadAsync(await book.xlsx.writeBuffer())
 zip.file('xl/drawings/drawing1.xml','<wsDr xmlns="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"/>')
 zip.file('xl/drawings/_rels/drawing1.xml.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>')
 const buffer=await zip.generateAsync({type:'arraybuffer'})
 const cellZip=await JSZip.loadAsync(await spreadsheetCellPackage(buffer))
 expect(Object.keys(cellZip.files).filter(name=>/^xl\/(drawings|media|charts)\//.test(name))).toEqual([])
 expect(await cellZip.file('xl/tables/table1.xml')!.async('string')).toBe(await zip.file('xl/tables/table1.xml')!.async('string'))
 const copied=new ExcelJS.Workbook();await copied.xlsx.load(await cellZip.generateAsync({type:'arraybuffer'}) as never)
 expect(copied.worksheets[0].getCell('A1').hyperlink).toBe('https://example.com/')
 expect(copied.worksheets[0].getTable('Amounts')).toBeDefined()
 const result=await parseSpreadsheet(buffer)
 const cells=result.sheets[0].cells
 expect(cells.find(c=>c.row===0&&c.col===0)).toMatchObject({text:'Example',bold:true})
 expect(cells.find(c=>c.row===1&&c.col===0)).toMatchObject({text:'Merged',colSpan:2})
 expect(cells.find(c=>c.row===4&&c.col===1)?.text).toBe('40')
})

it('removes drawing references from the cell copy while retaining source bytes',async()=>{
 const buffer=Uint8Array.from(readFileSync(resolve('src/preview/fixtures/independent-charts/openpyxl-projected-and-3d.xlsx'))).buffer
 const original=await JSZip.loadAsync(buffer),copy=await JSZip.loadAsync(await spreadsheetCellPackage(buffer))
 for(const name of Object.keys(copy.files)){
  expect(name).not.toMatch(/^xl\/(drawings|charts|media)\//)
  if(/^xl\/worksheets\/[^/]+\.xml$/.test(name))expect(await copy.file(name)!.async('string')).not.toMatch(/<(?:\w+:)?drawing\b/)
  if(name.endsWith('.rels'))expect(await copy.file(name)!.async('string')).not.toMatch(/Type="[^\"]*\/(drawing|chart|image)"/)
 }
 expect(await copy.file('[Content_Types].xml')!.async('string')).not.toMatch(/PartName="\/xl\/(drawings|charts|media)\//)
 expect(await original.file('xl/worksheets/sheet1.xml')!.async('string')).toContain('<drawing ')
})

it('validates unsafe original media relationships before isolating ExcelJS',async()=>{
 const original=Uint8Array.from(readFileSync(resolve('src/preview/fixtures/independent-charts/openpyxl-projected-and-3d.xlsx'))).buffer
 const zip=await JSZip.loadAsync(original)
 zip.file('xl/drawings/_rels/drawing1.xml.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="https://example.com/private.png" TargetMode="External"/></Relationships>')
 await expect(parseSpreadsheet(await zip.generateAsync({type:'arraybuffer'}))).rejects.toThrow()
})
