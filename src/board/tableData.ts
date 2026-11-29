export function validTableValues(value:unknown):value is string[][] {
 if(!Array.isArray(value)||value.length<1||value.length>20)return false
 const columns=Array.isArray(value[0])?value[0].length:0
 return columns>0&&columns<=20&&value.length*columns<=100&&value.every(row=>Array.isArray(row)&&row.length===columns&&row.every(cell=>typeof cell==='string'&&cell.length<=2000))
}

export type TableCell={row:number;column:number;rowSpan:number;columnSpan:number;text:string;style?:TableStyle}
export type TableStyle={fontSize:number;fontFamily:'sans'|'serif'|'mono';textColor:string;backgroundColor:string;borderColor:string;bold:boolean;italic:boolean;align:'left'|'center'|'right'}
export const DEFAULT_TABLE_STYLE:TableStyle={fontSize:20,fontFamily:'sans',textColor:'#222222',backgroundColor:'#ffffff',borderColor:'#555555',bold:false,italic:false,align:'left'}
export const TABLE_FONTS={sans:'"Microsoft JhengHei", Arial, sans-serif',serif:'"PMingLiU", Georgia, serif',mono:'Consolas, monospace'}
export type TableDocument={version:3;rows:number[];columns:number[];cells:TableCell[];style?:TableStyle}
const plain=(v:unknown,keys:string[]):v is Record<string,any>=>!!v&&typeof v==='object'&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null)&&Reflect.ownKeys(v).length===keys.length&&keys.every(k=>{const d=Object.getOwnPropertyDescriptor(v,k);return !!d&&'value'in d})
const safeArray=(v:unknown):v is any[]=>Array.isArray(v)&&v.length<=100&&Reflect.ownKeys(v).length===v.length+1&&Array.from({length:v.length},(_,i)=>Object.getOwnPropertyDescriptor(v,String(i))).every(d=>d&&'value'in d)
export function validTableStyle(value:unknown):value is TableStyle {
 if(!plain(value,['fontSize','fontFamily','textColor','backgroundColor','borderColor','bold','italic','align']))return false
 return Number.isInteger(value.fontSize)&&value.fontSize>=8&&value.fontSize<=144&&['sans','serif','mono'].includes(value.fontFamily)&&['textColor','backgroundColor','borderColor'].every(k=>typeof value[k]==='string'&&/^#[0-9a-f]{6}$/i.test(value[k]))&&typeof value.bold==='boolean'&&typeof value.italic==='boolean'&&['left','center','right'].includes(value.align)
}
export function validTableDocument(value:unknown):value is TableDocument {
 const styled=!!value&&typeof value==='object'&&Object.prototype.hasOwnProperty.call(value,'style')
 if(!plain(value,styled?['version','rows','columns','cells','style']:['version','rows','columns','cells'])||value.version!==3||(styled&&!validTableStyle(value.style)))return false
 const {rows,columns,cells}=value
 if(![rows,columns].every(a=>safeArray(a)&&a.length>0&&a.length<=40&&a.every((n:unknown)=>typeof n==='number'&&Number.isFinite(n)&&n>=.00001&&n<=1)&&Math.abs(a.reduce((s:number,n:number)=>s+n,0)-1)<1e-8)||!safeArray(cells)||!cells.length||cells.length>100)return false
 const coverage=new Set<number>()
 for(const c of cells){
  const styledCell=!!c&&typeof c==='object'&&Object.prototype.hasOwnProperty.call(c,'style')
  if(!plain(c,styledCell?['row','column','rowSpan','columnSpan','text','style']:['row','column','rowSpan','columnSpan','text'])||(styledCell&&!validTableStyle(c.style))||!['row','column','rowSpan','columnSpan'].every(k=>Number.isInteger(c[k]))||c.row<0||c.column<0||c.rowSpan<1||c.columnSpan<1||c.row+c.rowSpan>rows.length||c.column+c.columnSpan>columns.length||typeof c.text!=='string'||c.text.length>2000)return false
  for(let r=c.row;r<c.row+c.rowSpan;r++)for(let col=c.column;col<c.column+c.columnSpan;col++){const key=r*columns.length+col;if(coverage.has(key))return false;coverage.add(key)}
 }
 return coverage.size===rows.length*columns.length
}
export function tableFromValues(values:string[][]):TableDocument {
 if(!validTableValues(values))throw Error('table-size')
 return {version:3,rows:values.map(()=>1/values.length),columns:values[0].map(()=>1/values[0].length),cells:values.flatMap((row,r)=>row.map((text,column)=>({row:r,column,rowSpan:1,columnSpan:1,text})))}
}

export const cellStyle=(d:TableDocument,c:TableCell):TableStyle=>c.style??d.style??DEFAULT_TABLE_STYLE
