import { createRef, useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EditorLayout } from './EditorLayout'
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({matches:false, addEventListener(){},removeEventListener(){}}))
})
afterEach(() => {cleanup();vi.unstubAllGlobals()})
function Harness() {
  const root=createRef<HTMLElement>()
  const [selected,select]=useState(false)
  const [pinned,pin]=useState(true)
  return <main ref={root}><button onClick={()=>select(x=>!x)}>切換選取</button>
    <EditorLayout root={root} position={null} onPosition={()=>{}} pinned={pinned} onPinned={pin}/>
    <div className="excalidraw">{selected&&<div className="App-menu__left"><div className="panelColumn"><button>原生屬性</button></div></div>}</div>
  </main>
}
it('splits an oversized action group at buttons and keeps its later page visible',async()=>{
 vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockImplementation(function(this:HTMLElement){return this.classList.contains('panelColumn')?200:0})
 vi.spyOn(HTMLElement.prototype,'offsetLeft','get').mockReturnValue(0)
 vi.spyOn(HTMLElement.prototype,'offsetWidth','get').mockImplementation(function(this:HTMLElement){return this.tagName==='FIELDSET'?360:60})
 vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLElement){const left=Number(this.dataset.x??0);return {left,x:left,width:60,height:32,top:0,y:0,bottom:32,right:left+60,toJSON(){}} as DOMRect})
 const root=createRef<HTMLElement>()
 render(<main ref={root}><EditorLayout root={root} position={null} onPosition={()=>{}}/><div className="excalidraw"><div className="App-menu__left"><div className="panelColumn"><fieldset>{[0,1,2,3,4,5].map(i=><button key={i} data-x={i*60}>action {i}</button>)}</fieldset></div></div></div></main>)
 await waitFor(()=>expect(screen.getByRole('button',{name:'下一頁屬性'})).toBeEnabled())
 expect(screen.getByText('action 0')).toBeVisible();expect(screen.getByText('action 3')).not.toBeVisible()
 fireEvent.click(screen.getByRole('button',{name:'下一頁屬性'}))
 expect(screen.getByText('action 0')).not.toBeVisible();expect(screen.getByText('action 3')).toBeVisible();expect(screen.getByText('action 5')).toBeVisible()
 vi.restoreAllMocks()
})
it('reserves the same dock space with and without selection, and unlocks auto-hide', async()=>{
  const {container}=render(<Harness/>)
  expect(screen.getByText('選取物件以編輯屬性')).toBeVisible()
  const dock=container.querySelector('.properties-dock') as HTMLElement
  const height=dock.style.height
  expect(parseFloat(height)).toBeGreaterThan(0)
  expect(screen.queryByRole('button',{name:'更多屬性'})).not.toBeInTheDocument()
  expect(dock.style.height).toBe(height)
  expect(screen.getByRole('button',{name:'下一頁屬性'})).toBeDisabled()
  expect(dock.style.height).toBe(height)
  fireEvent.click(screen.getByText('切換選取'))
  await waitFor(()=>expect(screen.queryByText('選取物件以編輯屬性')).not.toBeInTheDocument())
  expect(dock.style.height).toBe(height)
  expect(screen.getByText('原生屬性').closest('.App-menu__left')).toHaveClass('movable-properties')
  fireEvent.click(screen.getByText('切換選取'))
  await screen.findByText('選取物件以編輯屬性')
  expect(dock.style.height).toBe(height)
  fireEvent.click(screen.getByRole('button',{name:'取消固定編輯欄'}))
  expect(dock.style.height).toBe('0px')
  expect(screen.queryByText('選取物件以編輯屬性')).not.toBeInTheDocument()
  fireEvent.click(screen.getByText('切換選取'))
  await screen.findByRole('button',{name:'固定顯示編輯欄'})
})

it('pages by complete property groups and reveals keyboard-focused groups without changing height', async()=>{
  vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockImplementation(function(this:HTMLElement){return this.classList.contains('panelColumn')?200:0})
  vi.spyOn(HTMLElement.prototype,'offsetLeft','get').mockImplementation(function(this:HTMLElement){return this.classList.contains('panelColumn')?34:Number(this.dataset.left??0)})
  vi.spyOn(HTMLElement.prototype,'offsetWidth','get').mockImplementation(function(this:HTMLElement){return Number(this.dataset.width??0)})
  const root=createRef<HTMLElement>()
  const {container}=render(<main ref={root}><EditorLayout root={root} position={null} onPosition={()=>{}}/><div className="excalidraw"><div className="App-menu__left"><div className="panelColumn"><fieldset data-left="0" data-width="180"><button>第一組</button></fieldset><fieldset data-left="192" data-width="100"><button>第二組</button></fieldset></div></div></div></main>)
  const next=await screen.findByRole('button',{name:'下一頁屬性'})
  await waitFor(()=>expect(next).toBeEnabled())
  fireEvent.click(next)
  const column=container.querySelector('.panelColumn') as HTMLElement
  expect(column.scrollLeft).toBe(192)
  fireEvent.focus(screen.getByText('第一組'))
  expect(column.scrollLeft).toBe(0)
  expect((container.querySelector('.properties-dock') as HTMLElement).style.height).toBe('72px')
  vi.restoreAllMocks()
})

