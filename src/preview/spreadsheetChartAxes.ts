import {child,val,type XmlNode} from './spreadsheetXml'
import type {ChartGroup} from './spreadsheetChart'
export type ChartAxis={id:string;kind:string;position:string;reverse:boolean;log?:number;min?:number;max?:number;cross:string}
export type AxisScale={min:number;max:number;fraction:(v:number)=>number;ticks:number[];baseline:number}
const fail=()=>{throw new Error('座標軸設定不完整、不相容或數值無效，未繪製以避免刻度失真')}
export function readAxes(plot:XmlNode,groups:ChartGroup[]):void{
 const nodes=plot.children.filter(n=>/^(catAx|valAx|dateAx|serAx)$/.test(n.name))
 if(!nodes.length){if(groups.some(g=>g.axisIds.length))fail();return}
 const axes=new Map<string,ChartAxis>()
 for(const n of nodes){
  const id=val(n,'axId'),s=child(n,'scaling'),orientation=val(s,'orientation','minMax')
  if(!/^\d+$/.test(id)||axes.has(id)||!['minMax','maxMin'].includes(orientation))fail()
  if(child(n,'crossesAt')||child(n,'dispUnits'))fail()
  const numeric=(name:string)=>{const raw=val(s,name);if(raw==='')return undefined;const v=Number(raw);if(!Number.isFinite(v)||Math.abs(v)>1e100)fail();return v}
  const a:ChartAxis={id,kind:n.name,position:val(n,'axPos'),reverse:orientation==='maxMin',log:numeric('logBase'),min:numeric('min'),max:numeric('max'),cross:val(n,'crossAx')}
  if((a.log!==undefined&&(a.log<2||a.log>1000))||(a.min!==undefined&&a.max!==undefined&&a.min>=a.max)||(a.log!==undefined&&[a.min,a.max].some(v=>v!==undefined&&v<=0)))fail()
  if(a.kind!=='valAx'&&(a.log!==undefined||a.min!==undefined||a.max!==undefined))fail()
  axes.set(id,a)
 }
 for(const g of groups){
  if(['pie','doughnut'].includes(g.kind))continue
  if(g.axisIds.length!==2||g.axisIds[0]===g.axisIds[1])fail()
  const pair=g.axisIds.map(id=>axes.get(id));if(pair.some(a=>!a))fail()
  const xy=['scatter','bubble'].includes(g.kind)
  const value=pair.filter(a=>a!.kind==='valAx'&&(xy?['l','r'].includes(a!.position):true))
  const other=pair.filter(a=>xy?a!.kind==='valAx'&&['b','t'].includes(a!.position):a!.kind==='catAx')
  if(value.length!==1||other.length!==1)fail()
  g.valueAxis=value[0]!;g.categoryAxis=other[0]!
  if(g.kind==='radar'&&pair.some(a=>a!.reverse||a!.log!==undefined||a!.min!==undefined||a!.max!==undefined))fail()
  if(g.valueAxis.cross!==g.categoryAxis.id||!axes.has(g.categoryAxis.cross))fail()
  if(axes.get(g.categoryAxis.cross)?.kind!=='valAx')fail()
  if(xy&&g.categoryAxis.cross!==g.valueAxis.id)fail()
  if(!xy&&(![g.horizontal?'b':'l',g.horizontal?'t':'r'].includes(g.valueAxis.position)||![g.horizontal?'l':'b',g.horizontal?'r':'t'].includes(g.categoryAxis.position)))fail()
  if(g.valueAxis.log!==undefined&&(['stacked','percentStacked'].includes(g.grouping)||g.series.some(s=>s.values.some(v=>v!==null&&v<=0))))fail()
  if(xy&&g.categoryAxis.log!==undefined&&g.series.some(s=>s.x.some(v=>v!==null&&v<=0)))fail()
 }
 const used=[...new Map(groups.filter(g=>g.valueAxis).map(g=>[g.valueAxis!.id,g.valueAxis!])).values()]
 if(used.length>2||new Set(used.map(a=>a.position)).size!==used.length)fail()
 const xAxes=[...new Map(groups.filter(g=>g.categoryAxis?.kind==='valAx').map(g=>[g.categoryAxis!.id,g.categoryAxis!])).values()]
 if(xAxes.length>2||new Set(xAxes.map(a=>a.position)).size!==xAxes.length)fail()
 const categorical=groups.filter(g=>g.categoryAxis?.kind==='catAx')
 if(categorical.length&&groups.some(g=>['scatter','bubble'].includes(g.kind)))fail()
 // Different category caches cannot safely share one band layout.
 const signature=(g:ChartGroup)=>JSON.stringify([g.categoryAxis?.reverse,g.series[0]?.categories,Math.max(0,...g.series.map(s=>s.values.length))])
 if(new Set(categorical.map(signature)).size>1)fail()
 for(const g of groups){valueScale(groups.filter(p=>p.valueAxis?.id===g.valueAxis?.id),g.valueAxis);if(['scatter','bubble'].includes(g.kind))xScale(groups.filter(p=>p.categoryAxis?.id===g.categoryAxis?.id),g.categoryAxis)}
}
function scale(values:number[],axis:ChartAxis|undefined,zero:boolean):AxisScale{
 const log=axis?.log!==undefined,positive=values.filter(v=>!log||v>0)
 let min=positive.reduce((a,b)=>Math.min(a,b),zero&&!log?0:Infinity),max=positive.reduce((a,b)=>Math.max(a,b),zero&&!log?0:-Infinity)
 if(!Number.isFinite(min)||!Number.isFinite(max)){min=log?1:0;max=log?10:1}
 min=axis?.min??min;max=axis?.max??max
 if(min===max){if(axis?.max!==undefined&&axis.min===undefined)min=log?max/10:max-Math.max(1,Math.abs(max)*.1);else max=log?min*10:min+Math.max(1,Math.abs(min)*.1)}
 if(min>=max)fail()
 const transform=(v:number)=>log?Math.log(v):v,a=transform(min),b=transform(max)
 // Clipping happens after SVG coordinates are computed. Bound extrapolation as
 // well as checking finiteness, so multiplication by the 1600px plot limit and
 // endpoint subtraction remain safe for browser SVG numeric representations.
 // Reject extreme scales; clamping individual points would change line slopes.
 if(a===b||values.some(v=>{const f=(transform(v)-a)/(b-a);return !Number.isFinite(f)||Math.abs(f)>1e6}))fail()
 const fraction=(v:number)=>{const f=(transform(v)-a)/(b-a);return axis?.reverse?1-f:f}
 return {min,max,fraction,ticks:Array.from({length:5},(_,i)=>log?Math.exp(a+(b-a)*i/4):min+(max-min)*i/4),baseline:log?min:Math.max(min,Math.min(max,0))}
}
export function valueScale(groups:ChartGroup[],axis?:ChartAxis):AxisScale{
 const values:number[]=[]
 for(const g of groups){const n=Math.max(0,...g.series.map(s=>s.values.length));for(let i=0;i<n;i++){let pos=0,neg=0;for(const s of g.series){const v=s.values[i];if(v==null)continue;if(g.grouping==='percentStacked')values.push(v<0?-1:1);else if(g.grouping==='stacked'){if(v>=0)pos+=v;else neg+=v}else values.push(v)}if(g.grouping==='stacked')values.push(pos,neg)}}
 return scale(values,axis,true)
}
export const xScale=(groups:ChartGroup[],axis?:ChartAxis)=>scale(groups.flatMap(g=>g.series.flatMap(s=>s.x.filter((v):v is number=>v!==null))),axis,false)
