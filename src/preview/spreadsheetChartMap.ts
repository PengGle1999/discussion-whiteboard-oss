import {child,children,content,descendants,type XmlNode} from './spreadsheetXml'

type Point=[number,number] // latitude, longitude
type Region={entityId:string;label:string;value:number;rings:Point[][]}
export type MapView={regions:Region[];warnings:string[]}
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'
const maxPoints=20000
const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!))

/** Inverse of the documented Bing point compression: 5-bit varints, Cantor pair,
 * signed deltas in 1e-5 degrees. Never evaluate a formula or fetch geometry. */
export function decodeMapRing(encoded:string,count:number):Point[]{
 if(!Number.isInteger(count)||count<1||count>maxPoints||encoded.length>maxPoints*11)throw Error('spreadsheet-map-limit')
 encoded=encoded.replace(/^1,/,'')
 const points:Point[]=[];let z=0,factor=1,digits=0,lat=0,lon=0
 for(const c of encoded){
  const v=alphabet.indexOf(c);if(v<0||++digits>11)throw Error('地圖邊界編碼無效')
  z+=(v%32)*factor;if(!Number.isSafeInteger(z))throw Error('地圖邊界編碼超出精度')
  if(v>=32){factor*=32;continue}
  let sum=Math.floor((Math.sqrt(8*z+1)-1)/2)
  while(sum*(sum+1)/2>z)sum--
  while((sum+1)*(sum+2)/2<=z)sum++
  const a=z-sum*(sum+1)/2,b=sum-a,unzig=(n:number)=>n%2?-(n+1)/2:n/2
  lat+=unzig(a);lon+=unzig(b)
  if(!Number.isSafeInteger(lat)||!Number.isSafeInteger(lon)||Math.abs(lat)>9000000||Math.abs(lon)>54000000)throw Error('地圖經緯度無效')
  points.push([lat/1e5,lon/1e5]);if(points.length>count)throw Error('地圖邊界點數不一致')
  z=0;factor=1;digits=0
 }
 if(digits||points.length!==count)throw Error('地圖邊界點數不一致或編碼截斷')
 return points
}

function dimension(data:XmlNode,name:string,type:string):string[]{
 const dims=children(data,name).filter(n=>n.attrs.type===type)
 if(dims.length!==1||children(dims[0],'lvl').length!==1)throw Error(`地圖缺少完整 ${type} 快取`)
 const lvl=children(dims[0],'lvl')[0],n=Number(lvl.attrs.ptCount)
 if(!Number.isInteger(n)||n<1||n>2000)throw Error('spreadsheet-map-limit')
 const values=Array<string>(n),seen=new Set<number>()
 for(const p of children(lvl,'pt')){const i=Number(p.attrs.idx),v=content(p);if(!Number.isInteger(i)||i<0||i>=n||seen.has(i)||!v.trim())throw Error('地圖資料索引缺失或重複');seen.add(i);values[i]=v}
 if(seen.size!==n)throw Error('地圖資料快取不完整');return values
}

