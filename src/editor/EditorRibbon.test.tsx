import {createRef} from 'react'
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {EditorToolbar} from './EditorToolbar'
vi.mock('@excalidraw/excalidraw',()=>({CaptureUpdateAction:{IMMEDIATELY:'IMMEDIATELY'}}))
afterEach(()=>{cleanup();localStorage.clear()})
it('compacts drawing tools into an accessible picker and dispatches the selected native tool',()=>{
 const root=createRef<HTMLElement>(),api={current:{getAppState:()=>({activeTool:{type:'selection'},zoom:{value:1},selectedElementIds:{}}),getSceneElements:()=>[]}} as any
 const draw=vi.fn()
 render(<main ref={root}><EditorToolbar root={root} api={api} language="zh-TW"/><div className="excalidraw"><button data-testid="toolbar-diamond" onClick={draw}>native diamond</button></div></main>)
 expect(screen.queryByRole('button',{name:'長方形'})).not.toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'圖形'}))
 const picker=screen.getByRole('dialog',{name:'圖形'})
 expect(within(picker).getAllByRole('button')).toHaveLength(7)
 fireEvent.click(within(picker).getByRole('button',{name:'菱形'}))
 expect(draw).toHaveBeenCalledOnce()
 expect(screen.queryByRole('dialog',{name:'圖形'})).not.toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'圖形'}))
 fireEvent.keyDown(screen.getByRole('dialog',{name:'圖形'}),{key:'Escape'})
 expect(screen.queryByRole('dialog',{name:'圖形'})).not.toBeInTheDocument()
})
it('separates arrange actions into named functional groups',()=>{
 const root=createRef<HTMLElement>(),api={current:{getAppState:()=>({activeTool:{type:'selection'},zoom:{value:1},selectedElementIds:{}}),getSceneElements:()=>[]}} as any
 render(<main ref={root}><EditorToolbar root={root} api={api} language="zh-TW"/><div className="excalidraw"/></main>)
 fireEvent.click(screen.getByRole('tab',{name:'排列'}))
 expect(within(screen.getByRole('group',{name:'對齊'})).getByRole('button',{name:'靠左對齊'})).toBeDisabled()
 expect(within(screen.getByRole('group',{name:'圖層'})).getByRole('button',{name:'上移一層'})).toBeDisabled()
 expect(within(screen.getByRole('group',{name:'串接'})).getByRole('button',{name:'橫向串接'})).toBeDisabled()
})
it('shows table properties and table editing together on selection, preserving native properties',async()=>{
 let state={activeTool:{type:'selection'},zoom:{value:1},selectedElementIds:{a:true} as Record<string,boolean>}
 const root=createRef<HTMLElement>(),api={current:{getAppState:()=>state,getSceneElements:()=>[{id:'a',type:'image',customData:{whiteboardTable:{version:3}}}]}} as any
 render(<main ref={root}><EditorToolbar root={root} api={api} language="zh-TW"/><div className="excalidraw"/></main>)
 const properties=await screen.findByRole('tab',{name:'表格屬性'})
 const editing=screen.getByRole('tab',{name:'表格編輯'})
 fireEvent.click(editing)
 expect(screen.getByRole('button',{name:'合併儲存格'})).toBeDisabled()
 expect(screen.getByRole('button',{name:'編輯表格'})).toBeEnabled()
 fireEvent.click(properties)
 expect(screen.getByRole('region',{name:'物件屬性控制'})).toBeInTheDocument()
 fireEvent.click(editing)
 state={...state,selectedElementIds:{}};fireEvent.keyUp(root.current!,{key:'Escape'})
 await waitFor(()=>expect(screen.queryByRole('tab',{name:'表格編輯'})).not.toBeInTheDocument())
 expect(screen.queryByRole('tab',{name:'表格屬性'})).not.toBeInTheDocument()
})
it('shows labels initially and preserves a choice to hide them across mounts',()=>{
 const root=createRef<HTMLElement>(),api={current:{getAppState:()=>({activeTool:{type:'selection'},zoom:{value:1},selectedElementIds:{}}),getSceneElements:()=>[]}} as any
 const mount=()=>render(<main ref={root}><EditorToolbar root={root} api={api} language="zh-TW"/><div className="excalidraw"/></main>)
 const view=mount()
 expect(screen.queryByRole('button',{name:'資料庫'})).not.toBeInTheDocument()
 fireEvent.click(screen.getByRole('tab',{name:'插入'}))
 expect(screen.getByRole('button',{name:'資料庫'})).toBeVisible()
 fireEvent.click(screen.getByRole('button',{name:'自訂工具列'}))
 expect(screen.getByRole('checkbox',{name:'顯示工具文字'})).toBeChecked()
 fireEvent.click(screen.getByRole('checkbox',{name:'顯示工具文字'}))
 view.unmount();mount()
 expect(document.querySelector('.ribbon-labels')).toBeNull()
})
it('drops contextual tab on deselection without writing scene state',async()=>{
 let state={activeTool:{type:'selection'},zoom:{value:1},selectedElementIds:{a:true} as Record<string,boolean>}
 const root=createRef<HTMLElement>(),updateScene=vi.fn(),api={current:{getAppState:()=>state,getSceneElements:()=>[{id:'a',type:'text'}],updateScene}} as any
 render(<main ref={root}><EditorToolbar root={root} api={api} language="zh-TW"/><div className="excalidraw"/></main>)
 const context=await screen.findByRole('tab',{name:'文字屬性'})
 fireEvent.click(context)
 state={...state,selectedElementIds:{}}
 fireEvent.keyUp(root.current!,{key:'Escape'})
 await waitFor(()=>expect(screen.queryByRole('tab',{name:'文字屬性'})).not.toBeInTheDocument())
 expect(screen.getByRole('tab',{name:'常用'})).toHaveAttribute('aria-selected','true')
 expect(updateScene).not.toHaveBeenCalled()
})