it('keeps narrow native properties docked and lets the dock grow past 900px', async()=>{
  vi.stubGlobal('matchMedia',()=>({matches:true,addEventListener(){},removeEventListener(){}}))
  vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLElement){return {x:0,y:0,left:0,top:0,right:1600,bottom:64,width:this.classList.contains('properties-dock')?1600:600,height:64,toJSON(){}} as DOMRect})
  const root=createRef<HTMLElement>()
  render(<main ref={root}><EditorLayout root={root} position={null} onPosition={()=>{}}/><div className="excalidraw"><div className="App-mobile-menu"><div className="panelColumn"><button>窄版屬性</button></div></div></div></main>)
  const panel=screen.getByText('窄版屬性').closest('.App-mobile-menu') as HTMLElement
  await waitFor(()=>expect(panel).toHaveClass('movable-properties'))
  expect(panel.style.getPropertyValue('--properties-width')).toBe('1584px')
  expect(screen.queryByRole('button',{name:'回到上方'})).not.toBeInTheDocument()
  vi.restoreAllMocks()
})

it('shows return-to-top only while undocked and clears the stored position',()=>{
  const root=createRef<HTMLElement>()
  const onPosition=vi.fn()
  render(<main ref={root}><EditorLayout root={root} position={{x:40,y:200}} onPosition={onPosition}/></main>)
  fireEvent.click(screen.getByRole('button',{name:'回到上方'}))
  expect(onPosition).toHaveBeenCalledWith(null)
})
it('labels native layer and action icons without replacing buttons or losing shortcuts',async()=>{
 const root=createRef<HTMLElement>(),slot=createRef<HTMLDivElement>(),action=vi.fn()
 const content=(showLabels:boolean)=><main ref={root}><div ref={slot}/><EditorLayout root={root} embeddedSlot={slot} showLabels={showLabels} position={null} onPosition={()=>{}}/><div className="excalidraw"><div className="App-menu__left"><div className="panelColumn"><button className="zIndexButton" title="上移一層 — Ctrl+]" onClick={action}/><button className="ToolIcon" aria-label="刪除" title="刪除"/></div></div></div></main>
 const view=render(content(true))
 const button=screen.getByTitle('上移一層 — Ctrl+]')
 await waitFor(()=>expect(button).toHaveAttribute('data-property-label','上移一層'))
 expect(screen.getByRole('button',{name:'刪除'})).toHaveAttribute('data-property-label','刪除')
 fireEvent.click(button);expect(action).toHaveBeenCalledOnce()
 view.rerender(content(false))
 expect(button.closest('.App-menu__left')).not.toHaveClass('ribbon-labels')
 expect(button).toHaveAttribute('title','上移一層 — Ctrl+]')
})

it('pages leading selects and inputs together with native property controls',async()=>{
 vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockImplementation(function(this:HTMLElement){return this.classList.contains('panelColumn')?200:0})
 vi.spyOn(HTMLElement.prototype,'offsetLeft','get').mockReturnValue(0)
 vi.spyOn(HTMLElement.prototype,'offsetWidth','get').mockImplementation(function(this:HTMLElement){return this.classList.contains('table-appearance-host')?360:60})
 vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLElement){const left=Number(this.dataset.x??0);return {left,x:left,width:60,height:32,top:0,y:0,bottom:32,right:left+60,toJSON(){}} as DOMRect})
 const root=createRef<HTMLElement>(),slot=createRef<HTMLDivElement>()
 render(<main ref={root}><div ref={slot}/><EditorLayout root={root} embeddedSlot={slot} position={null} onPosition={()=>{}} leadingControls={<div><select aria-label="格式" data-x="0"><option>A</option></select><input aria-label="字級" data-x="240"/></div>}/><div className="excalidraw"><div className="App-menu__left"><div className="panelColumn"/></div></div></main>)
 const next=await screen.findByRole('button',{name:'下一頁屬性'})
 await waitFor(()=>expect(next).toBeEnabled())
 expect(screen.getByLabelText('字級')).not.toBeVisible()
 fireEvent.click(next)
 expect(screen.getByLabelText('字級')).toBeVisible()
 expect(screen.getByLabelText('格式')).not.toBeVisible()
 vi.restoreAllMocks()
})
