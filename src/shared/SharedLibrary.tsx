import {useUiLanguage} from '../i18n/language'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { SharedGenerationRepository, sharedRequest, type SharedBoardInfo } from './sharedClient'
import { installSharedPreferences, captureBrowserPreferences } from './preferenceStorage'
import { captureLegacy, legacySources } from './legacyImport'
import { packArgs } from './sharedProtocol'
import { PersonalProfileWriter, type PersonalProfile } from './personalProfile'
import { ProfileSettings } from './ProfileSettings'
import { SharedBoardNameContext, SharedFileMenuContext } from './SharedFileMenu'
import './sharedLibrary.css'
import {sortBoards,type LibrarySortKey,type LibraryDirection} from './libraryOrder'

type DeletePreview = { token: string; boards: SharedBoardInfo[] }
export function SharedLibrary({ children }: { children: (repository: SharedGenerationRepository, id: string) => ReactNode }) {
  const {language,setLanguage,t}=useUiLanguage()
  const [boards, setBoards] = useState<SharedBoardInfo[]>([])
  const [library,setLibrary]=useState<{sortKey:LibrarySortKey;direction:LibraryDirection;revision:number}>({sortKey:'savedAt',direction:'desc',revision:1})
  const [drafts, setDrafts] = useState<SharedBoardInfo[]>([])
  const [trash, setTrash] = useState<SharedBoardInfo[]>([])
  const [sources, setSources] = useState<string[]>([])
  const [repository, setRepository] = useState<SharedGenerationRepository | null>(null)
  const [recovery, setRecovery] = useState<SharedBoardInfo | null>(null)
  const [status, setStatus] = useState('正在連接本機白板…')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState(() => t('我的白板'))
  const [profileStatus, setProfileStatus] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [saveAsOpen, setSaveAsOpen] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [deleteStep, setDeleteStep] = useState<0 | 1 | 2>(0)
  const [deletePreview, setDeletePreview] = useState<DeletePreview | null>(null)
  const [confirmCount, setConfirmCount] = useState('')
  const profileWriter = useRef<PersonalProfileWriter | null>(null)
  const uninstall = useRef<(() => void) | undefined>(undefined)
  const live = useRef(true)
  const allowNavigation = useRef(false)
  const mount = async (info: SharedBoardInfo) => {
    const loaded = await sharedRequest(`/${info.id}/settings/open`, {}) as { profile: PersonalProfile }
    if (!live.current) return
    const client = new SharedGenerationRepository(info, message => { if (live.current) setStatus(message) })
    const writer = new PersonalProfileWriter(loaded.profile, message => { if (live.current) setProfileStatus(message) })
    profileWriter.current = writer
    uninstall.current?.()
    uninstall.current = installSharedPreferences(loaded.profile.preferences, values => { client.preferences = values; void writer.save(values) })
    client.preferences = { ...loaded.profile.preferences }
    setRepository(client); setRecovery(null); setStatus(info.saved === false ? '新白板尚未儲存' : '已開啟白板')
  }
  const refreshList = async () => {
    const list = await sharedRequest('')
    if (!live.current) return
    setBoards(list.boards); setDrafts(list.drafts ?? []); setTrash(list.trash ?? []); setSelected([])
    if(list.library)setLibrary(list.library)
  }
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!allowNavigation.current && (busy || repository?.hasUnsavedChanges() || /正在儲存|尚未儲存|無法確認/.test(status + profileStatus))) { event.preventDefault(); event.returnValue = '' }
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy, status, profileStatus, repository])
  useEffect(() => {
    live.current = true
    void (async () => {
      await refreshList()
      const legacy = await legacySources().catch(() => [])
      if (!live.current) return
      setSources(legacy); setStatus('')
      const id = new URL(location.href).searchParams.get('board')
      if (!id) return
      const info = await sharedRequest(`/${id}`) as SharedBoardInfo
      if (!live.current) return
      if (info.dirty && info.saved) setRecovery(info)
      else await mount(info)
    })().catch(cause => { if (live.current) setError(`無法開啟白板：${cause instanceof Error ? cause.message : '請確認本機服務並重新整理。'}`) })
    return () => { live.current = false; uninstall.current?.() }
  }, [])
  const open = (id?: string) => { allowNavigation.current = true; const url = new URL(location.href); if (id) url.searchParams.set('board', id); else url.searchParams.delete('board'); location.assign(url.href) }
  const run = async (work: () => Promise<void>) => { if (busy) return; setBusy(true); setError(''); try { await work() } catch (cause) { setError(`未完成，請保留此頁後重試。${cause instanceof Error ? cause.message : ''}`) } finally { setBusy(false) } }
  const create = (prefix: string | null) => run(async () => {
    const input = await captureLegacy(prefix), id = crypto.randomUUID()
    await sharedRequest('', { id, name: name.trim() || t('我的白板'), input: await packArgs('initializeFromLegacy', [input]), preferences: captureBrowserPreferences(), draft: prefix === null })
    open(id)
  })
  const save = () => run(async () => { if (!repository) return; await profileWriter.current?.flush(); await repository.saveBoard(); if (leaving) open() })
  const saveAs = () => run(async () => { if (!repository || !name.trim()) return; await profileWriter.current?.flush(); const result = await repository.saveBoardAs(name.trim(), true); open(leaving ? undefined : result.id) })
  const discard = () => run(async () => { if (!repository) return; await profileWriter.current?.flush(); await repository.discardBoard(); open() })
  const askLeave = () => { setError(''); setLeaving(true); setSaveAsOpen(false) }
  const cancelDelete = () => { setDeleteStep(0); setDeletePreview(null); setConfirmCount('') }
  const changeSort=(sortKey:LibrarySortKey,direction:LibraryDirection)=>run(async()=>{
    try { setLibrary(await sharedRequest('/library',{sortKey,direction,expectedRevision:library.revision})) }
    catch(cause){await refreshList();throw cause}
  })
  const modal = (title: string, body: ReactNode) => <div className="shared-modal-backdrop"><section role="dialog" aria-modal="true" aria-label={title} className="shared-modal"><h2>{title}</h2>{body}{error && <p role="alert">{t(error)}</p>}</section></div>
  const settings = settingsOpen && <ProfileSettings boardId={repository?.info.id} onClose={() => setSettingsOpen(false)} onApplied={() => { allowNavigation.current = true; location.reload() }} />
  const fileMenu = repository && <div className="shared-file-menu"><strong>{repository.info.name}</strong><span role="status">{t(status)}</span>
      <button disabled={busy || repository.hasPendingFileOperation()} onClick={askLeave}>{t("離開白板")}</button>
      <button disabled={busy} onClick={() => void save()}>{t("儲存")}</button>
      <button disabled={busy} onClick={() => { setName(repository.info.name + (language==='en'?' (copy)':'（副本）')); setSaveAsOpen(true) }}>{t("另存新檔")}</button>
      <button disabled={busy || repository.hasPendingFileOperation()} onClick={() => void run(async () => { await repository.flushDraft(); await profileWriter.current?.flush(); setSettingsOpen(true) })}>{t("設定檔")}</button>
      {status.includes('無法') && <button disabled={busy} onClick={() => void run(() => repository.retry())}>{t("重試草稿儲存")}</button>}
      {profileStatus && <span role="status">{t(profileStatus)}</span>}
      {profileStatus.includes('尚未儲存') && <button onClick={() => void profileWriter.current?.retry()}>{t("重試設定儲存")}</button>}
      {error && !leaving && !saveAsOpen && <span role="alert">{t(error)}</span>}
    </div>
  if (repository) return <SharedBoardNameContext.Provider value={repository.info.name}><SharedFileMenuContext.Provider value={fileMenu}>
    {repository.hasPendingFileOperation() && <p className="shared-pending-notice" role="status">{t("尚未確認存檔結果，已暫停編輯。請重試剛才的存檔操作。")}{!leaving && !saveAsOpen && <button disabled={busy} onClick={() => void save()}>{t("重試儲存")}</button>}</p>}
    <div ref={node => { if (node) node.toggleAttribute('inert', busy || leaving || saveAsOpen || settingsOpen || repository.hasPendingFileOperation()) }}>{children(repository, repository.info.id)}</div>
    {leaving && !saveAsOpen && modal(t('離開前儲存白板'), <><p>{t("儲存會更新原白板；另存新檔才會新增一份。不儲存會放棄本次修改。")}</p><button disabled={busy} onClick={() => void save()}>{t("儲存")}</button><button disabled={busy} onClick={() => { setName(repository.info.name + (language==='en'?' (copy)':'（副本）')); setSaveAsOpen(true) }}>{t("另存新檔")}</button><button disabled={busy} onClick={() => void discard()}>{t("不儲存")}</button><button disabled={busy || repository.hasPendingFileOperation()} onClick={() => setLeaving(false)}>{t("取消")}</button></>)}
    {saveAsOpen && modal(t('另存新檔'), <><label>{t("新白板名稱")} <input value={name} maxLength={100} onChange={e => setName(e.target.value)} /></label><button disabled={busy || !name.trim()} onClick={() => void saveAs()}>{t("確認另存")}</button><button disabled={busy || repository.hasPendingFileOperation()} onClick={() => setSaveAsOpen(false)}>{t("取消另存")}</button></>)}
    {settings}
  </SharedFileMenuContext.Provider></SharedBoardNameContext.Provider>
  if (recovery) return modal(t('發現未儲存的復原草稿'), <><p>{t("「")}{recovery.name}{t("」有未儲存修改。恢復草稿可繼續編輯；使用正式版本會放棄這份草稿。")}</p><button disabled={busy} onClick={() => void run(() => mount(recovery))}>{t("恢復草稿")}</button><button disabled={busy} onClick={() => void run(async () => { const result = await sharedRequest(`/${recovery.id}/discard`, { expectedRevision: recovery.revision, operationId: crypto.randomUUID() }); await mount(result) })}>{t("使用上次儲存版本")}</button><button disabled={busy} onClick={() => open()}>{t("取消")}</button></>)
  return <main className="shared-library"><h1>{t("我的白板")}</h1><label>{t("畫布語言")} <select aria-label={t("切換語言")} value={language} onChange={e=>setLanguage(e.target.value==='en'?'en':'zh-TW')}><option value="zh-TW">繁體中文</option><option value="en">English</option></select></label><p>{t("白板與設定檔分開保存。背景草稿可供恢復，按「儲存」才更新正式白板。")}</p>
    <button disabled={busy} onClick={() => setSettingsOpen(true)}>{t("設定檔")}</button>
    {status && <p role="status">{t(status)}</p>}{busy && <p role="status">{t("正在處理，請保留此頁…")}</p>}{error && !deleteStep && <p role="alert">{t(error)}</p>}
    <h2>{t("正式白板")}</h2>
    <label><input type="checkbox" checked={boards.length > 0 && selected.length === boards.length} onChange={e => setSelected(e.target.checked ? boards.map(b => b.id) : [])} disabled={busy} />{t("全選")}</label>
    <button disabled={busy || !selected.length} onClick={() => { setError(''); setDeleteStep(1) }}>{t("刪除選取的白板（")}{selected.length}{t("）")}</button>
    <div className="library-sort"><label>{t("排序")} <select aria-label={t("排序欄位")} value={library.sortKey} disabled={busy} onChange={e=>void changeSort(e.target.value as LibrarySortKey,library.direction)}><option value="name">{t("標題")}</option><option value="createdAt">{t("建立日期")}</option><option value="savedAt">{t("最後儲存日期")}</option></select></label><label>{t("順序")} <select aria-label={t("排序順序")} value={library.direction} disabled={busy} onChange={e=>void changeSort(library.sortKey,e.target.value as LibraryDirection)}><option value="desc">{t("降冪（新到舊／Z–A）")}</option><option value="asc">{t("升冪（舊到新／A–Z）")}</option></select></label><small>{t("釘選固定置頂")}</small></div>
    <ul className="board-library-list">{sortBoards(boards,library.sortKey,library.direction).map(board => <li key={board.id}>
      <input type="checkbox" aria-label={`${t("選取")} ${board.name}`} checked={selected.includes(board.id)} onChange={e => setSelected(old => e.target.checked ? [...old, board.id] : old.filter(id => id !== board.id))} disabled={busy} />
      <button className="board-pin" aria-label={`${board.pinned?t('取消釘選'):t('釘選')} ${board.name}`} aria-pressed={!!board.pinned} title={board.pinned?t('取消釘選'):t('釘選')} disabled={busy} onClick={()=>void run(async()=>{try {await sharedRequest(`/${board.id}/pin`,{pinned:!board.pinned,expectedRevision:board.pinRevision??0})}finally{await refreshList()}})}>{board.pinned?'★':'☆'}</button>
      <div className="board-list-details"><button disabled={busy} onClick={() => open(board.id)}>{board.name}</button><div className="board-list-dates"><small>{t("建立：")}{new Date(board.createdAt).toLocaleString(language)}</small><small>{t("最後儲存：")}{board.savedAt?new Date(board.savedAt).toLocaleString(language):t('尚無紀錄')}</small>{board.dirty&&<small>{t("有復原草稿")}</small>}</div></div>
    </li>)}</ul>
    <label>{t("白板名稱")} <input value={name} maxLength={100} onChange={event => setName(event.target.value)} /></label>
    <button disabled={busy || !!error} onClick={() => void create(null)}>{t("新增白板")}</button>
    {drafts.length > 0 && <details><summary>{t("未儲存的復原草稿（")}{drafts.length}{t("）")}</summary><ul>{drafts.map(board => <li key={board.id}><button disabled={busy} onClick={() => open(board.id)}>{board.name}</button><small>{t("尚未建立正式檔案")}</small></li>)}</ul></details>}
    {trash.length > 0 && <details><summary>{t("垃圾桶（")}{trash.length}{t("）")}</summary><ul>{trash.map(board => <li key={board.id}>{board.name}<button disabled={busy} onClick={() => void run(async () => { await sharedRequest(`/${board.id}/restore`, { expectedRevision: board.revision, operationId: crypto.randomUUID() }); await refreshList() })}>{t("還原")} {board.name}</button></li>)}</ul></details>}
    {sources.length > 0 && <details><summary>{t("保留此瀏覽器的舊白板")}</summary><p>{t("加入副本時保留原資料，不覆蓋現有白板。")}</p>{sources.map(prefix => <button key={prefix} disabled={busy} onClick={() => void create(prefix)}>{t("加入保留副本：")}{prefix || t('原正式白板')}</button>)}</details>}
    {settings}
    {deleteStep === 1 && modal(t('第一次確認：刪除白板'), <><p>{t("以下")} {selected.length}{t("張白板將移入垃圾桶，可還原。設定檔不會被刪除。")}</p><ul>{boards.filter(b => selected.includes(b.id)).map(b => <li key={b.id}>{b.name}</li>)}</ul><button disabled={busy} onClick={() => void run(async () => { const result = await sharedRequest('/trash/prepare', { boards: boards.filter(b => selected.includes(b.id)).map(({ id, revision }) => ({ id, revision })) }); setDeletePreview(result); setConfirmCount(''); setDeleteStep(2) })}>{t("核對完成，下一步")}</button><button disabled={busy} onClick={cancelDelete}>{t("取消刪除")}</button></>)}
    {deleteStep === 2 && deletePreview && modal(t('第二次確認：移入垃圾桶'), <><p>{t("再次核對以下白板；請輸入數量")} {deletePreview.boards.length}{t("才能執行。")}</p><ul>{deletePreview.boards.map(b => <li key={b.id}>{b.name}</li>)}</ul><label>{t("確認刪除數量")} <input inputMode="numeric" value={confirmCount} onChange={e => setConfirmCount(e.target.value)} /></label><button disabled={busy || confirmCount !== String(deletePreview.boards.length)} onClick={() => void run(async () => { await sharedRequest('/trash/confirm', { token: deletePreview.token, confirmationCount: Number(confirmCount) }); cancelDelete(); await refreshList() })}>{t("確認移入垃圾桶")}</button><button disabled={busy} onClick={cancelDelete}>{t("取消刪除")}</button></>)}
  </main>
}
