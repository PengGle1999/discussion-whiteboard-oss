import {expect,it} from 'vitest'
import {tableFromValues,validTableDocument} from '../board/tableData'
import {mergeCells,unmergeCells,splitCell,insertTracks,deleteTracks,cellRect} from './tableOperations'
const base=()=>tableFromValues([['A','B'],['C','D']])
it('merges without losing text and unmerges into the original grid',()=>{
 const merged=mergeCells(base(),{r0:0,c0:0,r1:1,c1:1})
 expect(merged.cells).toEqual([{row:0,column:0,rowSpan:2,columnSpan:2,text:'A\nB\nC\nD'}])
 const restored=unmergeCells(merged,{r0:0,c0:0,r1:1,c1:1})
 expect(restored.cells).toHaveLength(4);expect(restored.cells[0].text).toBe('A\nB\nC\nD')
 expect(restored.cells.slice(1).every(c=>c.text==='')).toBe(true)
})
it('splits one cell while preserving every unrelated rectangle and text',()=>{
 const d=base(),before=d.cells.slice(1).map(c=>({text:c.text,...cellRect(d,c)}))
 const next=splitCell(d,d.cells[0],2,3)
 expect(next.cells).toHaveLength(9)
 expect(next.cells.filter(c=>['B','C','D'].includes(c.text)).map(c=>({text:c.text,...cellRect(next,c)}))).toEqual(before)
 expect(validTableDocument(next)).toBe(true)
})
it('inserts through merged cells and deletes the anchor row without losing surviving text',()=>{
 const merged=mergeCells(base(),{r0:0,c0:0,r1:1,c1:0})
 const inserted=insertTracks(merged,'row',1,1)
 expect(inserted.cells.find(c=>c.text==='A\nC')?.rowSpan).toBe(3)
 const removed=deleteTracks(inserted,'row',0,1)
 expect(removed.cells.find(c=>c.text==='A\nC')).toMatchObject({row:0,rowSpan:2})
 expect(validTableDocument(removed)).toBe(true)
 expect(()=>deleteTracks(removed,'row',0,2)).toThrow()
})
it('rejects overlapping geometry and unsafe split limits',()=>{
 const d=base();expect(validTableDocument({...d,cells:[...d.cells,d.cells[0]]})).toBe(false)
 expect(()=>splitCell(d,d.cells[0],0,2)).toThrow()
 expect(()=>splitCell(d,d.cells[0],20,20)).toThrow()
})
