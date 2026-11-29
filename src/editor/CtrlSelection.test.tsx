import {createRef} from 'react'
import {cleanup,render} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {CtrlSelection} from './CtrlSelection'

afterEach(()=>{cleanup();vi.unstubAllGlobals()})
function setup(disabled=false){
 class TestPointerEvent extends MouseEvent {
  pointerId:number;pointerType:string
  constructor(type:string,init:PointerEventInit={}){super(type,init);this.pointerId=init.pointerId??1;this.pointerType=init.pointerType??'mouse'}
 }
 vi.stubGlobal('PointerEvent',TestPointerEvent)
 const root=createRef<HTMLElement>(),state={activeTool:{type:'selection'},viewModeEnabled:false,editingTextElement:null} as any
 const api={current:{getAppState:()=>state,updateScene:vi.fn()}} as any
 const view=render(<main ref={root}><CtrlSelection root={root} api={api} disabled={disabled}/><canvas className="interactive"/><input/></main>)
 const canvas=view.container.querySelector('canvas')!
 const received:MouseEvent[]=[]
 for(const name of ['pointerdown','pointerup','pointermove'])canvas.addEventListener(name,e=>received.push(e as MouseEvent))
 const send=(type:string,init:PointerEventInit={},target:Element=canvas)=>target.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,ctrlKey:true,pointerId:1,pointerType:'mouse',...init}))
 return {view,state,api,canvas,received,send}
}
it('maps one Ctrl gesture to native Shift selection without scene writes or axis-locking moves',()=>{
 const {send,received,api}=setup()
 send('pointerdown');send('pointermove');send('pointerup',{ctrlKey:false})
 expect(received.map(e=>[e.type,e.ctrlKey,e.shiftKey])).toEqual([['pointerdown',false,true],['pointermove',true,false],['pointerup',false,true]])
 expect(api.current.updateScene).not.toHaveBeenCalled()
})
it.each([{ctrlKey:false},{altKey:true},{metaKey:true},{button:2},{pointerType:'pen'}])('preserves unrelated pointer input %j',init=>{
 const {send,received}=setup();send('pointerdown',init)
 expect(received).toHaveLength(1);expect(received[0].shiftKey).toBe(false)
})
it('does not alias other tools, editing, view mode, or inputs',()=>{
 const {send,state,received,view}=setup()
 state.activeTool.type='rectangle';send('pointerdown')
 state.activeTool.type='selection';state.viewModeEnabled=true;send('pointerdown')
 state.viewModeEnabled=false;state.editingTextElement={id:'text'};send('pointerdown')
 expect(received.every(e=>e.ctrlKey&&!e.shiftKey)).toBe(true)
 const input=view.container.querySelector('input')!,listener=vi.fn();input.addEventListener('pointerdown',listener)
 send('pointerdown',{},input);expect(listener.mock.calls[0][0].ctrlKey).toBe(true)
})
it('clears the gesture on cancellation and removes listeners on unmount',()=>{
 const {send,received,view}=setup()
 send('pointerdown');send('pointercancel');send('pointerup')
 expect(received[1].shiftKey).toBe(false)
 view.unmount();send('pointerdown');expect(received.at(-1)?.shiftKey).toBe(false)
})
it('leaves frozen runtime input untouched',()=>{
 const {send,received}=setup(true);send('pointerdown');expect(received[0].ctrlKey).toBe(true)
})