it('separates view commands and fits the native scene without writing elements',()=>{
 const root=createRef<HTMLElement>(),scrollToContent=vi.fn(),updateScene=vi.fn()
 const api={current:{getAppState:()=>({activeTool:{type:'selection'},zoom:{value:1}}),scrollToContent,updateScene}} as any
 render(<main ref={root}><EditorToolbar root={root} api={api} language="zh-TW"/><div className="excalidraw"/></main>)
 expect(screen.queryByRole('button',{name:'放大'})).not.toBeInTheDocument()
 fireEvent.click(screen.getByRole('tab',{name:'插入'}))
 expect(screen.queryByRole('button',{name:'復原'})).not.toBeInTheDocument()
 expect(screen.queryByRole('button',{name:'更多工具'})).not.toBeInTheDocument()
 fireEvent.click(screen.getByRole('tab',{name:'檢視'}))
 expect(screen.queryByRole('button',{name:'平移'})).not.toBeInTheDocument()
 expect(screen.getByRole('button',{name:'放大'})).toBeVisible()
 fireEvent.click(screen.getByRole('button',{name:'適合視窗'}))
 expect(scrollToContent).toHaveBeenCalledWith(undefined,{fitToViewport:true})
 expect(updateScene).not.toHaveBeenCalled()
 expect(screen.getAllByRole('button',{name:'自訂工具列'})).toHaveLength(1)
})

