import { useEffect, useState, type RefObject } from 'react'
import { canvasPoint, objectSections, type ObjectRow } from './workspaceItems'
import { CaptureUpdateAction, getCommonBounds } from '@excalidraw/excalidraw'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { BoardState, KeyPointKind } from './board/boardStore'
import { useUiLanguage } from './i18n/language'

const paths = {
  menu: 'M3 6h18M3 12h18M3 18h18',
  boardLink: 'M10 7l2-2a5 5 0 0 1 7 7l-2 2M14 17l-2 2a5 5 0 0 1-7-7l2-2M9 15l6-6',
  edit: 'M4 16L16 4l4 4L8 20H4zM13 7l4 4',
  objects: 'M2 7l10-5 10 5-10 5z M2 12l10 5 10-5M2 17l10 5 10-5',
  files: 'M5 2h9l5 5v15H5zM14 2v6h5M9 12h6m-6 4h5',
  notes: 'M3 3h18v18H3zM7 8h10M7 12h10M7 16h6',
  history: 'M3 4v6h6M3 10a9 9 0 1 1 1 7M12 7v6l4 2',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM15 15l6 6',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3M12 14v3',
  close: 'M6 6l12 12M18 6L6 18',
  panel: 'M3 4h18v16H3zM15 4v16',
  decision: 'M21 11a9 9 0 1 1-5-7M8 11l4 4 9-10',
  question: 'M3 12a9 9 0 1 1 18 0 9 9 0 1 1-18 0M9 9a3 3 0 1 1 4 3l-1 1v1m0 3v.2',
  todo: 'M3 3h18v18H3zM7 12l4 4 6-8',
  proposal: 'M12 2l3 7 7 3-7 3-3 7-3-7-7-3 7-3z',
  plus: 'M4 12h16M12 4v16',
  arrow: 'M9 6l6 6-6 6',
}
export function Glyph({name}: {name: keyof typeof paths}) {
  return <svg width="20" height="20" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round"><path d={paths[name]}/></svg>
}

export const rail = { objects: '物件', files: '來源', notes: '重點', history: '歷史' } as const
export type Dock = keyof typeof rail | 'ai'

const kinds = { decision: '暫定結論', question: '待確認問題', todo: '下一步', proposal: '新方案' }
const actions = { decision: '新增暫定結論', question: '新增待確認問題', todo: '新增下一步', proposal: '新增方案' }

type SceneProps = {
  root: RefObject<HTMLElement | null>
  api: RefObject<ExcalidrawImperativeAPI | null>
  onLocate: () => void
  disabled: boolean
}

function locate({api, onLocate, disabled}: SceneProps, ids: string[]) {
  const editor = api.current
  if (!editor || disabled) return false
  const wanted = new Set(ids)
  const targets = editor.getSceneElements().filter(el => wanted.has(el.id) && !el.isDeleted)
  if (!targets.length) return false
  const selectedElementIds = Object.fromEntries(targets.map(item=>[item.id,true as const]))
  editor.updateScene({appState:{selectedElementIds},captureUpdate:CaptureUpdateAction.NEVER})
  editor.scrollToContent(targets.length === 1 ? targets[0] : targets)
  onLocate()
  return true
}

