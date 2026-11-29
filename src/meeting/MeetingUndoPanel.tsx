import {useEffect,useRef,useState} from 'react';
import type {createMeetingUndoRuntime,UndoPreview,UndoResult} from './meetingUndoRuntime';
const labels:Record<string,string>={recording:'結果未確認',ready:'可檢查撤銷',undoing:'撤銷結果未確認',undone:'已撤銷並保存','applied-unsaved':'已套用，保存未確認',unknown:'結果未確認'};
const messages:Record<string,string>={
 'batch-conflict':'此次未撤銷：這批目標或關聯已變更，目前無法安全還原。白板內容保持不變。',
 'batch-not-ready':'這批尚未確認保存，不能安全撤銷。',
 'preview-expired':'預覽已失效，請重新檢查這一批。',
 'editor-busy-or-unavailable':'請先完成畫布操作，並確認會議已連線。',
 'workspace-changed-reload-required':'另一分頁已保存變更，請重載後重新檢查。',
 'workspace-busy':'另一個操作正在保存，請稍後重新檢查。',
};
export function MeetingUndoPanel({runtime,enabled=true}:{runtime:ReturnType<typeof createMeetingUndoRuntime>;enabled?:boolean}){
 const [preview,setPreview]=useState<UndoPreview|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const feedback=useRef<HTMLDivElement|null>(null);
 const [conflicts,setConflicts]=useState<Record<string,boolean>>({});
 useEffect(()=>{if(!enabled){runtime.cancel();setPreview(null)}},[enabled,runtime]);
 useEffect(()=>{
  if(!preview&&!message)return;
  feedback.current?.focus({preventScroll:true});
  feedback.current?.scrollIntoView?.({block:'center'});
 },[preview,message]);
 const data=runtime.list();
 const showResult=(result:UndoResult)=>setMessage(result.status==='saved'?'這一批已撤銷並保存。':result.status==='applied-unsaved'?
  '撤銷已套用，但保存未確認；請勿重試撤銷。':result.status==='unknown'?'結果未確認，請勿重試；保留現場以便核對。':messages[result.reason??'']??'未撤銷；無法確認這批仍可安全還原。');
 return <section aria-label="AI 批次撤銷">
  <h3>AI 批次撤銷</h3>
  <p>只撤回指定批次；有後續衝突就停止，保留其他成果與附件。</p>
  {!enabled&&<p role="note">會議目前未授權或已暫停（可能已到期），無法檢查或執行撤銷。請先恢復授權，再重新檢查；白板內容與批次紀錄保持不變。</p>}
  {data.error&&<p role="alert">撤銷紀錄無法讀取；請保留現場，不會猜測還原。</p>}
  {!data.error&&!data.records.length&&<p>尚無可核對的批次；啟用前的操作不補猜還原。</p>}
  {preview&&<div ref={feedback} tabIndex={-1} className="undo-feedback" role="dialog" aria-label="確認指定批次撤銷">
   <p><strong>檢查完成，尚未撤銷。</strong></p><p>撤銷 {preview.batchId}：{preview.sceneCount} 個畫布物件、{preview.cardCount} 張來源卡。{preview.kind==='add'?'撤回這批新增內容。':'還原這批修改前的內容。'} 原始附件保留。</p>
   <button type="button" disabled={busy||!enabled} onPointerDown={e=>e.preventDefault()} onClick={async()=>{
    setBusy(true);const token=preview.token;setPreview(null);
    try{const result=await runtime.confirm(token);if(result.reason==='batch-conflict')setConflicts(old=>({...old,[preview.batchId]:true}));showResult(result)}finally{setBusy(false)}
   }}>確認撤銷這一批</button>
   <button type="button" disabled={busy} onClick={()=>{runtime.cancel();setPreview(null)}}>保留這一批</button>
  </div>}
  {message&&<div ref={feedback} tabIndex={-1} className="undo-feedback" role="status"><p>{message}</p><button type="button" onClick={()=>setMessage('')}>關閉提示</button></div>}
  <ol>{data.records.map(r=><li key={r.id}>
   <span>{r.kind==='add'?'新增':'修改'} · {r.operationId} · <time dateTime={new Date(r.eventTime).toISOString()}>{new Date(r.eventTime).toLocaleString()}</time> · {r.status==='ready'&&conflicts[r.id]?<strong>內容已變更，無法撤銷</strong>:labels[r.status]}</span>
   {r.status==='ready'&&<button type="button" disabled={busy||!enabled} onPointerDown={e=>e.preventDefault()} onClick={async()=>{
    setBusy(true);setPreview(null);setMessage('');
    try{setPreview(await runtime.preview(r.id));setConflicts(old=>({...old,[r.id]:false}))}catch(e){if(e instanceof Error&&e.message==='batch-conflict')setConflicts(old=>({...old,[r.id]:true}));setMessage(messages[e instanceof Error?e.message:'']??'無法確認安全還原，未修改白板。')}finally{setBusy(false)}
   }}>檢查撤銷 {r.operationId}</button>}
  </li>)}</ol>
 </section>;
}
