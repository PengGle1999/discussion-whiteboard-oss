import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import {ToolIcon} from './ToolIcon'
import { clampPanel, type Position } from './layoutPreferences'

// Keep native controls mounted in their editor-owned DOM. Only add a handle and
// reposition the pinned vendor panel; scene/history never contain UI preferences.
export function EditorLayout({ root, position, onPosition, pinned = true, onPinned, embeddedSlot, showLabels = false, leadingControls }: { leadingControls?:ReactNode; root: RefObject<HTMLElement | null>; position: Position | null; onPosition: (p: Position | null) => void; pinned?: boolean; onPinned?: (pinned: boolean) => void; showLabels?: boolean; embeddedSlot?: RefObject<HTMLDivElement|null> }) {
  const dock = useRef<HTMLDivElement>(null)
  const emptyPanel = useRef<HTMLDivElement>(null)
  const [panel, setPanel] = useState<HTMLElement | null>(null)
  const [leadingHost,setLeadingHost]=useState<HTMLElement|null>(null)
  useEffect(()=>{
    const column=panel?.querySelector<HTMLElement>('.panelColumn')
    if(!column||!leadingControls)return
    const host=document.createElement('div');host.className='table-appearance-host';column.prepend(host);setLeadingHost(host)
    return()=>{host.remove();setLeadingHost(null)}
  },[panel,!!leadingControls])
  const [page, setPage] = useState(0)
  const [pages, setPages] = useState<number[]>([0])
  const [dragPosition, setDragPosition] = useState<Position | null>(null)
  const drag = useRef<{ x: number; y: number; start: Position } | null>(null)
  const current = dragPosition ?? position
  useEffect(() => {
    const node = root.current
    if (!node) return
    let scheduled = 0
    const find = () => {
      setPanel(node.querySelector<HTMLElement>('.excalidraw .App-menu__left, .excalidraw .App-mobile-menu'))
      cancelAnimationFrame(scheduled)
      scheduled = requestAnimationFrame(() => {
        // The native narrow layout mounts properties only after opening Edit.
        // Keep using that native control, then dock its panel in the same slot.
        const edit = node.querySelector<HTMLButtonElement>('.excalidraw--mobile .App-toolbar button[aria-label="編輯"], .excalidraw--mobile .App-toolbar button[aria-label="Edit"]')
        if (edit && !edit.classList.contains('ToolIcon--selected') && !node.querySelector('.App-mobile-menu') && !document.querySelector('.excalidraw [role="dialog"]')) edit.click()
      })
    }
    find()
    const observer = new MutationObserver(find)
    observer.observe(node, { childList: true, subtree: true })
    return () => { observer.disconnect(); cancelAnimationFrame(scheduled) }
  }, [root])
  useEffect(() => {
    const column = panel?.querySelector<HTMLElement>('.panelColumn')
    if (!column) { setPages(old => old.length === 1 && old[0] === 0 ? old : [0]); setPage(0); return }
    const measure = () => {
      const width = column.clientWidth
      if (!width) return
      const offsets = [0]
      let edge = width
      for (const child of Array.from(column.children)) {
        if (!(child instanceof HTMLElement)) continue
        const left = child.offsetLeft
        if (left > offsets[offsets.length - 1] && left + child.offsetWidth > edge + 1) {
          offsets.push(left); edge = left + width
        }
        // An expanded action group can exceed one page when labels are shown.
        // Break at button boundaries, never through a button or its caption.
        if (child.offsetWidth > width) {
          const groupRect = child.getBoundingClientRect()
          for (const button of child.querySelectorAll<HTMLElement>('button,select,input:not([type="color"]),label')) {
            const rect = button.getBoundingClientRect()
            const buttonLeft = left + rect.left - groupRect.left
            if (buttonLeft > offsets[offsets.length - 1] && buttonLeft + rect.width > edge + 1) {
              offsets.push(buttonLeft); edge = buttonLeft + width
            }
          }
        }
      }
      const activePage = Math.min(page, offsets.length - 1)
      for (const child of Array.from(column.children)) {
        if (!(child instanceof HTMLElement)) continue
        child.style.visibility = child.offsetLeft + child.offsetWidth > offsets[activePage] && child.offsetLeft < (offsets[activePage + 1] ?? Infinity) ? '' : 'hidden'
        for (const button of child.querySelectorAll<HTMLElement>('button,select,input:not([type="color"]),label')) {
          const left = child.offsetLeft + button.getBoundingClientRect().left - child.getBoundingClientRect().left
          button.style.visibility = child.style.visibility === 'hidden' || (child.offsetWidth > width && (left < offsets[activePage] || left >= (offsets[activePage + 1] ?? Infinity))) ? 'hidden' : ''
        }
      }
      setPages(old => old.length === offsets.length && old.every((n,i)=>n===offsets[i]) ? old : offsets)
      setPage(old => Math.min(old, offsets.length - 1))
    }
    const reveal = (event: FocusEvent) => {
      const child = Array.from(column.children).find(node => node.contains(event.target as Node)) as HTMLElement | undefined
      if (!child) return
      const control = (event.target as HTMLElement).closest<HTMLElement>('button,input,select')
      const left = child.offsetLeft + (control ? control.getBoundingClientRect().left - child.getBoundingClientRect().left : 0)
      setPage(Math.max(0, pages.reduce((found, offset, index) => offset <= left ? index : found, 0)))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(column)
    const mutations = new MutationObserver(measure)
    mutations.observe(column, {childList:true,subtree:true})
    column.addEventListener('focusin', reveal)
    return () => { observer.disconnect(); mutations.disconnect(); column.removeEventListener('focusin', reveal); for (const child of Array.from(column.children)) if (child instanceof HTMLElement) { child.style.removeProperty('visibility'); child.querySelectorAll<HTMLElement>('button,select,input:not([type="color"]),label').forEach(button=>button.style.removeProperty('visibility')) } }
  }, [panel, pages, page])
  useEffect(() => {
    const column = panel?.querySelector<HTMLElement>('.panelColumn')
    if (column) column.scrollLeft = pages[page] ?? 0
  }, [panel, page, pages])
  useEffect(() => {
    const target = panel ?? (pinned ? emptyPanel.current : null)
    if (!target) return
    target.classList.add('movable-properties')
    if(embeddedSlot)target.classList.add('ribbon-properties')
    target.classList.toggle('ribbon-labels', !!embeddedSlot && showLabels)
    const labelActions = () => target.querySelectorAll<HTMLElement>('button.zIndexButton, button.ToolIcon').forEach(button => {
      const label = button.getAttribute('aria-label') || button.title.split(' — ')[0]
      if(label && button.dataset.propertyLabel !== label) button.dataset.propertyLabel = label
    })
    labelActions()
    const labelsObserver = new MutationObserver(labelActions)
    labelsObserver.observe(target,{childList:true,subtree:true,attributes:true,attributeFilter:['title','aria-label']})
    target.classList.toggle('properties-pinned', pinned)
    const place = () => {
      const slot = (embeddedSlot?.current ?? dock.current)?.getBoundingClientRect()
      if (!slot) return
      const width = Math.max(0, (current ? Math.min(900, window.innerWidth - 16) : slot.width - (embeddedSlot?0:16)))
      target.style.setProperty('--properties-width', `${width}px`)
      const rect = target.getBoundingClientRect()
      const p = clampPanel(current ?? { x: slot.x + (embeddedSlot?0:8), y: slot.y + (embeddedSlot?0:8) }, { width: window.innerWidth, height: window.innerHeight }, rect)
      target.style.setProperty('--properties-x', `${p.x}px`)
      target.style.setProperty('--properties-y', `${p.y}px`)
    }
    place()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null
    observer?.observe(target)
    if (dock.current) observer?.observe(dock.current)
    if(embeddedSlot?.current)observer?.observe(embeddedSlot.current)
    const dockPanel=root.current?.querySelector('.toolbar-dock-panel')
    const movement=new MutationObserver(place)
    if(embeddedSlot&&dockPanel)movement.observe(dockPanel,{attributes:true,subtree:true,attributeFilter:['style','hidden','class']})
    // Toolbar wrapping/retraction moves the dock without resizing the dock itself.
    const toolbarSlot = root.current?.querySelector('.toolbar-dock-slot')
    if (toolbarSlot) observer?.observe(toolbarSlot)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => { observer?.disconnect(); labelsObserver.disconnect(); movement.disconnect(); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); target.classList.remove('movable-properties', 'properties-pinned', 'properties-expanded', 'ribbon-properties', 'ribbon-labels'); target.querySelectorAll<HTMLElement>('[data-property-label]').forEach(button=>delete button.dataset.propertyLabel) }
  }, [panel, current, pinned, embeddedSlot, showLabels])
  const handle = <div className="properties-handle-row">
      <button type="button" className="properties-drag-handle" aria-label="拖移編輯欄；方向鍵移動" onPointerDown={e => {
        if (e.button !== 0) return
        e.preventDefault(); e.stopPropagation()
        const rect = (panel ?? emptyPanel.current)?.getBoundingClientRect()
        if (!rect) return
        drag.current = { x: e.clientX, y: e.clientY, start: { x: rect.x, y: rect.y } }
        e.currentTarget.setPointerCapture(e.pointerId)
      }} onPointerMove={e => {
        if (!drag.current) return
        const target = panel ?? emptyPanel.current
        if (!target) return
        const p = clampPanel({ x: drag.current.start.x + e.clientX - drag.current.x, y: drag.current.start.y + e.clientY - drag.current.y }, { width: window.innerWidth, height: window.innerHeight }, target.getBoundingClientRect())
        setDragPosition(p)
      }} onPointerUp={e => {
        if (!drag.current) return
        drag.current = null
        if (dragPosition) onPosition(dragPosition)
        setDragPosition(null)
        e.currentTarget.releasePointerCapture(e.pointerId)
      }} onPointerCancel={() => { drag.current = null; setDragPosition(null) }} onKeyDown={e => {
        const delta: Record<string, Position> = { ArrowLeft: { x: -20, y: 0 }, ArrowRight: { x: 20, y: 0 }, ArrowUp: { x: 0, y: -20 }, ArrowDown: { x: 0, y: 20 } }
        const d = delta[e.key]
        if (!d) return
        e.preventDefault(); e.stopPropagation()
        const r = (panel ?? emptyPanel.current)?.getBoundingClientRect()
        if (!r) return
        onPosition(clampPanel({ x: r.x + d.x, y: r.y + d.y }, { width: window.innerWidth, height: window.innerHeight }, r))
      }} title="拖移編輯欄；方向鍵移動"><ToolIcon name="grip"/></button>
      <div className="properties-pages"><button type="button" aria-label="上一頁屬性" disabled={page === 0} onClick={() => setPage(page - 1)}>‹</button><span aria-live="polite">{page + 1}/{pages.length}</span><button type="button" aria-label="下一頁屬性" disabled={page >= pages.length - 1} onClick={() => setPage(page + 1)}>›</button></div>
      <button type="button" aria-label={pinned ? '取消固定編輯欄' : '固定顯示編輯欄'} aria-pressed={pinned} title={pinned ? '固定顯示；按一下改為自動隱藏' : '自動隱藏；按一下固定顯示'} onClick={() => onPinned?.(!pinned)}><ToolIcon name={pinned ? 'lock' : 'unlock'}/></button>
      {current && <button type="button" className="properties-return" aria-label="回到上方" title="回到上方" onClick={() => { setDragPosition(null); onPosition(null) }}><ToolIcon name="dock"/></button>}
    </div>
  if(embeddedSlot)return panel?<>{leadingControls&&leadingHost&&createPortal(leadingControls,leadingHost)}{createPortal(<div className="ribbon-property-pages"><button aria-label="上一頁屬性" disabled={page===0} onClick={()=>setPage(page-1)}>‹</button><span>{page+1}/{pages.length}</span><button aria-label="下一頁屬性" disabled={page>=pages.length-1} onClick={()=>setPage(page+1)}>›</button></div>,panel)}</>:<span>選取物件以編輯屬性</span>
  return <>
    <div ref={dock} className="properties-dock" style={{ height: current ? 0 : pinned || panel ? 72 : 0 }} />
    {(panel ? createPortal(handle, panel) : pinned && <div ref={emptyPanel} className="properties-empty movable-properties properties-pinned">{handle}<p>選取物件以編輯屬性</p></div>)}
  </>
}