export function parseMap(root:XmlNode):MapView{
 const series=descendants(root,'series').filter(s=>s.attrs.layoutId==='regionMap');if(series.length!==1)throw Error('地圖多系列配置尚未支援')
 const s=series[0],caches=descendants(s,'geoCache');if(caches.length!==1)throw Error('地圖圖表未包含地理快取，無法離線解析區域邊界')
 const clear=child(caches[0],'clear');if(!clear||child(caches[0],'binary'))throw Error('地圖圖表已有內嵌地理快取，但二進位編碼尚未支援')
 const data=descendants(root,'data').filter(d=>d.attrs.id===child(s,'dataId')?.attrs.val);if(data.length!==1)throw Error('地圖缺少唯一資料來源')
 const results=child(clear,'geoDataEntityQueryResults')
 const entities=(results?children(results,'geoDataEntityQueryResult'):[]).flatMap(n=>children(n,'geoData'))
 const labels=dimension(data[0],'strDim','cat'),hasIds=children(data[0],'strDim').some(n=>n.attrs.type==='entityId')
 const ids=hasIds?dimension(data[0],'strDim','entityId'):labels.map(label=>{const matches=entities.filter(n=>n.attrs.entityName===label);if(matches.length!==1||!matches[0].attrs.entityId)throw Error('地圖名稱缺少唯一檔內區域對應');return matches[0].attrs.entityId})
 const numberDims=children(data[0],'numDim').filter(n=>['val','colorVal'].includes(n.attrs.type));if(numberDims.length!==1)throw Error('地圖缺少唯一數值快取')
 const raw=dimension(data[0],'numDim',numberDims[0].attrs.type)
 if(ids.length!==labels.length||ids.length!==raw.length||new Set(ids).size!==ids.length)throw Error('地圖區域識別碼與數值對應不完整或重複')
 const values=raw.map(Number);if(values.some(v=>!Number.isFinite(v)||Math.abs(v)>1e100))throw Error('地圖數值無效')
 let total=0,reference:number|undefined
 const regions=ids.map((entityId,i)=>{
  const matches=entities.filter(n=>n.attrs.entityId===entityId);if(matches.length!==1)throw Error('地圖區域缺少唯一內嵌邊界')
  const geo=matches[0],container=child(geo,'geoPolygons'),polygons=container?children(container,'geoPolygon'):[]
  if(!polygons.length||polygons.length>1000)throw Error('地圖區域缺少邊界或超過上限')
  const rings=polygons.map(p=>{
   const count=Number(p.attrs.numPoints);total+=count;if(!Number.isFinite(total)||total>maxPoints)throw Error('spreadsheet-map-limit')
   const ring=decodeMapRing(p.attrs.pcaRings??'',count);if(ring.length<3)throw Error('地圖多邊形點數不足')
   // Keep neighboring longitudes continuous, including date-line crossings.
   let west=ring[0][1],east=west
   for(let j=1;j<ring.length;j++){
    const delta=ring[j][1]-ring[j-1][1]
    if(delta>180)ring[j][1]-=360*Math.ceil((delta-180)/360)
    else if(delta< -180)ring[j][1]+=360*Math.ceil((-180-delta)/360)
    west=Math.min(west,ring[j][1]);east=Math.max(east,ring[j][1])
    if(east-west>180)throw Error('跨越超過半球的地圖邊界尚未支援')
   }
   const origin=ring[0],area=ring.reduce((sum,p,j)=>{const q=ring[(j+1)%ring.length];return sum+(p[1]-origin[1])*(q[0]-origin[0])-(q[1]-origin[1])*(p[0]-origin[0])},0)
   if(Math.abs(area)<1e-14)throw Error('地圖多邊形退化或面積為零')
   const mean=ring.reduce((a,p)=>a+p[1],0)/ring.length;reference??=mean
   const shift=360*Math.round((reference-mean)/360);for(const p of ring)p[1]+=shift
   if(Math.max(...ring.map(p=>p[1]))-Math.min(...ring.map(p=>p[1]))>180)throw Error('跨越超過半球的地圖邊界尚未支援')
   return ring
  })
  return {entityId,label:labels[i],value:values[i],rings}
 })
 return {regions,warnings:['地圖使用檔內區域邊界與保存數值；等距經緯度示意投影，無外部底圖']}
}

export function renderMap(model:MapView,width:number,height:number,title='地圖（保存的區域資料）'):string{
 const w=Number.isFinite(width)?Math.max(240,Math.min(1600,width)):600,h=Number.isFinite(height)?Math.max(180,Math.min(1200,height)):400
 const pts=model.regions.flatMap(r=>r.rings.flat()),xs=pts.map(p=>p[1]),ys=pts.map(p=>p[0]),xmin=Math.min(...xs),xmax=Math.max(...xs),ymin=Math.min(...ys),ymax=Math.max(...ys)
 const scale=Math.min((w-60)/(xmax-xmin||1),(h-110)/(ymax-ymin||1)),x=(v:number)=>(w-(xmax-xmin)*scale)/2+(v-xmin)*scale,y=(v:number)=>45+(h-110-(ymax-ymin)*scale)/2+(ymax-v)*scale
 const values=model.regions.map(r=>r.value),norm=Math.max(...values.map(Math.abs))||1,lo=Math.min(...values.map(v=>v/norm)),hi=Math.max(...values.map(v=>v/norm))
 const color=(v:number)=>{const t=hi===lo?.5:(v/norm-lo)/(hi-lo);return `rgb(${Math.round(220-190*t)},${Math.round(235-130*t)},${Math.round(250-70*t)})`}
 const text=(x:number,y:number,s:string,fill='#303846')=>`<text x="${x}" y="${y}" fill="${fill}" text-anchor="middle">${esc(s.slice(0,160))}</text>`
 const out=[`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="white"/><g font-family="Arial,sans-serif" font-size="11" fill="#303846">`,text(w/2,22,title)]
 for(const region of model.regions){const d=region.rings.map(r=>r.map((p,i)=>`${i?'L':'M'}${x(p[1]).toFixed(3)},${y(p[0]).toFixed(3)}`).join(' ')+'Z').join(' ');out.push(`<path data-entity="${esc(region.entityId)}" data-value="${region.value}" d="${d}" fill="${color(region.value)}" fill-rule="evenodd" stroke="white" stroke-width="1"><title>${esc(region.label)}: ${region.value}</title></path>`);if(model.regions.length<=12){const ring=region.rings[0],a=ring.reduce((a,p)=>a+p[1],0)/ring.length,b=ring.reduce((a,p)=>a+p[0],0)/ring.length;out.push(text(x(a),y(b),`${region.label}: ${region.value}`,hi!==lo&&(region.value/norm-lo)/(hi-lo)>.55?'white':'#303846'))}}
 for(let i=0;i<20;i++)out.push(`<rect x="${w/2-60+i*6}" y="${h-42}" width="6" height="9" fill="${color((lo+(hi-lo)*i/19)*norm)}"/>`)
 out.push(text(w/2-95,h-33,String(Math.min(...values))),text(w/2+95,h-33,String(Math.max(...values))),text(w/2,h-10,'檔內邊界 · 離線等距經緯度示意'),'</g></svg>');return out.join('')
}
