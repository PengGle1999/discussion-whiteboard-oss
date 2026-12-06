import {child,children,content,descendants,val,type XmlNode} from './spreadsheetXml'
export type OfPiePoint={index:number;label:string;value:number;color:string}
export type OfPieModel={type:'pie'|'bar';primary:OfPiePoint[];secondary:OfPiePoint[];secondSize:number;gap:number;connectors:boolean}
const palette=['#4472c4','#ed7d31','#70ad47','#ffc000','#5b9bd5','#a64d79','#8064a2','#00a6a6']
const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!))
/** Deliberately requires an explicit custom split: automatic partitioning is producer-dependent. */
export function parseOfPie(group:XmlNode,warnings:string[]):OfPieModel|null{
 const fail=(reason:string)=>{warnings.push(`複合圓餅圖未呈現：${reason}`);return null}
 const type=val(group,'ofPieType');if(type!=='pie'&&type!=='bar')return fail('缺少或無效的副圖類型')
 if(val(group,'splitType')!=='cust')return fail('僅支援明確的 cust 分離設定')
 const series=children(group,'ser');if(series.length!==1)return fail('需要單一系列')
 const value=child(series[0],'val'),cache=value&&(descendants(value,'numCache')[0]??child(value,'numLit'))
 if(!cache)return fail('缺少完整數值快取')
 const countText=val(cache,'ptCount'),count=Number(countText),pts=children(cache,'pt')
 if(!/^\d+$/.test(countText)||!Number.isInteger(count)||count<2||count>2000||pts.length!==count)return fail('數值快取點數不完整或超限')
 const values:number[]=Array(count),seen=new Set<number>()
 for(const p of pts){const i=Number(p.attrs.idx),raw=content(child(p,'v')).trim(),v=Number(raw);if(!/^\d+$/.test(p.attrs.idx??'')||!Number.isInteger(i)||i<0||i>=count||seen.has(i)||raw===''||!Number.isFinite(v)||v<0||v>1e100)return fail('數值快取含缺漏、重複或無效非負值');seen.add(i);values[i]=v}
 if(!values.some(v=>v>0))return fail('數值總和必須大於零')
 const split=child(group,'custSplit');if(!split)return fail('缺少 custSplit 分離設定')
 const indices=children(split,'secondPiePt'),selected=new Set<number>()
 for(const p of indices){const i=Number(p.attrs.val);if(!/^\d+$/.test(p.attrs.val??'')||!Number.isInteger(i)||i<0||i>=count||selected.has(i))return fail('分離索引無效或重複');selected.add(i)}
 if(!selected.size||selected.size===count)return fail('分離項目與主圖均須有資料')
 const size=Number(val(group,'secondPieSize','75')),gap=Number(val(group,'gapWidth','150'))
 if(!Number.isInteger(size)||size<5||size>200||!Number.isInteger(gap)||gap<0||gap>500)return fail('副圖大小或間距無效')
 const labels=Array.from({length:count},(_,i)=>String(i+1)),cat=child(series[0],'cat'),labelCache=cat&&(descendants(cat,'strCache')[0]??child(cat,'strLit')??descendants(cat,'numCache')[0]??child(cat,'numLit'))
 if(labelCache)for(const p of children(labelCache,'pt')){const i=Number(p.attrs.idx);if(Number.isInteger(i)&&i>=0&&i<count)labels[i]=content(child(p,'v')).slice(0,100)}
 const points=values.map((value,index)=>({index,label:labels[index],value,color:palette[index%palette.length]})),primary=points.filter(p=>!selected.has(p.index)),secondary=points.filter(p=>selected.has(p.index)),sum=secondary.reduce((s,p)=>s+p.value,0)
 if(!(sum>0)||!primary.some(p=>p.value>0))return fail('主圖與副圖均須有正值')
 primary.push({index:-1,label:'其他',value:sum,color:'#999999'})
 return {type,primary,secondary,secondSize:size/100,gap:gap/100,connectors:!!child(group,'serLines')}
}
/** Render normalized cached values only; no producer XML or style is copied into SVG. */
export function renderOfPie(model:OfPieModel,width:number,height:number,title=''):string{
 const w=Number.isFinite(width)?Math.max(240,Math.min(1600,width)):600,h=Number.isFinite(height)?Math.max(180,Math.min(1200,height)):400
 const r=Math.min((w-48)/(2+2*model.secondSize+model.gap), (h-100)/(2*Math.max(1,model.secondSize))),r2=r*model.secondSize,cx=24+r,cy=50+(h-100)/2,sx=cx+r+model.gap*r+r2
 const out=[`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="white"/><g font-family="Arial,sans-serif" font-size="11"><text x="${w/2}" y="24" text-anchor="middle">${esc((title||'複合圓餅圖（保存的資料）').slice(0,100))}</text>`]
 const fractions=(points:OfPiePoint[])=>{const max=Math.max(...points.map(p=>p.value)),scaled=points.map(p=>p.value/max),total=scaled.reduce((s,v)=>s+v,0);return scaled.map(v=>v/total)}
 const mainFractions=fractions(model.primary),secondaryFractions=fractions(model.secondary),otherAngle=mainFractions.at(-1)!*Math.PI*2
 const pie=(points:OfPiePoint[],fs:number[],x:number,radius:number,start:number,panel:string)=>{out.push(`<g data-panel="${panel}">`);let angle=start;points.forEach((p,i)=>{const f=fs[i],end=angle+f*Math.PI*2;if(f>0){const attr=`data-value="${p.value}" data-fraction="${f}" fill="${p.color}" stroke="white"`,label=`<title>${esc(p.label)}: ${p.value}</title>`;if(f>=1)out.push(`<circle cx="${x}" cy="${cy}" r="${radius}" ${attr}>${label}</circle>`);else out.push(`<path d="M${x},${cy} L${x+radius*Math.cos(angle)},${cy+radius*Math.sin(angle)} A${radius},${radius} 0 ${f>.5?1:0},1 ${x+radius*Math.cos(end)},${cy+radius*Math.sin(end)} Z" ${attr}>${label}</path>`)}angle=end});out.push('</g>')}
 if(model.connectors){for(const sign of [-1,1])out.push(`<path data-connector="${sign}" d="M${cx+r*Math.cos(otherAngle/2)},${cy+sign*r*Math.sin(otherAngle/2)} L${model.type==='bar'?sx-r2*.4:sx},${cy+sign*r2}" fill="none" stroke="#777"/>`)}
 pie(model.primary,mainFractions,cx,r,otherAngle/2,'primary')
 if(model.type==='pie')pie(model.secondary,secondaryFractions,sx,r2,-Math.PI/2,'secondary')
 else {out.push('<g data-panel="secondary">');let bottom=cy+r2;model.secondary.forEach((p,i)=>{const height=secondaryFractions[i]*r2*2;bottom-=height;out.push(`<rect x="${sx-r2*.4}" y="${bottom}" width="${r2*.8}" height="${height}" fill="${p.color}" stroke="white" data-value="${p.value}" data-fraction="${secondaryFractions[i]}"><title>${esc(p.label)}: ${p.value}</title></rect>`)});out.push('</g>')}
 out.push(`<text x="${cx}" y="${h-20}" text-anchor="middle">主圖（其他＝${model.primary.at(-1)!.value}）</text><text x="${sx}" y="${h-20}" text-anchor="middle">分離項目</text></g></svg>`);return out.join('')
}
