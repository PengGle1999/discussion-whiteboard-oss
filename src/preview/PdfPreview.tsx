import { useUiLanguage } from '../i18n/language'
import type {DocumentFormat} from './documentFormat'
import {useEffect,useRef,useState} from 'react'
import {pdfError,type PdfPageImage} from './pdfLimits'
import type {PdfSession} from './pdfRuntime'
type Props={format?:DocumentFormat;blob:Blob;fileName:string;onInsert?:(page:PdfPageImage)=>Promise<void>}
export function PdfPreview({blob,fileName,onInsert,format='pdf'}:Props){
 const { t } = useUiLanguage()
 const [session,setSession]=useState<PdfSession|null>(null),[page,setPage]=useState(1)
 const [image,setImage]=useState<(PdfPageImage&{url:string})|null>(null)
 const [error,setError]=useState(''),[inserting,setInserting]=useState(false),[notice,setNotice]=useState('')
 const alive=useRef(true)
 useEffect(()=>{
  alive.current=true;const controller=new AbortController();let opened:PdfSession|undefined
  setSession(null);setImage(null);setError('');setPage(1)
  void import('./documentRuntime').then(runtime=>runtime.openDocument(blob,format,controller.signal)).then(value=>{opened=value;if(controller.signal.aborted)value.close();else setSession(value)}).catch(e=>{if(!controller.signal.aborted)setError(pdfError(e))})
  return()=>{alive.current=false;controller.abort();opened?.close()}
 },[blob,format])
 useEffect(()=>{
  if(!session)return
  let current=true,url:string|undefined
  setImage(null);setNotice('')
  void session.render(page).then(value=>{if(current){url=URL.createObjectURL(value.blob);setImage({...value,url})}}).catch(e=>{if(current)setError(pdfError(e))})
  return()=>{current=false;if(url)URL.revokeObjectURL(url)}
 },[session,page])
 const insert=async()=>{if(!image||!onInsert||inserting)return;setInserting(true);setNotice('');try{await onInsert(image);if(alive.current)setNotice(`已將第 ${page} 頁加入畫布，可在圖片上繪圖標註。`)}catch{if(alive.current)setNotice('無法加入畫布，請確認白板目前可編輯後再試。')}finally{if(alive.current)setInserting(false)}}
 return <section className="pdf-preview" aria-label={`文件預覽 ${fileName}`}>
  <div className="pdf-controls"><button type="button" disabled={!image||page<=1||inserting||!!error} onClick={()=>setPage(p=>p-1)}>上一頁</button>
   <span aria-live="polite">{session?`${page} / ${session.pages}`:'載入文件…'}</span>
   <button type="button" disabled={!image||!session||page>=session.pages||inserting||!!error} onClick={()=>setPage(p=>p+1)}>下一頁</button>
   <button type="button" disabled={!image||!onInsert||inserting||!!error} onClick={()=>void insert()}>{inserting?'加入中…':'將此頁加入畫布'}</button></div>
  {error?<p role="alert">{t(error)}</p>:image?<img src={image.url} alt={`${fileName} 第 ${page} 頁`} className="native-image-preview"/>:<p role="status">正在處理頁面…</p>}
  {notice&&<p role="status">{t(notice)}</p>}
  <small>原檔保留在來源卡；加入畫布的是頁面圖片，可縮放及標註。預覽限 5 MiB、100 頁，不支援密碼及互動表單。Word 分頁與複雜投影片效果可能和原稿不同。</small>
 </section>
}
