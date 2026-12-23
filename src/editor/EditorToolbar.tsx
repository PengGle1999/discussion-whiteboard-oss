import {Glyph} from '../WorkspacePanels'
import {createPortal} from 'react-dom'
import { preferenceStorage } from '../shared/preferenceStorage'
import type {TableCellSelection} from './tableOperations'
import {useEffect,useRef,useState,type RefObject,type ReactNode,type SetStateAction} from 'react'
import {ToolIcon} from './ToolIcon'
import {HistoryControls} from './HistoryControls'
import {TriangleDrawing} from './TriangleDrawing'
import {ToolbarDock} from './ToolbarDock'
import {EditorLayout} from './EditorLayout'
import {ToolbarPages} from './ToolbarPages'
import {ArrangeTools,ARRANGE_ACTIONS} from './ArrangeTools'
import {ImageBatchSize} from './ImageBatchSize'
import {ArrayArrange} from './ArrayArrange'
import {FlowConnect} from './FlowConnect'
import {TableTools} from './TableTools'
import {TableAppearance} from './TableAppearance'
import {TableCommandIcon} from './TableCommandIcon'
import {nextImageSelectionOrder} from './imageSizePlan'
import type {ExcalidrawImperativeAPI} from '@excalidraw/excalidraw/types'
import {TOOLS,FAVORITES,COMMANDS,TOOL_GROUPS,TOOLBAR_KEY,dropTool,moveTool,readToolbar,type ToolId,type FavoriteId,type ToolGroupId,type CustomGroupId} from './toolbarPreferences'
import {ToolbarSettings} from './ToolbarSettings'
import {ToolbarToolGlyph} from './ToolbarToolGlyph'
import {readToolbarLayout,LAYOUT_KEY,groupItems,mergeToolbarTools,moveToolbarTool,customizeGroup} from './toolbarGroups'
import './EditorToolbar.css'

