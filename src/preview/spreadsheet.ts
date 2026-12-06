import ExcelJS from 'exceljs'
import {validateOfficePackage} from './officePackage'
import {spreadsheetCellPackage} from './spreadsheetCellPackage'
import {attachSpreadsheetMedia,type SheetMedia} from './spreadsheetMedia'
export type {SheetMedia} from './spreadsheetMedia'
export type SheetCell={row:number;col:number;text:string;rowSpan:number;colSpan:number;bold:boolean;italic:boolean;color?:string;background?:string;size:number;align:'left'|'center'|'right';wrap:boolean}
export type SheetView={name:string;rows:number[];columns:number[];cells:SheetCell[];media?:SheetMedia[];warnings?:string[]}
export type WorkbookView={sheets:SheetView[]}
const color=(value:Partial<ExcelJS.Color>|undefined)=>value?.argb&&/^[\da-f]{8}$/i.test(value.argb)?'#'+value.argb.slice(2):undefined
function cellText(cell:ExcelJS.Cell):string{
 let value=cell.value
 if(value&&typeof value==='object'&&('formula'in value||'sharedFormula'in value))value=value.result??'未保存計算結果'
 if(value instanceof Date)return Number.isFinite(value.getTime())?value.toISOString().slice(0,10):''
 if(value&&typeof value==='object'){
  if('richText'in value)return value.richText.map(v=>v.text).join('')
  if('text'in value)return String(value.text)
  if('error'in value)return value.error
  return ''
 }
 if(typeof value==='number'){
  const format=cell.numFmt??''
  if(/^[0#,]+(?:\.0+)?%?$/.test(format)){
   const decimals=format.match(/\.(0+)/)?.[1].length??0
   return new Intl.NumberFormat('en-US',{useGrouping:format.includes(','),minimumFractionDigits:decimals,maximumFractionDigits:decimals,style:format.endsWith('%')?'percent':'decimal'}).format(value)
  }
 }
 return value==null?'':String(value)
}
export async function parseSpreadsheet(buffer:ArrayBuffer):Promise<WorkbookView>{
 await validateOfficePackage(buffer,'xlsx')
 const book=new ExcelJS.Workbook();await book.xlsx.load(await spreadsheetCellPackage(buffer) as never)
 if(book.worksheets.length>100)throw new Error('spreadsheet-limit')
 let count=0,chars=0
 const sheets=book.worksheets.filter(s=>s.state==='visible').map(sheet=>{
  if(sheet.rowCount>10000||sheet.columnCount>256)throw new Error('spreadsheet-limit')
  const rows=Array.from({length:Math.max(1,sheet.rowCount)},(_,r)=>sheet.getRow(r+1).hidden?0:Math.min(300,Math.max(20,(sheet.getRow(r+1).height??sheet.properties.defaultRowHeight??18)*4/3)))
  const columns=Array.from({length:Math.max(1,sheet.columnCount)},(_,c)=>sheet.getColumn(c+1).hidden?0:Math.min(600,Math.max(30,(sheet.getColumn(c+1).width??sheet.properties.defaultColWidth??12)*7)))
  const merges=new Map<string,{rowSpan:number;colSpan:number}>()
  for(const range of sheet.model.merges??[]){
   const [start,end]=String(range).split(':');const a=sheet.getCell(start),b=sheet.getCell(end??start)
   merges.set(a.address,{rowSpan:Number(b.row)-Number(a.row)+1,colSpan:Number(b.col)-Number(a.col)+1})
  }
  const cells:SheetCell[]=[]
  sheet.eachRow(row=>row.eachCell(cell=>{
   if(cell.isMerged&&cell.master.address!==cell.address)return
   const text=cellText(cell);chars+=text.length
   if(++count>50000||chars>2_000_000||text.length>10000)throw new Error('spreadsheet-limit')
   const fill=cell.fill
   cells.push({row:Number(cell.row)-1,col:Number(cell.col)-1,text,...(merges.get(cell.address)??{rowSpan:1,colSpan:1}),bold:!!cell.font?.bold,italic:!!cell.font?.italic,color:color(cell.font?.color),background:fill?.type==='pattern'&&fill.pattern==='solid'?color(fill.fgColor):undefined,size:Math.min(48,Math.max(8,cell.font?.size??11))*4/3,align:cell.alignment?.horizontal==='center'?'center':cell.alignment?.horizontal==='right'?'right':'left',wrap:!!cell.alignment?.wrapText})
  }))
  return {name:sheet.name,rows,columns,cells}
 })
 if(!sheets.length)throw new Error('spreadsheet-empty')
 await attachSpreadsheetMedia(buffer,sheets)
 return {sheets}
}
