import {expect,it} from 'vitest'
import {tableFromValues,validTableDocument} from './tableData'
import {formatCells,mergeCells,unmergeCells,splitCell} from '../editor/tableOperations'
const style={fontSize:32,fontFamily:'sans',textColor:'#ff0000',backgroundColor:'#ffff00',borderColor:'#0000ff',bold:true,italic:false,align:'center'}
it('accepts bounded table appearance and preserves it through split',()=>{
 const doc={...tableFromValues([['A','B']]),style} as any
 expect(validTableDocument(doc)).toBe(true)
 expect(splitCell(doc,doc.cells[0],2,2).style).toEqual(style)
})
it.each([{fontSize:0},{fontSize:999},{textColor:'url(https://example.com)'},{fontFamily:'arbitrary'},{extra:true}])('rejects unsafe table styles %o',patch=>{
 expect(validTableDocument({...tableFromValues([['A']]),style:{...style,...patch}})).toBe(false)
})

it('formats only the selected cells and preserves formats through structure edits',()=>{
 const d=tableFromValues([['A','B'],['C','D']])
 const next=formatCells(d,{r0:0,r1:0,c0:1,c1:1},{textColor:'#ff0000',bold:true})
 expect(next.cells[0]).toEqual(d.cells[0]);expect(next.cells[2]).toEqual(d.cells[2])
 expect(next.cells[1].style).toMatchObject({textColor:'#ff0000',bold:true})
 expect(validTableDocument(next)).toBe(true)
 const split=splitCell(next,next.cells[1],2,1)
 expect(split.cells.filter(c=>c.column===1&&c.row<2).every(c=>c.style?.bold)).toBe(true)
 const merged=mergeCells(next,{r0:0,r1:1,c0:1,c1:1})
 expect(unmergeCells(merged,{r0:0,r1:1,c0:1,c1:1}).cells.filter(c=>c.column===1).every(c=>c.style?.textColor==='#ff0000')).toBe(true)
})

it('rejects invalid cell styles and cell style getters without invoking them',()=>{
 const d=tableFromValues([['A']]);let invoked=false
 Object.defineProperty(d.cells[0],'style',{get(){invoked=true;return style}})
 expect(validTableDocument(d)).toBe(false);expect(invoked).toBe(false)
 expect(validTableDocument({...d,cells:[null]})).toBe(false)
 expect(validTableDocument({...d,cells:[{...tableFromValues([['A']]).cells[0],style:{...style,fontSize:999}}]})).toBe(false)
})
