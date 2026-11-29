import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {createRef} from 'react'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {TableTools} from './TableTools'
import {convertToExcalidrawElements} from '@excalidraw/excalidraw'
vi.mock('./tableRaster',()=>({rasterTable:()=>({id:'table-file',dataURL:'data:image/png;base64,AA==',mimeType:'image/png',created:1})}))
beforeEach(()=>{HTMLDialogElement.prototype.showModal=function(){this.open=true};HTMLDialogElement.prototype.close=function(){this.open=false}})
afterEach(cleanup)
it('converts an intact legacy table even when its text is unchanged',()=>{
 const elements=convertToExcalidrawElements([{type:'rectangle',x:0,y:0,width:160,height:64}]).map(e=>({...e,groupIds:['legacy'],customData:{whiteboardTable:{version:1,row:0,column:0,rows:1,columns:1}}}))
 const updateScene=vi.fn(),root=createRef<HTMLElement>(),state={selectedElementIds:{[elements[0].id]:true}}
 const api={current:{getAppState:()=>state,getSceneElements:()=>elements,getSceneElementsIncludingDeleted:()=>elements,onChange:()=>()=>{},addFiles:vi.fn(),updateScene}} as any
 render(<main ref={root}><TableTools root={root} api={api} disabled={false} en={false} showLabels={false} insert={false}/></main>)
 fireEvent.click(screen.getByRole('button',{name:'轉換為新版表格'}))
 fireEvent.click(screen.getByRole('button',{name:'套用'}))
 expect(updateScene).toHaveBeenCalledOnce()
 const active=updateScene.mock.calls[0][0].elements.filter((e:any)=>!e.isDeleted)
 expect(active).toHaveLength(1)
 expect(active[0]).toMatchObject({type:'image',groupIds:[],customData:{whiteboardTable:{version:2,values:[['']]}}})
})
function setup(quick=false){
 const state={selectedElementIds:{},scrollX:0,scrollY:0},updateScene=vi.fn(),root=createRef<HTMLElement>()
 const api={current:{getAppState:()=>state,getSceneElements:()=>[],getSceneElementsIncludingDeleted:()=>[],onChange:()=>()=>{},addFiles:vi.fn(),updateScene}} as any
 render(<main ref={root}><div className="excalidraw" tabIndex={0}/><TableTools root={root} api={api} disabled={false} en={false} showLabels={false} insert/></main>)
 fireEvent.click(screen.getByRole('button',{name:'插入表格'}));
 if(!quick)fireEvent.click(screen.getByRole('button',{name:'插入表格…'}))
 return {state,updateScene}
}
it('previews a grid without writes and inserts the chosen dimensions once',()=>{
 const {updateScene}=setup(true)
 const cell=screen.getByRole('button',{name:'4 欄 × 3 列'})
 fireEvent.mouseEnter(cell)
 expect(screen.getByRole('status')).toHaveTextContent('4 欄 × 3 列')
 expect(updateScene).not.toHaveBeenCalled()
 fireEvent.click(cell)
 expect(updateScene).toHaveBeenCalledOnce()
 expect(updateScene.mock.calls[0][0].elements[0].customData.whiteboardTable.values).toEqual(Array.from({length:3},()=>Array(4).fill('')))
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
 expect(document.activeElement).toHaveClass('excalidraw')
})
it('dismisses the quick picker without changing the scene',()=>{
 const {updateScene}=setup(true)
 fireEvent.keyDown(screen.getByRole('dialog'),{key:'Escape'})
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
 expect(updateScene).not.toHaveBeenCalled()
})
it('supports keyboard preview and cancels on an outside pointer',()=>{
 const {updateScene}=setup(true)
 fireEvent.keyDown(screen.getByRole('button',{name:'1 欄 × 1 列'}),{key:'ArrowRight'})
 expect(document.activeElement).toHaveAccessibleName('2 欄 × 1 列')
 expect(screen.getByRole('status')).toHaveTextContent('2 欄 × 1 列')
 fireEvent.pointerDown(document.body)
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
 expect(updateScene).not.toHaveBeenCalled()
})
it('rejects quick insertion when the scene selection changed since opening',()=>{
 const {state,updateScene}=setup(true);state.selectedElementIds={other:true} as any
 fireEvent.click(screen.getByRole('button',{name:'2 欄 × 2 列'}))
 expect(screen.getByRole('alert')).toHaveTextContent('已變更')
 expect(updateScene).not.toHaveBeenCalled()
})
it('inserts dimensions first without a cell-content form',()=>{
 const {updateScene}=setup()
 expect(screen.queryAllByRole('textbox')).toHaveLength(0)
 fireEvent.change(screen.getByLabelText('列數'),{target:{value:'4'}})
 fireEvent.change(screen.getByLabelText('欄數'),{target:{value:'2'}})
 expect(updateScene).not.toHaveBeenCalled()
 fireEvent.click(screen.getByRole('button',{name:'套用'}))
 expect(updateScene).toHaveBeenCalledOnce()
 const change=updateScene.mock.calls[0][0]
 expect(change.historySource.actor).toBe('human')
 expect(change.elements).toHaveLength(1)
 expect(change.elements[0].customData.whiteboardTable.values).toEqual(Array.from({length:4},()=>['','']))
 expect(document.activeElement).toHaveClass('excalidraw')
})
it('cancels without writes and rejects a changed selection',()=>{
 const {state,updateScene}=setup();state.selectedElementIds={other:true} as any
 fireEvent.click(screen.getByRole('button',{name:'套用'}));expect(screen.getByRole('alert')).toHaveTextContent('已變更')
 fireEvent.click(screen.getByRole('button',{name:'取消'}));expect(updateScene).not.toHaveBeenCalled()
})
it('rejects invalid dimensions without adding a table',()=>{
 const {updateScene}=setup()
 for(const value of ['', '0', '1.5', '21']){
  fireEvent.change(screen.getByLabelText('列數'),{target:{value}})
  fireEvent.click(screen.getByRole('button',{name:'套用'}))
  expect(updateScene).not.toHaveBeenCalled()
  expect(screen.getByRole('alert')).toBeInTheDocument()
 }
 fireEvent.change(screen.getByLabelText('列數'),{target:{value:'20'}})
 fireEvent.change(screen.getByLabelText('欄數'),{target:{value:'20'}})
 fireEvent.click(screen.getByRole('button',{name:'套用'}))
 expect(updateScene).not.toHaveBeenCalled()
})
