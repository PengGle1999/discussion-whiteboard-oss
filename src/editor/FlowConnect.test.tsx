import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {createRef} from 'react'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {FlowConnect} from './FlowConnect'
vi.mock('@excalidraw/excalidraw',()=>({CaptureUpdateAction:{IMMEDIATELY:'IMMEDIATELY'},newElementWith:(e:any,c:any)=>({...e,...c,version:e.version+1}),convertToExcalidrawElements:(s:any[])=>s.map((e,i)=>({...e,id:'arrow'+i,type:'arrow'}))}))
beforeEach(()=>{HTMLDialogElement.prototype.showModal=function(){this.open=true};HTMLDialogElement.prototype.close=function(){this.open=false}})
afterEach(cleanup)
function setup(){
 const elements=[{id:'a',type:'rectangle',x:0,y:0,width:100,height:50,groupIds:[],version:1},{id:'b',type:'rectangle',x:300,y:0,width:100,height:50,groupIds:[],version:1}] as any
 const state={selectedElementIds:{a:true,b:true} as Record<string,boolean>},updateScene=vi.fn(),root=createRef<HTMLElement>()
 const api={current:{getAppState:()=>state,getSceneElements:()=>elements,getSceneElementsIncludingDeleted:()=>elements,onChange:()=>()=>{},updateScene}} as any
 render(<main ref={root}><div className="excalidraw" tabIndex={0}/><FlowConnect root={root} api={api} disabled={false} en={false} showLabels={false}/></main>)
 fireEvent.click(screen.getByRole('button',{name:'橫向串接'}));return {elements,state,updateScene}
}
it('previews without writes and applies one human transaction with focus restored',()=>{
 const {updateScene}=setup();expect(updateScene).not.toHaveBeenCalled()
 expect(screen.getByRole('list',{name:'串接順序'})).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'套用'}));expect(updateScene).toHaveBeenCalledOnce()
 expect(updateScene.mock.calls[0][0]).toMatchObject({captureUpdate:'IMMEDIATELY',historySource:{actor:'human'}})
 expect(updateScene.mock.calls[0][0].elements).toHaveLength(3)
 expect(document.activeElement).toHaveClass('excalidraw')
})
it('cancel performs no write',()=>{const {updateScene}=setup();fireEvent.click(screen.getByRole('button',{name:'取消'}));expect(updateScene).not.toHaveBeenCalled()})
it('rejects stale selection',()=>{const {state,updateScene}=setup();state.selectedElementIds={a:true};fireEvent.click(screen.getByRole('button',{name:'套用'}));expect(screen.getByRole('alert')).toHaveTextContent('已變更');expect(updateScene).not.toHaveBeenCalled()})
