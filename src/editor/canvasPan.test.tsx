import {act,cleanup,fireEvent,render,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {Excalidraw,convertToExcalidrawElements} from '@excalidraw/excalidraw'
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types'
import {createRef} from 'react'
import {HandPan} from './HandPan'

afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals()})
it.each([0.5,1,2])('preserves total hand displacement at zoom %s even when React commits are delayed',async(zoom)=>{
 vi.stubGlobal('ResizeObserver',class {observe(){}unobserve(){}disconnect(){}})
 vi.stubGlobal('Path2D',class {roundRect(){}})
 vi.stubGlobal('CanvasRenderingContext2D',class {roundRect(){}})
 vi.stubGlobal('matchMedia',()=>({matches:false,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){}}))
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockImplementation(function(this:HTMLCanvasElement){
  return new Proxy({canvas:this,measureText:()=>({width:10}),getLineDash:()=>[],getTransform:()=>({a:1,b:0,c:0,d:1,e:0,f:0})},{get:(target,key)=>key in target?target[key as keyof typeof target]:()=>{}}) as unknown as CanvasRenderingContext2D
 })
 let api:ExcalidrawImperativeAPI|undefined
 const elements=convertToExcalidrawElements([{type:'rectangle',x:10,y:20,width:80,height:40}])
 const root=createRef<HTMLDivElement>(),apiRef:{current:ExcalidrawImperativeAPI|null}={current:null}
 const view=render(<div ref={root}><HandPan root={root} api={apiRef}/><Excalidraw initialData={{elements}} excalidrawAPI={value=>{api=value;apiRef.current=value}}/></div>)
 await waitFor(()=>expect(api?.getAppState().isLoading).toBe(false))
 await act(async()=>{api!.setActiveTool({type:'hand'});api!.updateScene({appState:{zoom:{value:zoom as any}}})})
 const before=api!.getAppState(),canvas=view.container.querySelector('canvas.interactive')!
 expect(canvas).not.toBeNull()
 const send=(target:Element|Window,type:string,x:number,y:number)=>fireEvent(target,new PointerEvent(type,{bubbles:true,button:0,buttons:type==='pointerup'?0:1,pointerId:1,pointerType:'mouse',clientX:x,clientY:y}))
 send(canvas,'pointerdown',100,100)
 await act(async()=>{for(let i=1;i<=4;i++){
  send(window,'pointermove',100+i*20,100+i*10);await new Promise(resolve=>setTimeout(resolve,30))
 }})
 await act(async()=>{send(window,'pointerup',180,140)})
 expect(api!.getAppState().scrollX-before.scrollX).toBeCloseTo(80/before.zoom.value)
 expect(api!.getAppState().scrollY-before.scrollY).toBeCloseTo(40/before.zoom.value)
 expect(api!.getSceneElements()[0].x).toBe(10)
 expect(api!.history.prepare('undo')).toBeNull()
})

it.each(['pointercancel','blur','disabled'] as const)('stops pending hand updates on %s',async(reason)=>{
 const root=createRef<HTMLDivElement>()
 const updateScene=vi.fn(),api={current:{getAppState:()=>({activeTool:{type:'hand'},scrollX:10,scrollY:20,zoom:{value:1}}),updateScene}} as any
 const view=render(<div ref={root}><HandPan root={root} api={api}/><canvas className="interactive"/></div>)
 fireEvent.pointerDown(view.container.querySelector('canvas')!,{button:0,pointerType:'mouse',pointerId:1,clientX:100,clientY:100})
 fireEvent.pointerMove(window,{pointerId:1,clientX:200,clientY:200})
 if(reason==='disabled')view.rerender(<div ref={root}><HandPan root={root} api={api} disabled/><canvas className="interactive"/></div>)
 else fireEvent(window,new Event(reason==='blur'?'blur':'pointercancel'))
 // Pointer cancellation must identify the active pointer.
 if(reason==='pointercancel')fireEvent.pointerCancel(window,{pointerId:1})
 await act(async()=>{await new Promise(resolve=>setTimeout(resolve,35))})
 fireEvent.pointerUp(window,{pointerId:1,clientX:250,clientY:250})
 expect(updateScene).not.toHaveBeenCalled()
})

it('leaves selection-tool pointer events to the native editor',()=>{
 const root=createRef<HTMLDivElement>(),native=vi.fn(),updateScene=vi.fn()
 const api={current:{getAppState:()=>({activeTool:{type:'selection'}}),updateScene}} as any
 const view=render(<div ref={root}><HandPan root={root} api={api}/><canvas className="interactive" onPointerDown={native}/></div>)
 fireEvent.pointerDown(view.container.querySelector('canvas')!,{button:0,pointerType:'mouse',pointerId:1})
 expect(native).toHaveBeenCalledOnce();expect(updateScene).not.toHaveBeenCalled()
})
