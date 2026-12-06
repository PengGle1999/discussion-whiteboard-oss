import {child,children,content,descendants,parseXml,val,type XmlNode} from './spreadsheetXml'
type Series3d={name:string;values:number[];categories:string[]}
export type Chart3dView={kind:''|'bar3D'|'surface3D';title:string;warnings:string[];series:Series3d[];rotX:number;rotY:number;gapWidth:number;gapDepth:number}
const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!))
const colors=['#4472c4','#ed7d31','#70ad47','#a64d79','#00a6a6']
function cache(n:XmlNode|undefined):string[]{
 if(!n)throw Error('3D 圖表缺少完整內嵌快取，未計算公式')
 const caches=['numCache','strCache','numLit','strLit'].flatMap(t=>descendants(n,t));if(caches.length!==1)throw Error('3D 圖表缺少單一完整內嵌快取')
 const c=caches[0],count=Number(val(c,'ptCount','NaN'));if(count>2000)throw Error('spreadsheet-chart-limit')
 if(!Number.isInteger(count)||count<1)throw Error('3D 快取點數無效')
 const points=children(c,'pt'),out=Array<string>(count),seen=new Set<number>()
 for(const p of points){const i=Number(p.attrs.idx);if(!Number.isInteger(i)||i<0||i>=count||seen.has(i))throw Error('3D 快取索引缺失或重複');seen.add(i);out[i]=content(child(p,'v'))}
 if(seen.size!==count)throw Error('3D 圖表快取不完整');return out
}
/** Only an explicit, bounded right-angle parallel view is accepted. No source markup is emitted. */
export function parseChart3d(xml:string):Chart3dView|null{
 const root=parseXml(xml),plot=descendants(root,'plotArea')[0];if(!plot)return null
 const groups=plot.children.filter(n=>/Chart$/.test(n.name));if(!groups.some(g=>/3DChart$/.test(g.name)))return null
 const view:Chart3dView={kind:'',title:descendants(root,'title').flatMap(t=>descendants(t,'t').map(content)).join(''),warnings:[],series:[],rotX:0,rotY:0,gapWidth:150,gapDepth:150}
 try{
  if(groups.length!==1)throw Error('未支援 3D 組合圖')
  const g=groups[0];if(!['bar3DChart','surface3DChart'].includes(g.name))throw Error(`未支援 3D 圖表類型：${g.name}`)
  const v=descendants(root,'view3D')[0];if(!v||!['1','true'].includes(val(v,'rAngAx')))throw Error('3D 圖表需要明確正交視角 rAngAx；未支援透視')
  view.rotX=Number(val(v,'rotX','NaN'));view.rotY=Number(val(v,'rotY','NaN'))
  if(!Number.isInteger(view.rotX)||!Number.isInteger(view.rotY)||view.rotX<1||view.rotX>89||view.rotY<1||view.rotY>89)throw Error('未支援此 3D 視角；目前 rotX／rotY 限 1–89 度')
  if(['perspective','hPercent','depthPercent'].some(k=>child(v,k)))throw Error('未支援 3D perspective／hPercent／depthPercent 覆寫')
  if(descendants(g,'trendline').length||descendants(g,'errBars').length||descendants(g,'dPt').length)throw Error('未支援 3D 個別資料點、趨勢線或誤差線設定')
  for(const axis of plot.children.filter(n=>/Ax$/.test(n.name))){const scaling=child(axis,'scaling');if(axis.name==='dateAx'||child(scaling,'min')||child(scaling,'max')||child(scaling,'logBase')||val(scaling,'orientation','minMax')!=='minMax'||child(axis,'crossesAt'))throw Error('未支援 3D 日期、自訂範圍、對數、反向或交叉座標軸')}
  if(g.name==='bar3DChart'){
   if(val(g,'barDir','col')!=='col'||val(g,'grouping','clustered')!=='clustered'||val(g,'shape','box')!=='box'||descendants(g,'ser').some(s=>child(s,'shape')&&val(s,'shape')!=='box'))throw Error('未支援 3D 水平、堆疊或非 box 柱狀圖')
   view.gapWidth=Number(val(g,'gapWidth','150'));view.gapDepth=Number(val(g,'gapDepth','150'))
   if(![view.gapWidth,view.gapDepth].every(n=>Number.isFinite(n)&&n>=0&&n<=500))throw Error('3D 柱間距無效')
  }else if(!['1','true'].includes(val(g,'wireframe','0')))throw Error('未支援填色 3D 曲面；目前僅支援 wireframe 網格')
  const ss=children(g,'ser');if(ss.length>64)throw Error('spreadsheet-chart-limit');let total=0
  if(ss.some((s,i)=>child(s,'order')&&Number(val(s,'order'))!==i))throw Error('未支援 3D 非文件順序的系列排列')
  view.series=ss.map((s,i)=>{const raw=cache(child(s,'val'));total+=raw.length;if(total>2000)throw Error('spreadsheet-chart-limit');const values=raw.map(x=>{const n=Number(x);if(!x.trim()||!Number.isFinite(n)||Math.abs(n)>1e100)throw Error('3D 數值快取含無效值');return n});const tx=child(s,'tx');return {name:content(child(tx,'v'))||(tx?cache(tx).join(''):`系列 ${i+1}`),values,categories:cache(child(s,'cat'))}})
  const first=view.series[0];if(!first||view.series.some(s=>s.values.length!==first.values.length||s.categories.length!==s.values.length||s.categories.some((c,i)=>c!==first.categories[i])))throw Error('3D 圖表需要完整且一致的分類／系列矩陣')
  if(g.name==='surface3DChart'&&(ss.length<2||first.values.length<2))throw Error('3D 曲面需要至少 2 × 2 完整矩陣')
  view.kind=g.name==='bar3DChart'?'bar3D':'surface3D'
  view.warnings.push('3D 正交示意預覽；使用保存快取，非 Office 像素級重現')
 }catch(e){if(e instanceof Error&&e.message==='spreadsheet-chart-limit')throw e;view.kind='';view.series=[];view.warnings.push(e instanceof Error?e.message:'3D 圖表無效')}
 return view
}
/** Right-angle affine projection: category X and value Y stay perpendicular; series depth recedes up/right. */
export function render3d(c:Chart3dView,width:number,height:number):string{
 const w=Number.isFinite(width)?Math.max(240,Math.min(1600,width)):600,h=Number.isFinite(height)?Math.max(180,Math.min(1200,height)):400
 const out=[`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="white"/><g font-family="Arial,sans-serif" font-size="11" fill="#303846">`]
 const text=(x:number,y:number,s:string)=>out.push(`<text x="${x}" y="${y}">${esc(s.slice(0,160))}</text>`)
 text(18,22,c.title||'3D 圖表（保存的資料）')
 if(!c.kind||!c.series.length){text(18,55,c.warnings[0]||'無法預覽 3D 圖表');return out.join('')+'</g></svg>'}
 const vals=c.series.flatMap(s=>s.values),norm=Math.max(...vals.map(Math.abs))||1,lo=Math.min(0,...vals.map(v=>v/norm)),hi=Math.max(0,...vals.map(v=>v/norm)),range=hi-lo||1
 const fy=(v:number)=>(v/norm-lo)/range,n=c.series[0].values.length,ns=c.series.length
 const dx=.45*Math.sin(c.rotY*Math.PI/180),dy=.45*Math.sin(c.rotX*Math.PI/180),pw=(w-100)/(1+dx),ph=(h-125)/(1+dy)
 type P=[number,number,number]
 const project=([x,y,z]:P):[number,number]=>[55+pw*(x+z*dx),h-70-ph*(y+z*dy)]
 const path=(points:P[])=>points.map((p,i)=>`${i?'L':'M'}${project(p).map(v=>Number(v.toFixed(4))).join(',')}`).join(' ')
 const line=(points:P[],attrs='')=>out.push(`<path d="${path(points)}" fill="none" stroke="#64748b" ${attrs}/>`)
 for(let i=0;i<=4;i++){const f=i/4;line([[0,f,0],[1,f,0],[1,f,1]]);text(4,project([0,f,0])[1]+4,Number(((lo+f*range)*norm).toPrecision(3)).toString())}
 line([[0,0,0],[0,1,0]]);line([[0,0,0],[1,0,0],[1,0,1],[0,0,1],[0,0,0]])
 if(c.kind==='bar3D'){
  const cluster=1/(1+c.gapWidth/100),bar=cluster/n/ns,depth=1/(1+c.gapDepth/100),z0=(1-depth)/2,z1=z0+depth
  // All clustered bars share depth. Left-to-right painter order resolves their rightward extrusion overlap.
  for(let i=0;i<n;i++)for(let s=0;s<ns;s++){
   const v=c.series[s].values[i],x0=(i+(1-cluster)/2)/n+s*bar,x1=x0+bar*.92,y0=Math.min(fy(0),fy(v)),y1=Math.max(fy(0),fy(v)),color=colors[s%colors.length]
   const faces:{name:string;p:P[];shade:number}[]=[{name:'top',p:[[x0,y1,z0],[x1,y1,z0],[x1,y1,z1],[x0,y1,z1]],shade:.8},{name:'side',p:[[x1,y0,z0],[x1,y0,z1],[x1,y1,z1],[x1,y1,z0]],shade:.6},{name:'front',p:[[x0,y0,z0],[x1,y0,z0],[x1,y1,z0],[x0,y1,z0]],shade:1}]
   for(const face of faces)out.push(`<path data-face="${face.name}" data-value="${v}" data-series="${s}" data-category="${i}" d="${path(face.p)}Z" fill="${color}" stroke="white" stroke-width=".5"/><path d="${path(face.p)}Z" fill="black" fill-opacity="${1-face.shade}" pointer-events="none"/>`)
  }
 }else{
  // Wireframe deliberately has no opaque faces; all mesh edges remain visible, including rear edges.
  const p=(s:number,i:number):P=>[i/(n-1),fy(c.series[s].values[i]),s/(ns-1)]
  for(let s=ns-1;s>=0;s--)for(let i=0;i<n;i++){if(i+1<n)line([p(s,i),p(s,i+1)],`data-edge="category" data-series="${s}"`);if(s>0)line([p(s,i),p(s-1,i)],`data-edge="series" data-category="${i}"`);const [cx,cy]=project(p(s,i));out.push(`<circle cx="${cx}" cy="${cy}" r="2" fill="#4472c4" data-value="${c.series[s].values[i]}"><title>${esc(c.series[s].name.slice(0,100)+' / '+c.series[s].categories[i].slice(0,100))}: ${c.series[s].values[i]}</title></circle>`)}
 }
 for(let i=0;i<n&&i<24;i++){const p=project([c.kind==='bar3D'?(i+.5)/n:i/(n-1),0,0]);text(p[0]-8,p[1]+16,c.series[0].categories[i])}
 for(let s=0;s<ns&&s<12;s++){if(c.kind==='surface3D'){const p=project([1,0,s/(ns-1)]);text(p[0]+5,p[1],c.series[s].name)}else{text(55+s*110,h-35,c.series[s].name);out.push(`<rect x="${43+s*110}" y="${h-44}" width="9" height="9" fill="${colors[s%colors.length]}"/>`)}}
 text(18,h-8,'3D 正交示意；分類 →，高度＝數值'+(c.kind==='surface3D'?'，深度＝系列':''));out.push('</g></svg>');return out.join('')
}
