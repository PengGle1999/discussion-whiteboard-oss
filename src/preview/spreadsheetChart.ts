import {parseOfPie,renderOfPie,type OfPieModel} from './spreadsheetChartOfPie'
import {readAxes,valueScale,xScale,type ChartAxis} from './spreadsheetChartAxes'
import {child,children,content,descendants,parseXml,val,type XmlNode} from './spreadsheetXml'
export type ChartSeries={name:string;values:(number|null)[];categories:string[];x:(number|null)[];sizes:(number|null)[];color:string}
export type ChartGroup={kind:string;horizontal:boolean;grouping:string;series:ChartSeries[];style?:string;axisIds:string[];valueAxis?:ChartAxis;categoryAxis?:ChartAxis}
export type ChartView={ofPie?:OfPieModel;title:string;groups:ChartGroup[];warnings:string[]}
const palette=['#4472c4','#ed7d31','#70ad47','#ffc000','#5b9bd5','#a64d79','#8064a2','#00a6a6']
const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!))
function cached(n:XmlNode|undefined):(string|null)[]{
 if(!n)return [];const cache=descendants(n,'numCache')[0]??descendants(n,'strCache')[0]??child(n,'numLit')??child(n,'strLit');if(!cache)return []
 const points=children(cache,'pt');let length=Number(val(cache,'ptCount','0'))
 for(const p of points)length=Math.max(length,Number(p.attrs.idx)+1)
 if(!Number.isInteger(length)||length<0||length>2000)throw new Error('spreadsheet-chart-limit')
 const out:(string|null)[]=Array(length).fill(null)
 for(const p of points){const i=Number(p.attrs.idx);if(Number.isInteger(i)&&i>=0&&i<length)out[i]=content(child(p,'v'))}return out
}
const numbers=(n:XmlNode|undefined)=>cached(n).map(v=>v!==null&&v.trim()!==''&&Number.isFinite(Number(v))&&Math.abs(Number(v))<=1e100?Number(v):null)
export function parseChart(xml:string):ChartView{
 const root=parseXml(xml),plot=descendants(root,'plotArea')[0],title=descendants(root,'title')[0]
 const result:ChartView={title:title?descendants(title,'t').map(content).join(''):'',groups:[],warnings:[]};let seriesCount=0
 if(!plot){result.warnings.push('圖表缺少繪圖區');return result}
 const projected=plot.children.filter(n=>n.name==='ofPieChart')
 if(projected.length){if(projected.length!==1||plot.children.filter(n=>/Chart$/.test(n.name)).length!==1)result.warnings.push('未支援複合圓餅組合圖');else result.ofPie=parseOfPie(projected[0],result.warnings)??undefined;return result}
 const supported=['barChart','lineChart','areaChart','pieChart','doughnutChart','scatterChart','bubbleChart','radarChart','stockChart']
 for(const group of plot.children.filter(n=>/Chart$/.test(n.name))){
  if(!supported.includes(group.name)){result.warnings.push(`未支援圖表類型：${group.name}`);continue}
  const series=children(group,'ser').map(s=>{
   if(++seriesCount>64)throw new Error('spreadsheet-chart-limit')
   const raw=descendants(child(s,'spPr')??{name:'',attrs:{},children:[],text:''},'srgbClr')[0]?.attrs.val
   const tx=child(s,'tx');const name=content(child(tx,'v'))||cached(tx).filter(v=>v!==null).join('')||`系列 ${seriesCount}`
   return {name,values:numbers(child(s,'val')??child(s,'yVal')),categories:cached(child(s,'cat')).map(v=>v??''),x:numbers(child(s,'xVal')),sizes:numbers(child(s,'bubbleSize')),color:raw&&/^[\da-f]{6}$/i.test(raw)?'#'+raw:palette[(seriesCount-1)%palette.length]}
  })
  if(group.name==='stockChart'&&![3,4].includes(series.length))result.warnings.push('股票圖需要高／低／收盤或開／高／低／收盤資料')
  if(series.some(s=>!s.values.some(v=>v!==null)))result.warnings.push('部分圖表系列沒有保存數值快取，未重新計算公式')
  if(descendants(group,'trendline').length||descendants(group,'errBars').length)result.warnings.push('趨勢線／誤差線未呈現')
  if(group.name==='bubbleChart'&&series.some(s=>s.values.some((v,i)=>v!==null&&s.sizes[i]==null)))result.warnings.push('泡泡圖缺少大小快取的資料點不呈現')
  if(group.name==='bubbleChart'&&series.some(s=>s.sizes.some(v=>v!==null&&v<0)))result.warnings.push('負值泡泡大小目前不呈現')
  if(['scatterChart','bubbleChart'].includes(group.name)&&series.some(s=>s.values.some((v,i)=>v!==null&&s.x[i]==null)))result.warnings.push('散佈／泡泡圖缺少 X 數值快取的資料點不呈現')
  result.groups.push({axisIds:children(group,'axId').map(n=>n.attrs.val),style:val(group,'scatterStyle',val(group,'radarStyle','standard')),kind:group.name.replace('Chart',''),horizontal:val(group,'barDir')==='bar',grouping:val(group,'grouping','standard'),series})
 }
 if(result.groups.length>1&&result.groups.some(g=>g.horizontal||['pie','doughnut','radar'].includes(g.kind))){result.warnings.push('此組合圖座標系尚未支援，未繪製以避免資料錯位');result.groups=[]}
 try{readAxes(plot,result.groups)}catch(error){result.warnings.push(error instanceof Error?error.message:'座標軸無效，未繪製');result.groups=[]}
 if(!result.groups.length&&!result.warnings.length)result.warnings.push('未支援此圖表格式')
 return result
}
/** Emits only our own SVG vocabulary and escaped cached labels. No source XML is copied. */
export function chartSvg(chart:ChartView,width:number,height:number):string{
 if(chart.ofPie)return renderOfPie(chart.ofPie,width,height,chart.title)
 const w=Math.max(240,Math.min(1600,width)),h=Math.max(180,Math.min(1200,height)),left=58,top=42,right=w-(chart.groups.some(g=>g.valueAxis?.position==='r')?58:24),bottom=h-64,pw=right-left,ph=bottom-top
 const all=chart.groups.flatMap(g=>g.series),out=[`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="white"/><g font-family="Arial,sans-serif" font-size="11" fill="#303846">`]
 const text=(x:number,y:number,t:string,anchor='middle')=>out.push(`<text x="${x}" y="${y}" text-anchor="${anchor}">${esc(t.slice(0,100))}</text>`)
 const line=(x:number,y:number,x2:number,y2:number,color='#ddd')=>out.push(`<path d="M${x},${y}L${x2},${y2}" fill="none" stroke="${color}"/>`)
 text(w/2,24,chart.title||'圖表（保存的資料）')
 const polar=chart.groups.every(g=>['pie','doughnut','radar'].includes(g.kind))
 const globalScale=valueScale(chart.groups),min=globalScale.min,max=globalScale.max
 const bubbleMax=Math.max(1,...chart.groups.filter(g=>g.kind==='bubble').flatMap(g=>g.series.flatMap(s=>s.sizes.map(v=>Math.abs(v??0)))))
 const horizontal=chart.groups.length===1&&chart.groups[0].horizontal
 const drawn=new Set<string>()
 for(const g of chart.groups){
  if(polar)break
  const key=g.valueAxis?.id??'default';if(drawn.has(key))continue;drawn.add(key)
  const scale=valueScale(chart.groups.filter(p=>(p.valueAxis?.id??'default')===key),g.valueAxis)
  const secondary=g.valueAxis?.position===(horizontal?'t':'r')
  for(const v of scale.ticks){const f=scale.fraction(v),label=Number(v.toPrecision(4)).toString();if(horizontal){const px=left+f*pw;if(!secondary)line(px,top,px,bottom);text(px,secondary?top-8:bottom+16,label)}else{const py=bottom-f*ph;if(!secondary)line(left,py,right,py);text(secondary?right+6:left-6,py+4,label,secondary?'start':'end')}}
 }
 const drawnX=new Set<string>()
 for(const g of chart.groups.filter(g=>['scatter','bubble'].includes(g.kind))){const key=g.categoryAxis?.id??'default';if(drawnX.has(key))continue;drawnX.add(key);const scale=xScale(chart.groups.filter(p=>(p.categoryAxis?.id??'default')===key),g.categoryAxis);for(const v of scale.ticks)text(left+scale.fraction(v)*pw,g.categoryAxis?.position==='t'?top-8:bottom+16,Number(v.toPrecision(4)).toString())}
 out.push(`<defs><clipPath id="chart-plot"><rect x="${left}" y="${top}" width="${pw}" height="${ph}"/></clipPath></defs>`)
 const layers=chart.groups.slice().sort((a,b)=>Number(a.kind==='line')-Number(b.kind==='line'))
 const labeled=new Set<string>()
 for(const g of layers){
  const vs=valueScale(chart.groups.filter(p=>p.valueAxis?.id===g.valueAxis?.id),g.valueAxis),xs=xScale(chart.groups.filter(p=>p.categoryAxis?.id===g.categoryAxis?.id),g.categoryAxis)
  const y=(v:number)=>bottom-vs.fraction(v)*ph,hx=(v:number)=>left+vs.fraction(v)*pw,xx=(v:number)=>left+xs.fraction(v)*pw
  const n=Math.max(1,...g.series.map(s=>s.values.length)),step=(horizontal?ph:pw)/n,stacked=['stacked','percentStacked'].includes(g.grouping),positive=Array(n).fill(0),negative=Array(n).fill(0)
  const totals=Array.from({length:n},(_,i)=>g.series.reduce((sum,s)=>sum+Math.abs(s.values[i]??0),0))
  const index=(i:number)=>g.categoryAxis?.reverse?n-1-i:i
  const cx=(i:number)=>left+(index(i)+.5)*pw/n
  if(g.kind==='stock'){
   if(![3,4].includes(g.series.length)){text(w/2,h/2,'股票圖需要高／低／收盤或開／高／低／收盤資料');continue}
   const offset=g.series.length===4?1:0
   out.push('<g clip-path="url(#chart-plot)">')
   for(let i=0;i<n;i++){const high=g.series[offset].values[i],low=g.series[offset+1].values[i],close=g.series[offset+2].values[i],open=offset?g.series[0].values[i]:null;if(high==null||low==null||close==null)continue;const x=cx(i),half=Math.min(12,step*.25);line(x,y(high),x,y(low),'#334155');if(open!=null)out.push(`<rect x="${x-half}" y="${Math.min(y(open),y(close))}" width="${half*2}" height="${Math.max(1,Math.abs(y(open)-y(close)))}" fill="${close>=open?'#fff':'#334155'}" stroke="#334155"/>`);else line(x,y(close),x+half,y(close),'#334155')}
   out.push('</g>')
   for(let i=0;i<n&&n<=24;i++)text(cx(i),g.categoryAxis?.position==='t'?top-8:bottom+16,g.series[0].categories[i]||String(i+1));continue
  }
  if(['pie','doughnut'].includes(g.kind)){
   // Multiple doughnut series are concentric rings; pie has a single data series.
   const sets=g.kind==='pie'?g.series.slice(0,1):g.series,radius=Math.min(pw,ph)*.43,mx=(left+right)/2,my=(top+bottom)/2
   sets.forEach((s,si)=>{const total=s.values.reduce<number>((sum,v)=>sum+Math.abs(v??0),0);if(!total)return;let angle=-Math.PI/2
    const band=radius*.75/sets.length,outer=g.kind==='doughnut'?radius-si*band:radius,inner=g.kind==='doughnut'?outer-band*.85:0
    s.values.forEach((v,i)=>{const fraction=Math.abs(v??0)/total;if(!fraction)return;const end=angle+fraction*Math.PI*2,mid=(angle+end)/2,c=palette[i%palette.length]
     if(fraction>=.999999)out.push(`<circle cx="${mx}" cy="${my}" r="${outer}" fill="${c}"/>${inner?`<circle cx="${mx}" cy="${my}" r="${inner}" fill="white"/>`:''}`)
     else{const a=(r:number,t:number)=>`${mx+r*Math.cos(t)},${my+r*Math.sin(t)}`;out.push(`<path d="M${a(outer,angle)} A${outer},${outer} 0 ${fraction>.5?1:0},1 ${a(outer,end)} ${inner?`L${a(inner,end)} A${inner},${inner} 0 ${fraction>.5?1:0},0 ${a(inner,angle)}`:`L${mx},${my}`} Z" fill="${c}" stroke="white"/>`)}
     if(si===0&&n<=12)text(mx+(outer+15)*Math.cos(mid),my+(outer+15)*Math.sin(mid),s.categories[i]||String(i+1));angle=end
    })
   });continue
  }
  if(g.kind==='radar'){
   const radius=Math.min(pw,ph)*.43,mx=(left+right)/2,my=(top+bottom)/2,point=(i:number,r:number)=>[mx+r*Math.sin(i/n*Math.PI*2),my-r*Math.cos(i/n*Math.PI*2)]
   for(let i=0;i<n;i++){const p=point(i,radius);line(mx,my,p[0],p[1]);if(n<=20)text(...point(i,radius+15) as [number,number],g.series[0]?.categories[i]||String(i+1))}
   for(const s of g.series){const points=s.values.map((v,i)=>v===null?null:point(i,Math.max(0,(v-min)/(max-min))*radius));out.push(`<path d="${points.filter(p=>p!==null).map((p,i)=>`${i?'L':'M'}${p![0]},${p![1]}`).join(' ')}Z" fill="${s.color}" fill-opacity=".12" stroke="${s.color}" stroke-width="2"/>`)}continue
  }
  out.push('<g clip-path="url(#chart-plot)">')
  g.series.forEach((s,si)=>{
   const points:({x:number;y:number;base:number}|null)[]=s.values.map((raw,i)=>{
    if(raw===null||(g.kind==='bubble'&&(s.sizes[i]==null||s.sizes[i]!<=0))||(['scatter','bubble'].includes(g.kind)&&s.x[i]==null))return null;const v=g.grouping==='percentStacked'?(totals[i]?raw/totals[i]:0):raw,base=stacked?(v>=0?positive[i]:negative[i]):vs.baseline
    if(stacked){if(v>=0)positive[i]+=v;else negative[i]+=v}
    if(g.kind==='bar'){
     const thickness=step*.75/(stacked?1:g.series.length),offset=step*.125+(stacked?0:si*thickness)
     out.push(horizontal?`<rect x="${Math.min(hx(base),hx((stacked?base+v:v)))}" y="${top+index(i)*step+offset}" width="${Math.abs(hx((stacked?base+v:v))-hx(base))}" height="${thickness}" fill="${s.color}"/>`:`<rect x="${left+index(i)*step+offset}" y="${Math.min(y(base),y((stacked?base+v:v)))}" width="${thickness}" height="${Math.abs(y((stacked?base+v:v))-y(base))}" fill="${s.color}"/>`)
    }
    return {x:['scatter','bubble'].includes(g.kind)?xx(s.x[i]!):cx(i),y:y((stacked?base+v:v)),base:y(base)}
   })
   if(g.kind==='line'||g.kind==='area'||(g.kind==='scatter'&&['line','lineMarker','smooth','smoothMarker'].includes(g.style??''))){
    const segments:NonNullable<typeof points[number]>[][]=[[]];for(const p of points){if(p)segments.at(-1)!.push(p);else segments.push([])}
    for(const ps of segments.filter(p=>p.length)){const path=ps.map((p,i)=>`${i?'L':'M'}${p.x},${p.y}`).join(' ');out.push(`<path d="${path}${g.kind==='area'?ps.slice().reverse().map(p=>` L${p.x},${p.base}`).join('')+' Z':''}" fill="${g.kind==='area'?s.color:'none'}" fill-opacity=".4" stroke="${s.color}" stroke-width="2"/>`)}
   }
   if(['line','scatter','bubble'].includes(g.kind)){const maxSize=bubbleMax;for(let i=0;i<points.length;i++){const p=points[i];if(p)out.push(`<circle cx="${p.x}" cy="${p.y}" r="${g.kind==='bubble'?Math.max(2,Math.sqrt(Math.abs(s.sizes[i]??0)/maxSize)*20):3}" fill="${s.color}" fill-opacity=".8"/>`)}}
  })
  out.push('</g>')
  if(!['scatter','bubble'].includes(g.kind)&&n<=24&&!labeled.has(g.categoryAxis?.position??'')){labeled.add(g.categoryAxis?.position??'');for(let i=0;i<n;i++){const label=g.series[0]?.categories[i]||String(i+1);if(horizontal)text(g.categoryAxis?.position==='r'?right+6:left-6,top+(index(i)+.5)*step+4,label,g.categoryAxis?.position==='r'?'start':'end');else text(cx(i),g.categoryAxis?.position==='t'?top-8:bottom+16,label)}}
 }
 const legend=chart.groups.length===1&&['pie','doughnut'].includes(chart.groups[0].kind)?(all[0]?.values??[]).map((_,i)=>({name:all[0].categories[i]||String(i+1),color:palette[i%palette.length]})):all
 let legendX=left;for(const s of legend.slice(0,8)){out.push(`<rect x="${legendX}" y="${h-28}" width="9" height="9" fill="${s.color}"/>`);text(legendX+13,h-19,s.name.slice(0,18),'start');legendX+=Math.min(150,26+s.name.length*6);if(legendX>w-100)break}
 if(!all.length){text(w/2,h/2,'此圖表目前無法完整預覽');text(w/2,h/2+22,chart.warnings[0]||'')}
 out.push('</g></svg>');return out.join('')
}
