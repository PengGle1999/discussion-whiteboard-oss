import {useEffect,type RefObject} from 'react'
import {translateNativeUi} from './nativeUiTranslations'

const labels={
  'font-family-hand-drawn':['手寫字體','Hand-drawn'],
  'font-family-normal':['一般字體','Normal'],
  'font-family-code':['等寬字體','Code'],
  'font-family-show-fonts':['選擇更多字型','Show font picker'],
} as const

// The pinned vendor captures default font titles before locale loading. Keep
// this compatibility adapter restricted to font controls, outside scene state.
export function FontControlLabels({root,language}:{root:RefObject<HTMLElement|null>;language:'zh-TW'|'en'}){
  useEffect(()=>{
    const node=root.current;if(!node)return
    const update=()=>{
      for(const [id,text] of Object.entries(labels)){
        const label=text[language==='zh-TW'?0:1]
        node.querySelectorAll<HTMLElement>(`.excalidraw [data-testid="${id}"]`).forEach(button=>{
          if(button.title!==label)button.title=label
        })
      }
      node.querySelectorAll('.excalidraw .dropdown-menu, .excalidraw .HintViewer').forEach(ui=>translateNativeUi(ui,language))
      node.querySelectorAll<HTMLElement>('.excalidraw select[aria-label="字型大小 presets"], .excalidraw select[aria-label="常用字級"], .excalidraw select[aria-label="Font size presets"]').forEach(select=>{
        const label=language==='zh-TW'?'常用字級':'Font size presets'
        if(select.getAttribute('aria-label')!==label)select.setAttribute('aria-label',label)
      })
      const title=node.querySelector('[id$="-shapes-title"]')
      const help=title?document.getElementById(title.id.replace(/-shapes-title$/,'-dialog-title'))?.closest('.HelpDialog'):null
      if(help)translateNativeUi(help,language)
    }
    update()
    const observer=new MutationObserver(update)
    observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['title']})
    return()=>observer.disconnect()
  },[root,language])
  return null
}