it('switching to properties flushes pending table text without ending editing',async()=>{
 const root=createRef<HTMLElement>(),api={current:{getAppState:()=>({activeTool:{type:'selection'},zoom:{value:1},selectedElementIds:{a:true}}),getSceneElements:()=>[{id:'a',type:'image',customData:{whiteboardTable:{version:3}}}]}} as any
 render(<main ref={root}><EditorToolbar root={root} api={api} language="zh-TW"/><div className="excalidraw"/></main>)
 const properties=await screen.findByRole('tab',{name:'表格屬性'})
 const finish=vi.fn(),flush=vi.fn();root.current!.addEventListener('whiteboard-table-finish',finish);root.current!.addEventListener('whiteboard-table-flush',flush)
 fireEvent(root.current!,new CustomEvent('whiteboard-table-editing',{detail:true}))
 fireEvent.click(properties)
 expect(flush).toHaveBeenCalledOnce();expect(finish).not.toHaveBeenCalled()
 expect(properties).toHaveAttribute('aria-selected','true')
})

it('adds existing commands to Home, persists them, and keeps selection guards',async()=>{
 const root=createRef<HTMLElement>(),scrollToContent=vi.fn()
 const api={current:{getAppState:()=>({activeTool:{type:'selection'},zoom:{value:1},selectedElementIds:{}}),getSceneElements:()=>[],scrollToContent}} as any
 const mount=()=>render(<main ref={root}><EditorToolbar root={root} api={api} language="zh-TW"/><div className="excalidraw"/></main>)
 const view=mount()
 fireEvent.click(screen.getByRole('button',{name:'自訂工具列'}))
 for(const name of ['靠左對齊','橫向串接','插入表格','適合視窗'])fireEvent.click(screen.getByRole('checkbox',{name}))
 fireEvent.click(screen.getByRole('button',{name:'自訂工具列'}))
 expect(screen.getByRole('button',{name:'靠左對齊'})).toBeDisabled()
 expect(screen.getByRole('button',{name:'橫向串接'})).toBeDisabled()
 expect(screen.getByRole('button',{name:'插入表格'})).toBeEnabled()
 fireEvent.click(screen.getByRole('button',{name:'適合視窗'}))
 expect(scrollToContent).toHaveBeenCalledWith(undefined,{fitToViewport:true})
 view.unmount();mount()
 expect(screen.getByRole('button',{name:'適合視窗'})).toBeVisible()
 fireEvent.click(screen.getByRole('button',{name:'自訂工具列'}))
 fireEvent.click(screen.getByRole('checkbox',{name:'適合視窗'}))
 fireEvent.click(screen.getByRole('button',{name:'自訂工具列'}))
 expect(screen.queryByRole('button',{name:'適合視窗'})).not.toBeInTheDocument()
})

it('drags a command into Home and reorders it without moving Selection',()=>{
 const root=createRef<HTMLElement>(),api={current:{getAppState:()=>({activeTool:{type:'selection'},zoom:{value:1},selectedElementIds:{}}),getSceneElements:()=>[]}} as any
 render(<main ref={root}><EditorToolbar root={root} api={api} language="zh-TW"/><div className="excalidraw"/></main>)
 fireEvent.click(screen.getByRole('button',{name:'自訂工具列'}))
 const row=screen.getByRole('checkbox',{name:'適合視窗'}).closest('.toolbar-preference')!
 fireEvent.dragStart(row,{dataTransfer:{setData:vi.fn()}})
 fireEvent.drop(screen.getByText('拖曳到這裡加入常用末端'))
 expect(screen.getByRole('checkbox',{name:'適合視窗'})).toBeChecked()
 fireEvent.dragStart(row,{dataTransfer:{setData:vi.fn()}})
 fireEvent.drop(screen.getByRole('button',{name:'平移後移'}).closest('.toolbar-preference')!)
 expect(JSON.parse(localStorage.getItem('discussion-whiteboard.toolbar.v2')!)).toEqual(expect.arrayContaining(['selection','fit','hand']))
 expect(JSON.parse(localStorage.getItem('discussion-whiteboard.toolbar.v2')!).slice(0,3)).toEqual(['selection','fit','hand'])
})

