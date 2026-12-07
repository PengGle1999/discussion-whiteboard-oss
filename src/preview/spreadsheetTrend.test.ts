import {expect,it} from 'vitest'
import {fitTrend} from './spreadsheetTrend'

const models:Record<string,(x:number)=>number>={
 exp:x=>2*3**x, power:x=>5*x**1.5, log:x=>2+4*Math.log(x), poly:x=>x*x-4*x+8,
}
for(const [model,fn] of Object.entries(models)){
 it('recovers the known '+model+' curve between observations',()=>{
  const points=fitTrend([1,2,3,4].map(fn),model)
  expect(points).toHaveLength(65)
  for(const {x,y} of points)expect(y).toBeCloseTo(fn(1+3*x),7)
 })
}
it('uses trailing windows and rejects impossible fits',()=>{
 expect(fitTrend([8,16,12,24],'movingAvg').map(p=>p.y)).toEqual([12,14,18])
 expect(()=>fitTrend([0,1],'power')).toThrow()
 expect(()=>fitTrend([1,2],'poly',2)).toThrow()
 expect(()=>fitTrend([1,2],'movingAvg',2,3)).toThrow()
})