type Point = {id:string, kind:KeyPointKind, text:string, sourceIds:string[], canvas?:boolean}
export function KeyPoints({cards, add, update, visiblePanel, ...scene}: SceneProps & {
  visiblePanel: boolean
  update: (id:string, text:string) => Promise<boolean>
  cards: BoardState['elements']
  add: (kind: KeyPointKind, text: string) => void
}) {
  const {t} = useUiLanguage()
  const [filter, setFilter] = useState('all')
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const {disabled, api, root} = scene
  const [missing,setMissing] = useState<string | null>(null)
  const [points,setPoints] = useState<Point[]>([])
  const [edit,setEdit] = useState<{id:string, text:string} | null>(null)
  const [saving,setSaving] = useState(false)
  useEffect(() => {
    if (!visiblePanel) return
    const node = root.current
    const refresh = () => {
      const found: Point[] = []
      for (const item of api.current?.getSceneElements?.() ?? []) {
        if (item.type !== 'text' || item.isDeleted) continue
        const point = canvasPoint(item.originalText || item.text)
        if (point) found.push({...point, id:item.id, canvas:true, sourceIds:[item.id]})
      }
      setPoints(old => old.length === found.length && old.every((p,i) =>
        p.id === found[i].id && p.text === found[i].text && p.kind === found[i].kind) ? old : found)
    }
    refresh()
    node?.addEventListener('whiteboard-objects-changed', refresh)
    return () => node?.removeEventListener('whiteboard-objects-changed', refresh)
  }, [api,root,visiblePanel])
  const all: Point[] = [...cards,...points]
  const visible = all.filter(card => filter === 'all' || card.kind === filter)
  return <>
    <div className="point-filters" role="group" aria-label={t('篩選重點')}>
      {Object.entries({all: '全部', question: '待確認', todo: '下一步'}).map(([id, label]) =>
        <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{t(label)}</button>)}
    </div>
    <div className="point-list">
      {!visible.length && <div className="point-empty"><Glyph name="notes"/>
        <p>{t(all.length ? '此分類尚無重點卡' : '尚未有重點卡。先在畫布整理素材，再把討論結論回寫到這裡。')}</p></div>}
      {(Object.keys(kinds) as KeyPointKind[]).map(kind => {
        const group = visible.filter(card => card.kind === kind)
        return group.length > 0 && <section key={kind}>
          <h3 data-kind={kind}><Glyph name={kind}/>{t(kinds[kind])}<span>{group.length}</span></h3>
          {group.map(card => <article key={(card.canvas ? 'scene-' : 'card-') + card.id}>
            {!card.canvas && edit?.id === card.id ? <>
              <textarea autoFocus aria-label={t('編輯重點')} value={edit.text} disabled={saving || disabled}
                onChange={e => setEdit({...edit,text:e.target.value})}/>
              <button disabled={saving || disabled || !edit.text.trim()} onClick={async () => {
                setSaving(true)
                try { if (await update(card.id,edit.text.trim())) setEdit(null) }
                finally { setSaving(false) }
              }}>{t('儲存')}</button>
              <button disabled={saving} onClick={()=>setEdit(null)}>{t('取消')}</button>
            </> : <>
              <p>{card.text}</p>
              <div className="point-links">
                {card.canvas ? <button disabled={disabled} onClick={()=>locate(scene,[card.id])}>
                  <Glyph name="boardLink"/>{t('定位畫布原文')}</button>
                  : <>{card.sourceIds.length ? <button disabled={disabled} onClick={()=>{
                      setMissing(locate(scene,card.sourceIds) ? null : card.id)
                    }}><Glyph name="boardLink"/>{t('定位來源')} · {card.sourceIds.length}</button>
                    : <small>{t('來源：未連結')}</small>}
                    <button title={t('編輯重點')} aria-label={t('編輯重點')} disabled={disabled || !!edit}
                      onClick={()=>setEdit({id:card.id,text:card.text})}><Glyph name="edit"/></button></>}
              </div>
            </>}
            {missing === card.id && <small role="status">{t('原物件已不在畫布上')}</small>}
          </article>)}
        </section>
      })}
    </div>
    <footer className="point-compose">
      {editing && <>
        <small>{t('畫布文字以【暫定結論】、【待確認】、【下一步】或【新方案】開頭時，會自動列在這裡。')}</small>
        <textarea autoFocus rows={2} value={text} disabled={disabled} aria-label={t('重點內容')} placeholder={t('重點內容')} onChange={e => setText(e.target.value)}/>
        <div>{(Object.keys(actions) as KeyPointKind[]).map(kind =>
          <button key={kind} disabled={disabled} onClick={() => {
            add(kind, text)
            setText('')
            setEditing(false)
            setFilter('all')
          }}>{t(actions[kind])}</button>)}</div>
      </>}
      <button aria-expanded={editing} disabled={disabled} onClick={() => setEditing(!editing)}>
        <Glyph name={editing ? 'close' : 'plus'}/>{t(editing ? '取消' : '新增重點卡')}
      </button>
    </footer>
  </>
}

