import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {createRef} from 'react'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {ArrayArrange} from './ArrayArrange'
vi.mock('@excalidraw/excalidraw',()=>({CaptureUpdateAction:{IMMEDIATELY:'IMMEDIATELY'},newElementWith:(e:any,c:any)=>({...e,...c,version:e.version+1})}))
beforeEach(()=>{HTMLDialogElement.prototype.showModal=function(){this.open=true};HTMLDialogElement.prototype.close=function(){this.open=false}})
afterEach(cleanup)
function setup(){
 const elements=[{id:'a',type:'rectangle',x:100,y:50,width:100,height:50,version:1},{id:'b',type:'rectangle',x:400,y:150,width:80,height:50,version:1},{id:'other',type:'rectangle',x:0,y:0,width:50,height:50,version:1}] as any
 const state={selectedElementIds:{a:true,b:true} as Record<string,boolean>},updateScene=vi.fn(),root=createRef<HTMLElement>()
 const api={current:{getAppState:()=>state,getSceneElements:()=>elements,getSceneElementsIncludingDeleted:()=>elements,onChange:()=>()=>{},updateScene}} as any
 render(<main ref={root}><div className="excalidraw" tabIndex={0}/><ArrayArrange root={root} api={api} selectionOrder={{current:['b','a']}} disabled={false} en={false} showLabels={false}/></main>)
 fireEvent.click(screen.getByRole('button',{name:'陣列排列'}))
 return {elements,state,updateScene}
}
it('previews without writes, commits once in selection order and restores canvas focus',()=>{
 const {elements,updateScene}=setup()
 expect(screen.getByRole('img')).toBeInTheDocument();expect(updateScene).not.toHaveBeenCalled()
 fireEvent.change(screen.getByLabelText('欄數'),{target:{value:'1'}})
 fireEvent.click(screen.getByRole('button',{name:'套用'}))
 expect(updateScene).toHaveBeenCalledOnce()
 expect(updateScene.mock.calls[0][0]).toMatchObject({captureUpdate:'IMMEDIATELY',historySource:{actor:'human'},elements:[{id:'a',x:100,y:124},{id:'b',x:100,y:50},elements[2]]})
 expect(updateScene.mock.calls[0][0].elements[2]).toBe(elements[2])
 expect(document.activeElement).toHaveClass('excalidraw')
})
it('cancel leaves scene untouched',()=>{
 const {updateScene}=setup();fireEvent.click(screen.getByRole('button',{name:'取消'}));expect(updateScene).not.toHaveBeenCalled()
})
it('rejects stale scenes including unrelated changes',()=>{
 const {elements,updateScene}=setup();elements[2].version++
 fireEvent.click(screen.getByRole('button',{name:'套用'}));expect(screen.getByRole('alert')).toHaveTextContent('已變更');expect(updateScene).not.toHaveBeenCalled()
})
it('invalid inputs disable apply',()=>{
 const {updateScene}=setup();fireEvent.change(screen.getByLabelText('水平間距'),{target:{value:'-1'}})
 expect(screen.getByRole('button',{name:'套用'})).toBeDisabled();expect(updateScene).not.toHaveBeenCalled()
})
