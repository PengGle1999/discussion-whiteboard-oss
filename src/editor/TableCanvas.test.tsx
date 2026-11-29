import {act,cleanup,fireEvent,render,screen} from '@testing-library/react'
import {createRef} from 'react'
import {afterEach,expect,it,vi} from 'vitest'
import {TableCanvas} from './TableCanvas'
import {tableGeometry} from './tableOperations'
import {buildTable,tableDocument} from './tablePlan'
vi.mock('./tableRaster',()=>({rasterTable:()=>({id:'rendered-table',mimeType:'image/png',dataURL:'data:image/png;base64,AA==',created:1})}))
afterEach(cleanup)
function setup(){
 const initial=buildTable([],[['A','B'],['C','D']],{x:0,y:0}),elements=initial.elements
 const state={activeTool:{type:'selection'},zoom:{value:1},scrollX:0,scrollY:0,offsetLeft:0,offsetTop:0,selectedElementIds:initial.ids}
 let listener=()=>{}
 const updateScene=vi.fn((update:any)=>{elements.splice(0,elements.length,...update.elements)}),addFiles=vi.fn(),root=createRef<HTMLElement>(),nativeDouble=vi.fn()
 const api={current:{getAppState:()=>state,getSceneElements:()=>elements,getSceneElementsIncludingDeleted:()=>elements,onChange:(fn:()=>void)=>{listener=fn;return()=>{}},updateScene,addFiles}} as any
 render(<main ref={root}><div data-table-context-slot="true" data-testid="table-context"/><div className="excalidraw" tabIndex={0}><canvas data-testid="canvas" onDoubleClick={nativeDouble}/></div><TableCanvas root={root} api={api} disabled={false} en={false}/></main>)
 fireEvent.doubleClick(screen.getByTestId('canvas'),{clientX:180,clientY:20})
 return {elements,updateScene,addFiles,nativeDouble,root,emit:()=>act(()=>listener())}
}
it('double click edits the clicked HTML cell instead of entering native group/text mode',()=>{
 const {nativeDouble,updateScene}=setup()
 expect(screen.getByRole('table',{name:'可編輯表格'})).toBeInTheDocument()
 expect(screen.getByTestId('table-context')).toContainElement(screen.getByRole('button',{name:'下方插入列'}))
 expect(document.activeElement).toBe(screen.getByLabelText('第 1 列第 2 欄'))
 expect(nativeDouble).not.toHaveBeenCalled();expect(updateScene).not.toHaveBeenCalled()
 fireEvent.change(screen.getByLabelText('第 1 列第 2 欄'),{target:{value:'Changed'}})
 fireEvent.click(screen.getByRole('button',{name:'完成'}))
 expect(updateScene).toHaveBeenCalledOnce()
 expect(updateScene.mock.calls[0][0]).toMatchObject({historySource:{actor:'human'}})
 expect(updateScene.mock.calls[0][0].elements[0].customData.whiteboardTable.cells.find((c:any)=>c.row===0&&c.column===1).text).toBe('Changed')
 expect(document.activeElement).toHaveClass('excalidraw')
})
it('publishes each structural action before Done as separate native transactions',()=>{
 const {updateScene}=setup()
 fireEvent.click(screen.getByRole('button',{name:'下方插入列'}))
 fireEvent.click(screen.getByRole('button',{name:'右側插入欄'}))
 expect(updateScene).toHaveBeenCalledTimes(2)
 expect(updateScene.mock.calls[0][0].elements[0].customData.whiteboardTable.rows).toHaveLength(3)
 expect(updateScene.mock.calls[0][0].elements[0].customData.whiteboardTable.columns).toHaveLength(2)
 expect(updateScene.mock.calls[1][0].elements[0].customData.whiteboardTable.columns).toHaveLength(3)
 expect(updateScene.mock.calls[0][0].historySource.operationId).not.toBe(updateScene.mock.calls[1][0].historySource.operationId)
 fireEvent.click(screen.getByRole('button',{name:'完成'}));expect(updateScene).toHaveBeenCalledTimes(2)
})
it('commits cell text once on navigation rather than on every keystroke',()=>{
 const {updateScene}=setup();const cell=screen.getByLabelText('第 1 列第 2 欄')
 fireEvent.change(cell,{target:{value:'First'}});fireEvent.change(cell,{target:{value:'Final'}})
 expect(updateScene).not.toHaveBeenCalled();fireEvent.keyDown(cell,{key:'Enter'})
 expect(updateScene).toHaveBeenCalledOnce();expect(document.activeElement).toBe(screen.getByLabelText('第 2 列第 2 欄'))
})
it('refuses to overwrite a table changed during editing',()=>{
 const {elements,updateScene,addFiles}=setup();elements[0]={...elements[0],version:elements[0].version+1}
 fireEvent.click(screen.getByRole('button',{name:'完成'}))
 expect(screen.getByRole('alert')).toHaveTextContent('已被更動');expect(updateScene).not.toHaveBeenCalled();expect(addFiles).not.toHaveBeenCalled()
 fireEvent.click(screen.getByRole('button',{name:'關閉編輯（捨棄未儲存內容）'}));expect(screen.queryByRole('table')).not.toBeInTheDocument()
})

it('flushes text and formats selected cells without closing the editor',()=>{
 const {root,elements,updateScene}=setup()
 const cell=screen.getByLabelText('第 1 列第 2 欄')
 fireEvent.change(cell,{target:{value:'Draft'}})
 const detail={id:elements[0].id,geometry:tableGeometry(tableDocument(elements[0])!),range:{r0:0,r1:0,c0:1,c1:1},patch:{bold:true},handled:false,ok:false}
 fireEvent(root.current!,new CustomEvent('whiteboard-table-format',{detail}))
 expect(detail.handled).toBe(true);expect(detail.ok).toBe(true)
 expect(screen.getByRole('table')).toBeInTheDocument()
 expect(updateScene).toHaveBeenCalledTimes(2)
 const d=tableDocument(elements[0])!
 expect(d.cells[0].style).toBeUndefined()
 expect(d.cells[1]).toMatchObject({text:'Draft',style:{bold:true}})
 expect(screen.getByLabelText('第 1 列第 2 欄')).toHaveStyle({fontWeight:'700'})
 fireEvent.change(cell,{target:{value:'Continue'}});fireEvent.blur(cell)
 expect(tableDocument(elements[0])!.cells[1].text).toBe('Continue')
 expect(tableDocument(elements[0])!.cells[1].style?.bold).toBe(true)
})
it('property-panel interaction and a flush request keep editing mounted',()=>{
 const {root}=setup()
 const panel=document.createElement('div');panel.className='ribbon-properties';root.current!.append(panel)
 fireEvent.pointerDown(panel)
 expect(screen.getByRole('table')).toBeInTheDocument()
 fireEvent(root.current!,new CustomEvent('whiteboard-table-flush',{cancelable:true}))
 expect(screen.getByRole('table')).toBeInTheDocument()
})

it('keeps pending text while rebasing compatible native whole-object properties',()=>{
 const {elements,emit}=setup()
 const cell=screen.getByLabelText('第 1 列第 2 欄')
 fireEvent.change(cell,{target:{value:'Pending'}})
 elements[0]={...elements[0],opacity:70,version:elements[0].version+1}
 emit()
 fireEvent.blur(cell)
 expect(elements[0].opacity).toBe(70)
 expect(tableDocument(elements[0])!.cells[1].text).toBe('Pending')
 expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})
