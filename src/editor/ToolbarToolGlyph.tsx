import {ToolIcon} from './ToolIcon'
import {ARRANGE_ACTIONS} from './ArrangeTools'
import {TOOLS,COMMANDS,TOOL_GROUPS,type FavoriteId,type ToolId} from './toolbarPreferences'
const paths:Record<string,string>={
 shapes:'M3 3h9v9H3ZM16 3l5 9H11ZM20 17a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
 'size-width':'M3 4v16M21 4v16M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4',
 'size-height':'M4 3h16M4 21h16M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4',
 'size-both':'M4 4h16v16H4ZM8 16l8-8M8 8h8v8',
 'size-custom':'M3 7h7v10H3ZM14 7h7v10h-7ZM3 3h18M3 21h18M6 10l2 2-2 2M18 10l-2 2 2 2',
 array:'M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z',
 'connect-h':'M1 8h6v8H1ZM17 8h6v8h-6ZM7 12h9M12 9l3 3-3 3',
 'connect-v':'M8 1h8v6H8ZM8 17h8v6H8ZM12 7v9M9 12l3 3 3-3',
 table:'M3 3h18v18H3ZM3 9h18M3 15h18M9 3v18M15 3v18',
}
export function ToolbarToolGlyph({id}:{id:FavoriteId}){
 if(id==='zoom-reset')return <span aria-hidden="true">100%</span>
 if(TOOLS.some(t=>t.id===id))return <ToolIcon name={id as ToolId}/>
 const command=COMMANDS.find(t=>t.id===id)
 const path=paths[id]??TOOL_GROUPS.find(g=>g.id===id)?.path??ARRANGE_ACTIONS.find(a=>a[1]===command?.en)?.[4]
 if(path)return <svg aria-hidden="true" viewBox="0 0 24 24"><path d={path}/></svg>
 return <ToolIcon name={id==='library'?'library':id==='zoom-in'?'plus':id==='zoom-out'?'minus':id==='tool-lock'?'lock':'fit'}/>
}
