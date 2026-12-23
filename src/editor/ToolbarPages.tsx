import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react'

export function toolbarPageOffsets(items:{left:number;width:number}[],width:number){
  const pages=[0]
  if(width<=0)return pages
  for(const item of items)if(item.left>pages[pages.length-1]&&item.left+item.width>pages[pages.length-1]+width)pages.push(item.left)
  return pages
}

export function ToolbarPages({children,en=false,dragPaging=false,arrange=false}:{children:ReactNode;arrange?:boolean;en?:boolean;dragPaging?:boolean}){
  const pageHover=useRef<ReturnType<typeof setTimeout>|null>(null)
  const hoverDirection=useRef(0)
  const stopPageHover=()=>{hoverDirection.current=0;if(pageHover.current!==null)clearTimeout(pageHover.current);pageHover.current=null}
  useEffect(()=>stopPageHover,[])
  const hoverPage=(direction:number)=>{if(!dragPaging||hoverDirection.current===direction)return;stopPageHover();hoverDirection.current=direction;pageHover.current=setTimeout(()=>{pageHover.current=null;setPage(p=>Math.max(0,Math.min(offsets.length-1,p+direction)))},1000)}
  const row=useRef<HTMLDivElement>(null)
  const [page,setPage]=useState(0),[offsets,setOffsets]=useState([0])
  useEffect(()=>{stopPageHover()},[page,dragPaging])
  useLayoutEffect(()=>{
    const node=row.current;if(!node)return
    const measure=()=>{
      const buttons=Array.from(node.querySelectorAll<HTMLButtonElement>('button'))
      // Keep a named section on the same page, including its heading and divider.
      const units: HTMLElement[] = arrange ? Array.from(node.querySelectorAll<HTMLElement>('.arrange-group')) : buttons
      const next=toolbarPageOffsets(units.map(b=>({left:b.offsetLeft,width:b.offsetWidth})),node.clientWidth)
      const active=Math.min(page,next.length-1)
      units.forEach(b=>{b.style.visibility=b.offsetLeft>=next[active]&&b.offsetLeft<(next[active+1]??Infinity)?'':'hidden'})
      buttons.forEach(b=>{delete b.dataset.pagePrevious;delete b.dataset.pageNext})
      const editable=buttons.filter(b=>b.classList.contains('toolbar-edit-item')&&b.style.visibility!=='hidden')
      if(active>0&&editable.length)editable[0].dataset.pagePrevious='true'
      if(active<next.length-1&&editable.length)editable[editable.length-1].dataset.pageNext='true'
      node.scrollLeft=next[active]
      setOffsets(old=>old.length===next.length&&old.every((n,i)=>n===next[i])?old:next)
      if(active!==page)setPage(active)
    }
    measure()
    const observer=typeof ResizeObserver==='function'?new ResizeObserver(measure):null
    observer?.observe(node)
    return()=>observer?.disconnect()
  },[children,page,arrange])
  return <div className={arrange ? 'toolbar-paged arrange-pages' : 'toolbar-paged'}>
    <div ref={row} role="toolbar" aria-label={en?'Whiteboard toolbar':'白板工具列'} className="unified-toolbar-row"
      onDragOver={e=>{
        if(!dragPaging)return
        const button=(e.target as Element).closest<HTMLButtonElement>('button')
        const previous=button?.dataset.pagePrevious,next=button?.dataset.pageNext
        const direction=previous&&next?(e.clientX<button!.getBoundingClientRect().left+button!.getBoundingClientRect().width/2?-1:1):previous?-1:next?1:0
        if(direction){e.preventDefault();hoverPage(direction)}else stopPageHover()
      }} onDragLeave={e=>{if(!(e.relatedTarget instanceof Node)||!e.currentTarget.contains(e.relatedTarget))stopPageHover()}}
      onDrop={stopPageHover} onDragEnd={stopPageHover}>{children}</div>
    <div className="toolbar-page-controls">
      <button type="button" aria-label={en?'Previous tools':'上一頁工具'} disabled={page===0} onDragOver={e=>{if(dragPaging){e.preventDefault();hoverPage(-1)}}} onDragLeave={stopPageHover} onDrop={stopPageHover} onClick={()=>setPage(p=>p-1)}>‹</button>
      <span aria-live="polite">{page+1}/{offsets.length}</span>
      <button type="button" aria-label={en?'Next tools':'下一頁工具'} disabled={page>=offsets.length-1} onDragOver={e=>{if(dragPaging){e.preventDefault();hoverPage(1)}}} onDragLeave={stopPageHover} onDrop={stopPageHover} onClick={()=>setPage(p=>p+1)}>›</button>
    </div>
  </div>
}