it('adds grouped commands alongside individual shortcuts, with guarded actions',()=>{
 const root=createRef<HTMLElement>(),scrollToContent=vi.fn(),api={current:{getAppState:()=>({activeTool:{type:'selection'},zoom:{value:1},selectedElementIds:{}}),getSceneElements:()=>[],scrollToContent}} as any
 render(<main ref={root}><EditorToolbar root={root} api={api} language="zh-TW"/><div className="excalidraw"/></main>)
 fireEvent.click(screen.getByRole('button',{name:'自訂工具列'}))
 for(const name of ['對齊選單','圖層選單','群組選單','圖片尺寸選單','排列與串接選單','檢視選單','適合視窗'])fireEvent.click(screen.getByRole('checkbox',{name}))
 fireEvent.click(screen.getByRole('button',{name:'自訂工具列'}))
 fireEvent.click(screen.getByRole('button',{name:'對齊選單'}))
 const alignment=screen.getByRole('dialog',{name:'對齊選單'})
 expect(within(alignment).getAllByRole('button')).toHaveLength(8)
 expect(within(alignment).getByRole('button',{name:'水平等距'})).toBeDisabled()
 fireEvent.keyDown(alignment,{key:'Escape'})
 expect(screen.queryByRole('dialog',{name:'對齊選單'})).not.toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'檢視選單'}))
 fireEvent.click(within(screen.getByRole('dialog',{name:'檢視選單'})).getByRole('button',{name:'適合視窗'}))
 expect(scrollToContent).toHaveBeenCalledOnce()
})

it('keeps a grouped image sizing dialog mounted while editing its fields',()=>{
 HTMLDialogElement.prototype.showModal=function(){this.open=true}
 HTMLDialogElement.prototype.close=function(){this.open=false}
 localStorage.setItem('discussion-whiteboard.toolbar.v2',JSON.stringify(['selection','menu-size']))
 const images=[{id:'a',type:'image',x:0,y:0,width:100,height:50,version:1},{id:'b',type:'image',x:200,y:0,width:50,height:100,version:1}]
 const root=createRef<HTMLElement>(),api={current:{getAppState:()=>({activeTool:{type:'selection'},zoom:{value:1},selectedElementIds:{a:true,b:true}}),getSceneElements:()=>images,getSceneElementsIncludingDeleted:()=>images}} as any
 render(<main ref={root}><EditorToolbar root={root} api={api} language="zh-TW"/><div className="excalidraw"/></main>)
 fireEvent.click(screen.getByRole('button',{name:'圖片尺寸選單'}))
 expect(within(screen.getByRole('dialog',{name:'圖片尺寸選單'})).getAllByRole('button')).toHaveLength(4)
 fireEvent.click(screen.getByRole('button',{name:'指定圖片尺寸'}))
 const field=screen.getByLabelText('寬度（畫布單位）')
 fireEvent.pointerDown(field);fireEvent.change(field,{target:{value:'240'}})
 expect(screen.getByRole('dialog',{name:'指定圖片尺寸'})).toBeInTheDocument()
 expect(field).toHaveValue(240)
 fireEvent.click(screen.getByRole('button',{name:'取消'}))
 expect(screen.queryByRole('dialog',{name:'指定圖片尺寸'})).not.toBeInTheDocument()
 expect(screen.getByRole('dialog',{name:'圖片尺寸選單'})).toBeInTheDocument()
})

