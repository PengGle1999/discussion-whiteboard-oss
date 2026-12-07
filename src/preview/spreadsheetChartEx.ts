import {child,children,content,descendants,parseXml,type XmlNode} from './spreadsheetXml'
import {parseMap,renderMap,type MapView} from './spreadsheetChartMap'
import {decodeMapBinary} from './spreadsheetMapBinary'
type HierarchyNode={label:string;value:number;children:HierarchyNode[]}
type Box={label:string;q1:number;median:number;q3:number;low:number;high:number;outliers:number[]}
export type ChartExView={title:string;kind:string;values:number[];labels:string[];levels:string[][];tree:HierarchyNode;bars:{start:number;end:number}[];boxes:Box[];warnings:string[];map?:MapView}
const colors=['#4472c4','#ed7d31','#70ad47','#ffc000','#5b9bd5','#8064a2']
const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!))
function level(n:XmlNode):(string|null)[]{
 const count=Number(n.attrs.ptCount);if(!Number.isInteger(count)||count<0||count>2000)throw new Error('spreadsheet-chart-limit')
 const values:(string|null)[]=Array(count).fill(null)
 for(const p of children(n,'pt')){const i=Number(p.attrs.idx);if(!Number.isInteger(i)||i<0||i>=count||values[i]!==null)throw new Error('office-format');values[i]=content(p)}return values
}
/** ChartEx caches differ from classic c:numCache. Never evaluate f references. */
export async function parseChartExAsync(xml:string):Promise<ChartExView>{
 const root=parseXml(xml),series=descendants(root,'series').filter(s=>s.attrs.layoutId==='regionMap'&&!['1','true'].includes(s.attrs.hidden))
 if(series.length===1){const caches=descendants(series[0],'geoCache');if(caches.length===1&&!child(caches[0],'clear')){
  const binary=children(caches[0],'binary');if(binary.length===1){try{const clear=await decodeMapBinary(content(binary[0]));caches[0].children=[clear]}
   catch(error){if(error instanceof Error&&error.message==='spreadsheet-map-limit')throw error;const model=parseChartEx('',root);model.warnings=['地圖二進位快取無法解壓或格式不支援；未載入外部地圖'];return model}}
 }}
 return parseChartEx('',root)
}
export function parseChartEx(xml:string,preparedRoot?:XmlNode):ChartExView{
 const root=preparedRoot??parseXml(xml),title=descendants(root,'title')[0]
 const model:ChartExView={title:title?descendants(title,'t').map(content).join(''):'',kind:'',values:[],labels:[],levels:[],tree:{label:'',value:0,children:[]},bars:[],boxes:[],warnings:[]}
 const fail=(message:string)=>{model.warnings.push(message);return model}
 const series=descendants(root,'series'),pareto=series.length===2&&series[0].attrs.layoutId==='clusteredColumn'&&series[1].attrs.layoutId==='paretoLine'&&series[1].attrs.ownerIdx==='0'&&!child(series[1],'dataId')
 if(series.length!==1&&!pareto)return fail('新版圖表多系列或組合配置尚未支援')
 if(series.some(n=>['1','true'].includes(n.attrs.hidden)))return fail('新版圖表隱藏系列配置尚未支援')
 const s=series[0],kind=s.attrs.layoutId
 if(kind==='regionMap'){
  try{model.map=parseMap(root);model.kind=kind;model.warnings.push(...model.map.warnings);return model}
  catch(error){if(error instanceof Error&&error.message==='spreadsheet-map-limit')throw error;return fail(`${error instanceof Error?error.message:'地圖快取無效'}；未載入外部地圖`)}
 }
 if(!['waterfall','funnel','treemap','sunburst','boxWhisker','clusteredColumn'].includes(kind))return fail(`新版圖表 ${kind||'未知'} 的分箱／統計配置尚未支援`)
 const id=child(s,'dataId')?.attrs.val,data=descendants(root,'data').filter(d=>d.attrs.id===id)
 if(data.length!==1)return fail('新版圖表缺少唯一內嵌資料來源')
 const nums=children(data[0],'numDim').filter(n=>n.attrs.type==='val'),cats=children(data[0],'strDim').filter(n=>n.attrs.type==='cat')
 if(nums.length!==1||children(nums[0],'lvl').length!==1)return fail('新版圖表缺少完整單一數值快取，未重新計算公式')
 const raw=level(children(nums[0],'lvl')[0]);if(!raw.length||raw.some(v=>v===null||!v.trim()||!Number.isFinite(Number(v))||Math.abs(Number(v))>1e100))return fail('新版圖表數值快取不完整，未重新計算公式')
 model.values=raw.map(Number)
 const binning=descendants(s,'binning')[0],aggregation=descendants(s,'aggregation')[0]
 if((cats.length!==1||!children(cats[0],'lvl').length)&&!(kind==='clusteredColumn'&&binning&&cats.length===0))return fail('新版圖表缺少分類快取')
 const levels=cats.length?children(cats[0],'lvl').map(level):[raw.map((_,i)=>String(i+1))];if(levels.length>16)throw new Error('spreadsheet-chart-limit')
 if(levels.some(labels=>labels.length!==raw.length||labels.some(v=>v===null||!v.trim())))return fail('新版圖表分類／階層快取不完整；不推測空白或省略的父分類')
 if(!['treemap','sunburst'].includes(kind)&&levels.length!==1)return fail('此圖表的多層分類尚未支援')
 // ChartEx level zero is the leaf level; build complete paths from root to leaf.
 model.levels=(levels as string[][]).reverse();model.labels=levels.at(-1)! as string[]
 if(kind==='clusteredColumn'){
  if(!!aggregation===!!binning)return fail('直方圖需要唯一且明確的分類彙總或分箱設定')
  if(aggregation){const groups=new Map<string,number>();model.values.forEach((v,i)=>groups.set(model.labels[i],(groups.get(model.labels[i])??0)+v));model.labels=[...groups.keys()];model.values=[...groups.values()]}
  else{
   const side=binning.attrs.intervalClosed,sizeNode=child(binning,'binSize'),countNode=child(binning,'binCount'),lo=Math.min(...model.values),hi=Math.max(...model.values)
   if(!['left','right'].includes(side)||binning.attrs.underflow!==undefined||binning.attrs.overflow!==undefined||!!sizeNode===!!countNode)return fail('直方圖自動分箱、溢位區間或未指定端點規則尚未支援')
   const requested=countNode?Number(content(countNode)):0,size=sizeNode?Number(content(sizeNode)):(hi-lo)/requested
   if(!Number.isFinite(size)||size<=0||(countNode&&(!Number.isInteger(requested)||requested<1)))return fail('直方圖分箱寬度／數量無效或所有數值相同')
   const count=countNode?requested:Math.ceil((hi-lo)/size)||1;if(!Number.isInteger(count)||count<1||count>2000)throw new Error('spreadsheet-chart-limit')
   const edges=Array.from({length:count+1},(_,i)=>lo+i*size)
   if(edges.some((v,i)=>!Number.isFinite(v)||(i>0&&v<=edges[i-1]))||edges.at(-1)!<hi)return fail('直方圖分箱邊界超出可精確表示的數值範圍')
   const bins=Array<number>(count).fill(0)
   for(const v of model.values){
    // Search the same edges shown in labels; division can round an exact edge
    // across a boundary. Clamp endpoints so the first and last bins include them.
    let low=1,high=count
    while(low<high){const mid=Math.floor((low+high)/2);if(side==='right'?v<=edges[mid]:v<edges[mid])high=mid;else low=mid+1}
    bins[low-1]++
   }
   model.values=bins;model.labels=bins.map((_,i)=>`${side==='left'||i===0?'[':'('}${edges[i]}, ${edges[i+1]}${side==='right'||i===count-1?']':')'}`)
  }
  if(pareto){if(model.values.some(v=>v<0)||!model.values.some(v=>v>0))return fail('Pareto 需要非負且總和大於零的資料');const order=model.values.map((v,i)=>({v,label:model.labels[i]})).sort((a,b)=>b.v-a.v);model.values=order.map(x=>x.v);model.labels=order.map(x=>x.label)}
 }
 if(['funnel','treemap','sunburst'].includes(kind)&&(model.values.some(v=>v<0)||!model.values.some(v=>v>0)))return fail('面積／漏斗圖需要非負且總和大於零的快取')
 if(kind==='boxWhisker'){
  const method=descendants(s,'statistics')[0]?.attrs.quartileMethod
  if(!['inclusive','exclusive'].includes(method??''))return fail('箱型圖未指定四分位數方法，未推測統計設定')
  const groups=new Map<string,number[]>();model.values.forEach((v,i)=>groups.set(model.labels[i],[...(groups.get(model.labels[i])??[]),v]))
  const median=(vs:number[])=>vs.length%2?vs[Math.floor(vs.length/2)]:(vs[vs.length/2-1]+vs[vs.length/2])/2
  for(const [label,values] of groups){if(values.length<2)return fail('箱型圖每個分類至少需要兩個完整觀測值');values.sort((a,b)=>a-b);const mid=Math.floor(values.length/2),include=values.length%2&&method==='inclusive',q1=median(values.slice(0,mid+(include?1:0))),q3=median(values.slice(mid+(values.length%2&&!include?1:0))),iqr=q3-q1,inside=values.filter(v=>v>=q1-1.5*iqr&&v<=q3+1.5*iqr);model.boxes.push({label,q1,median:median(values),q3,low:inside[0],high:inside.at(-1)!,outliers:values.filter(v=>v<q1-1.5*iqr||v>q3+1.5*iqr)})}
  model.warnings.push('箱型圖以分類快取計算中位數與四分位數，鬚線採 1.5 IQR；平均值與個別樣式未呈現')
 }
 const totals=new Set<number>();for(const n of descendants(s,'subtotals').flatMap(n=>children(n,'idx'))){const i=Number(n.attrs.val);if(!Number.isInteger(i)||i<0||i>=raw.length)return fail('瀑布圖小計索引無效');totals.add(i)}
 if(kind==='waterfall'){let sum=0;model.bars=model.values.map((v,i)=>{const start=totals.has(i)?0:sum,end=totals.has(i)?v:sum+v;sum=end;return {start,end}})}
 // Axis transforms and aggregation change semantics and cannot be safely ignored.
 if(descendants(root,'scaling').length||descendants(root,'valScaling').some(n=>Object.values(n.attrs).some(v=>v!=='auto'))||(kind!=='clusteredColumn'&&(aggregation||binning)))return fail('新版圖表特殊刻度／彙總配置尚未支援')
 if(['treemap','sunburst'].includes(kind))model.values.forEach((v,i)=>{let node=model.tree;node.value+=v;for(const labels of model.levels){const label=labels[i];let next=node.children.find(c=>c.label===label);if(!next){next={label,value:0,children:[]};node.children.push(next)}next.value+=v;node=next}})
 model.kind=pareto?'pareto':kind;model.warnings.push('新版圖表以保存快取及簡化樣式呈現；不重新計算公式')
 return model
}
/** Emit owned SVG only; source text is escaped and source markup is never copied. */
export function chartExSvg(c:ChartExView,width:number,height:number):string{
 if(c.map)return renderMap(c.map,width,height,c.title||undefined)
 const w=Math.max(240,Math.min(1600,width)),h=Math.max(180,Math.min(1200,height)),left=40,top=44,pw=w-80,ph=h-96
 const out=[`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="white"/><g font-family="Arial,sans-serif" font-size="11" fill="#303846">`]
 const text=(x:number,y:number,t:string)=>out.push(`<text x="${x}" y="${y}" text-anchor="middle">${esc(t.slice(0,120))}</text>`)
 text(w/2,24,c.title||'圖表（保存的資料）')
 if(!c.kind){text(w/2,h/2,c.warnings[0]||'未支援此新版圖表');return out.join('')+'</g></svg>'}
 const n=c.values.length
 if(c.kind==='clusteredColumn'||c.kind==='pareto'){
  const max=Math.max(0,...c.values),min=Math.min(0,...c.values),range=max-min||1,y=(v:number)=>top+ph-(v-min)/range*ph,step=pw/n,total=c.values.reduce((a,b)=>a+b,0);let sum=0;const points:string[]=[]
  text(w/2,h-10,c.kind==='pareto'?'Pareto（右軸累計百分比）':'直方圖（保存快取分箱／彙總）')
  for(let i=0;i<=4;i++){text(left-18,top+ph-i*ph/4+4,Number((min+range*i/4).toPrecision(3)).toString());if(c.kind==='pareto')text(w-20,top+ph-i*ph/4+4,`${i*25}%`)}
  c.values.forEach((v,i)=>{out.push(`<rect x="${left+i*step}" y="${Math.min(y(v),y(0))}" width="${step*.95}" height="${Math.abs(y(v)-y(0))}" fill="#4472c4"><title>${esc(c.labels[i])}: ${v}</title></rect>`);sum+=v;points.push(`${left+(i+.5)*step},${top+ph-sum/total*ph}`);if(n<=12)text(left+(i+.5)*step,top+ph+16,c.labels[i])});if(c.kind==='pareto')out.push(`<polyline points="${points.join(' ')}" fill="none" stroke="#ed7d31" stroke-width="2"/>`)
 }else if(c.kind==='boxWhisker'){
  const lo=Math.min(...c.values),hi=Math.max(...c.values),range=hi-lo||1,y=(v:number)=>top+ph-(v-lo)/range*ph,step=pw/c.boxes.length
  for(let i=0;i<=4;i++)text(left-18,top+ph-i*ph/4+4,Number((lo+range*i/4).toPrecision(3)).toString())
  c.boxes.forEach((b,i)=>{const x=left+(i+.5)*step,half=Math.min(25,step*.3);out.push(`<path d="M${x},${y(b.low)}V${y(b.high)}M${x-half},${y(b.low)}H${x+half}M${x-half},${y(b.high)}H${x+half}" fill="none" stroke="#334155"/><rect data-median="${b.median}" x="${x-half}" y="${y(b.q3)}" width="${half*2}" height="${y(b.q1)-y(b.q3)}" fill="#c7d9f5" stroke="#4472c4"><title>${esc(b.label)}: Q1 ${b.q1}, median ${b.median}, Q3 ${b.q3}</title></rect><path d="M${x-half},${y(b.median)}H${x+half}" stroke="#334155"/>`);for(const v of b.outliers)out.push(`<circle cx="${x}" cy="${y(v)}" r="3" fill="#ed7d31"><title>${v}</title></circle>`);if(c.boxes.length<=16)text(x,top+ph+18,b.label)})
 }else if(c.kind==='waterfall'){
  const min=Math.min(0,...c.bars.flatMap(b=>[b.start,b.end])),max=Math.max(0,...c.bars.flatMap(b=>[b.start,b.end])),range=max-min||1,y=(v:number)=>top+ph-(v-min)/range*ph,step=pw/n
  for(let i=0;i<=4;i++){const v=min+range*i/4;text(left-18,y(v)+4,Number(v.toPrecision(3)).toString())}
  c.bars.forEach((b,i)=>{const x=left+(i+.12)*step;out.push(`<rect data-start="${b.start}" data-end="${b.end}" x="${x}" y="${Math.min(y(b.start),y(b.end))}" width="${step*.76}" height="${Math.abs(y(b.end)-y(b.start))}" fill="${b.end>=b.start?'#4472c4':'#ed7d31'}"><title>${esc(c.labels[i])}: ${c.values[i]}</title></rect>`);if(i<n-1)out.push(`<path d="M${x+step*.76},${y(b.end)}H${left+(i+1.12)*step}" stroke="#aaa"/>`);if(n<=16)text(x+step*.38,top+ph+18,c.labels[i])})
 }else if(c.kind==='funnel'){
  const max=Math.max(...c.values);c.values.forEach((v,i)=>{const bw=pw*v/max;out.push(`<rect x="${(w-bw)/2}" y="${top+i*ph/n}" width="${bw}" height="${ph/n*.9}" fill="${colors[i%colors.length]}"><title>${esc(c.labels[i])}: ${v}</title></rect>`);if(n<=16)text(w/2,top+(i+.55)*ph/n,`${c.labels[i]}: ${v}`)})
 }else if(c.kind==='treemap'){
  const draw=(node:HierarchyNode,x:number,y:number,bw:number,bh:number,depth:number,color:number)=>{let offset=0;node.children.forEach((item,i)=>{if(!item.value)return;const fraction=item.value/node.value,vertical=depth%2===0,cw=vertical?bw*fraction:bw,ch=vertical?bh:bh*fraction,xx=x+(vertical?offset:0),yy=y+(vertical?0:offset),ci=depth===0?i:color;offset+=vertical?cw:ch
   out.push(`<rect data-depth="${depth}" data-value="${item.value}" x="${xx}" y="${yy}" width="${cw}" height="${ch}" fill="${colors[ci%colors.length]}" stroke="white"><title>${esc(item.label)}: ${item.value}</title></rect>`)
   if(item.children.length)draw(item,xx,yy,cw,ch,depth+1,ci)
   if(cw>40&&ch>22)text(xx+cw/2,yy+(item.children.length?13:ch/2),item.label)
  })};draw(c.tree,left,top,pw,ph,0,0)
 }else{
  const radius=Math.min(pw,ph)/2,cx=w/2,cy=top+ph/2,band=radius/c.levels.length
  const draw=(node:HierarchyNode,start:number,span:number,depth:number,color:number)=>{let angle=start;node.children.forEach((item,i)=>{if(!item.value)return;const sweep=span*item.value/node.value,end=angle+sweep,outer=band*(depth+1),inner=band*depth,ci=depth===0?i:color,p=(r:number,a:number)=>`${cx+r*Math.cos(a)},${cy+r*Math.sin(a)}`,title=`<title>${esc(item.label)}: ${item.value}</title>`
   // Two half arcs also represent a complete ring without a coincident-endpoint arc.
   const mid=(angle+end)/2,path=`M${p(outer,angle)}A${outer},${outer} 0 0,1 ${p(outer,mid)}A${outer},${outer} 0 0,1 ${p(outer,end)}${inner?`L${p(inner,end)}A${inner},${inner} 0 0,0 ${p(inner,mid)}A${inner},${inner} 0 0,0 ${p(inner,angle)}`:`L${cx},${cy}`}Z`
   out.push(`<path data-depth="${depth}" data-value="${item.value}" d="${path}" fill="${colors[ci%colors.length]}" stroke="white">${title}</path>`)
   if(n<=16&&sweep>.2)text(cx+(inner+outer)/2*Math.cos(mid),cy+(inner+outer)/2*Math.sin(mid),item.label)
   if(item.children.length)draw(item,angle,sweep,depth+1,ci);angle=end
  })};draw(c.tree,-Math.PI/2,Math.PI*2,0,0)
 }
 return out.join('')+'</g></svg>'
}