const types: Record<string, string> = {
  rectangle:'矩形', diamond:'菱形', ellipse:'橢圓', arrow:'箭頭', line:'直線',
  freedraw:'手繪', image:'圖片', text:'文字', frame:'框架',
}
function Section({items, scene, expand}: {items:ObjectRow[],scene:SceneProps,expand:boolean}) {
  const {t} = useUiLanguage()
  const [limit,setLimit] = useState(40)
  const [open,setOpen] = useState(expand)
  return <details open={open} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>{items[0].label}<small>{items.length}</small></summary>
    {open && items.slice(0,limit).map(row => <button key={row.id} disabled={scene.disabled}
      title={row.name} onClick={() => locate(scene,[row.id])}><span>{row.name}</span></button>)}
    {open && limit < items.length && <button onClick={()=>setLimit(limit+40)}>{t('顯示更多')}</button>}
  </details>
}

export function Objects(scene: SceneProps) {
  const {root,api} = scene
  const {t,language} = useUiLanguage()
  const [query, setQuery] = useState('')
  const [viewport,setViewport] = useState(true)
  const [rows,setRows] = useState<ObjectRow[]>([])
  useEffect(() => {
    const node = root.current
    let frame = 0
    const refresh = () => {
      frame = 0
      const editor = api.current
      if (!editor) return
      const state = editor.getAppState()
      const left = -state.scrollX, top = -state.scrollY
      const right = left + state.width / state.zoom.value, bottom = top + state.height / state.zoom.value
      const elements = editor.getSceneElements()
      const frames = new Map(elements.filter(item=>item.type==='frame').map(item=>[item.id,item.name]))
      const numbers = new Map<string,number>()
      const next = elements.map((item,i) => {
        const group = item.groupIds?.at(-1)
        const section = item.frameId ? 'frame:'+item.frameId : group ? 'group:'+group : item.type
        if(!numbers.has(section)) numbers.set(section,numbers.size+1)
        const type = language==='en' ? item.type : types[item.type] ?? item.type
        const label = item.frameId ? frames.get(item.frameId) || t('框架')+' '+numbers.get(section)
          : group ? t('群組')+' '+numbers.get(section) : type
        const [x1,y1,x2,y2] = getCommonBounds([item])
        return {id:item.id,section,label,
          name: ('text' in item && item.text) || ('name' in item && item.name) || type+' '+(i+1),
          visible: x1<=right && x2>=left && y1<=bottom && y2>=top}
      })
      setRows(old => old.length===next.length && old.every((a,i)=>{
        const b=next[i]
        return a.id===b.id && a.name===b.name && a.label===b.label && a.section===b.section && a.visible===b.visible
      }) ? old : next)
    }
    const schedule = () => { if (!frame) frame=requestAnimationFrame(refresh) }
    refresh()
    node?.addEventListener('whiteboard-objects-changed', schedule)
    node?.addEventListener('whiteboard-view-settled', schedule)
    window.addEventListener('resize',schedule)
    return () => {
      cancelAnimationFrame(frame)
      node?.removeEventListener('whiteboard-objects-changed', schedule)
      node?.removeEventListener('whiteboard-view-settled', schedule)
      window.removeEventListener('resize',schedule)
    }
  }, [root,api,language])
  const matches = objectSections(rows,query,viewport)
  const searching = !!query.trim()
  return <div className="object-list">
    <input type="search" aria-label={t('搜尋物件')} placeholder={t('搜尋整張白板')} value={query} onChange={e => setQuery(e.target.value)}/>
    {searching ? <p>{t('搜尋整張白板')}</p> : <div className="point-filters">
      <button aria-pressed={viewport} onClick={()=>setViewport(true)}>{t('目前視野')}</button>
      <button aria-pressed={!viewport} onClick={()=>setViewport(false)}>{t('全部物件')}</button>
    </div>}
    {!matches.length && <p>{t(!rows.length ? '畫布上還沒有物件' : searching ? '找不到相符的物件' : '目前視野沒有物件')}</p>}
    {matches.map(([key,items])=><Section key={key+':'+searching} scene={scene} items={items}
      expand={searching || items.length<=8}/>)}
  </div>
}
