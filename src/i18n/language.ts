import {useSyncExternalStore} from 'react'
import {preferenceStorage} from '../shared/preferenceStorage'
import {english} from './en'
export type UiLanguage='zh-TW'|'en'
export const LANGUAGE_KEY='discussion-whiteboard.canvas-language.v1'
export const LANGUAGE_EVENT='discussion-whiteboard.language-changed'
const PROFILE_EVENT='discussion-whiteboard.preferences-changed'
let sessionLanguage:UiLanguage|null=null
const subscribe=(notify:()=>void)=>{
  const refresh=()=>{sessionLanguage=null;notify()}
  window.addEventListener(LANGUAGE_EVENT,notify);window.addEventListener(PROFILE_EVENT,refresh);window.addEventListener('storage',refresh)
  return()=>{window.removeEventListener(LANGUAGE_EVENT,notify);window.removeEventListener(PROFILE_EVENT,refresh);window.removeEventListener('storage',refresh)}
}
export function getLanguage():UiLanguage {if(sessionLanguage)return sessionLanguage;try{return preferenceStorage.getItem(LANGUAGE_KEY)==='en'?'en':'zh-TW'}catch{return 'zh-TW'}}
export function setLanguage(value:UiLanguage){
  sessionLanguage=null
  try{preferenceStorage.setItem(LANGUAGE_KEY,value)}catch{sessionLanguage=value}
  try{localStorage.setItem(LANGUAGE_KEY,value)}catch{/* Storage may be unavailable. */}
  window.dispatchEvent(new Event(LANGUAGE_EVENT))
}
export function translate(text:string,language:UiLanguage){return language==='en'?(english[text]??text):text}
export function useUiLanguage(){const language=useSyncExternalStore(subscribe,getLanguage,()=> 'zh-TW' as UiLanguage);return {language,setLanguage,t:(text:string)=>translate(text,language)}}
