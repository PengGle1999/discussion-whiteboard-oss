import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {TableAppearance} from './TableAppearance'
import {tableGeometry} from './tableOperations'
import {buildTable,tableDocument} from './tablePlan'
vi.mock('./tableRaster',()=>({rasterTable:()=>({id:'style-file',mimeType:'image/png',dataURL:'data:image/png;base64,AA==',created:1})}))
afterEach(cleanup)
function setup(selected=false){
 const initial=buildTable([],[['A','B']],{x:10,y:20}),elements=initial.elements
 const state={selectedElementIds:initial.ids,viewModeEnabled:false}
 const updateScene=vi.fn((update:any)=>elements.splice(0,elements.length,...update.elements)),addFiles=vi.fn()
 const api={current:{getAppState:()=>state,getSceneElements:()=>elements,getSceneElementsIncludingDeleted:()=>elements,onChange:()=>()=>{},updateScene,addFiles}} as any
 render(<TableAppearance api={api} disabled={false} en={false} selection={selected?{id:elements[0].id,range:{r0:0,r1:0,c0:1,c1:1},geometry:tableGeometry(tableDocument(elements[0])!)}:undefined}/>);return {elements,state,updateScene,addFiles}
}
it('applies numeric font size immediately and preserves it when setting colors',()=>{
 const {elements,updateScene}=setup(),id=elements[0].id,width=elements[0].width
 fireEvent.change(screen.getByRole('spinbutton',{name:'表格字級'}),{target:{value:'32'}})
 expect(updateScene).toHaveBeenCalledOnce()
 fireEvent.input(screen.getByLabelText('表格字色'),{target:{value:'#ff0000'}})
 expect(elements[0].customData?.whiteboardTable.cells[0].style).toMatchObject({fontSize:32,textColor:'#ff0000'})
 expect(elements[0].id).toBe(id);expect(elements[0].width).toBe(width)
 expect(updateScene.mock.calls[0][0].historySource).toMatchObject({actor:'human'})
 expect(updateScene.mock.calls[0][0].historySource.operationId).not.toBe(updateScene.mock.calls[1][0].historySource.operationId)
})
it('invalid numbers and selection drift do not modify the scene',()=>{
 const {state,updateScene}=setup()
 fireEvent.change(screen.getByRole('spinbutton',{name:'表格字級'}),{target:{value:'999'}})
 expect(updateScene).not.toHaveBeenCalled();state.selectedElementIds={}
 fireEvent.click(screen.getByRole('button',{name:'表格粗體'}))
 expect(updateScene).not.toHaveBeenCalled();expect(screen.getByRole('alert')).toHaveTextContent('已變更')
})

it('uses the selected cell range and leaves its neighbor unchanged',()=>{
 const {elements}=setup(true)
 fireEvent.click(screen.getByRole('button',{name:'表格粗體'}))
 fireEvent.input(screen.getByLabelText('表格底色'),{target:{value:'#ffff00'}})
 const cells=elements[0].customData!.whiteboardTable.cells
 expect(cells[0].style).toBeUndefined()
 expect(cells[1].style).toMatchObject({bold:true,backgroundColor:'#ffff00'})
})
