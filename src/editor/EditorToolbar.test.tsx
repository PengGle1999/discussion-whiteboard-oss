import {createRef} from 'react'
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {EditorToolbar} from './EditorToolbar'
vi.mock('@excalidraw/excalidraw',()=>({CaptureUpdateAction:{IMMEDIATELY:'IMMEDIATELY'},convertToExcalidrawElements:(elements:any[])=>elements.map(e=>({...e,id:'triangle'}))}))
afterEach(()=>{cleanup();localStorage.clear()})
it('offers embed and Mermaid separately despite their shared native test id',async()=>{
  const root=createRef<HTMLElement>(),embed=vi.fn(),mermaid=vi.fn()
  const api={current:{getAppState:()=>({activeTool:{type:'selection'},zoom:{value:1}})}} as any
  render(<main ref={root}><EditorToolbar root={root} api={api} language="zh-TW"/><div className="excalidraw"><div className="shapes-section"><button className="dropdown-menu-button"/><div className="dropdown-menu"><button data-testid="toolbar-embeddable" onClick={embed}>Embed</button><button data-testid="toolbar-embeddable" onClick={mermaid}>Mermaid to Excalidraw</button></div></div></div></main>)
  fireEvent.click(screen.getByRole('button',{name:'自訂工具列'}))
  fireEvent.click(screen.getByRole('checkbox',{name:'嵌入網站'}))
  fireEvent.click(screen.getByRole('checkbox',{name:'Mermaid 圖表'}))
  fireEvent.click(screen.getByRole('button',{name:'自訂工具列'}))
  fireEvent.click(screen.getByRole('button',{name:'Mermaid 圖表'}))
  await waitFor(()=>expect(mermaid).toHaveBeenCalledTimes(1))
  expect(embed).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button',{name:'嵌入網站'}))
  await waitFor(()=>expect(embed).toHaveBeenCalledTimes(1))
})
it('arms triangle drawing without inserting an object on tool selection',()=>{
  const root=createRef<HTMLElement>(),updateScene=vi.fn()
  const api={current:{getAppState:()=>({activeTool:{type:'selection'},zoom:{value:1},width:800,height:600,scrollX:0,scrollY:0}),getSceneElementsIncludingDeleted:()=>[],updateScene}} as any
  render(<main ref={root}><EditorToolbar root={root} api={api} language="zh-TW"/><div className="canvas-wrap"><div className="excalidraw"/></div></main>)
  fireEvent.click(screen.getByRole('button',{name:'圖形'}))
  fireEvent.click(screen.getByRole('button',{name:'三角形'}))
  expect(updateScene).not.toHaveBeenCalled()
  expect(screen.getByRole('button',{name:'圖形'})).toHaveAttribute('aria-pressed','true')
  fireEvent.keyDown(window,{key:'Escape'})
  expect(screen.queryByLabelText('拖曳繪製三角形；Esc 取消')).not.toBeInTheDocument()
  expect(updateScene).not.toHaveBeenCalled()
})
it('previews triangle dragging and commits only once on release',()=>{
  const root=createRef<HTMLElement>(),updateScene=vi.fn()
  const api={current:{getAppState:()=>({activeTool:{type:'selection'},zoom:{value:1},offsetLeft:0,offsetTop:0,scrollX:0,scrollY:0}),getSceneElementsIncludingDeleted:()=>[],updateScene}} as any
  render(<main ref={root}><EditorToolbar root={root} api={api} language="zh-TW"/><div className="canvas-wrap"><div className="excalidraw"/></div></main>)
  fireEvent.click(screen.getByRole('button',{name:'圖形'}))
  fireEvent.click(screen.getByRole('button',{name:'三角形'}))
  const overlay=screen.getByLabelText('拖曳繪製三角形；Esc 取消')
  overlay.setPointerCapture=vi.fn()
  fireEvent(overlay,new MouseEvent('pointerdown',{bubbles:true,button:0,clientX:20,clientY:30}))
  fireEvent(overlay,new MouseEvent('pointermove',{bubbles:true,clientX:120,clientY:160}))
  expect(updateScene).not.toHaveBeenCalled()
  fireEvent(overlay,new MouseEvent('pointerup',{bubbles:true,clientX:120,clientY:160}))
  expect(updateScene).toHaveBeenCalledTimes(1)
  expect(updateScene.mock.calls[0][0].historySource.actor).toBe('human')
  expect(updateScene.mock.calls[0][0].elements[0]).toMatchObject({width:100,height:130,x:20,y:30,points:[[0,130],[50,0],[100,130],[0,130]]})
})
it('routes translated controls to the editor, never back to its own proxy',async()=>{
  const root=createRef<HTMLElement>(),undo=vi.fn(),zoom=vi.fn(),select=vi.fn()
  const api={current:{getAppState:()=>({activeTool:{type:'selection'},zoom:{value:1}})}} as any
  render(<main ref={root}><EditorToolbar root={root} api={api} language="zh-TW"/><div className="excalidraw"><button aria-label="Undo" onClick={undo}/><button aria-label="Zoom in" onClick={zoom}/><input data-testid="toolbar-rectangle" onClick={select}/></div></main>)
  await waitFor(()=>expect(screen.getByRole('button',{name:'復原'})).toBeEnabled())
  fireEvent.click(screen.getByRole('button',{name:'復原'}));expect(undo).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('tab',{name:'檢視'}))
  fireEvent.click(screen.getByRole('button',{name:'放大'}));expect(zoom).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('tab',{name:'常用'}))
  fireEvent.click(screen.getByRole('button',{name:'圖形'}));fireEvent.click(screen.getByRole('button',{name:'長方形'}));expect(select).toHaveBeenCalledTimes(1)
})
it('offers drawing shortcuts and the shapes menu independently in settings, without More',()=>{
 const root=createRef<HTMLElement>(),draw=vi.fn(),api={current:{getAppState:()=>({activeTool:{type:'selection'},zoom:{value:1}})}} as any
 render(<main ref={root}><EditorToolbar root={root} api={api} language="zh-TW"/><div className="excalidraw"><button data-testid="toolbar-freedraw" onClick={draw}/></div></main>)
 expect(screen.queryByRole('button',{name:'更多工具'})).not.toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'自訂工具列'}))
 expect(screen.getByRole('checkbox',{name:'圖形'})).toBeChecked()
 fireEvent.click(screen.getByRole('checkbox',{name:'三角形'}))
 fireEvent.click(screen.getByRole('button',{name:'自訂工具列'}))
 expect(screen.getByRole('button',{name:'三角形'})).toBeVisible()
 fireEvent.click(screen.getByRole('button',{name:'繪圖'}))
 expect(draw).toHaveBeenCalledOnce()
})
