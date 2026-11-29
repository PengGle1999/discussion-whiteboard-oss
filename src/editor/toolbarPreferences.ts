export const TOOLBAR_KEY = 'discussion-whiteboard.toolbar.v2'
export const TOOLS = [
  {id:'selection', label:'選取', en:'Selection', icon:'↖'},
  {id:'hand', label:'平移', en:'Pan', icon:'✋'},
  {id:'rectangle', label:'長方形', en:'Rectangle', icon:'□'},
  {id:'ellipse', label:'橢圓', en:'Ellipse', icon:'○'},
  {id:'diamond', label:'菱形', en:'Diamond', icon:'◇'},
  {id:'triangle', label:'三角形', en:'Triangle', icon:'△'},
  {id:'arrow', label:'箭頭', en:'Arrow', icon:'↗'},
  {id:'line', label:'線條', en:'Line', icon:'╱'},
  {id:'freedraw', label:'繪圖', en:'Draw', icon:'✎'},
  {id:'text', label:'文字', en:'Text', icon:'T'},
  {id:'image', label:'插入圖片', en:'Insert image', icon:'▧'},
  {id:'eraser', label:'橡皮擦', en:'Eraser', icon:'▱'},
  {id:'frame', label:'框架', en:'Frame', icon:'▣'},
  {id:'laser', label:'雷射筆', en:'Laser pointer', icon:'•'},
  {id:'embeddable', label:'嵌入網站', en:'Embed website', icon:'▧'},
  {id:'mermaid', label:'Mermaid 圖表', en:'Mermaid diagram', icon:'◇'},
] as const
export type ToolId = typeof TOOLS[number]['id']
export const COMMANDS = [
  {id:'shapes',label:'圖形',en:'Shapes'},
  {id:'tool-lock',label:'連續使用工具（Q）',en:'Keep tool active (Q)'},
  {id:'align-left',label:'靠左對齊',en:'Align left'},
  {id:'align-center',label:'水平置中',en:'Center horizontally'},
  {id:'align-right',label:'靠右對齊',en:'Align right'},
  {id:'align-top',label:'靠上對齊',en:'Align top'},
  {id:'align-middle',label:'垂直置中',en:'Center vertically'},
  {id:'align-bottom',label:'靠下對齊',en:'Align bottom'},
  {id:'distribute-h',label:'水平等距',en:'Distribute horizontally'},
  {id:'distribute-v',label:'垂直等距',en:'Distribute vertically'},
  {id:'front',label:'移到最上層',en:'Bring to front'},
  {id:'forward',label:'上移一層',en:'Bring forward'},
  {id:'backward',label:'下移一層',en:'Send backward'},
  {id:'back',label:'移到最下層',en:'Send to back'},
  {id:'group',label:'建立群組',en:'Group selection'},
  {id:'ungroup',label:'取消群組',en:'Ungroup selection'},
  {id:'size-width',label:'依寬度統一',en:'Match width'},
  {id:'size-height',label:'依高度統一',en:'Match height'},
  {id:'size-both',label:'依寬高變形',en:'Match width and height'},
  {id:'size-custom',label:'指定圖片尺寸',en:'Set image dimensions'},
  {id:'array',label:'陣列排列',en:'Grid layout'},
  {id:'connect-h',label:'橫向串接',en:'Connect horizontally'},
  {id:'connect-v',label:'直向串接',en:'Connect vertically'},
  {id:'table',label:'插入表格',en:'Insert table'},
  {id:'library',label:'資料庫',en:'Library'},
  {id:'fit',label:'適合視窗',en:'Fit to viewport'},
  {id:'zoom-out',label:'縮小',en:'Zoom out'},
  {id:'zoom-reset',label:'重設縮放',en:'Reset zoom'},
  {id:'zoom-in',label:'放大',en:'Zoom in'},
] as const
export const TOOL_GROUPS = [
 {id:'menu-align',label:'對齊選單',en:'Alignment menu',path:'M4 3v18M7 5h13v5H7ZM7 14h8v5H7Z',items:['align-left','align-center','align-right','align-top','align-middle','align-bottom','distribute-h','distribute-v']},
 {id:'menu-layer',label:'圖層選單',en:'Layers menu',path:'M3 7l9-5 9 5-9 5ZM3 12l9 5 9-5M3 17l9 5 9-5',items:['front','forward','backward','back']},
 {id:'menu-group',label:'群組選單',en:'Grouping menu',path:'M2 7V2h5M17 2h5v5M22 17v5h-5M7 22H2v-5M6 6h7v7H6ZM11 11h7v7h-7Z',items:['group','ungroup']},
 {id:'menu-size',label:'圖片尺寸選單',en:'Image sizing menu',path:'M4 7h16v10H4ZM2 3h20M2 21h20M8 10l-2 2 2 2M16 10l2 2-2 2',items:['size-width','size-height','size-both','size-custom']},
 {id:'menu-layout',label:'排列與串接選單',en:'Layout and connections menu',path:'M2 3h7v7H2ZM15 14h7v7h-7ZM9 6h10v6M16 9l3 3 3-3M2 14h7v7H2Z',items:['array','connect-h','connect-v']},
 {id:'menu-view',label:'檢視選單',en:'View menu',path:'M3 3h14v14H3ZM7 10h6M10 7v6M17 17l5 5',items:['fit','zoom-in','zoom-out','zoom-reset']},
] as const satisfies ReadonlyArray<{id:string;label:string;en:string;path:string;items:ReadonlyArray<ToolId | typeof COMMANDS[number]['id']>}>
export type ToolGroupId = typeof TOOL_GROUPS[number]['id']
export const FAVORITES = [...TOOLS,...COMMANDS,...TOOL_GROUPS]
export type CustomGroupId = `custom-${string}`
export type FavoriteId = CustomGroupId | ToolId | typeof COMMANDS[number]['id'] | ToolGroupId
export const DEFAULT_TOOLS: FavoriteId[] = ['selection','hand','shapes','freedraw','text']
export function normalizeTools(value: unknown): FavoriteId[] {
  if (!Array.isArray(value)) return [...DEFAULT_TOOLS]
  return ['selection', ...FAVORITES.filter(t=>t.id!=='selection' && value.includes(t.id)).map(t=>t.id)
    .sort((a,b)=>value.indexOf(a)-value.indexOf(b))]
}
export function readToolbar(storage: Pick<Storage,'getItem'>): FavoriteId[] {
  try {
    const value=storage.getItem(TOOLBAR_KEY)
    if(value)return normalizeTools(JSON.parse(value))
    const legacy=storage.getItem('discussion-whiteboard.toolbar.v1')
    if(!legacy)return [...DEFAULT_TOOLS]
    const old=normalizeTools(JSON.parse(legacy))
    const drawing=['rectangle','ellipse','diamond','triangle','arrow','line','freedraw']
    const migrated:FavoriteId[]=[]
    for(const id of old){
      if(drawing.includes(id)){if(!migrated.includes('shapes'))migrated.push('shapes');if(id==='freedraw')migrated.push(id)}
      else migrated.push(id)
    }
    return normalizeTools(migrated)
  }
  catch { return [...DEFAULT_TOOLS] }
}
export function moveTool(tools: FavoriteId[], id: string, direction: number): FavoriteId[] {
  const index=tools.indexOf(id as FavoriteId), next=index+direction
  if(index<1 || next<1 || next>=tools.length) return tools
  const result=[...tools]; [result[index],result[next]]=[result[next],result[index]]; return result
}

export function dropTool(tools:FavoriteId[],id:FavoriteId,before?:FavoriteId):FavoriteId[]{
 if(id==='selection'||before==='selection'||id===before)return tools
 const result=tools.filter(tool=>tool!==id),index=before?result.indexOf(before):-1
 result.splice(index<0?result.length:index,0,id)
 return result
}
