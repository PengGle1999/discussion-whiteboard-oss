import {expect,it} from 'vitest'
import {nextImageSelectionOrder,planImageMatch,planImageSizes} from './imageSizePlan'
const a={id:'a',type:'image',x:10,y:20,width:100,height:50,angle:0,version:1} as any
const b={...a,id:'b',width:50,height:100,x:300}
it('tracks selection arrival order across scene reordering, deselection and reselection',()=>{
 let order=nextImageSelectionOrder([],['b'])
 order=nextImageSelectionOrder(order,['a','b']);expect(order).toEqual(['b','a'])
 expect(planImageMatch([a,b],{a:true,b:true},order,'width')[0]).toMatchObject({id:'a',width:50,height:25})
 expect(planImageMatch([a,b],{a:true,b:true},order,'height')[0]).toMatchObject({id:'a',width:200,height:100})
 expect(planImageMatch([a,b],{a:true,b:true},order,'both')[0]).toMatchObject({id:'a',width:50,height:100})
 order=nextImageSelectionOrder(order,['a']);order=nextImageSelectionOrder(order,['a','b']);expect(order).toEqual(['a','b'])
 expect(nextImageSelectionOrder(order,[])).toEqual([])
})
it('resizes only selected images, retaining ratio and center',()=>{
 const untouched={...a,id:'c'},text={...a,id:'text',type:'text'}
 const result=planImageSizes([a,b,untouched,text],{a:true,b:true,text:true},'width',200,200)
 expect(result).toEqual([{id:'a',x:-40,y:-5,width:200,height:100},{id:'b',x:225,y:-130,width:200,height:400}])
 expect(a.width).toBe(100)
})
it('supports height and explicit dimensions and omits unchanged images',()=>{
 expect(planImageSizes([a,b],{a:true,b:true},'height',100,100)).toEqual([{id:'a',x:-40,y:-5,width:200,height:100}])
 expect(planImageSizes([a,b],{a:true,b:true},'both',100,50)).toEqual([{id:'b',x:275,y:45,width:100,height:50}])
})
it('rejects invalid dimensions, insufficient selection, locks and bindings atomically',()=>{
 for(const value of [0,-1,Infinity,NaN,10001])expect(()=>planImageSizes([a,b],{a:true,b:true},'width',value,100)).toThrow()
 expect(()=>planImageSizes([a,b],{a:true},'width',100,100)).toThrow()
 for(const extra of [{locked:true},{boundElements:[{id:'arrow',type:'arrow'}]}])expect(()=>planImageSizes([a,{...b,...extra}],{a:true,b:true},'width',100,100)).toThrow()
})
