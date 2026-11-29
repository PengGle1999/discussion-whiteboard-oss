import {cellStyle,validTableDocument,type TableStyle,type TableCell,type TableDocument} from '../board/tableData'
export type CellRange={r0:number;c0:number;r1:number;c1:number}
export const intersects=(c:TableCell,s:CellRange)=>c.row<=s.r1&&c.row+c.rowSpan>s.r0&&c.column<=s.c1&&c.column+c.columnSpan>s.c0
export function expandRange(d:TableDocument,s:CellRange):CellRange {
 let next={...s},again=true
 while(again){again=false;for(const c of d.cells.filter(c=>intersects(c,next))){const n={r0:Math.min(next.r0,c.row),c0:Math.min(next.c0,c.column),r1:Math.max(next.r1,c.row+c.rowSpan-1),c1:Math.max(next.c1,c.column+c.columnSpan-1)};if(JSON.stringify(n)!==JSON.stringify(next)){next=n;again=true}}}return next
}
const checked=(d:TableDocument)=>{if(!validTableDocument(d))throw Error('表格最多 100 個儲存格；切割後格線最多 40 列／欄，文字每格最多 2000 字。');return d}
const copy=(d:TableDocument):TableDocument=>structuredClone(d)
const sum=(a:number[],start=0,end=a.length)=>a.slice(start,end).reduce((s,n)=>s+n,0)
export const cellRect=(d:TableDocument,c:TableCell)=>({x:sum(d.columns,0,c.column),y:sum(d.rows,0,c.row),width:sum(d.columns,c.column,c.column+c.columnSpan),height:sum(d.rows,c.row,c.row+c.rowSpan)})
export function mergeCells(d:TableDocument,range:CellRange){
 const s=expandRange(d,range),cells=d.cells.filter(c=>intersects(c,s)).sort((a,b)=>a.row-b.row||a.column-b.column)
 if(cells.length<2)return d
 return checked({...copy(d),cells:[...d.cells.filter(c=>!intersects(c,s)),{...(cells[0].style?{style:cells[0].style}:{}),row:s.r0,column:s.c0,rowSpan:s.r1-s.r0+1,columnSpan:s.c1-s.c0+1,text:cells.map(c=>c.text).filter(Boolean).join('\n')}]})
}
export function unmergeCells(d:TableDocument,s:CellRange){
 return checked({...copy(d),cells:d.cells.flatMap(c=>!intersects(c,s)?[c]:Array.from({length:c.rowSpan},(_,r)=>Array.from({length:c.columnSpan},(_,col)=>({...c,row:c.row+r,column:c.column+col,rowSpan:1,columnSpan:1,text:r===0&&col===0?c.text:''}))).flat())})
}
export function clearCells(d:TableDocument,s:CellRange){return {...copy(d),cells:d.cells.map(c=>intersects(c,s)?{...c,text:''}:c)}}
export function insertTracks(d:TableDocument,axis:'row'|'column',at:number,count=1){
 const key=axis==='row'?'rows':'columns',span=axis==='row'?'rowSpan':'columnSpan',other=axis==='row'?'column':'row',otherTracks=axis==='row'?d.columns:d.rows
 if(!Number.isInteger(at)||at<0||at>d[key].length||!Number.isInteger(count)||count<1||count>20)throw Error('invalid-insert')
 const n=copy(d),weight=n[key][Math.min(at,n[key].length-1)];n[key].splice(at,0,...Array(count).fill(weight));const total=sum(n[key]);n[key]=n[key].map(v=>v/total)
 n.cells=n.cells.map(c=>c[axis]>=at?{...c,[axis]:c[axis]+count}:c[axis]+c[span]>at?{...c,[span]:c[span]+count}:c)
 for(let a=at;a<at+count;a++)for(let b=0;b<otherTracks.length;b++)if(!n.cells.some(c=>a>=c[axis]&&a<c[axis]+c[span]&&b>=c[other]&&b<c[other]+c[other==='row'?'rowSpan':'columnSpan']))n.cells.push({row:axis==='row'?a:b,column:axis==='column'?a:b,rowSpan:1,columnSpan:1,text:''})
 return checked(n)
}
export function deleteTracks(d:TableDocument,axis:'row'|'column',start:number,count:number){
 const key=axis==='row'?'rows':'columns',span=axis==='row'?'rowSpan':'columnSpan',end=start+count
 if(start<0||count<1||end>d[key].length||count===d[key].length)throw Error('至少保留一列與一欄。')
 const n=copy(d);n[key].splice(start,count);const total=sum(n[key]);n[key]=n[key].map(v=>v/total)
 n.cells=n.cells.flatMap(c=>{const a=c[axis],b=a+c[span],overlap=Math.max(0,Math.min(b,end)-Math.max(a,start));if(overlap===c[span])return [];return [{...c,[axis]:a>=end?a-count:a>=start?start:a,[span]:c[span]-overlap}]})
 return checked(n)
}
export function splitCell(d:TableDocument,cell:TableCell,rows:number,columns:number){
 if(!d.cells.includes(cell)||![rows,columns].every(n=>Number.isInteger(n)&&n>=1&&n<=20)||d.cells.length-1+rows*columns>100)throw Error('切割列欄須為 1–20，整表最多 100 格。')
 const rect=cellRect(d,cell),parts=d.cells.filter(c=>c!==cell).map(c=>({...cellRect(d,c),text:c.text,...(c.style?{style:c.style}:{})}))
 for(let r=0;r<rows;r++)for(let c=0;c<columns;c++)parts.push({...(cell.style?{style:cell.style}:{}),x:rect.x+rect.width*c/columns,y:rect.y+rect.height*r/rows,width:rect.width/columns,height:rect.height/rows,text:r===0&&c===0?cell.text:''})
 const boundaries=(a:number[])=>a.sort((a,b)=>a-b).filter((v,i,list)=>i===0||Math.abs(v-list[i-1])>1e-9)
 // Preserve original grid cuts, so unmerge remains distinct from split.
 const xs=boundaries([...d.columns.map((_,i)=>sum(d.columns,0,i)),1,...parts.flatMap(c=>[c.x,c.x+c.width])]),ys=boundaries([...d.rows.map((_,i)=>sum(d.rows,0,i)),1,...parts.flatMap(c=>[c.y,c.y+c.height])])
 const index=(a:number[],v:number)=>a.findIndex(x=>Math.abs(x-v)<1e-8)
 return checked({...copy(d),version:3,rows:ys.slice(1).map((v,i)=>v-ys[i]),columns:xs.slice(1).map((v,i)=>v-xs[i]),cells:parts.map(p=>{const row=index(ys,p.y),column=index(xs,p.x);return {...(p.style?{style:p.style}:{}),row,column,rowSpan:index(ys,p.y+p.height)-row,columnSpan:index(xs,p.x+p.width)-column,text:p.text}})})
}

export const tableGeometry=(d:TableDocument)=>JSON.stringify([d.rows,d.columns,d.cells.map(c=>[c.row,c.column,c.rowSpan,c.columnSpan])])
export type TableCellSelection={id:string;range:CellRange;geometry:string}
export function formatCells(d:TableDocument,s:CellRange,patch:Partial<TableStyle>){
 const range=expandRange(d,s)
 return checked({...copy(d),cells:d.cells.map(c=>intersects(c,range)?{...c,style:{...cellStyle(d,c),...patch}}:c)})
}

export type TableFormatRequest={id:string;geometry:string;range:CellRange;patch:Partial<TableStyle>;handled:boolean;ok:boolean}
