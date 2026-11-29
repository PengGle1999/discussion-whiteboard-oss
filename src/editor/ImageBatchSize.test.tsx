import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {ImageBatchSize} from './ImageBatchSize'
import {createRef} from 'react'
vi.mock('@excalidraw/excalidraw',()=>({CaptureUpdateAction:{IMMEDIATELY:'IMMEDIATELY'},newElementWith:(e:any,c:any)=>({...e,...c,version:e.version+1})}))
beforeEach(()=>{HTMLDialogElement.prototype.showModal=function(){this.open=true};HTMLDialogElement.prototype.close=function(){this.open=false}})
afterEach(cleanup)
function setup(){
 const images=[{id:'a',type:'image',x:0,y:0,width:100,height:50,version:1},{id:'b',type:'image',x:200,y:0,width:50,height:100,version:1},{id:'other',type:'rectangle',x:0,y:300,width:50,height:100,version:1}] as any
 const state={selectedElementIds:{a:true,b:true} as Record<string,boolean>},updateScene=vi.fn()
 const api={current:{getAppState:()=>state,getSceneElements:()=>images,getSceneElementsIncludingDeleted:()=>images,onChange:()=>()=>{},updateScene}} as any
 const root=createRef<HTMLElement>()
 render(<main ref={root}><div className="excalidraw" tabIndex={0}/><ImageBatchSize root={root} api={api} selectionOrder={{current:['b','a']}} disabled={false} en={false} showLabels={false}/></main>);fireEvent.click(screen.getByRole('button',{name:'指定圖片尺寸'}))
 return {images,state,updateScene}
}
it('commits once as human and preserves unrelated elements',()=>{
 const {images,updateScene}=setup()
 fireEvent.change(screen.getByLabelText('寬度（畫布單位）'),{target:{value:'200'}})
 fireEvent.click(screen.getByRole('button',{name:'套用'}))
 expect(updateScene).toHaveBeenCalledOnce()
 expect(updateScene.mock.calls[0][0]).toMatchObject({captureUpdate:'IMMEDIATELY',historySource:{actor:'human'},elements:[{width:200,height:100},{width:200,height:400},images[2]]})
 expect(updateScene.mock.calls[0][0].elements[2]).toBe(images[2])
 expect(document.activeElement).toHaveClass('excalidraw')
})
it('rejects a changed selection and cancellation performs no write',()=>{
 const {state,updateScene}=setup();state.selectedElementIds={a:true}
 fireEvent.click(screen.getByRole('button',{name:'套用'}));expect(screen.getByRole('alert')).toHaveTextContent('已變更');expect(updateScene).not.toHaveBeenCalled()
 fireEvent.click(screen.getByRole('button',{name:'取消'}));expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})
it('matches the first selected image instead of the first scene image without a size dialog',()=>{
 const {updateScene}=setup();fireEvent.click(screen.getByRole('button',{name:'取消'}))
 fireEvent.click(screen.getByRole('button',{name:'依寬度統一'}))
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
 expect(document.activeElement).toHaveClass('excalidraw')
 expect(updateScene.mock.calls[0][0].elements).toMatchObject([{id:'a',width:50,height:25},{id:'b',width:50,height:100},{id:'other',width:50,height:100}])
})