it('separates settings into favorite order, group menus and categorized individual commands',()=>{
 const root=createRef<HTMLElement>(),api={current:{getAppState:()=>({activeTool:{type:'selection'},zoom:{value:1},selectedElementIds:{}}),getSceneElements:()=>[]}} as any
 render(<main ref={root}><EditorToolbar root={root} api={api} language="zh-TW"/><div className="excalidraw"/></main>)
 fireEvent.click(screen.getByRole('button',{name:'自訂工具列'}))
 const groups=screen.getByRole('group',{name:'整組選單'})
 expect(within(groups).getByRole('checkbox',{name:'圖形'})).toBeChecked()
 expect(within(groups).getByRole('checkbox',{name:'圖層選單'})).not.toBeChecked()
 expect(within(screen.getByRole('group',{name:'繪圖與基本操作'})).getByRole('checkbox',{name:'繪圖'})).toBeChecked()
 const insert=screen.getByRole('group',{name:'插入與素材'})
 fireEvent.click(within(insert).getByRole('checkbox',{name:'插入表格'}))
 expect(within(insert).getByRole('checkbox',{name:'插入表格'})).toBeChecked()
 expect(within(screen.getByRole('group',{name:'常用順序'})).getByRole('button',{name:'插入表格前移'})).toBeEnabled()
 expect(screen.getAllByRole('checkbox',{name:'插入表格'})).toHaveLength(1)
})

it('reorders Home buttons in edit mode without invoking commands and restores normal actions',()=>{
 const root=createRef<HTMLElement>(),draw=vi.fn(),api={current:{getAppState:()=>({activeTool:{type:'selection'},zoom:{value:1},selectedElementIds:{}}),getSceneElements:()=>[]}} as any
 render(<main ref={root}><EditorToolbar root={root} api={api} language="zh-TW"/><div className="excalidraw"><button data-testid="toolbar-freedraw" onClick={draw}/></div></main>)
 fireEvent.click(screen.getByRole('button',{name:'自訂工具列'}))
 fireEvent.click(screen.getByRole('checkbox',{name:'編輯工具列'}))
 const drawButton=screen.getByRole('button',{name:'繪圖'})
 expect(drawButton).toHaveAttribute('draggable','true')
 fireEvent.click(drawButton);expect(draw).not.toHaveBeenCalled()
 fireEvent.dragStart(drawButton,{dataTransfer:{setData:vi.fn()}})
 fireEvent.drop(screen.getByRole('button',{name:'平移'}),{clientX:0})
 expect(JSON.parse(localStorage.getItem('discussion-whiteboard.toolbar.v2')!).slice(0,3)).toEqual(['selection','freedraw','hand'])
 expect(screen.getByRole('button',{name:'選取'})).toHaveAttribute('draggable','false')
 fireEvent.click(screen.getByRole('button',{name:'完成排列'}))
 fireEvent.click(screen.getByRole('button',{name:'繪圖'}));expect(draw).toHaveBeenCalledOnce()
})

it('requires a one-second dwell, persists groups and updates their first-tool icon after reordering',()=>{
 vi.useFakeTimers({toFake:['setTimeout','clearTimeout']})
 try{
  const root=createRef<HTMLElement>(),draw=vi.fn(),api={current:{getAppState:()=>({activeTool:{type:'selection'},zoom:{value:1},selectedElementIds:{}}),getSceneElements:()=>[]}} as any
  const mount=()=>render(<main ref={root}><EditorToolbar root={root} api={api} language="zh-TW"/><div className="excalidraw"><button data-testid="toolbar-freedraw" onClick={draw}/></div></main>)
  const view=mount()
  fireEvent.click(screen.getByRole('button',{name:'自訂工具列'}));fireEvent.click(screen.getByRole('checkbox',{name:'編輯工具列'}))
  fireEvent.dragStart(screen.getByRole('button',{name:'繪圖'}),{dataTransfer:{setData:vi.fn()}})
  fireEvent.dragOver(screen.getByRole('button',{name:'文字'}))
  act(()=>vi.advanceTimersByTime(999))
  expect(screen.queryByText('放開以建立或加入群組')).not.toBeInTheDocument()
  act(()=>vi.advanceTimersByTime(1))
  expect(screen.getByText('放開以建立或加入群組')).toBeInTheDocument()
  fireEvent.drop(screen.getByRole('button',{name:'文字'}))
  expect(draw).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button',{name:'文字群組'}))
  const popup=screen.getByRole('dialog',{name:'文字群組'})
  fireEvent.dragStart(within(popup).getByRole('button',{name:'繪圖'}),{dataTransfer:{setData:vi.fn()}})
  fireEvent.drop(within(popup).getByRole('button',{name:'文字'}),{clientX:0})
  expect(screen.getByRole('dialog',{name:'繪圖群組'})).toBeInTheDocument()
  fireEvent.keyDown(screen.getByRole('dialog',{name:'繪圖群組'}),{key:'Escape'})
  fireEvent.click(screen.getByRole('button',{name:'完成排列'}))
  view.unmount();mount()
  fireEvent.click(screen.getByRole('button',{name:'繪圖群組'}))
  fireEvent.click(within(screen.getByRole('dialog',{name:'繪圖群組'})).getByRole('button',{name:'繪圖'}))
  expect(draw).toHaveBeenCalledOnce()
 }finally{vi.useRealTimers()}
})