type Props={onOpenPanel?:(panel:'notes'|'files')=>void;historySlot?:HTMLDivElement|null;root:RefObject<HTMLElement|null>;api:RefObject<ExcalidrawImperativeAPI|null>;disabled?:boolean;language:'zh-TW'|'en'}
const DRAWING_TOOLS:FavoriteId[]=['rectangle','ellipse','diamond','triangle','arrow','line','freedraw']
// Proxy native controls rather than replacing their native action/history path.
export function EditorToolbar({onOpenPanel,historySlot,root,api,disabled=false,language}:Props){
  const [tab,setTab]=useState<'home'|'insert'|'arrange'|'view'|'context'|'tableEdit'>('home')
  const [showLabels,setShowLabels]=useState(()=>{try{return preferenceStorage.getItem('discussion-whiteboard.ribbon-labels.v1')!=='false'}catch{return false}})
  const [context,setContext]=useState('')
  const [cellSelection,setCellSelection]=useState<TableCellSelection|null>(null)
  useEffect(()=>{const node=root.current;if(!node)return;const track=(e:Event)=>setCellSelection((e as CustomEvent<TableCellSelection>).detail);node.addEventListener('whiteboard-table-range',track);return()=>node.removeEventListener('whiteboard-table-range',track)},[root])
  const [tableEditing,setTableEditing]=useState(false)
  const tableEditingRef=useRef(tableEditing);tableEditingRef.current=tableEditing
  useEffect(()=>{const node=root.current;if(!node)return;const track=(e:Event)=>{const active=!!(e as CustomEvent).detail;setTableEditing(active);if(active)setTab('tableEdit')};node.addEventListener('whiteboard-table-editing',track);return()=>node.removeEventListener('whiteboard-table-editing',track)},[root])
  const [nativeInteraction,setNativeInteraction]=useState(false)
  const contextSlot=useRef<HTMLDivElement>(null)
  const imageSelectionOrder=useRef<string[]>([])
  const selectionOrder=useRef<string[]>([])
  const [editingToolbar,setEditingToolbar]=useState(false)
  const pressTimer=useRef<ReturnType<typeof setTimeout>|null>(null)
  const pressPoint=useRef<{x:number;y:number}|null>(null)
  const suppressPressClick=useRef(false)
  const cancelPress=()=>{if(pressTimer.current!==null)clearTimeout(pressTimer.current);pressTimer.current=null;pressPoint.current=null}
  useEffect(()=>{cancelPress()},[tab,editingToolbar])
  useEffect(()=>{window.addEventListener('blur',cancelPress);return()=>{cancelPress();window.removeEventListener('blur',cancelPress)}},[])
  const draggedToolbarTool=useRef<FavoriteId|null>(null)
  const [dropTarget,setDropTarget]=useState<{id:FavoriteId;scope:CustomGroupId|null;after:boolean}|null>(null)
  const [layout,setLayout]=useState(()=>readToolbarLayout(preferenceStorage))
  const tools=layout.tools
  const setTools=(value:SetStateAction<FavoriteId[]>)=>setLayout(old=>({...old,tools:typeof value==='function'?value(old.tools):value}))
  const dragOrigin=useRef<CustomGroupId|null>(null)
  const mergeTimer=useRef<ReturnType<typeof setTimeout>|null>(null)
  const hoverId=useRef<FavoriteId|null>(null)
  const [mergeReady,setMergeReady]=useState<FavoriteId|null>(null)
  const clearMerge=()=>{if(mergeTimer.current!==null)clearTimeout(mergeTimer.current);mergeTimer.current=null;hoverId.current=null;setMergeReady(null)}
  useEffect(()=>()=>{if(mergeTimer.current!==null)clearTimeout(mergeTimer.current)},[])
  useEffect(()=>{clearMerge();draggedToolbarTool.current=null;setDropTarget(null)},[editingToolbar,tab])

  const [menu,setMenu]=useState<'settings'|'shapes'|ToolGroupId|CustomGroupId|null>(null)
  const shapeTrigger=useRef<HTMLButtonElement>(null)
  const shapePicker=useRef<HTMLDivElement>(null)
  const [shapePosition,setShapePosition]=useState({left:0,top:0})
  useEffect(()=>{if(!menu||menu==='settings')return;const trigger=shapeTrigger.current?.getBoundingClientRect(),container=holder.current?.getBoundingClientRect();if(trigger&&container)setShapePosition({left:Math.max(0,Math.min(trigger.left-container.left,container.width-284)),top:trigger.bottom-container.top+6});(shapePicker.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')??shapePicker.current)?.focus();const close=()=>setMenu(null);window.addEventListener('resize',close);return()=>window.removeEventListener('resize',close)},[menu])
  const [state,setState]=useState({active:'selection',zoom:'100%',undo:false,redo:false,locked:false})
  const [drawing,setDrawing]=useState(false)
  const [error,setError]=useState('')
  const holder=useRef<HTMLDivElement>(null)
  const en=language==='en'
  const label=(zh:string,english:string)=>en?english:zh
  const native=(selector:string)=>root.current?.querySelector<HTMLElement>(selector.split(',').map(part=>`.excalidraw ${part.trim()}`).join(','))
  const click=(selector:string)=>{setDrawing(false);if(disabled)return;if(tableEditing&&/Undo|Redo/.test(selector)){root.current?.dispatchEvent(new CustomEvent('whiteboard-table-history',{detail:selector.includes('Undo')}));return}const control=native(selector);if(control && !control.hasAttribute('disabled'))control.click();setMenu(null)}
  useEffect(()=>{try{preferenceStorage.setItem(LAYOUT_KEY,JSON.stringify(layout));preferenceStorage.setItem(TOOLBAR_KEY,JSON.stringify(tools))}catch{/* session preference remains usable */}},[layout])
  useEffect(()=>{
    const node=root.current;if(!node)return
    let frame=0
    let unsubscribe:(()=>void)|undefined
    const refresh=()=>{if(!unsubscribe&&api.current?.onChange)unsubscribe=api.current.onChange((elements,state)=>{
      selectionOrder.current=nextImageSelectionOrder(selectionOrder.current,elements.filter(e=>!e.isDeleted&&state.selectedElementIds[e.id]).map(e=>e.id))
      imageSelectionOrder.current=nextImageSelectionOrder(imageSelectionOrder.current,elements.filter(e=>e.type==='image'&&!e.isDeleted&&state.selectedElementIds[e.id]).map(e=>e.id));refresh()
    });cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{
      const current=api.current?.getAppState?.()
      const selected=api.current?.getSceneElements?.().filter(e=>!e.isDeleted&&current?.selectedElementIds?.[e.id])??[]
      imageSelectionOrder.current=nextImageSelectionOrder(imageSelectionOrder.current,selected.filter(e=>e.type==='image').map(e=>e.id))
      selectionOrder.current=nextImageSelectionOrder(selectionOrder.current,selected.map(e=>e.id))
      setCellSelection(old=>old&&selected.length===1&&selected[0].id===old.id?old:null)
      const types=new Set(selected.map(e=>e.type))
      const kind=selected.length?(selected.length===1&&selected[0].customData?.whiteboardTable?.version>=2?'table':types.size===1&&types.has('text')?'text':types.size===1&&types.has('image')?'image':'object'):current?.activeTool?.type&&!['selection','hand','eraser','laser'].includes(current.activeTool.type)?'tool':''
      setContext(old=>old===kind?old:kind)
      if(kind!=='table'&&!tableEditingRef.current)setTab(old=>old==='tableEdit'?'home':old)
      if(!kind&&!tableEditingRef.current)setTab(old=>old==='context'||old==='tableEdit'?'home':old)
      const next={locked:current?.activeTool?.locked??false,active:current?.activeTool?.type??'selection',zoom:`${Math.round((current?.zoom?.value??1)*100)}%`,
        undo:!!node.querySelector('.excalidraw button[aria-label="Undo"]:not(:disabled),.excalidraw button[aria-label="復原"]:not(:disabled)'),
        redo:!!node.querySelector('.excalidraw button[aria-label="Redo"]:not(:disabled),.excalidraw button[aria-label="重做"]:not(:disabled)')}
      setState(old=>Object.keys(next).every(k=>old[k as keyof typeof old]===next[k as keyof typeof next])?old:next)
    })}
    const observer=new MutationObserver(refresh);observer.observe(node,{subtree:true,childList:true,attributes:true,attributeFilter:['disabled','checked','aria-pressed']})
    node.addEventListener('click',refresh);node.addEventListener('keyup',refresh);node.addEventListener('wheel',refresh);refresh()
    return()=>{unsubscribe?.();observer.disconnect();cancelAnimationFrame(frame);node.removeEventListener('click',refresh);node.removeEventListener('keyup',refresh);node.removeEventListener('wheel',refresh)}
  },[root,api])
  useEffect(()=>{if(!menu)return;const close=(e:PointerEvent)=>{if(e.target instanceof Element&&e.target.closest('dialog,.image-size-message'))return;if(!holder.current?.contains(e.target as Node))setMenu(null)};document.addEventListener('pointerdown',close);return()=>document.removeEventListener('pointerdown',close)},[menu])
  useEffect(()=>{try{preferenceStorage.setItem('discussion-whiteboard.ribbon-labels.v1',String(showLabels))}catch{}},[showLabels])
  useEffect(()=>{
    const track=(e:Event)=>setNativeInteraction(!!(e.target instanceof Element&&e.target.closest('.ribbon-properties')))
    document.addEventListener('pointerover',track);document.addEventListener('focusin',track)
    return()=>{document.removeEventListener('pointerover',track);document.removeEventListener('focusin',track)}
  },[])
  const choose=(id:ToolId)=>{
    if(disabled)return
    setDrawing(false)
    if(id==='frame'||id==='laser'||id==='embeddable'||id==='mermaid'){
      native('.shapes-section .dropdown-menu-button,button[title="More tools"],button[title="更多工具"]')?.click()
      requestAnimationFrame(()=>{
        if(disabled)return
        // The native Mermaid command shares the embeddable test id.
        if(id==='mermaid'||id==='embeddable') {
          const commands=root.current?.querySelectorAll<HTMLButtonElement>('.excalidraw .shapes-section .dropdown-menu button[data-testid="toolbar-embeddable"]')
          Array.from(commands??[]).find(button=>/Mermaid/i.test(button.textContent??'')===(id==='mermaid'))?.click()
        } else native(`[data-testid="toolbar-${id}"]`)?.click()
      })
      setMenu(null);return
    }
    if(id!=='triangle'){click(id==='hand'?'input[value="hand"], [data-testid="toolbar-hand"]':`[data-testid="toolbar-${id}"]`);return}
    const editor=api.current;if(!editor)return
    // Finalize any native line draft through the native selection action first.
    native('[data-testid="toolbar-selection"]')?.click()
    const current=editor.getAppState();if(current.multiElement){setError(label('請先按 Esc 結束畫線','Finish the line with Esc first'));return}
    setDrawing(true)
    setMenu(null);setError('')
  }
  const activateTab=(next:typeof tab)=>{
    if(next==='context'&&tableEditing&&!root.current?.dispatchEvent(new CustomEvent('whiteboard-table-flush',{cancelable:true})))return false
    if(next!=='home'&&editingToolbar){
      setEditingToolbar(false);clearMerge();draggedToolbarTool.current=null;setDropTarget(null)
    }
    setTab(next);setMenu(null);return true
  }
  const toolButton=(id:ToolId,expanded=false)=>{const tool=TOOLS.find(t=>t.id===id)!;const name=en?tool.en:tool.label;return <button key={id} type="button" title={name} aria-label={name} aria-pressed={drawing?id==='triangle':state.active===id} disabled={disabled} onClick={()=>choose(id)}><ToolIcon name={id}/>{(expanded||showLabels)&&<span>{name}</span>}</button>}
  const customName=(id:FavoriteId)=>{
    const custom=layout.groups.find(g=>g.id===id)
    const item=FAVORITES.find(t=>t.id===(custom?.items[0]??id))
    const name=item?(en?item.en:item.label):label('工具','Tool')
    return custom?name+label('群組',' group'):name
  }
  const openEditGroup=(id:FavoriteId,button:HTMLButtonElement)=>{
    if(!groupItems(layout,id))return
    shapeTrigger.current=button
    if(layout.groups.some(g=>g.id===id)){setMenu(menu===id?null:id as CustomGroupId);return}
    const newId=`custom-${crypto.randomUUID()}` as CustomGroupId
    setLayout(old=>customizeGroup(old,id,newId));setMenu(newId)
  }
  const editToolButton=(id:FavoriteId,scope:CustomGroupId|null=null)=>{
    const name=customName(id),members=groupItems(layout,id)
    return <button key={id} type="button" className={`toolbar-edit-item${dropTarget?.id===id&&dropTarget.scope===scope?dropTarget.after?' toolbar-insert-after':' toolbar-insert-before':''}${mergeReady===id?' toolbar-merge-ready':''}`} title={id==='selection'?label('選取固定在最前方','Selection stays first'):name+label('：拖曳排序；停留一秒後放開合併',': drag to reorder; hold one second then drop to group')} aria-label={name} draggable={id!=='selection'}
      onClick={e=>{if(members)openEditGroup(id,e.currentTarget)}}
      onDragStart={e=>{if(id==='selection'){e.preventDefault();return}clearMerge();draggedToolbarTool.current=id;dragOrigin.current=scope;e.dataTransfer.setData('text/plain',id);e.dataTransfer.effectAllowed='move'}}
      onDragEnd={()=>{clearMerge();draggedToolbarTool.current=null;setDropTarget(null)}}
      onDragOver={e=>{
        if(!draggedToolbarTool.current||draggedToolbarTool.current===id)return
        e.preventDefault()
        const rect=e.currentTarget.getBoundingClientRect(),ratio=rect.width?(e.clientX-rect.left)/rect.width:0.5
        const after=id==='selection'||ratio>0.5
        const pageEdge=e.currentTarget.dataset.pagePrevious||e.currentTarget.dataset.pageNext
        const canMerge=!scope&&id!=='selection'&&!pageEdge&&ratio>=0.25&&ratio<=0.75
        setDropTarget({id,scope,after})
        if(canMerge){if(hoverId.current!==id){clearMerge();hoverId.current=id;mergeTimer.current=setTimeout(()=>{mergeTimer.current=null;setMergeReady(id);setDropTarget(null)},1000)}}
        else clearMerge()
      }}
      onDragLeave={e=>{if(e.relatedTarget instanceof Node&&e.currentTarget.contains(e.relatedTarget))return;clearMerge();setDropTarget(null)}}
      onDrop={e=>{e.preventDefault();const source=draggedToolbarTool.current,origin=dragOrigin.current;if(source&&source!==id){if(!scope&&mergeReady===id){const newId=`custom-${crypto.randomUUID()}` as CustomGroupId;setLayout(old=>mergeToolbarTools(old,source,id,newId,origin));setMenu(null)}else{const rect=e.currentTarget.getBoundingClientRect(),after=id==='selection'||(dropTarget?.id===id&&dropTarget.scope===scope?dropTarget.after:e.clientX>rect.left+rect.width/2);setLayout(old=>{const list=(scope?old.groups.find(g=>g.id===scope)?.items:old.tools)??[];const remaining=list.filter(t=>t!==source);return moveToolbarTool(old,source,scope,after?remaining[remaining.indexOf(id)+1]:id,origin)});if(origin&&!scope)setMenu(null)}}clearMerge();draggedToolbarTool.current=null;setDropTarget(null)}}
      onKeyDown={e=>{if(e.altKey&&['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();e.stopPropagation();if(!scope)setTools(old=>moveTool(old,id,e.key==='ArrowLeft'?-1:1));else setLayout(old=>({...old,groups:old.groups.map(g=>{if(g.id!==scope)return g;const items=[...g.items],i=items.indexOf(id),j=i+(e.key==='ArrowLeft'?-1:1);if(j>=0&&j<items.length)[items[i],items[j]]=[items[j],items[i]];return {...g,items}})}))}}}>
      <ToolbarToolGlyph id={members?.[0]??id}/><span>{name.replace(/選單$| menu$/,'')}</span>{members&&<span aria-hidden="true">⌄</span>}
    </button>
  }
  const favoriteButton=(id:FavoriteId):ReactNode=>{
    const custom=layout.groups.find(g=>g.id===id)
    if(custom){const name=customName(id);return <button key={id} title={name} aria-label={name} aria-haspopup="dialog" aria-expanded={menu===id} disabled={disabled} onClick={e=>{shapeTrigger.current=e.currentTarget;setMenu(menu===id?null:custom.id)}}><ToolbarToolGlyph id={custom.items[0]}/>{showLabels&&<span>{name}</span>}<span className="shape-chevron" aria-hidden="true">⌄</span></button>}
    const group=TOOL_GROUPS.find(g=>g.id===id)
    if(group){const name=en?group.en:group.label;return <button key={id} type="button" title={name} aria-label={name} aria-haspopup="dialog" aria-expanded={menu===id} disabled={disabled} onClick={e=>{shapeTrigger.current=e.currentTarget;setMenu(menu===group.id?null:group.id)}}><svg aria-hidden="true" viewBox="0 0 24 24"><path d={group.path}/></svg>{showLabels&&<span>{name.replace(/選單$| menu$/,'')}</span>}<span className="shape-chevron" aria-hidden="true">⌄</span></button>}

    const props={root,api,disabled,en,showLabels}
    const command=COMMANDS.find(c=>c.id===id)
    if(!command)return toolButton(id as ToolId)
    if(ARRANGE_ACTIONS.some(action=>action[1]===command.en))return <ArrangeTools key={id} {...props} only={command.en}/>
    if(id.startsWith('size-'))return <ImageBatchSize key={id} {...props} selectionOrder={imageSelectionOrder} only={id.slice(5)}/>
    if(id==='array')return <ArrayArrange key={id} {...props} selectionOrder={selectionOrder}/>
    if(id==='connect-h'||id==='connect-v')return <FlowConnect key={id} {...props} only={id==='connect-h'?'horizontal':'vertical'}/>
    if(id==='tool-lock')return <button key={id} title={label('連續使用工具（Q）','Keep tool active (Q)')} aria-label={label('連續使用工具（Q）','Keep tool active (Q)')} aria-pressed={state.locked} disabled={disabled} onClick={()=>click('[data-testid="toolbar-lock"]')}><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5ZM12 14v4"/></svg>{showLabels&&<span>{label('連續使用工具','Keep tool active')}</span>}</button>
    if(id==='table')return <TableTools key={id} {...props} insert/>
    const name=en?command.en:command.label
    const icon=id==='library'?'library':id==='zoom-in'?'plus':id==='zoom-out'?'minus':'fit'
    return <button key={id} title={name} aria-label={name} disabled={disabled} onClick={()=>{
      if(id==='fit')api.current?.scrollToContent(undefined,{fitToViewport:true})
      else if(id==='library')click('.library-button, input[aria-label="Library"], input[aria-label="資料庫"]')
      else click(`button[aria-label="${command.en}"],button[aria-label="${command.label}"]`)
    }}>{id==='zoom-reset'?<span className="zoom-value">{state.zoom}</span>:<ToolIcon name={icon}/>} {showLabels&&<span>{name}</span>}</button>
  }
  const historyControls=<HistoryControls root={root} api={api} en={en} disabled={disabled||editingToolbar} showLabels={!historySlot&&showLabels} run={back=>click(back?'button[aria-label="Undo"],button[aria-label="復原"]':'button[aria-label="Redo"],button[aria-label="重做"]')}/>
  return <>
    {historySlot && createPortal(historyControls,historySlot)}
    {historySlot && <div className="workspace-zoom">
      <button disabled={disabled} aria-label={label('縮小','Zoom out')} onClick={()=>click('button[aria-label="Zoom out"],button[aria-label="縮小"]')}><ToolIcon name="minus"/></button>
      <button disabled={disabled} aria-label={label('重設縮放','Reset zoom')} onClick={()=>click('button[aria-label="Reset zoom"],button[aria-label="重設縮放"]')}>{state.zoom}</button>
      <button disabled={disabled} aria-label={label('放大','Zoom in')} onClick={()=>click('button[aria-label="Zoom in"],button[aria-label="放大"]')}><ToolIcon name="plus"/></button>
      <button disabled={disabled} aria-label={label('適合視窗','Fit to viewport')} onClick={()=>api.current?.scrollToContent(undefined,{fitToViewport:true})}><ToolIcon name="fit"/></button>
    </div>}
    <ToolbarDock en={en} holdOpen={editingToolbar||!!menu||nativeInteraction||tableEditing}><div ref={holder} className={`unified-toolbar ribbon-toolbar${showLabels?' ribbon-labels':''}`} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();setMenu(null);setEditingToolbar(false);draggedToolbarTool.current=null;setDropTarget(null)}}}>
    <div className="ribbon-header"><div role="tablist" aria-label={label('功能分類','Tool categories')} className="ribbon-tabs">{([
      ['home',label('常用','Home')],['insert',label('插入','Insert')],['arrange',label('排列','Arrange')],['view',label('檢視','View')],
      ...((context||tableEditing)?[['context',label((context==='table'||tableEditing)?'表格屬性':context==='text'?'文字屬性':context==='image'?'圖片屬性':context==='tool'?'工具屬性':'物件屬性',(context==='table'||tableEditing)?'Table properties':context==='text'?'Text properties':context==='image'?'Image properties':context==='tool'?'Tool properties':'Object properties')]]:[]),
      ...((context==='table'||tableEditing)?[['tableEdit',label('表格編輯','Table editing')]]:[])
    ] as Array<[typeof tab,string]>).map(([id,name],index,items)=><button key={id} role="tab" aria-selected={tab===id} tabIndex={tab===id?0:-1} onClick={()=>activateTab(id)} onKeyDown={e=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return
      e.preventDefault();const next=e.key==='Home'?0:e.key==='End'?items.length-1:(index+(e.key==='ArrowRight'?1:-1)+items.length)%items.length
      if(activateTab(items[next][0]))(e.currentTarget.parentElement?.children[next] as HTMLElement)?.focus()
    }}>{name}</button>)}</div>{(tab==='context'&&context!=='table')&&!tableEditing&&<TableTools root={root} api={api} disabled={disabled} en={en} showLabels={showLabels} insert={false}/>}<button title={label('自訂工具列','Customize toolbar')} aria-label={label('自訂工具列','Customize toolbar')} aria-expanded={menu==='settings'} onClick={()=>setMenu(menu==='settings'?null:'settings')}><ToolIcon name="settings"/></button></div>
    {editingToolbar&&<div className="toolbar-edit-status" role="status"><strong>{label('編輯常用','Editing Home')}</strong><span>{mergeReady?label('放開以建立或加入群組','Release to create or join group'):label('拖到間隙排序，停在工具上 1 秒可合併','Drag between tools to sort. Hold on a tool for 1s to group.')}</span><button onClick={()=>{setEditingToolbar(false);setMenu(null);clearMerge();draggedToolbarTool.current=null;setDropTarget(null)}}>{label('完成排列','Done arranging')}</button></div>}
    <div hidden={tab==='context'||tab==='tableEdit'}><ToolbarPages arrange={tab==='arrange'} en={en} key={tab} dragPaging={editingToolbar&&tab==='home'}>
      {tab==='arrange'&&<ArrangeTools root={root} api={api} disabled={disabled} en={en} showLabels={showLabels}/>}
      {tab==='arrange'&&<><span className="tool-separator"/><div className="arrange-group" role="group" aria-label={label('圖片尺寸','Image size')}><ImageBatchSize root={root} api={api} selectionOrder={imageSelectionOrder} disabled={disabled} en={en} showLabels={showLabels}/></div><span className="tool-separator"/><div className="arrange-group" role="group" aria-label={label('陣列','Grid')}><ArrayArrange root={root} api={api} selectionOrder={selectionOrder} disabled={disabled} en={en} showLabels={showLabels}/></div><span className="tool-separator"/><div className="arrange-group" role="group" aria-label={label('串接','Connections')}><FlowConnect root={root} api={api} disabled={disabled} en={en} showLabels={showLabels}/></div></>}
      {tab==='insert'&&<TableTools root={root} api={api} disabled={disabled} en={en} showLabels={showLabels} insert={tab==='insert'}/>}
      <div className="favorite-tools"
        onPointerDownCapture={e=>{
          cancelPress();suppressPressClick.current=false
          const button=(e.target as Element).closest('button')
          if(editingToolbar||tab!=='home'||!button||button.disabled||e.button!==0)return
          pressPoint.current={x:e.clientX,y:e.clientY}
          pressTimer.current=setTimeout(()=>{pressTimer.current=null;suppressPressClick.current=true;setMenu(null);setEditingToolbar(true)},1000)
        }}
        onPointerMoveCapture={e=>{const point=pressPoint.current;if(point&&Math.hypot(e.clientX-point.x,e.clientY-point.y)>8)cancelPress()}}
        onPointerUpCapture={cancelPress} onPointerCancelCapture={cancelPress} onPointerLeave={cancelPress}
        onClickCapture={e=>{if(suppressPressClick.current){e.preventDefault();e.stopPropagation();suppressPressClick.current=false}}}
        onContextMenu={e=>{if(pressTimer.current!==null||suppressPressClick.current)e.preventDefault()}}
      >{(tab==='home'?tools:tab==='insert'?(['image','embeddable','mermaid'] as ToolId[]):([] as ToolId[])).map(id=>editingToolbar&&tab==='home'?editToolButton(id):id==='shapes'?<button key="shapes" type="button" title={label('圖形','Shapes')} aria-label={label('圖形','Shapes')} aria-haspopup="dialog" aria-expanded={menu==='shapes'} aria-pressed={drawing||DRAWING_TOOLS.includes(state.active as ToolId)} disabled={disabled} onClick={e=>{shapeTrigger.current=e.currentTarget;setMenu(menu==='shapes'?null:'shapes')}}><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 3h9v9H3ZM16 3l5 9H11Z"/><circle cx="16" cy="17" r="4"/></svg>{showLabels&&<span>{label('圖形','Shapes')}</span>}<span className="shape-chevron" aria-hidden="true">⌄</span></button>:favoriteButton(id))}</div>
      {(tab==='home'||tab==='insert')&&<span className="tool-separator"/>}
      {tab==='insert'&&<button title={label('資料庫','Library')} aria-label={label('資料庫','Library')} disabled={disabled} onClick={()=>click('.library-button, input[aria-label="Library"], input[aria-label="資料庫"]')}><ToolIcon name="library"/>{showLabels&&<span>{label('資料庫','Library')}</span>}</button>}
      {tab==='home'&&!historySlot&&historyControls}
      {tab==='home'&&onOpenPanel&&!editingToolbar&&<>
        <button title={label('開啟來源','Open sources')} aria-label={label('開啟來源','Open sources')} onClick={()=>onOpenPanel('files')}><Glyph name="files"/>{showLabels&&<span>{label('來源','Sources')}</span>}</button>
        <button title={label('開啟重點','Open notes')} aria-label={label('開啟重點','Open notes')} onClick={()=>onOpenPanel('notes')}><Glyph name="plus"/>{showLabels&&<span>{label('重點','Notes')}</span>}</button>
      </>}

      {tab==='view'&&<><button title={label('適合視窗','Fit to viewport')} aria-label={label('適合視窗','Fit to viewport')} disabled={disabled} onClick={()=>{if(!disabled)api.current?.scrollToContent(undefined,{fitToViewport:true})}}><ToolIcon name="fit"/>{showLabels&&<span>{label('適合視窗','Fit to viewport')}</span>}</button><button title={label('縮小','Zoom out')} aria-label={label('縮小','Zoom out')} onClick={()=>click('button[aria-label="Zoom out"],button[aria-label="縮小"]')}><ToolIcon name="minus"/>{showLabels&&<span>{label('縮小','Zoom out')}</span>}</button>
      <button className="toolbar-zoom" title={label('重設縮放','Reset zoom')} aria-label={label('重設縮放','Reset zoom')} onClick={()=>click('button[aria-label="Reset zoom"],button[aria-label="重設縮放"]')}><span className="zoom-value">{state.zoom}</span>{showLabels&&<span>{label('重設縮放','Reset zoom')}</span>}</button>
      <button title={label('放大','Zoom in')} aria-label={label('放大','Zoom in')} onClick={()=>click('button[aria-label="Zoom in"],button[aria-label="放大"]')}><ToolIcon name="plus"/>{showLabels&&<span>{label('放大','Zoom in')}</span>}</button></>}

    </ToolbarPages></div>
    {tab==='context'&&context&&<div ref={contextSlot} className="ribbon-context-slot" role="region" aria-label={label('物件屬性控制','Object property controls')}><EditorLayout leadingControls={context==='table'?<TableAppearance root={root} editing={tableEditing} api={api} disabled={disabled} en={en} selection={cellSelection}/>:undefined} root={root} position={null} onPosition={()=>{}} embeddedSlot={contextSlot} showLabels={showLabels}/></div>}
    {(context==='table'||tableEditing)&&<div data-table-context-slot="true" hidden={tab!=='tableEdit'} role="region" aria-label={label('表格編輯控制','Table editing controls')}/> }
    {tab==='tableEdit'&&!tableEditing&&<div className="table-context-tools table-start-controls"><ToolbarPages en={en}><TableTools root={root} api={api} disabled={disabled} en={en} showLabels={showLabels} insert={false}/><span className="tool-separator"/>{[
      ['上方插入列','Insert rows above'],['下方插入列','Insert rows below'],['左側插入欄','Insert columns left'],['右側插入欄','Insert columns right'],['刪除所選列','Delete selected rows'],['刪除所選欄','Delete selected columns'],['清除內容','Clear contents'],['合併儲存格','Merge cells'],['取消合併儲存格','Unmerge cells'],['切割儲存格','Split cell']
    ].map(([zh,english])=><button key={english} disabled title={label(zh,english)} aria-label={label(zh,english)}><TableCommandIcon name={english}/><span>{label(zh,english)}</span></button>)}</ToolbarPages><span className="table-edit-help"><button type="button" aria-label={label('表格編輯提示','Table editing help')} aria-describedby="table-edit-hint">ⓘ</button><span id="table-edit-hint" role="tooltip">{label('先按「編輯表格」選取儲存格，再使用列欄與合併功能。','Choose Edit table and select cells to use row, column and merge commands.')}</span></span></div>}
    {menu==='settings'&&<ToolbarSettings tools={tools} setTools={setTools} en={en} showLabels={showLabels} setShowLabels={setShowLabels} customGroups={layout.groups} editing={editingToolbar} onEditingChange={value=>{setEditingToolbar(value);setMenu(null);if(value)setTab('home')}}/>}
    {menu&&menu!=='settings'&&<div ref={shapePicker} tabIndex={-1} style={shapePosition} className="toolbar-popover shape-picker" role="dialog" aria-label={menu==='shapes'?label('圖形','Shapes'):customName(menu)} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();setMenu(null);shapeTrigger.current?.focus();return}const delta:Record<string,number>={ArrowLeft:-1,ArrowRight:1,ArrowUp:-4,ArrowDown:4};if(e.key in delta){e.preventDefault();const buttons=Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));const index=buttons.indexOf(document.activeElement as HTMLButtonElement);buttons[Math.max(0,Math.min(buttons.length-1,index+delta[e.key]))]?.focus()}}}>{menu==='shapes'?DRAWING_TOOLS.map(id=>toolButton(id as ToolId)):(groupItems(layout,menu)??[]).map(id=>editingToolbar&&menu.startsWith('custom-')?editToolButton(id,menu as CustomGroupId):favoriteButton(id))}</div>}
    {drawing&&!disabled&&<TriangleDrawing root={root} api={api} onDone={()=>setDrawing(false)}/>}
    {editingToolbar&&<div className="toolbar-extract-zone" onDragOver={e=>{if(draggedToolbarTool.current){e.preventDefault();clearMerge()}}} onDrop={e=>{e.preventDefault();const source=draggedToolbarTool.current,origin=dragOrigin.current;if(source)setLayout(old=>moveToolbarTool(old,source,null,undefined,origin));clearMerge();draggedToolbarTool.current=null;setMenu(null)}}>{label('拖到這裡移回常用末端','Drop here to move to the end of Home')}</div>}
    {error&&<span role="status">{error}</span>}
  </div></ToolbarDock></>
}
