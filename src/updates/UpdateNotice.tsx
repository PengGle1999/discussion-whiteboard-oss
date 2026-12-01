import {useEffect,useRef,useState} from 'react'
import {version} from '../../package.json'
import {preferenceStorage} from '../shared/preferenceStorage'
import {checkRelease,createReleaseSession,RELEASE_PAGE,type ReleaseResult} from './releases'
import './updates.css'

export const UPDATE_CHECK_KEY='discussion-whiteboard.update-check.v1'
// Shared across board mounts and React StrictMode; no timer/poll loop.
const requestCheck=createReleaseSession(()=>checkRelease(version))
type State=ReleaseResult|{kind:'idle'|'checking'|'error'|'limited'}
export function UpdateNotice({en=false}:{en?:boolean}) {
  const [automatic,setAutomatic]=useState(()=>{try{return preferenceStorage.getItem(UPDATE_CHECK_KEY)==='true'}catch{return false}})
  const [state,setState]=useState<State>({kind:'idle'})
  const [saveError,setSaveError]=useState(false)
  const live=useRef(true),busy=useRef(false),requestId=useRef(0)
  const label=(zh:string,english:string)=>en?english:zh
  const observe=(promise:Promise<ReleaseResult>)=>{
    const id=++requestId.current
    busy.current=true;setState({kind:'checking'})
    void promise.then(result=>{if(live.current&&id===requestId.current)setState(result)},error=>{if(live.current&&id===requestId.current)setState({kind:error instanceof Error&&error.message==='rate-limit'?'limited':'error'})}).finally(()=>{if(id===requestId.current)busy.current=false})
  }
  useEffect(()=>{live.current=true;return()=>{live.current=false}},[])
  useEffect(()=>{
    if(automatic)observe(requestCheck(true))
  },[automatic])
  const message=state.kind==='none'?label('尚無正式發布版本。','No published release yet.'):
    state.kind==='current'?label('目前沒有較新的正式版本。','No newer release is available.'):
    state.kind==='checking'?label('正在檢查更新…','Checking for updates…'):
    state.kind==='limited'?label('GitHub 暫時限制查詢，請稍後手動重試。','GitHub rate limit reached. Try again later.'):
    state.kind==='error'?label('無法檢查更新；請確認網路後重試。白板仍可使用。','Could not check for updates. Check your connection and retry; editing remains available.'):
    state.kind==='available'?label(`有新版本 ${state.version}`,`Version ${state.version} is available`):''
  return <details className="update-notice">
    <summary aria-label={label('版本與更新','Version and updates')}>{state.kind==='available'?label('有新版本','Update available'):label('更新','Updates')}</summary>
    <section aria-label={label('版本與更新','Version and updates')}>
      <strong>{label('目前版本','Current version')} {version}</strong>
      <label><input type="checkbox" checked={automatic} onChange={event=>{
        const enabled=event.target.checked
        try {preferenceStorage.setItem(UPDATE_CHECK_KEY,String(enabled));setAutomatic(enabled);setSaveError(false)}catch{setSaveError(true)}
      }}/>{label('啟動時檢查更新','Check for updates on startup')}</label>
      <small>{label('只向 GitHub 查詢公開版本；不傳送白板內容，不自動安裝。關閉後不再自動查詢，已送出的查詢可能仍會完成。','Checks public releases on GitHub only. No board content is sent and nothing is installed automatically. Disabling stops future checks; an in-flight check may finish.')}</small>
      <button type="button" disabled={state.kind==='checking'} onClick={()=>{if(!busy.current)observe(requestCheck(false))}}>{label('檢查更新','Check for updates')}</button>
      {message&&<p role="status">{message}</p>}
      {saveError&&<p role="alert">{label('設定未能保存，請重試。','Could not save the setting. Please retry.')}</p>}
      <a href={state.kind==='available'?state.url:RELEASE_PAGE} target="_blank" rel="noopener noreferrer">{label('版本說明與更新步驟','Release notes and update instructions')}</a>
    </section>
  </details>
}
