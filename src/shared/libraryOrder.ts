export type LibrarySortKey = 'name' | 'createdAt' | 'savedAt'
export type LibraryDirection = 'asc' | 'desc'
type Item = {id:string;name:string;createdAt:string;savedAt?:string|null;pinned?:boolean}
export function sortBoards<T extends Item>(boards:readonly T[],key:LibrarySortKey,direction:LibraryDirection):T[]{
  const factor=direction==='asc'?1:-1
  return [...boards].sort((a,b)=>{
    if(!!a.pinned!==!!b.pinned)return a.pinned?-1:1
    const x=a[key],y=b[key]
    if(!x||!y)return x?-1:y?1:a.id.localeCompare(b.id)
    const order=key==='name'?x.localeCompare(y,'zh-Hant',{numeric:true,sensitivity:'base'}):x.localeCompare(y)
    return order*factor||a.id.localeCompare(b.id)
  })
}
