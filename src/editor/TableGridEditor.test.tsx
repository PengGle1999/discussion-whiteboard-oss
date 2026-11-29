import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {useState} from 'react'
import {afterEach,expect,it,vi} from 'vitest'
import {TableGridEditor} from './TableGridEditor'
import {tableFromValues} from '../board/tableData'
afterEach(cleanup)
it('moves focus away from the initially edited cell when selecting another cell',()=>{
 setup();const a=screen.getByLabelText('第 1 列第 1 欄'),b=screen.getByLabelText('第 1 列第 2 欄')
 expect(document.activeElement).toBe(a)
 fireEvent.pointerDown(b.closest('td')!,{button:0});fireEvent.pointerUp(window)
 expect(a.closest('td')).toHaveAttribute('aria-selected','false')
 expect(b.closest('td')).toHaveAttribute('aria-selected','true')
 expect(document.activeElement).toBe(document.querySelector('.table-grid-editor'))
 fireEvent.keyDown(document.activeElement!,{key:'Enter'})
 expect(document.activeElement).toBe(screen.getByLabelText('第 2 列第 2 欄'))
})
it('uses arrows and Enter to navigate and Alt+Enter for a cell newline',()=>{
 setup();const a=screen.getByLabelText('第 1 列第 1 欄')
 fireEvent.keyDown(a,{key:'ArrowRight'});expect(document.activeElement).toBe(screen.getByLabelText('第 1 列第 2 欄'))
 fireEvent.keyDown(document.activeElement!,{key:'Enter'});expect(document.activeElement).toBe(screen.getByLabelText('第 2 列第 2 欄'))
 fireEvent.keyDown(document.activeElement!,{key:'ArrowLeft'});expect(document.activeElement).toBe(screen.getByLabelText('第 2 列第 1 欄'))
 fireEvent.keyDown(document.activeElement!,{key:'ArrowUp'});expect(document.activeElement).toBe(a)
 ;(a as HTMLTextAreaElement).setSelectionRange(1,1);fireEvent.keyDown(a,{key:'Enter',altKey:true});expect(a).toHaveValue('A\n')
})
function setup(){const done=vi.fn();function Harness(){const [value,onChange]=useState(tableFromValues([['A','B'],['C','D']]));return <TableGridEditor value={value} onChange={onChange} row={0} column={0} height={128} zoom={1} en={false} disabled={false} onDone={()=>done(value)}/>}render(<Harness/>);return done}
it('selects a row and inserts/deletes relative to selection; undo restores text',()=>{
 const done=setup();fireEvent.click(screen.getByRole('button',{name:'選取第 2 列'}));fireEvent.click(screen.getByRole('button',{name:'上方插入列'}));fireEvent.click(screen.getByRole('button',{name:'完成'}))
 expect(done.mock.calls[0][0].rows).toHaveLength(3)
 expect(done.mock.calls[0][0].cells.find((c:any)=>c.text==='C').row).toBe(2)
 fireEvent.click(screen.getByRole('button',{name:'復原表格編輯'}));fireEvent.click(screen.getByRole('button',{name:'選取第 2 欄'}));fireEvent.click(screen.getByRole('button',{name:'刪除所選欄'}));fireEvent.click(screen.getByRole('button',{name:'完成'}))
 expect(done.mock.calls[1][0].cells.map((c:any)=>c.text)).toEqual(['A','C'])
})
it('drag selects cells, merges, unmerges, and separately splits one cell',()=>{
 const done=setup()
 const a=screen.getByLabelText('第 1 列第 1 欄').closest('td')!,d=screen.getByLabelText('第 2 列第 2 欄').closest('td')!
 fireEvent.pointerDown(a,{button:0});fireEvent.pointerEnter(d);fireEvent.pointerUp(window)
 fireEvent.click(screen.getByRole('button',{name:'合併儲存格'}));expect(screen.getAllByRole('textbox')).toHaveLength(1)
 fireEvent.click(screen.getByRole('button',{name:'取消合併儲存格'}));expect(screen.getAllByRole('textbox')).toHaveLength(4)
 fireEvent.pointerDown(screen.getByLabelText('第 1 列第 1 欄').closest('td')!,{button:0});fireEvent.pointerUp(window)
 fireEvent.click(screen.getByRole('button',{name:'切割儲存格'}));fireEvent.change(screen.getByLabelText('切割欄數'),{target:{value:'3'}});fireEvent.click(screen.getByRole('button',{name:'套用切割'}));fireEvent.click(screen.getByRole('button',{name:'完成'}))
 expect(done.mock.calls[0][0].cells).toHaveLength(9)
})

it('arrows skip merged spans and stop at the table edge',()=>{
 const value=tableFromValues([['A','B'],['C','D']]);value.cells=[{row:0,column:0,rowSpan:1,columnSpan:2,text:'Merged'},...value.cells.filter(c=>c.row===1)]
 render(<TableGridEditor value={value} onChange={()=>{}} row={0} column={0} height={128} zoom={1} en={false} disabled={false} onDone={()=>{}}/>)
 const top=screen.getByLabelText('第 1 列第 1 欄');fireEvent.keyDown(top,{key:'ArrowRight'});expect(document.activeElement).toBe(top)
 fireEvent.keyDown(top,{key:'Enter'});expect(document.activeElement).toBe(screen.getByLabelText('第 2 列第 1 欄'))
 fireEvent.keyDown(document.activeElement!,{key:'ArrowUp'});expect(document.activeElement).toBe(top)
})