it('cancels the grouping timer when a drag leaves its target',()=>{
 vi.useFakeTimers({toFake:['setTimeout','clearTimeout']})
 try{
 const root=createRef<HTMLElement>(),api={current:{getAppState:()=>({activeTool:{type:'selection'},zoom:{value:1},selectedElementIds:{}}),getSceneElements:()=>[]}} as any
 render(<main ref={root}><EditorToolbar root={root} api={api} language="zh-TW"/><div className="excalidraw"/></main>)
 fireEvent.click(screen.getByRole('button',{name:'自訂工具列'}));fireEvent.click(screen.getByRole('checkbox',{name:'編輯工具列'}))
 fireEvent.dragStart(screen.getByRole('button',{name:'繪圖'}),{dataTransfer:{setData:vi.fn()}})
 fireEvent.dragOver(screen.getByRole('button',{name:'文字'}))
 act(()=>vi.advanceTimersByTime(500))
 fireEvent.dragLeave(screen.getByRole('button',{name:'文字'}))
 act(()=>vi.advanceTimersByTime(1000))
 expect(screen.queryByText('放開以建立或加入群組')).not.toBeInTheDocument()
 fireEvent.dragEnd(screen.getByRole('button',{name:'繪圖'}))
 expect(JSON.parse(localStorage.getItem('discussion-whiteboard.toolbar-layout.v1')!).groups).toEqual([])
 }finally{vi.useRealTimers()}
})

it('extracts a group member directly at a Home insertion caret without grouping',()=>{
 vi.useFakeTimers({toFake:['setTimeout','clearTimeout']})
 try{
 localStorage.setItem('discussion-whiteboard.toolbar-layout.v1',JSON.stringify({tools:['selection','hand','custom-one','text'],groups:[{id:'custom-one',items:['freedraw','rectangle']}]}))
 const root=createRef<HTMLElement>(),api={current:{getAppState:()=>({activeTool:{type:'selection'},zoom:{value:1},selectedElementIds:{}}),getSceneElements:()=>[]}} as any
 render(<main ref={root}><EditorToolbar root={root} api={api} language="zh-TW"/><div className="excalidraw"/></main>)
 fireEvent.click(screen.getByRole('button',{name:'自訂工具列'}));fireEvent.click(screen.getByRole('checkbox',{name:'編輯工具列'}))
 fireEvent.click(screen.getByRole('button',{name:'繪圖群組'}))
 fireEvent.dragStart(within(screen.getByRole('dialog',{name:'繪圖群組'})).getByRole('button',{name:'繪圖'}),{dataTransfer:{setData:vi.fn()}})
 const target=screen.getByRole('button',{name:'平移'})
 vi.spyOn(target,'getBoundingClientRect').mockReturnValue({left:0,width:100} as DOMRect)
 const over=new MouseEvent('dragover',{bubbles:true,clientX:5,cancelable:true})
 fireEvent(target,over)
 expect(target).toHaveClass('toolbar-insert-before')
 act(()=>vi.advanceTimersByTime(1000))
 expect(screen.queryByText('放開以建立或加入群組')).not.toBeInTheDocument()
 fireEvent.drop(target)
 expect(JSON.parse(localStorage.getItem('discussion-whiteboard.toolbar-layout.v1')!).tools).toEqual(['selection','freedraw','hand','custom-one','text'])
 expect(screen.queryByRole('dialog',{name:'矩形群組'})).not.toBeInTheDocument()
 }finally{vi.useRealTimers()}
})

