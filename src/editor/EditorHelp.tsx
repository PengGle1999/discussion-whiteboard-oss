import {translate} from '../i18n/language'
import { UpdateNotice } from '../updates/UpdateNotice'
import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { RibbonGuide,RibbonIntroduction } from './RibbonGuide'
import { ToolIcon } from './ToolIcon'
import { MouseGuide } from './MouseGuide'

export type CanvasLanguage = 'zh-TW' | 'en'
export const CANVAS_LANGUAGE_KEY = 'discussion-whiteboard.canvas-language.v1'
export function readCanvasLanguage(storage: Pick<Storage, 'getItem'>): CanvasLanguage {
  try { return storage.getItem(CANVAS_LANGUAGE_KEY) === 'en' ? 'en' : 'zh-TW' }
  catch { return 'zh-TW' }
}

export function EditorHelp({ language, onLanguage, root, onOpenHelp }: { onOpenHelp?: () => void; root?: RefObject<HTMLElement | null>; language: CanvasLanguage; onLanguage: (value: CanvasLanguage) => void }) {
  const t=(text:string)=>translate(text,language)
  const [open, setOpen] = useState(false)
  const [languageOpen, setLanguageOpen] = useState(false)
  const [nativeContent, setNativeContent] = useState<HTMLElement | null>(null)
  const [tab,setTab]=useState<'keyboard'|'mouse'|'ribbon'>('keyboard')
  const tabId=useId()
  const tabButtons=useRef<Array<HTMLButtonElement|null>>([])
  useEffect(() => {
    const node = root?.current
    if (!node) return
    const find = () => {
      const title = node.querySelector('[id$="-shapes-title"]')
      const dialogTitle = title?.id.replace(/-shapes-title$/, '-dialog-title')
      const dialog = dialogTitle ? document.getElementById(dialogTitle)?.closest('.HelpDialog') : null
      setNativeContent(dialog?.querySelector<HTMLElement>('.Dialog__content') ?? null)
    }
    find()
    const observer = new MutationObserver(find)
    observer.observe(document.body, {childList:true, subtree:true})
    return () => observer.disconnect()
  }, [root])
  useEffect(()=>{
    if(!nativeContent)return
    const keyboard=nativeContent.querySelector<HTMLElement>('.HelpDialog__islands-container')
    const heading=nativeContent.querySelector<HTMLElement>(':scope > h3')
    if(!keyboard)return
    const attributes=['id','role','aria-labelledby','hidden'] as const
    const previous=attributes.map(name=>[name,keyboard.getAttribute(name)] as const)
    const headingHidden=heading?.hidden
    nativeContent.classList.add('help-tabbed')
    keyboard.id=`${tabId}-keyboard-panel`
    keyboard.setAttribute('role','tabpanel')
    keyboard.setAttribute('aria-labelledby',`${tabId}-keyboard-tab`)
    keyboard.hidden=tab!=='keyboard'
    if(heading)heading.hidden=true
    return()=>{
      nativeContent.classList.remove('help-tabbed')
      for(const [name,value] of previous){if(value===null)keyboard.removeAttribute(name);else keyboard.setAttribute(name,value)}
      if(heading)heading.hidden=headingHidden??false
    }
  },[nativeContent,tab,tabId])
  const trigger = useRef<HTMLButtonElement>(null)
  const close = () => { setOpen(false); trigger.current?.focus() }
  const tabs=<div className="help-tab-switcher" role="tablist" aria-label={t("操作說明分類")}>{(['keyboard','mouse','ribbon'] as const).map((name,index)=><button key={name} ref={node=>{tabButtons.current[index]=node}} type="button" role="tab" id={`${tabId}-${name}-tab`} aria-controls={`${tabId}-${name}-panel`} aria-selected={tab===name} tabIndex={tab===name?0:-1} onClick={()=>setTab(name)} onKeyDown={e=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return
    e.preventDefault();e.stopPropagation()
    const next=e.key==='Home'?0:e.key==='End'?2:(index+(e.key==='ArrowRight'?1:-1)+3)%3
    setTab((['keyboard','mouse','ribbon'] as const)[next]);tabButtons.current[next]?.focus()
  }}>{name==='keyboard'?t('鍵盤操作'):name==='mouse'?t('滑鼠操作'):t('功能區')}</button>)}</div>
  const supplemental = <section className="supplemental-help" role="tabpanel" id={`${tabId}-mouse-panel`} aria-labelledby={`${tabId}-mouse-tab`} hidden={tab!=='mouse'}><MouseGuide en={language==='en'}/></section>
  const ribbon=<section role="tabpanel" id={`${tabId}-ribbon-panel`} aria-labelledby={`${tabId}-ribbon-tab`} hidden={tab!=='ribbon'}><RibbonGuide en={language==='en'}/></section>
  return <div className="editor-help"><UpdateNotice en={language==='en'}/><RibbonIntroduction en={language==='en'}/>
    <button type="button" className="language-trigger" aria-label={t("切換語言")} title={t("切換語言")} aria-expanded={languageOpen} onClick={() => setLanguageOpen(!languageOpen)}><ToolIcon name="language"/></button>
    {languageOpen && <label className="language-popover">{t("畫布語言")} <select value={language} onChange={e => onLanguage(e.target.value === 'en' ? 'en' : 'zh-TW')}><option value="zh-TW">繁體中文</option><option value="en">English</option></select></label>}
    <button ref={trigger} className="help-trigger" aria-label={t("操作說明")} title={t("操作說明")} type="button" aria-expanded={root ? !!nativeContent : open} onClick={() => { if (onOpenHelp) onOpenHelp(); else if (root) root.current?.querySelector<HTMLButtonElement>('.excalidraw .help-icon')?.click(); else setOpen(!open) }}><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><circle cx="12" cy="12" r="10"/><path d="M9 9a3 3 0 1 1 4 3l-1 1v1m0 3v.2"/></svg><span>{language==='en'?'Help':'說明'}</span></button>
    {nativeContent && createPortal(<>{tabs}{supplemental}{ribbon}</>, nativeContent)}
    {open && <section className="editor-help-content" aria-label={t("操作說明")} onKeyDown={e => {
      if (e.key === 'Escape') { e.stopPropagation(); close() }
    }}>
      <div className="editor-help-heading"><h2>{t("操作說明")}</h2><button type="button" onClick={close}>{t("關閉說明")}</button></div>
      {tabs}
      <section role="tabpanel" id={`${tabId}-keyboard-panel`} aria-labelledby={`${tabId}-keyboard-tab`} hidden={tab!=='keyboard'}><p>{t("V 選取、H 平移、R 方框、A 箭頭、L 線條、T 文字。Ctrl＋Z 撤銷、Ctrl＋Shift＋Z 重做；Esc 結束操作。")}</p></section>
      {supplemental}{ribbon}
    </section>}
  </div>
}
