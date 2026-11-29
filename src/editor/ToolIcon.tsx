import type {ToolId} from './toolbarPreferences'

type IconName = ToolId | 'more' | 'library' | 'undo' | 'redo' | 'minus' | 'plus' | 'settings' | 'up' | 'down' | 'lock' | 'unlock' | 'grip' | 'dock' | 'language' | 'fit'
const paths: Record<IconName,string> = {
  embeddable:'M3 4h18v16H3ZM3 9h18M6 6.5h.01M9 6.5h.01M8 12l-3 3 3 3M16 12l3 3-3 3',
  mermaid:'M8 3h8v5H8ZM2 16h7v5H2ZM15 16h7v5h-7ZM12 8v4M5 16v-4h14v4',
  fit:'M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5M8 8h8v8H8Z',
  dock:'M5 3h14M7 12l5-5 5 5M12 7v13M5 22h14',
  language:'M3 5h12M9 3v2M6 5c0 5 3 8 8 10M13 5c-1 5-4 8-10 11M14 21l4-11 4 11M16 17h4',
  selection:'M5 3l14 10-7 1-3 7-4-18Z', hand:'M8 11V6a2 2 0 014 0v5-7a2 2 0 014 0v7-4a2 2 0 014 0v7c0 5-3 8-7 8-3 0-5-2-7-5l-3-4a2 2 0 013-2l2 2',
  rectangle:'M4 4h16v16H4Z', ellipse:'M20 12a8 8 0 11-16 0 8 8 0 0116 0Z', diamond:'M12 3l9 9-9 9-9-9Z',triangle:'M12 4l9 16H3Z',
  arrow:'M5 19L19 5M9 5h10v10',line:'M5 19L19 5',freedraw:'M4 20l4-1L20 7l-3-3L5 16l-1 4ZM14 7l3 3', text:'M4 5h16M12 5v15M8 20h8',
  image:'M4 4h16v16H4ZM4 16l5-5 4 4 3-3 4 4M15 8h.01',eraser:'M4 14l10-10 7 7-10 10H8l-4-4v-3ZM9 9l7 7M11 21h10',frame:'M7 3v18M17 3v18M3 7h18M3 17h18',laser:'M4 20l8-8M14 10l3-3M16 14h5M10 8V3M16 4l1-1M20 8l1-1',
  more:'M5 12h.01M12 12h.01M19 12h.01',library:'M3 5h6v15H3ZM10 5h5v15h-5ZM17 5l3-1 3 15-3 1Z',undo:'M8 5L3 10l5 5M3 10h10a7 7 0 017 7',redo:'M16 5l5 5-5 5M21 10h-10a7 7 0 00-7 7',
  minus:'M5 12h14',plus:'M5 12h14M12 5v14',settings:'M9 3h6l1 4 4 1v8l-4 1-1 4H9l-1-4-4-1V8l4-1 1-4ZM15 12a3 3 0 11-6 0 3 3 0 016 0Z',up:'M5 12l7-7 7 7M12 5v15',down:'M5 12l7 7 7-7M12 4v15',lock:'M5 10h14v11H5ZM8 10V7a4 4 0 018 0v3M12 14v3',unlock:'M5 10h14v11H5ZM8 10V7a4 4 0 017-3M12 14v3',grip:'M8 5h.01M16 5h.01M8 12h.01M16 12h.01M8 19h.01M16 19h.01',
}
export function ToolIcon({name}:{name:IconName}){
  return <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>
}
