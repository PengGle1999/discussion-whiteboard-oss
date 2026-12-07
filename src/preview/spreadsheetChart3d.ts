import {fitTrend} from './spreadsheetTrend'
import {child,children,content,descendants,parseXml,val,type XmlNode} from './spreadsheetXml'
type Shape='box'|'cylinder'|'cone'|'pyramid'|'coneToMax'|'pyramidToMax'
type Series3d={line:boolean;secondary:boolean;trend?:{model:string;points:ReturnType<typeof fitTrend>};error?:{plus:number[];minus:number[]};name:string;values:number[];categories:string[];shape:Shape;explosions:number[];pointColors:(string|undefined)[]}
export type Chart3dView={kind:''|'bar3D'|'surface3D'|'surface'|'line3D'|'area3D'|'pie3D';title:string;warnings:string[];series:Series3d[];rotX:number;rotY:number;gapWidth:number;gapDepth:number;horizontal:boolean;grouping:string;wireframe:boolean;rightAngle:boolean;perspective:number;hPercent:number;depthPercent:number;axis?:{min?:number;max?:number;log?:number;reverse:boolean};reverseCategories?:boolean;reverseSeries?:boolean;dates?:number[];ticks?:{x:number;label:string}[];secondary?:{min?:number;max?:number;reverse:boolean};divisor?:number;crossing?:number}
const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!))
const colors=['#4472c4','#ed7d31','#70ad47','#a64d79','#00a6a6']
const contourColors=['#334155','#1d4ed8','#0f766e','#7c3aed','#a21caf','#9a3412','#b91c1c']
const bands=['#eff3ff','#c6dbef','#9ecae1','#6baed6','#4292c6','#2171b5','#08519c','#08306b']
function cache(n:XmlNode|undefined):string[]{
 if(!n)throw Error('3D 圖表缺少完整內嵌快取，未計算公式')
 const caches=['numCache','strCache','numLit','strLit'].flatMap(t=>descendants(n,t));if(caches.length!==1)throw Error('3D 圖表缺少單一完整內嵌快取')
 const c=caches[0],count=Number(val(c,'ptCount','NaN'));if(count>2000)throw Error('spreadsheet-chart-limit')
 if(!Number.isInteger(count)||count<1)throw Error('3D 快取點數無效')
 const points=children(c,'pt'),out=Array<string>(count),seen=new Set<number>()
 for(const p of points){const i=Number(p.attrs.idx);if(!Number.isInteger(i)||i<0||i>=count||seen.has(i))throw Error('3D 快取索引缺失或重複');seen.add(i);out[i]=content(child(p,'v'))}
 if(seen.size!==count)throw Error('3D 圖表快取不完整');return out
}
const numeric=(n:XmlNode|undefined,key:string,fallback:number,min:number,max:number)=>{const token=val(n,key,String(fallback)),x=Number(token);if(!/^[+-]?\d+$/.test(token)||!Number.isInteger(x)||x<min||x>max)throw Error(`3D ${key} 無效`);return x}
const boolean=(n:XmlNode|undefined,key:string,fallback:boolean)=>{const v=val(n,key,fallback?'1':'0');if(!['1','0','true','false'].includes(v))throw Error(`3D ${key} 無效`);return v==='1'||v==='true'}
/** Bounded cached-data schematic, never source SVG or formula evaluation. */
export function parseChart3d(xml:string,date1904=false):Chart3dView|null{
 const root=parseXml(xml),plot=descendants(root,'plotArea')[0];if(!plot)return null
 const groups=plot.children.filter(n=>/Chart$/.test(n.name));if(!groups.some(g=>/3DChart$/.test(g.name)||g.name==='surfaceChart'))return null
 const view:Chart3dView={kind:'',title:descendants(root,'title').flatMap(t=>descendants(t,'t').map(content)).join(''),warnings:[],series:[],rotX:15,rotY:20,gapWidth:150,gapDepth:150,horizontal:false,grouping:'standard',wireframe:false,rightAngle:false,perspective:30,hPercent:100,depthPercent:100}
 try{
  const columns=groups.find(g=>g.name==='bar3DChart')
  const columnLine=groups.length===2&&columns&&val(columns,'barDir','col')==='col'&&['standard','clustered'].includes(val(columns,'grouping','clustered'))&&groups.some(g=>g.name==='line3DChart'&&val(g,'grouping','standard')==='standard')
  if(columnLine&&groups[0]!==columns)groups.reverse()
  const mixed=columnLine||groups.length===2&&new Set(groups.map(g=>g.name)).size===2&&groups.every(g=>['area3DChart','line3DChart'].includes(g.name)&&val(g,'grouping','standard')==='standard')
  const axes=children(plot,'valAx')
  const bindings=groups.map(group=>children(group,'axId').map(x=>x.attrs.val))
  const axisFor=(i:number)=>axes.filter(axis=>bindings[i].includes(val(axis,'axId')))
  const dual=mixed&&axes.length===2
  if(dual){
   if(axes.some(a=>child(child(a,'scaling'),'logBase')))throw Error('雙軸組合限線性數值軸')
   const ids=axes.map(axis=>val(axis,'axId'))
   const common=bindings.map(row=>row.filter(id=>!ids.includes(id)).sort().join(','))
   if(!common[0]||common[0]!==common[1]||axisFor(0).length!==1||axisFor(1).length!==1||axisFor(0)[0]===axisFor(1)[0])throw Error('雙軸組合需要共用分類與獨立數值軸')
  }else if(mixed&&bindings[0].join(',')!==bindings[1].join(','))throw Error('軸對應不一致')
  if(groups.length!==1&&!mixed)throw Error('未支援 3D 組合圖')
  const g=groups[0];if(!['bar3DChart','surface3DChart','surfaceChart','line3DChart','area3DChart','pie3DChart'].includes(g.name))throw Error(`未支援 3D 圖表類型：${g.name}`)
  const v=descendants(root,'view3D')[0]
  view.rotX=numeric(v,'rotX',15,-90,90);view.rotY=numeric(v,'rotY',20,0,360);view.perspective=numeric(v,'perspective',30,0,240);view.hPercent=numeric(v,'hPercent',100,5,500);view.depthPercent=numeric(v,'depthPercent',100,20,2000);view.rightAngle=boolean(v,'rAngAx',false)

  for(const axis of plot.children.filter(n=>/Ax$/.test(n.name))){
   const scaling=child(axis,'scaling'),orientation=val(scaling,'orientation','minMax');if(!['minMax','maxMin'].includes(orientation))throw Error('3D 軸方向無效')
   if(axis.name==='dateAx'){
    if(!['line3DChart','area3DChart'].includes(g.name))throw Error('日期軸限折線或面積圖')
    view.reverseCategories=orientation==='maxMin'
   }
   const secondary=dual&&axis===axisFor(1)[0]
   if(secondary&&(child(axis,'dispUnits')||child(axis,'crossesAt')))throw Error('次軸未支援單位或自訂交叉')
   if(child(axis,'crossesAt')||child(axis,'dispUnits')){
    if(axis.name!=='valAx'||g.name.startsWith('surface'))throw Error('未支援此軸的交叉或單位')
    const secondary=dual&&axis===axisFor(1)[0]
   if(secondary&&(child(axis,'dispUnits')||child(axis,'crossesAt')))throw Error('次軸未支援單位或自訂交叉')
   if(child(axis,'crossesAt')){
     const x=Number(val(axis,'crossesAt','NaN'))
     if(!Number.isFinite(x)||Math.abs(x)>1e100)throw Error('交叉位置無效')
     view.crossing=x
    }
    const u=child(axis,'dispUnits')
    if(u){
     const units=new Map(Object.entries({hundreds:100,thousands:1e3,tenThousands:1e4,hundredThousands:1e5,millions:1e6,tenMillions:1e7,hundredMillions:1e8,billions:1e9,trillions:1e12}))
     const d=child(u,'builtInUnit')?units.get(val(u,'builtInUnit')):Number(val(u,'custUnit'))
     if(!d||d<1e-100||d>1e100||Boolean(child(u,'builtInUnit'))===Boolean(child(u,'custUnit')))throw Error('顯示單位無效')
     view.divisor=d
    }
   }
   const number=(key:string)=>{const raw=val(scaling,key);if(!raw)return undefined;const v=Number(raw);if(!Number.isFinite(v)||Math.abs(v)>1e100)throw Error('3D 軸數值無效');return v}
   if(secondary){
    const min=number('min'),max=number('max')
    if(number('logBase')!==undefined||(min!==undefined&&max!==undefined&&min>=max))throw Error('次軸範圍無效或非線性')
    view.secondary={min,max,reverse:orientation==='maxMin'}
   }else if(axis.name==='valAx'){if(view.axis)throw Error('未支援 3D 多數值軸');view.axis={min:number('min'),max:number('max'),log:number('logBase'),reverse:orientation==='maxMin'}}
   else {if(['min','max','logBase'].some(k=>child(scaling,k)))throw Error('未支援 3D 分類軸數值範圍');if(axis.name==='catAx')view.reverseCategories=orientation==='maxMin';if(axis.name==='serAx')view.reverseSeries=orientation==='maxMin'}
  }
  view.grouping=val(g,'grouping',g.name==='bar3DChart'?'clustered':'standard');if(!['standard','clustered','stacked','percentStacked'].includes(view.grouping)||(g.name!=='bar3DChart'&&view.grouping==='clustered'))throw Error('未支援 3D grouping')
  const dir=val(g,'barDir','col');if(!['col','bar'].includes(dir))throw Error('3D barDir 無效');view.horizontal=dir==='bar'
  view.gapWidth=numeric(g,'gapWidth',150,0,500);view.gapDepth=numeric(g,'gapDepth',150,0,500);view.wireframe=boolean(g,'wireframe',false)
  const source=groups.flatMap(group=>children(group,'ser')),orders=source.map((s,i)=>numeric(s,'order',i,0,65535));if(new Set(orders).size!==orders.length)throw Error('3D 系列排序重複');const ss=source.map((s,i)=>({s,order:orders[i]})).sort((a,b)=>a.order-b.order).map(x=>x.s);if(ss.length>64)throw Error('spreadsheet-chart-limit');let total=0
  view.series=ss.map((s,i)=>{const shape=val(s,'shape',val(g,'shape','box'));if(!['box','cylinder','cone','pyramid','coneToMax','pyramidToMax'].includes(shape))throw Error('未支援 3D shape');const raw=cache(child(s,'val'));total+=raw.length;if(total>2000)throw Error('spreadsheet-chart-limit');const values=raw.map(x=>{const n=Number(x);if(!x.trim()||!Number.isFinite(n)||Math.abs(n)>1e100)throw Error('3D 數值快取含無效值');return n});const explosions=Array(values.length).fill(numeric(s,'explosion',0,0,400)),pointColors:(string|undefined)[]=Array(values.length),seenPoints=new Set<number>();for(const pt of children(s,'dPt')){const index=numeric(pt,'idx',-1,0,values.length-1);if(seenPoints.has(index))throw Error('3D 資料點重複');seenPoints.add(index);explosions[index]=numeric(pt,'explosion',explosions[index],0,400);const style=child(pt,'spPr'),fill=child(style,'solidFill'),rgb=child(fill,'srgbClr');if(style&&(!rgb||!/^([0-9a-f]{6})$/i.test(rgb.attrs.val)||style.children.some(n=>n.name!=='solidFill'&&!(n.name==='ln'&&!Object.keys(n.attrs).some(k=>!k.startsWith('xmlns'))&&n.children.every(c=>c.name==='prstDash'&&c.attrs.val==='solid'&&!c.children.length)))||fill!.children.length!==1||rgb.children.length))throw Error('未支援 3D 資料點樣式');if(rgb)pointColors[index]='#'+rgb.attrs.val}if(g.name!=='pie3DChart'&&(explosions.some(x=>x!==0)||(g.name!=='bar3DChart'&&pointColors.some(Boolean))))throw Error('不支援此資料點樣式');const tx=child(s,'tx')
   const line=groups.some(group=>group.name==='line3DChart'&&group.children.includes(s))
   const trend=child(s,'trendline'),err=child(s,'errBars')
   if((trend||err)&&(!line||view.grouping!=='standard'||view.axis?.log||child(plot,'dateAx')))throw Error('趨勢與誤差線限一般線性折線圖')
   if(trend&&(children(s,'trendline').length!==1||trend.children.some(x=>!['trendlineType','spPr','name','order','period','dispEq','dispRSqr'].includes(x.name))))throw Error('未支援趨勢線配置')
   const model=val(trend,'trendlineType')
   const fitted=trend?{model,points:fitTrend(values,model,numeric(trend,'order',2,2,6),numeric(trend,'period',2,2,2000))}:undefined
   let error
   if(err){
    const type=val(err,'errValType'),dir=val(err,'errBarType','both')
    if(children(s,'errBars').length!==1||val(err,'errDir','y')!=='y'||!['cust','fixedVal'].includes(type)||!['both','plus','minus'].includes(dir))throw Error('未支援誤差線配置')
    const side=(key:string)=>{
     if(dir!=='both'&&key!==dir)return values.map(()=>0)
     const data=type==='cust'?cache(child(err,key)):values.map(()=>val(err,'val'))
     if(data.length!==values.length||data.some(x=>!x.trim()||!(Number(x)>=0&&Number(x)<=1e100)))throw Error('誤差值無效或長度不符')
     return data.map(Number)
    }
    error={plus:side('plus'),minus:side('minus')}
   }
   return {line,secondary:dual&&groups[1].children.includes(s),trend:fitted,error,name:content(child(tx,'v'))||(tx?cache(tx).join(''):`系列 ${i+1}`),values,categories:cache(child(s,'cat')),shape:shape as Shape,explosions,pointColors}})
  const first=view.series[0];if(!first||view.series.some(s=>s.values.length!==first.values.length||s.categories.length!==s.values.length||s.categories.some((c,i)=>c!==first.categories[i])))throw Error('3D 圖表需要完整且一致的分類／系列矩陣')
  if(g.name.startsWith('surface')&&(ss.length<2||first.values.length<2))throw Error('3D 曲面需要至少 2 × 2 完整矩陣')
  if(g.name==='pie3DChart'&&(ss.length!==1||first.values.some(x=>x<0)||!first.values.some(x=>x>0)))throw Error('未支援多系列、負值或全零 3D 圓餅圖')
  if(child(plot,'dateAx')){
   const dates=first.categories.map(Number)
   if(dates.some((v,i)=>!first.categories[i].trim()||!Number.isInteger(v)||v<0||v>(date1904?2957003:2958465)||(i>0&&v<=dates[i-1])))throw Error('日期軸需要遞增的整日序號')
   view.dates=dates
   for(const series of view.series)series.categories=dates.map(v=>!date1904&&v===60?'1900-02-29':new Date(Date.UTC(date1904?1904:1899,date1904?0:11,date1904?1:31)+(v-(!date1904&&v>60?1:0))*86400000).toISOString().slice(0,10))
  }
  if(view.dates){
   const axis=child(plot,'dateAx'),base=val(axis,'baseTimeUnit','days'),major=val(axis,'majorTimeUnit',base)
   if(!['days','months','years'].includes(base)||!['days','months','years'].includes(major))throw Error('日期單位無效')
   if(major!=='days'){
    // Retain intra-month positions, even when labels only show years.
    const calendar=first.categories.map(date=>{
     const [y,m,d]=date.split('-').map(Number)
     const days=y===1900&&m===2?29:new Date(Date.UTC(y,m,0)).getUTCDate()
     const month=m-1+(d-1)/days
     return major==='years'?y+month/12:y*12+month
    })
    view.dates=calendar
    const start=calendar[0],span=calendar[calendar.length-1]-start
    const step=Number(val(axis,'majorUnit','1'))
    if(!Number.isInteger(step)||step<1||step>120000)throw Error('日期主刻度無效')
    const stride=step*Math.max(1,Math.ceil(span/(step*5)))
    view.ticks=[]
    for(let k=0;k<=span+1e-8;k+=stride){
     const v=Math.floor(start)+k,label=major==='years'?String(v):Math.floor(v/12)+'-'+String(v%12+1).padStart(2,'0')
     view.ticks.push({x:k/(span||1),label})
    }
   }
  }
  if(view.grouping==='percentStacked'&&view.series.some(s=>s.values.some(x=>x<0)))view.warnings.push('正負值分開堆疊，分母為分類內絕對值總和')
  if(view.axis){const a=view.axis;if(a.min!==undefined&&a.max!==undefined&&a.min>=a.max)throw Error('3D 軸上下限無效');if(a.log!==undefined&&(a.log<2||a.log>1000||[a.min,a.max].some(v=>v!==undefined&&v<=0)||view.series.some(s=>s.values.some(v=>v<=0))||['stacked','percentStacked'].includes(view.grouping)))throw Error('3D 對數軸需要非堆疊正值');if(a.log!==undefined&&(view.crossing??1)<=0)throw Error('對數交叉值須為正')}
  view.kind=g.name.replace('Chart','') as Chart3dView['kind']
  view.warnings.push('簡化幾何預覽；使用保存快取，非 Office 像素級重現；字型、材質、光照與標籤樣式簡化')
  if(g.name.startsWith('surface'))view.warnings.push('曲面以三角形線性內插及等距色帶簡化；不重現 Office 色帶格式')
 }catch(e){if(e instanceof Error&&e.message==='spreadsheet-chart-limit')throw e;view.kind='';view.series=[];view.warnings.push(e instanceof Error?e.message:'3D 圖表無效')}
 return view
}
type P=[number,number,number]
/** Polygon painter projection. Dimensions are applied before a bounded perspective divide. */
export function render3d(c:Chart3dView,width:number,height:number):string{
 const w=Number.isFinite(width)?Math.max(240,Math.min(1600,width)):600,h=Number.isFinite(height)?Math.max(180,Math.min(1200,height)):400
 const out=[`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="white"/><g font-family="Arial,sans-serif" font-size="11" fill="#303846">`]
 const text=(x:number,y:number,s:string)=>out.push(`<text x="${x}" y="${y}">${esc(s.slice(0,160))}</text>`)
 text(18,22,c.title||'圖表（保存的資料）')
 if(!c.kind||!c.series.length){text(18,55,c.warnings[0]||'無法預覽 3D 圖表');return out.join('')+'</g></svg>'}
 const n=c.series[0].values.length,ns=c.series.length,vals=c.series.flatMap(s=>s.values),norm=c.axis?.log!==undefined?1:Math.max(...vals.map(Math.abs),...c.series.flatMap(s=>s.error?[...s.error.plus,...s.error.minus]:[]))||1
 // Percentages have independent category denominators: a large unrelated category must not underflow a small one.
 const denominators=Array.from({length:n},(_,i)=>c.grouping==='percentStacked'?(Math.max(...c.series.map(s=>Math.abs(s.values[i])))||1):norm)
 const values=c.series.map(s=>s.values.map((v,i)=>v/denominators[i])),starts=values.map(s=>s.map(()=>0)),ends=values.map(s=>s.slice()),stacked=['stacked','percentStacked'].includes(c.grouping)
 for(let i=0;i<n;i++){let positive=0,negative=0;const total=values.reduce((a,s)=>a+Math.abs(s[i]),0)||1;for(let s=0;s<ns;s++){let v=values[s][i];if(c.grouping==='percentStacked')v/=total;if(stacked){starts[s][i]=v>=0?positive:negative;ends[s][i]=starts[s][i]+v;if(v>=0)positive+=v;else negative+=v}}}
 const unit=c.grouping==='percentStacked'?1:norm,log=c.axis?.log!==undefined
 const limits=(secondary:boolean)=>{
  const series=c.series.filter(s=>Boolean(s.secondary)===secondary)
  const low=series.flatMap(s=>s.values.map((v,i)=>v-(s.error?.minus[i]??0)))
  const high=series.flatMap(s=>s.values.map((v,i)=>v+(s.error?.plus[i]??0)))
  const fitted=series.flatMap(s=>s.trend?.points.map(p=>p.y)??[])
  return [Math.min(0,...low,...fitted),Math.max(0,...high,...fitted)]
 }
 const [lower,upper]=limits(false)
 const simple=!stacked&&!log
 const lo=c.axis?.min!==undefined?c.axis.min/unit:log?Math.min(...values.flat()):simple?lower/unit:Math.min(0,...starts.flat(),...ends.flat())
 const hi=c.axis?.max!==undefined?c.axis.max/unit:simple?upper/unit:Math.max(0,...ends.flat()),top=hi===lo?hi+(log?hi:1):hi
 const [low2,high2]=limits(true),min2=c.secondary?.min??low2,max2=c.secondary?.max??(high2===min2?min2+1:high2)
 if(c.secondary&&max2<=min2)throw Error('次軸上下限無效')
 const transform=(v:number)=>log?Math.log(v===0?lo:v):v,a=transform(lo),range=transform(top)-a,fy=(v:number)=>{const f=(transform(v)-a)/range;return c.axis?.reverse?1-f:f}
 const at=(s:number,v:number)=>{
  if(!c.series[s].secondary)return fy(v)
  const fraction=(v*norm-min2)/(max2-min2)
  return c.secondary?.reverse?1-fraction:fraction
 }
 if(!Number.isFinite(range)||range<=0||ends.some((row,s)=>row.some(v=>!Number.isFinite(at(s,v))||Math.abs(at(s,v))>1e6)))throw Error('spreadsheet-chart-limit')
 out.push(`<g data-axis-min="${lo*unit}" data-axis-max="${top*unit}">`)
 const rx=c.rotX*Math.PI/180,ry=c.rotY*Math.PI/180,sy=c.hPercent/100,sz=c.depthPercent/100
 // Positive camera depth means nearer: positive elevation approaches the top (+Y), and Z recedes at zero elevation.
 // Perspective magnification and ascending far-to-near painter order use this same convention.
 const camera=([x,y,z]:P):P=>{if(c.reverseCategories)x=1-x;if(c.reverseSeries)z=1-z;if(c.kind==='surface')return [x-.5,z-.5,0];x-=.5;y=(y-.5)*sy;z=(z-.5)*sz;if(c.rightAngle)return [x*(Math.cos(ry)<0?-1:1)+z*.45*Math.sin(ry),y+z*.45*Math.sin(rx),-z*Math.cos(ry)+x*Math.sin(ry)+y*Math.sin(rx)];const xx=x*Math.cos(ry)+z*Math.sin(ry),zz=-x*Math.sin(ry)+z*Math.cos(ry);return [xx,y*Math.cos(rx)+zz*Math.sin(rx),y*Math.sin(rx)-zz*Math.cos(rx)]}
 const radius=Math.sqrt(1+sy*sy+sz*sz),raw=(p:P):P=>{const q=camera(p);const scale=c.rightAngle||c.kind==='surface'?1:1/(1-q[2]/radius*c.perspective/300);return [q[0]*scale,q[1]*scale,q[2]]}
 const corners=[0,1].flatMap(x=>[0,1].flatMap(y=>[0,1].map(z=>raw([x,y,z])))),xmin=Math.min(...corners.map(p=>p[0])),xmax=Math.max(...corners.map(p=>p[0])),ymin=Math.min(...corners.map(p=>p[1])),ymax=Math.max(...corners.map(p=>p[1]))
 const isSurface=c.kind==='surface'||c.kind==='surface3D',surfaceHeader=isSurface?36:0
 const scale=Math.min((w-120)/(xmax-xmin||1),Math.max(20,h-140-surfaceHeader)/(ymax-ymin||1)),project=(p:P)=>{const q=raw(p);return [w/2+(q[0]-(xmin+xmax)/2)*scale,(h-30+surfaceHeader)/2-(q[1]-(ymin+ymax)/2)*scale]}
 const path=(points:P[])=>points.map((p,i)=>`${i?'L':'M'}${project(p).map(v=>Number(v.toFixed(4))).join(',')}`).join(' ')
 const primitives:{p:P[];fill:string;attrs:string;closed:boolean;depth:number}[]=[]
 const add=(p:P[],fill:string,attrs='',closed=true)=>{
  // Clip in chart coordinates before projection, preserving line slopes.
  if(c.axis){const coordinate=c.horizontal&&c.kind==='bar3D'?0:1;for(const [level,above] of [[0,true],[1,false]] as const){const result:P[]=[];for(let i=0;i<(closed?p.length:p.length-1);i++){const a=p[i],b=p[(i+1)%p.length],inside=(v:P)=>above?v[coordinate]>=level:v[coordinate]<=level,ai=inside(a),bi=inside(b);if(ai)result.push(a);if(ai!==bi){const t=(level-a[coordinate])/(b[coordinate]-a[coordinate]),point:P=[a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1]),a[2]+t*(b[2]-a[2])];point[coordinate]=level;result.push(point)}if(!closed&&i===p.length-2&&bi)result.push(b)}p=result;if(p.length<(closed?3:2))return}}
  if(primitives.length>=40000)throw Error('spreadsheet-chart-limit');primitives.push({p,fill,attrs,closed,depth:p.reduce((a,q)=>a+camera(q)[2],0)/p.length})}
 const xAt=(i:number)=>c.kind==='bar3D'?(i+.5)/n:c.dates&&n>1?(c.dates[i]-c.dates[0])/(c.dates[n-1]-c.dates[0]):i/Math.max(1,n-1)
 const orient=(p:P):P=>c.horizontal&&c.kind==='bar3D'?[p[1],p[0],p[2]]:p
 const data=(s:number,i:number)=>`data-value="${c.series[s].values[i]}" data-series="${s}" data-category="${i}"`
 const segment=(s:number,i:number)=>`data-start="${starts[s][i]*(c.grouping==='percentStacked'?1:norm)}" data-end="${ends[s][i]*(c.grouping==='percentStacked'?1:norm)}"`
 const box=(x0:number,x1:number,y0:number,y1:number,z0:number,z1:number,s:number,i:number)=>{
  const shape=c.series[s].shape,attrs=`${data(s,i)} ${segment(s,i)} data-shape="${shape}" data-primitive="bar"`,color=c.series[s].pointColors[i]??colors[s%colors.length]
  if(shape==='box'){
   const faces:P[][]=[[[x0,y0,z0],[x1,y0,z0],[x1,y1,z0],[x0,y1,z0]],[[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]],[[x0,y1,z0],[x1,y1,z0],[x1,y1,z1],[x0,y1,z1]],[[x0,y0,z0],[x1,y0,z0],[x1,y0,z1],[x0,y0,z1]],[[x0,y0,z0],[x0,y0,z1],[x0,y1,z1],[x0,y1,z0]],[[x1,y0,z0],[x1,y0,z1],[x1,y1,z1],[x1,y1,z0]]]
   faces.forEach((p,k)=>add(p.map(orient),color,`data-face="${['front','back','top','bottom','left','side'][k]}" ${attrs}`));return
  }
  const pyramid=shape.startsWith('pyramid'),count=pyramid?4:12,toMax=shape.endsWith('ToMax'),radiusAt=(v:number)=>Math.max(0,1-Math.abs(v)/(values[s][i]<0?Math.abs(lo)||1:Math.abs(hi)||1)),baseRadius=toMax?radiusAt(starts[s][i]):1,topRadius=shape==='cylinder'?1:toMax?radiusAt(ends[s][i]):0,base:P[]=[],top:P[]=[]
  for(let k=0;k<count;k++){const a=2*Math.PI*k/count+(pyramid?Math.PI/4:0),r=pyramid?Math.SQRT2:1,x=(x0+x1)/2+Math.cos(a)*(x1-x0)/2*r,z=(z0+z1)/2+Math.sin(a)*(z1-z0)/2*r;base.push([(x0+x1)/2+(x-(x0+x1)/2)*baseRadius,y0,(z0+z1)/2+(z-(z0+z1)/2)*baseRadius]);top.push([(x0+x1)/2+(x-(x0+x1)/2)*topRadius,y1,(z0+z1)/2+(z-(z0+z1)/2)*topRadius])}
  add(base.map(orient),color,attrs);if(topRadius>0)add(top.map(orient),color,attrs)
  for(let k=0;k<count;k++)add([base[k],base[(k+1)%count],top[(k+1)%count],top[k]].map(orient),color,attrs)
 }
 if(c.kind!=='surface'&&c.kind!=='pie3D'){
  for(let k=0;k<=4;k++)add(([[0,k/4,0],[1,k/4,0],[1,k/4,1]] as P[]).map(orient),'none','data-primitive="grid"',false)
 }
 if(c.kind==='bar3D'){
  const cluster=1/(1+c.gapWidth/100),depth=1/(1+c.gapDepth/100)
  const bars=c.series.map((_,s)=>s).filter(s=>!c.series[s].line)
  for(let i=0;i<n;i++)bars.forEach((s,index)=>{
   const standard=c.grouping==='standard',count=c.grouping==='clustered'?bars.length:1
   const bw=cluster/n/count,x0=(i+(1-cluster)/2)/n+index*(count>1?bw:0)
   const z0=standard?(index+(1-depth)/2)/bars.length:(1-depth)/2
   box(x0,x0+bw*.92,fy(starts[s][i]),fy(ends[s][i]),z0,z0+depth/(standard?bars.length:1),s,i)
  })
 }
 if(c.kind==='line3D'||c.kind==='area3D'||(c.kind==='bar3D'&&c.series.some(s=>s.line))){
  const drawsCurve=(s:number)=>c.kind!=='bar3D'||c.series[s].line
  const layer=(s:number)=>c.kind==='bar3D'||stacked?.5:(s+.5)/ns
  if(n===1)for(let s=0;s<ns;s++)if(drawsCurve(s)){const x=.5,y=at(s,ends[s][0]),z=layer(s);add([[x-.004,y-.004,z],[x+.004,y-.004,z],[x+.004,y+.004,z],[x-.004,y+.004,z]],colors[s%colors.length],`data-primitive="point" ${data(s,0)}`)}
  for(let s=0;s<ns;s++)if(drawsCurve(s))for(let i=0;i<n-1;i++){const z=layer(s),a:P=[xAt(i),at(s,ends[s][i]),z],b:P=[xAt(i+1),at(s,ends[s][i+1]),z],color=colors[s%colors.length];if(c.series[s].line)add([a,b],'none',`data-primitive="line" ${data(s,i)} stroke="${color}" stroke-width="${c.secondary?3:2}"`,false);else add([a,b,[xAt(i+1),at(s,starts[s][i+1]),z],[xAt(i),at(s,starts[s][i]),z]],color,`data-primitive="area" ${data(s,i)} ${segment(s,i)}`)}
  c.series.forEach((series,s)=>{
   const z=layer(s)
   if(series.error)ends[s].forEach((v,i)=>{
    const x=xAt(i),minus=series.error!.minus[i],plus=series.error!.plus[i]
    add([[x,at(s,v-minus/norm),z],[x,at(s,v+plus/norm),z]],'none',`data-primitive="error" data-minus="${minus}" data-plus="${plus}" stroke="#334155" stroke-width="2"`,false)
   })
   if(series.trend){
    const {model,points}=series.trend
    const point=(p:typeof points[number]):P=>[xAt(p.x*(n-1)),at(s,p.y/norm),z]
    for(let i=1;i<points.length;i++)add([point(points[i-1]),point(points[i])],'none',`data-primitive="trend" data-model="${model}" stroke="#7c3aed" ${model==='linear'?'stroke-dasharray="5 3"':''} stroke-width="2"`,false)
   }
  })
 }else if(c.kind==='bar3D'){
  // Pure columns were rendered above.
 }else if(c.kind==='pie3D'){
  const total=values[0].reduce((a,b)=>a+b,0),radius=.45/(1+Math.max(...c.series[0].explosions)/100);let angle=0
  for(let i=0;i<n;i++){const span=values[0][i]/total*Math.PI*2,steps=Math.max(1,Math.ceil(span/(Math.PI/24))),offset=radius*c.series[0].explosions[i]/100,cx=.5+Math.cos(angle+span/2)*offset,cz=.5+Math.sin(angle+span/2)*offset,top:P[]=[[cx,.6,cz]],bottom:P[]=[[cx,.4,cz]],color=c.series[0].pointColors[i]??colors[i%colors.length],attrs=`data-primitive="pie" data-explosion="${c.series[0].explosions[i]}" ${data(0,i)}`;for(let k=0;k<=steps;k++){const a=angle+span*k/steps,x=cx+radius*Math.cos(a),z=cz+radius*Math.sin(a);top.push([x,.6,z]);bottom.push([x,.4,z])}add(top,color,attrs);add(bottom,color,attrs);for(let k=0;k<top.length;k++){const j=(k+1)%top.length;add([top[k],top[j],bottom[j],bottom[k]],color,attrs)}angle+=span}
 }else{
  const p=(s:number,i:number):P=>[i/(n-1),fy(values[s][i]),s/(ns-1)],minimum=c.axis?.min===undefined?Math.min(...values.flat()):lo,maximum=c.axis?.max===undefined?Math.max(...values.flat()):top,vmin=fy(minimum),vrange=fy(maximum)-vmin
  // Clip triangles at explicit levels; this produces contour bands, not a flattened surface mesh.
  const clip=(poly:P[],level:number,above:boolean):P[]=>{const result:P[]=[];for(let k=0;k<poly.length;k++){const a=poly[k],b=poly[(k+1)%poly.length],ain=above?a[1]>=level:a[1]<=level,bin=above?b[1]>=level:b[1]<=level;if(ain)result.push(a);if(ain!==bin){const t=(level-a[1])/(b[1]-a[1]);result.push([a[0]+t*(b[0]-a[0]),level,a[2]+t*(b[2]-a[2])])}}return result}
  if(c.kind==='surface')add([[0,0,0],[1,0,0],[1,0,1],[0,0,1],[0,0,0]],'none','data-primitive="contour-boundary"',false)
  if(c.wireframe&&c.kind==='surface3D')for(let s=ns-1;s>=0;s--)for(let i=0;i<n;i++){if(i+1<n)add([p(s,i),p(s,i+1)],'none',`data-primitive="mesh" data-edge="category" data-series="${s}" stroke="#4472c4" stroke-width="1.5"`,false);if(s>0)add([p(s,i),p(s-1,i)],'none',`data-primitive="mesh" data-edge="series" data-category="${i}" stroke="#4472c4" stroke-width="1.5"`,false)}
  else for(let s=0;s<ns-1;s++)for(let i=0;i<n-1;i++)for(const triangle of [[p(s,i),p(s+1,i),p(s+1,i+1)],[p(s,i),p(s+1,i+1),p(s,i+1)]]){
   if(c.wireframe){for(let k=1;k<8;k++){const level=vmin+vrange*k/8,points:P[]=[];for(let j=0;j<3;j++){const a=triangle[j],b=triangle[(j+1)%3];if((a[1]<level&&b[1]>=level)||(b[1]<level&&a[1]>=level)){const t=(level-a[1])/(b[1]-a[1]);points.push([a[0]+t*(b[0]-a[0]),level,a[2]+t*(b[2]-a[2])])}}if(points.length===2)add(points,'none',`data-primitive="contour" data-isoline="${k}" stroke="${contourColors[k-1]}" stroke-width="1.8"`,false)}}
   else if(vrange===0)add(triangle,bands[0],'data-primitive="surface" data-band="0"')
   else for(let k=0;k<8;k++){const poly=clip(clip(triangle,vmin+vrange*k/8,vrange>0),vmin+vrange*(k+1)/8,vrange<0);if(poly.length>=3)add(poly,bands[k],`data-primitive="surface" data-band="${k}"`)}
  }
  for(let s=0;s<ns;s++)for(let i=0;i<n;i++){const [cx,cy]=project(p(s,i));if(c.wireframe&&c.kind==='surface3D'&&p(s,i)[1]>=0&&p(s,i)[1]<=1)out.push(`<circle cx="${cx}" cy="${cy}" r="2" fill="#4472c4" data-value="${c.series[s].values[i]}"><title>${esc(c.series[s].name.slice(0,100)+' / '+c.series[s].categories[i].slice(0,100))}: ${c.series[s].values[i]}</title></circle>`)}
  text(18,42,`色帶 ${Number((minimum*norm).toPrecision(3))} ～ ${Number((maximum*norm).toPrecision(3))}；等距 8 級／線性內插`)
  if(!(c.kind==='surface3D'&&c.wireframe))for(let k=0;k<(c.wireframe?7:8);k++){
   const x=18+(k%4)*(w-36)/4,y=58+Math.floor(k/4)*16,level=(c.axis?.log?Math.exp(Math.log(minimum)+(Math.log(maximum)-Math.log(minimum))*(c.wireframe?k+1:k)/8):minimum+(maximum-minimum)*(c.wireframe?k+1:k)/8)*norm,label=c.wireframe?Number(level.toPrecision(3)).toString():`${Number(level.toPrecision(3))}–${Number(((c.axis?.log?Math.exp(Math.log(minimum)+(Math.log(maximum)-Math.log(minimum))*(k+1)/8):minimum+(maximum-minimum)*(k+1)/8)*norm).toPrecision(3))}`
   out.push(`<rect x="${x}" y="${y-9}" width="11" height="9" fill="${c.wireframe?contourColors[k]:bands[k]}"/>`);text(x+15,y,label)
  }
 }
 // A solid foreground area can otherwise hide the entire secondary series.
 const overlay=(attrs:string)=>Number(/data-primitive="(line|trend|error|point)"/.test(attrs))
 primitives.sort((a,b)=>overlay(a.attrs)-overlay(b.attrs)||a.depth-b.depth)
 if(c.crossing!==undefined){
  const y=Math.max(0,Math.min(1,fy(c.crossing/unit)))
  add([orient([0,y,0]),orient([1,y,0])],'none',`data-crossing="${c.crossing}" stroke="#334155" stroke-width="1.5"`,false)
 }
 const models=[...new Set(c.series.flatMap(s=>s.trend?[s.trend.model]:[]))]
 if(models.length){
  const names:Record<string,string>={linear:'線性',power:'冪次',log:'對數',poly:'多項式',exp:'指數',movingAvg:'移動平均'}
  text(18,c.divisor?54:40,'紫線 · '+models.map(m=>names[m]).join(' / '))
 }
 if(c.divisor)text(18,40,'顯示單位 × '+c.divisor)
 for(const p of primitives)out.push(`<path d="${path(p.p)}${p.closed?'Z':''}" fill="${p.fill}" ${p.attrs.includes('stroke=')?'':'stroke="#64748b"'} ${p.attrs.includes('stroke-width=')?'':'stroke-width=".6"'} ${p.attrs}/>`)
 if(c.kind!=='pie3D'){
  if(c.kind!=='surface')for(let i=0;i<=4;i++){const f=i/4,q=project(orient([0,f,0]));text(q[0]-40,q[1],Number(((log?Math.exp(a+range*(c.axis?.reverse?1-f:f)):lo+range*(c.axis?.reverse?1-f:f))*(c.grouping==='percentStacked'?100:norm)/(c.divisor??1)).toPrecision(3))+(c.grouping==='percentStacked'?'%':''))}
  if(c.secondary){
   out.push(`<g data-secondary-max="${max2}">`)
   for(let i=0;i<=4;i++){
    const f=i/4,q=project([1,f,1])
    text(q[0]+8,q[1],String(Number((min2+(max2-min2)*(c.secondary.reverse?1-f:f)).toPrecision(4))))
   }
   out.push('</g>')
  }
  const sameYear=c.ticks?.every(t=>t.label.length===7&&t.label.slice(0,4)===c.ticks![0].label.slice(0,4))
  if(c.ticks)for(const tick of c.ticks){
   const q=project([tick.x,0,0])
   const label=sameYear&&tick.x!==0?tick.label.slice(5)+'月':tick.label
   const left=sameYear&&tick.x===0?label.length*5:label.length*3
   out.push(`<g data-tick="${tick.label}">`)
   text(q[0]-left,q[1]+16,label)
   out.push('</g>')
  }
  else for(let i=0;i<n&&i<24;i++){const q=project(orient([c.kind==='bar3D'?(i+.5)/n:xAt(i),0,0]));if(!c.dates||i===0||i===n-1||(xAt(i)-xAt(i-1)>.25&&1-xAt(i)>.25))text(q[0]-(c.dates?30:8),q[1]+16,c.series[0].categories[i])}
 }
 const legend=(x:number,y:number,color:string,label:string)=>{out.push(`<rect x="${x}" y="${y-9}" width="10" height="10" fill="${color}"/>`);text(x+15,y,label)}
 if(isSurface){for(const s of [0,ns-1]){const q=project([1,0,s/(ns-1)]);text(Math.min(w-110,q[0]+8),q[1]+4,c.series[s].name)}}
 else if(c.kind!=='pie3D')for(let s=0;s<ns&&s<8;s++)legend(18+(s%4)*(w-36)/4,h-46+Math.floor(s/4)*15,colors[s%colors.length],c.series[s].name+(c.secondary?(c.series[s].secondary?' (右軸)':' (左軸)'):''))
 if(c.kind==='pie3D')for(let i=0;i<n&&i<12;i++)legend(18+(i%4)*(w-36)/4,h-65+Math.floor(i/4)*14,c.series[0].pointColors[i]??colors[i%colors.length],`${c.series[0].categories[i]}: ${c.series[0].values[i]}`)
 text(18,h-8,'簡化幾何／保存快取；非 Office 像素等價'+(c.kind==='surface'?'；等高線俯視':''));out.push('</g></g></svg>');const svg=out.join('');if(svg.length>8*1024*1024)throw Error('spreadsheet-chart-limit');return svg
}
