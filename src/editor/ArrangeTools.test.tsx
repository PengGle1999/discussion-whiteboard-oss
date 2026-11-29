import {createRef} from 'react'
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {ArrangeTools} from './ArrangeTools'
afterEach(cleanup)
it('only invokes native alignment with sufficient current selection and rechecks at click',async()=>{
 const root=createRef<HTMLElement>(),action=vi.fn(),updateScene=vi.fn()
 let selected:Record<string,boolean>={a:true,b:true}
 const api={current:{getAppState:()=>({selectedElementIds:selected}),getSceneElements:()=>[{id:'a'},{id:'b'},{id:'untouched'}],updateScene}} as any
 render(<main ref={root}><ArrangeTools root={root} api={api} disabled={false} en={false} showLabels/><div className="excalidraw" tabIndex={0}><button aria-label="對齊左側" onClick={action}/><button aria-label="水平分布"/></div></main>)
 const button=screen.getByRole('button',{name:'靠左對齊'})
 await waitFor(()=>expect(button).toBeEnabled())
 expect(screen.getByRole('button',{name:'水平等距'})).toBeDisabled()
 fireEvent.click(button);expect(action).toHaveBeenCalledOnce()
 expect(document.activeElement).toBe(root.current?.querySelector('.excalidraw'))
 selected={};fireEvent.click(button);expect(action).toHaveBeenCalledOnce()
 expect(updateScene).not.toHaveBeenCalled()
})
it('respects hidden native actions and the frozen runtime',async()=>{
 const root=createRef<HTMLElement>(),action=vi.fn()
 const api={current:{getAppState:()=>({selectedElementIds:{a:true,b:true}}),getSceneElements:()=>[{id:'a'},{id:'b'}]}} as any
 const view=(disabled:boolean)=><main ref={root}><ArrangeTools root={root} api={api} disabled={disabled} en={false} showLabels={false}/><div className="excalidraw"><button hidden aria-label="對齊左側" onClick={action}/><button aria-label="對齊右側" onClick={action}/></div></main>
 const {rerender}=render(view(false))
 await waitFor(()=>expect(screen.getByRole('button',{name:'靠右對齊'})).toBeEnabled())
 expect(screen.getByRole('button',{name:'靠左對齊'})).toBeDisabled()
 rerender(view(true))
 expect(screen.getByRole('button',{name:'靠右對齊'})).toBeDisabled()
 fireEvent.click(screen.getByRole('button',{name:'靠右對齊'}));expect(action).not.toHaveBeenCalled()
})
