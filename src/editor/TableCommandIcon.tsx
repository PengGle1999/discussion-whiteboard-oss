import {ToolIcon} from './ToolIcon'

export function TableCommandIcon({name}:{name:string}){
 if(name==='Undo table edit')return <ToolIcon name="undo"/>
 if(name==='Redo table edit')return <ToolIcon name="redo"/>
 const insert=name.startsWith('Insert'),row=name.includes('rows'),remove=name.startsWith('Delete')
 return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  {name==='Done'?<path d="m5 12 4 4L19 6"/>:<>
   <rect x="4" y="5" width="16" height="14" rx="1"/>
   {(insert||remove)&&<><path d="M4 12h16M12 5v14"/><path strokeWidth="3" d={row?(name.includes('above')?'M4 5h16':'M4 19h16'):(name.includes('left')?'M4 5v14':'M20 5v14')}/>{insert?<path d="M18 2v6m-3-3h6"/>:<path d="m15 2 6 6m0-6-6 6"/>}</>}
   {name==='Merge cells'&&<path d="M6 12h12m-9-3 3 3-3 3m6-6-3 3 3 3"/>}
   {name==='Unmerge cells'&&<path d="M12 5v14M6 12h4m-2-2-2 2 2 2m6-2h4m-2-2 2 2-2 2"/>}
   {name==='Split cell'&&<path d="M9 5v14m6-14v14M4 12h16"/>}
   {name==='Clear contents'&&<path d="m8 9 8 6m0-6-8 6"/>}
  </>}
 </svg>
}
