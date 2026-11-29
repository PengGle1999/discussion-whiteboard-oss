import {expect,it} from 'vitest'
import {planArray} from './arrayPlan'
const box=(id:string,x:number,y:number,width=100,height=50)=>({id,type:'rectangle',x,y,width,height,angle:0,groupIds:[],version:1} as any)
it('uses selection order, unequal cell sizes and preserves unselected objects',()=>{
 const elements=[box('a',200,150),box('b',0,50,80,90),box('c',350,250),box('other',800,800)]
 const result=planArray(elements,{a:true,b:true,c:true},['c','a','b'],2,20,30)
 expect(result.items.map(e=>e.id)).toEqual(['c','a','b'])
 expect(result.changes).toEqual([{id:'c',x:0,y:50},{id:'a',x:120,y:50},{id:'b',x:0,y:130}])
 expect(elements[0].x).toBe(200)
})
it('moves container text with its container, even when text is not explicitly selected',()=>{
 const a={...box('a',100,100),boundElements:[{id:'text',type:'text'}]}
 const text={...box('text',110,110,60,20),type:'text',containerId:'a'}
 const result=planArray([a,text,box('b',0,0)],{a:true,b:true},['a','b'],2,10,10)
 expect(result.changes.find(e=>e.id==='text')).toEqual({id:'text',x:10,y:10})
 expect(result.items).toHaveLength(2)
})
it('rejects invalid options and unsupported relationships without partial changes',()=>{
 const elements=[box('a',0,0),box('b',100,100)]
 for(const cols of [0,1.5,NaN])expect(()=>planArray(elements,{a:true,b:true},['a','b'],cols,10,10)).toThrow()
 expect(()=>planArray(elements,{a:true,b:true},['a','b'],2,-1,10)).toThrow()
 expect(()=>planArray([{...elements[0],boundElements:[{id:'arrow',type:'arrow'}]},elements[1]],{a:true,b:true},['a','b'],2,10,10)).toThrow('unsupported')
 expect(()=>planArray([{...elements[0],locked:true},elements[1]],{a:true,b:true},['a','b'],2,10,10)).toThrow('unsupported')
})
it('does not create changes for an already matching layout',()=>{
 expect(planArray([box('a',0,0),box('b',110,0)],{a:true,b:true},['a','b'],2,10,10).changes).toEqual([])
})
