import { preferenceStorage } from '../shared/preferenceStorage'
import {useState} from 'react'
import {ToolIcon} from './ToolIcon'
import './RibbonGuide.css'
const operationGuides = [
 {title:['文件討論註記','Document discussion notes'],icons:['text','image'],art:['文件第 3 頁 → 註記 → 回到來源','Page 3 → Note → Return to source'],text:['選取 PDF、Word、PowerPoint 或 Excel，按物件旁的「新增註記」，再雙擊文字方塊編輯。註記固定連回建立時的頁面或工作表；選取註記按「回到來源」即可定位。原物件刪除或來源變更時會提示無法定位。新增註記與回訪造成的翻頁可復原，原檔保持不變。','Select a document and choose Add note, then double-click the text to edit. The note remembers its original page or worksheet. Select the note and choose Return to source to revisit it. Missing or changed sources show an error. Note creation and page changes can be undone; originals stay intact.']},
 {title:['瀏覽 Excel 工作簿','Browse Excel workbooks'],icons:['text','image'],art:['.xlsx → 工作表 ▼ → 捲動','.xlsx → Sheet ▼ → Scroll'],text:['拖入 .xlsx 後直接顯示工作簿；單擊只選取；按「瀏覽工作表」才可切換工作表並捲動，按「結束瀏覽」或 Esc 離開。拖曳標題區移動整個物件，使用手掌可移動畫布。取消選取時顯示完整工作表預覽；舊物件可按「更新完整預覽」縮合多餘留白，此操作可復原。保留原檔；公式只顯示檔內已保存結果，不提供編輯或巨集；支援的圖片與圖表會顯示，未呈現內容會提示。','Drop an .xlsx workbook onto the canvas. Select it, then choose Browse worksheet to switch sheets and scroll. Choose End browsing or Escape to leave. Drag the title area to move the object, or use the hand tool to pan. Deselecting shows the complete sheet preview. Use Refresh complete preview on older objects to trim excess height; this change can be undone. Originals are retained; formulas use saved results. Supported embedded images and charts are shown, with notices for omitted content. Editing and macros are not supported.']},
 {title:['擷取 PDF 文字','Extract PDF text'],icons:['text','plus'],art:['PDF → 選字／整頁 → 文字方塊','PDF → selection / page → text'],text:['選取畫布上的 PDF，按「選字」後拖選文字，或按「整頁文字」查看本頁全文；可複製或加入可編輯文字方塊。按 Esc 或關閉離開選字。掃描圖片不含可擷取文字；裁切頁面請用整頁文字。加入的文字可獨立復原、重做並保存。','Select a PDF on the canvas. Choose text selection and drag over text, or open page text. Copy it or insert an editable text box. Escape or Close exits selection. Scans need OCR, which is not included; cropped pages support whole-page text only. Inserted text supports undo, redo and saving.']},
 {title:['長按進入編輯','Hold to edit'],icons:['freedraw','settings'],art:['按住 1 秒 → 編輯','Hold 1 s → Edit'],text:['在常用工具上按住一秒進入編輯，也可從齒輪勾選「編輯工具列」。短按仍執行工具；編輯時拖曳不會繪圖。按「完成排列」或 Esc 離開。','Hold a Home tool for one second, or enable Edit toolbar in settings. Short clicks still run tools. Choose Done arranging or press Esc to exit.']},
 {title:['插入線與跨頁排序','Insertion and page turns'],icons:['grip','arrow'],art:['A ┃ B   →   1/2 › 2/2','A ┃ B   →   1/2 › 2/2'],text:['編輯模式中，拖到項目左右邊緣，插入線表示放開後的位置。有前後頁時，在本頁第一／最後項停留一秒會翻頁；移開便取消等待。選取工具固定最前方。','In edit mode, drag to an item edge: the caret marks the insertion position. Dwell on the first or last item for one second to turn an available page. Move away to cancel. Selection stays first.']},
 {title:['建立與調整自訂群組','Create and arrange groups'],icons:['rectangle','ellipse'],art:['□ ＋ ○ → [□ ○]','□ ＋ ○ → [□ ○]'],text:['把工具拖到另一工具中央，停留一秒，看到合併提示再放開；放到群組上則加入群組。可翻頁的首尾項優先翻頁。點開群組可排序，或拖出到常用的插入線；群組圖示取第一項工具。','Dwell over another tool’s center for one second and release after the grouping hint; a group accepts the tool. Page-edge tools prioritize paging. Open a group to reorder members or drag one to a Home insertion caret. Its first tool supplies the icon.']},
 {title:['整組選單與個別捷徑','Menus and individual shortcuts'],icons:['settings','triangle'],art:['整組選單 / 個別功能','Menus / Individual tools'],text:['齒輪設定將整組選單、自訂群組和個別功能分開，個別功能再依用途分類。勾選可加入常用；圖形選單可展開挑選形狀，也可單獨加入常用形狀。工具順序與群組儲存在獨立設定檔；可從「設定檔」選用設定組及開關共用。使用相同設定組的白板與瀏覽器，重新開啟即可載入。','Settings separates menus, custom groups and categorized individual tools. Check entries to add them to Home. Use the Shapes menu or add shape shortcuts. Tool order and groups belong to independent settings profiles. Choose a profile and sharing mode in Settings profiles; boards and browsers using the same profile load it when reopened.']},
 {title:['對齊、等距與圖層','Alignment, spacing and layers'],icons:['rectangle','up'],art:['□  □  □   ↑ ↓','□  □  □   ↑ ↓'],text:['先多選要處理的物件，再到排列選擇左右／上下對齊、水平／垂直置中或等距。圖層可移到最上／最下或前後移一層；群組與取消群組處理物件組合。灰色按鈕表示目前選取不適用。','Select the objects first, then use alignment, centering or distribution in Arrange. Layer tools move to front/back or one step; grouping combines objects. Disabled controls do not apply to the current selection.']},
 {title:['圖片尺寸與陣列排列','Image sizing and grid layout'],icons:['image','fit'],art:['基準圖 → 同寬／同高／寬高','Reference → width / height / both'],text:['以第一張選取圖片為基準，依寬度或高度統一會保留比例；依寬高變形會同時配合兩個尺寸。指定圖片尺寸是另一個功能。陣列排列依選取順序，可設定欄數及水平／垂直間距，保留各物件尺寸。','Match width or height to the first selected image while keeping aspect ratio; matching both can stretch images. Explicit dimensions are separate. Grid layout keeps object sizes and uses selection order with configurable columns and gaps.']},
 {title:['批量串接流程','Connect a flow'],icons:['rectangle','arrow'],art:['□ → □ → □','□ → □ → □'],text:['多選方塊、文字或圖片等可連接物件，再選橫向或直向串接。確認清單中的串接順序後套用：依位置由左至右或由上至下串連，只新增箭頭，不會排列或移動物件；移動物件時連線會跟隨。','Select connectable shapes, text or images, then choose horizontal or vertical connections. Review the order before applying. Position determines left-to-right or top-to-bottom order. Only bound arrows are added; objects do not move.']},
 {title:['插入與編輯表格','Insert and edit tables'],icons:['plus','text'],art:['A1 │ B1 / A2 │ B2','A1 │ B1 / A2 │ B2'],text:['在插入頁開啟表格，可滑過格子選擇列欄數快速插入，或按「插入表格…」輸入列欄數（最多 100 格）。選取表格同時出現「表格屬性」與「表格編輯」；雙擊或按「編輯表格」進入儲存格編輯。方向鍵或 Enter 換格，Alt＋Enter 在格內換行。','In Insert, use the table grid to choose dimensions or choose Insert table… to enter dimensions (up to 100 cells). Selecting a table reveals Table properties and Table editing. Double-click or choose Edit table. Arrows and Enter navigate; Alt+Enter inserts a newline.']},
 {title:['選格、增刪與合併','Select, insert and merge cells'],icons:['rectangle','plus'],art:['[ A │ B ] → [ A B ]','[ A │ B ] → [ A B ]'],text:['編輯表格時拖過儲存格可多選，列／欄標頭可整列或整欄選取。在表格編輯頁插入上方／下方列、左側／右側欄，或刪除所選列欄。先選矩形範圍可合併；「取消合併儲存格」還原合併區域；選單一儲存格後，「切割儲存格」按指定列欄數重新分割。','Drag across cells or use row/column headers to select a range. Table editing inserts above/below or left/right and deletes selected rows/columns. Merge a rectangular range; Unmerge restores a merged region. Select one cell to Split it into a specified grid.']},
 {title:['逐格格式與整表屬性','Cell formatting and table properties'],icons:['text','freedraw'],art:['A  B   24 → 32','A  B   24 → 32'],text:['先在編輯表格中選取儲存格，再切到表格屬性修改字型、字級、粗斜體、字色、底色與對齊。可用「格式套用範圍」切換已選格或整張表格；沒有選格時以整表為範圍；透明度和圖層屬於整張表格。控制項超出寬度時，用頁碼箭頭查看下一頁。','Select cells in the editor, then use Table properties for font, size, emphasis, colors and alignment. Outside cell selection, formatting applies to the whole table. Opacity and layers affect the whole object. Page arrows reveal overflow controls.']},
 {title:['逐步復原與歷程清單','Undo steps and history'],icons:['undo','redo'],art:['3 → 2 → 1','3 → 2 → 1'],text:['常用的復原／重做按一次處理一步；滑鼠停留可看下一個動作。長按按鈕或 Alt＋↓ 開啟歷程，選某一步會連同前面的最近步驟一起處理，不是只撤銷中間一筆。沒有紀錄時按鈕停用；重新載入會清空本頁復原歷程。','Click Undo/Redo for one step; hover for the next action. Hold or press Alt+Down for history. Choosing a step processes all recent steps through it, not just that single middle action. Empty history disables controls; reload clears session history.']},
] as const
export const INTRO_KEY='discussion-whiteboard.ribbon-intro.v1'
export function RibbonGuide({en=false}:{en?:boolean}){
 const label=(zh:string,english:string)=>en?english:zh
 return <div className="ribbon-guide">
  <div className="guide-cards">
   <figure className="guide-card">
    <div className="guide-art" role="img" aria-label={label('示意：常用、插入、檢視分頁切換','Illustration: Home, Insert and View tabs')}>
     <div className="guide-tabs"><span>{label('常用','Home')}</span><span className="guide-active">{label('插入','Insert')}</span><span>{label('排列','Arrange')}</span><span>{label('檢視','View')}</span></div>
     <div className="guide-icons"><ToolIcon name="image"/><ToolIcon name="library"/><ToolIcon name="embeddable"/></div>
    </div>
    <figcaption><h3>{label('依工作切換分頁','Choose a category')}</h3><p>{label('常用放繪圖工具；插入找圖片與素材；排列提供對齊、等距、圖層與群組；檢視調整縮放。','Home has drawing tools, Insert has materials, Arrange has alignment, layers and groups, and View has zoom.')}</p></figcaption>
   </figure>
   <figure className="guide-card">
    <div className="guide-art guide-context" role="img" aria-label={label('示意：選取文字方塊後出現文字屬性','Illustration: selecting text reveals its property tab')}>
     <div className="guide-tabs"><span>{label('常用','Home')}</span><span className="guide-active">{label('文字屬性','Text properties')}</span></div>
     <div className="guide-selected">{label('你的想法','Your idea')}<i/><i/><i/><i/></div>
    </div>
    <figcaption><h3>{label('選取後才顯示屬性','Properties follow selection')}</h3><p>{label('點選物件後開啟屬性頁籤。點畫布空白處取消選取，頁籤便消失；點工具列會保留選取。','Select an object to reveal its property tab. Empty-canvas clicks clear selection; toolbar clicks preserve it.')}</p></figcaption>
   </figure>
   <figure className="guide-card">
    <div className="guide-art guide-custom" role="img" aria-label={label('示意：齒輪設定切換純圖示與圖示下方文字','Illustration: settings switch between icons and labels below icons')}>
     <ToolIcon name="settings"/><span className="guide-arrow">→</span><div className="guide-tool"><ToolIcon name="image"/></div><span className="guide-arrow">↔</span><div className="guide-tool"><ToolIcon name="image"/><span>{label('插入圖片','Image')}</span></div>
    </div>
    <figcaption><h3>{label('保留你需要的工具','Make the toolbar yours')}</h3><p>{label('齒輪可自訂常用工具與順序，並切換圖示下方的文字。關閉文字後，滑鼠停在圖示上仍能看說明。','Use the gear to choose and reorder favorites or toggle labels below icons. Hover over an icon for its description.')}</p></figcaption>
   </figure>
   <figure className="guide-card">
    <div className="guide-art guide-dock" role="img" aria-label={label('示意：拖動六點把手；解鎖後收合成把手','Illustration: drag the six-dot handle; unlock to retract')}>
     <div className="guide-mini-bar"><ToolIcon name="grip"/><span/><ToolIcon name="unlock"/></div><span className="guide-arrow">→</span><div className="guide-mini-handle"><ToolIcon name="grip"/></div>
    </div>
    <figcaption><h3>{label('移到順手的位置','Move it where you work')}</h3><p>{label('拖曳六點把手移動功能區；回頂按鈕可復位。解鎖後移開滑鼠會收合，移回把手展開；鎖定則保持顯示。','Drag the six-dot handle to move the Ribbon; dock it with the return button. Unlocked, it retracts when you leave and expands at the handle. Lock it to keep it visible.')}</p></figcaption>
   </figure>
   {operationGuides.map(card=><figure className="guide-card" key={card.title[1]}>
    <div className="guide-art guide-operation" role="img" aria-label={label('示意：'+card.title[0],'Illustration: '+card.title[1])}>
     <div className="guide-icons">{card.icons.map((icon,i)=><ToolIcon key={i} name={icon}/>)}</div>
     <span className="guide-operation-caption">{label(card.art[0],card.art[1])}</span>
    </div>
    <figcaption><h3>{label(card.title[0],card.title[1])}</h3><p>{label(card.text[0],card.text[1])}</p></figcaption>
   </figure>)}
  </div>
  <p className="guide-footnote">{label('以上為操作示意圖。首次引導關閉後，可從右下角問號的「功能區」頁籤重新查看。','These are instructional illustrations. Reopen this guide in the Ribbon tab of the bottom-right help menu.')}</p>
 </div>
}
export function RibbonIntroduction({en=false}:{en?:boolean}){
 const [open,setOpen]=useState(()=>{try{return preferenceStorage.getItem(INTRO_KEY)!=='seen'}catch{return true}})
 const dismiss=()=>{setOpen(false);try{preferenceStorage.setItem(INTRO_KEY,'seen')}catch{}}
 return open?<aside className="ribbon-intro" role="region" aria-label={en?'Ribbon introduction':'功能區初次引導'} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();dismiss()}}}><h2>{en?'Your tools, in one place':'工具集中，白板留給想法'}</h2><RibbonGuide en={en}/><button onClick={dismiss}>{en?'Got it':'知道了'}</button></aside>:null
}
