// Excel category regressions use one-based positions. Fit in a scaled basis.
export function fitTrend(values:number[],model:string,order=2,period=2){
 const n=values.length
 if(n<2)throw Error('趨勢線資料不足')
 if(model==='movingAvg'){
  if(!Number.isInteger(period)||period<2||period>=n)throw Error('移動平均期間無效')
  let sum=0
  return values.map((v,i)=>{
   sum+=v-(i>=period?values[i-period]:0)
   return {x:i/(n-1),y:sum/period}
  }).slice(period-1)
 }
 if(!['linear','log','power','exp','poly'].includes(model))throw Error('未支援的趨勢模型')
 const degree=model==='poly'?order:1
 if(!Number.isInteger(degree)||degree<1||degree>6||degree>=n)throw Error('多項式階數無效')
 const lx=model==='log'||model==='power',ly=model==='exp'||model==='power'
 if(ly&&values.some(v=>v<=0))throw Error('指數與冪次趨勢需要正值')
 const scale=(t:number)=>2*(lx?Math.log1p(t*(n-1))/Math.log(n):t)-1
 const x=values.map((_,i)=>scale(i/(n-1))),y=values.map(v=>ly?Math.log(v):v)
 // Eliminate the small normal system with partial pivoting.
 const m=Array.from({length:degree+1},(_,r)=>Array.from({length:degree+2},(_,k)=>
  x.reduce((sum,v,i)=>sum+v**r*(k>degree?y[i]:v**k),0)))
 for(let k=0;k<=degree;k++){
  let pivot=k
  for(let i=k+1;i<=degree;i++)if(Math.abs(m[i][k])>Math.abs(m[pivot][k]))pivot=i
  const row=m[pivot],d=row[k]
  if(Math.abs(d)<1e-12)throw Error('趨勢線無法擬合')
  m[pivot]=m[k]
  m[k]=row.map(v=>v/d)
  for(let i=0;i<=degree;i++)if(i!==k){
   const factor=m[i][k]
   for(let j=k;j<=degree+1;j++)m[i][j]-=factor*m[k][j]
  }
 }
 const steps=model==='linear'?1:64
 return Array.from({length:steps+1},(_,i)=>{
  const t=i/steps,value=m.reduceRight((a,row)=>a*scale(t)+row[degree+1],0)
  const result=ly?Math.exp(value):value
  if(!Number.isFinite(result)||Math.abs(result)>1e105)throw Error('趨勢值超出預覽範圍')
  return {x:t,y:result}
 })
}
