import {translate} from '../i18n/language'
import type {ReactNode} from 'react'
import {ToolIcon} from './ToolIcon'
import {MousePreferences} from './MousePreferences'
import './RibbonGuide.css'

function Mouse({part}:{part:'wheel'|'left'|'right'}) {
 return <svg viewBox="0 0 48 64" className="guide-mouse" aria-hidden="true"><rect x="7" y="3" width="34" height="56" rx="17"/><path d="M7 27h34M24 3v24"/><rect x="21" y="10" width="6" height="12" rx="3" className={part==='wheel'?'mouse-highlight':''}/>{part!=='wheel'&&<path className="mouse-highlight" d={part==='left'?'M19 7a13 13 0 00-8 12v5h8Z':'M29 7a13 13 0 018 12v5h-8Z'}/>}</svg>
}
function Card({title,art,children}:{title:string;art:ReactNode;children:ReactNode}) {
 return <figure className="guide-card"><div className="guide-art mouse-art" role="img" aria-label={`${title}`}>{art}</div><figcaption><h3>{title}</h3><p>{children}</p></figcaption></figure>
}
export function MouseGuide({en=false}:{en?:boolean}){const t=(text:string)=>translate(text,en?'en':'zh-TW');return <div className="ribbon-guide mouse-guide">
 <h3>{t("滑鼠與白板操作")}</h3><MousePreferences en={en}/>
 <div className="guide-cards">
  <Card title={t("拖移視野")} art={<><Mouse part="wheel"/><span className="guide-arrow">↔</span><ToolIcon name="hand"/></>}>{t("按住滑鼠中鍵拖曳，或按住空白鍵再以左鍵拖曳；也可選上方手掌工具。這會移動視野，不會拉走物件。")}</Card>
  <Card title={t("平移與縮放")} art={<><kbd>Ctrl / ⌘</kbd><span>＋</span><Mouse part="wheel"/><span className="guide-arrow">− / ＋</span></>}>{t("預設滾輪移動畫面；Ctrl／⌘＋滾輪縮放，Shift＋滾輪左右移動。也能在本頁上方改成滾輪直接縮放。")}</Card>
  <Card title={t("選取與編輯")} art={<><Mouse part="left"/><span className="guide-arrow">×2</span><div className="guide-selected">{t("文字")}<i/><i/><i/><i/></div></>}>{t("點選物件顯示屬性；雙擊文字開始編輯。Ctrl 或 Shift＋點擊可加入或移出選取；點空白處取消選取。直接拖曳物件會移動物件。")}</Card>
  <Card title={t("拖曳繪製形狀")} art={<><ToolIcon name="triangle"/><Mouse part="left"/><span className="guide-arrow">↘</span><ToolIcon name="rectangle"/></>}>{t("先選形狀工具，再按住左鍵拖曳決定大小。三角形按住 Shift 可等比例繪製；Esc 或右鍵取消尚未完成的三角形。")}</Card>
  <Card title={t("結束連續畫線")} art={<><ToolIcon name="arrow"/><span className="guide-arrow">→</span><Mouse part="right"/><kbd>Esc</kbd></>}>{t("箭頭、線條可連續點擊增加轉折。右鍵、Esc 或切換工具可結束操作，保留已畫好的線段；畫錯可再復原。")}</Card>
  <Card title={t("調整文字與復原")} art={<><span className="guide-font-demo">24 ↕ 32</span><ToolIcon name="undo"/></>}>{t("字級數值即時套用，不必按 Enter。拖曳文字框邊緣調整寬高，字級保持不變；最小高度須容納文字。復原用常用分頁的彎箭頭或 Ctrl／⌘＋Z，重做加按 Shift。")}</Card>
  <Card title={t("長按編輯工具列")} art={<><Mouse part="left"/><span>{t("1 秒")}</span><ToolIcon name="settings"/></>}>{t("在常用工具上按住一秒，或到齒輪設定勾選「編輯工具列」。拖曳時看項目邊緣的插入線；中央停留一秒可組群，有前後頁時在首尾項停留一秒可翻頁。完成後按「完成排列」或 Esc。")}</Card>
  <Card title={t("表格選格與換行")} art={<><Mouse part="left"/><span className="guide-selected">A │ B</span><kbd>Alt＋Enter</kbd></>}>{t("雙擊表格進入編輯，拖過格子選取範圍，點列／欄標頭選取整列或整欄。方向鍵或 Enter 換格，Alt＋Enter 在格內換行；選格後可切到表格屬性改格式。")}</Card>
 </div><p className="guide-footnote">{t("功能區拖移、固定、收合與文字標籤設定，請看「功能區」頁籤。AI 批次撤銷仍在協作區先預覽再確認。")}</p>
</div>}