it('enters editing after a one-second press, suppresses release click and retains settings entry',()=>{
 vi.useFakeTimers({toFake:['setTimeout','clearTimeout']})
 try{
 const root=createRef<HTMLElement>(),draw=vi.fn(),api={current:{getAppState:()=>({activeTool:{type:'selection'},zoom:{value:1},selectedElementIds:{}}),getSceneElements:()=>[]}} as any
 render(<main ref={root}><EditorToolbar root={root} api={api} language="zh-TW"/><div className="excalidraw"><button data-testid="toolbar-freedraw" onClick={draw}/></div></main>)
 const tool=screen.getByRole('button',{name:'繪圖'})
 fireEvent(tool,new MouseEvent('pointerdown',{bubbles:true,button:0,clientX:10,clientY:10}))
 act(()=>vi.advanceTimersByTime(999));expect(screen.queryByRole('button',{name:'完成排列'})).not.toBeInTheDocument()
 act(()=>vi.advanceTimersByTime(1));expect(screen.getByRole('button',{name:'完成排列'})).toBeInTheDocument()
 fireEvent.pointerUp(screen.getByRole('button',{name:'繪圖'}));fireEvent.click(screen.getByRole('button',{name:'繪圖'}))
 expect(draw).not.toHaveBeenCalled()
 fireEvent.click(screen.getByRole('button',{name:'完成排列'}))
 fireEvent.click(screen.getByRole('button',{name:'自訂工具列'}))
 expect(screen.getByRole('checkbox',{name:'編輯工具列'})).toBeVisible()
 fireEvent.click(screen.getByRole('checkbox',{name:'編輯工具列'}))
 fireEvent.keyDown(screen.getByRole('button',{name:'完成排列'}),{key:'Escape'})
 expect(screen.queryByRole('button',{name:'完成排列'})).not.toBeInTheDocument()
 }finally{vi.useRealTimers()}
})
it('cancels a toolbar long press on movement and allows short clicks',()=>{
 vi.useFakeTimers({toFake:['setTimeout','clearTimeout']})
 try{
 const root=createRef<HTMLElement>(),draw=vi.fn(),api={current:{getAppState:()=>({activeTool:{type:'selection'},zoom:{value:1},selectedElementIds:{}}),getSceneElements:()=>[]}} as any
 render(<main ref={root}><EditorToolbar root={root} api={api} language="zh-TW"/><div className="excalidraw"><button data-testid="toolbar-freedraw" onClick={draw}/></div></main>)
 const tool=screen.getByRole('button',{name:'繪圖'})
 fireEvent(tool,new MouseEvent('pointerdown',{bubbles:true,button:0,clientX:10,clientY:10}))
 fireEvent(tool,new MouseEvent('pointermove',{bubbles:true,clientX:30,clientY:10}))
 act(()=>vi.advanceTimersByTime(1000));expect(screen.queryByRole('button',{name:'完成排列'})).not.toBeInTheDocument()
 fireEvent(tool,new MouseEvent('pointerdown',{bubbles:true,button:0,clientX:10,clientY:10}));fireEvent.pointerUp(tool)
 act(()=>vi.advanceTimersByTime(1000));expect(screen.queryByRole('button',{name:'完成排列'})).not.toBeInTheDocument()
 fireEvent.click(tool)
 expect(draw).toHaveBeenCalledOnce()
 }finally{vi.useRealTimers()}
})
