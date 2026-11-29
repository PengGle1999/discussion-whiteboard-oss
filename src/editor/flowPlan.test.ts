import {expect,it} from 'vitest'
import {convertToExcalidrawElements} from '@excalidraw/excalidraw'
import {flowTargets,buildFlow} from './flowPlan'
const scene=()=>convertToExcalidrawElements([{id:'a',type:'rectangle',x:0,y:200,width:100,height:60},{id:'b',type:'rectangle',x:300,y:0,width:100,height:60},{id:'c',type:'rectangle',x:600,y:400,width:100,height:60}],{regenerateIds:false})
it.each(['horizontal','vertical'] as const)('connects images and mixed nodes in %s order without changing image data',direction=>{
 const image=convertToExcalidrawElements([{id:'image',type:'image',x:0,y:0,width:120,height:80,fileId:'asset' as any,status:'saved'}],{regenerateIds:false})[0]
 const elements=[image,...scene()]
 const result=buildFlow(elements,{image:true,b:true},direction)
 expect(result.added).toBe(1)
 expect(result.elements[0]).toMatchObject({id:'image',x:0,y:0,width:120,height:80,fileId:'asset',scale:[1,1]})
 expect(result.elements.find(e=>e.type==='arrow')).toMatchObject({startBinding:{elementId:'image'},endBinding:{elementId:'b'}})
 expect(result.elements[1]).toBe(elements[1])
 const second={...image,id:'image2',x:300}
 expect(buildFlow([image,second],{image:true,image2:true},direction).added).toBe(1)
})
it('orders only selected targets by direction without moving any nodes',()=>{
 const elements=scene(),before=JSON.stringify(elements)
 expect(flowTargets(elements,{a:true,b:true},'horizontal').map(e=>e.id)).toEqual(['a','b'])
 expect(flowTargets(elements,{a:true,b:true},'vertical').map(e=>e.id)).toEqual(['b','a'])
 const result=buildFlow(elements,{a:true,b:true},'horizontal')
 expect(result.added).toBe(1);expect(JSON.stringify(elements)).toBe(before)
 expect(result.elements[2]).toBe(elements[2])
 expect(result.elements.slice(0,2)).toMatchObject([{id:'a',x:0,y:200},{id:'b',x:300,y:0}])
 const arrow=result.elements.find(e=>e.type==='arrow')!
 expect(arrow).toMatchObject({startBinding:{elementId:'a'},endBinding:{elementId:'b'},endArrowhead:'arrow'})
 expect(result.elements[0].boundElements).toContainEqual({id:arrow.id,type:'arrow'})
 expect(result.elements[1].boundElements).toContainEqual({id:arrow.id,type:'arrow'})
 expect(buildFlow(result.elements,{a:true,b:true},'horizontal').added).toBe(0)
})
it('creates n-1 arrows and preserves bound text',()=>{
 const elements=convertToExcalidrawElements([{id:'a',type:'rectangle',x:0,y:0,width:100,height:80,label:{text:'A'}},{id:'b',type:'rectangle',x:300,y:0,width:100,height:80},{id:'c',type:'ellipse',x:600,y:0,width:100,height:80}],{regenerateIds:false})
 const label=elements.find(e=>e.type==='text')!
 const result=buildFlow(elements,{a:true,b:true,c:true,[label.id]:true},'horizontal')
 expect(result.added).toBe(2);expect(result.elements.find(e=>e.id===label.id)).toBe(label)
 expect(result.elements.find(e=>e.id==='a')!.boundElements).toContainEqual({id:label.id,type:'text'})
})
it('rejects unsupported selection atomically',()=>{
 expect(()=>buildFlow(scene(),{a:true},'horizontal')).toThrow('selection')
 expect(()=>buildFlow(scene().map(e=>e.id==='a'?{...e,locked:true}:e),{a:true,b:true},'horizontal')).toThrow('unsupported')
 const elements=scene();elements[1]={...elements[1],x:0,y:200}
 expect(()=>buildFlow(elements,{a:true,b:true},'horizontal')).toThrow('overlap')
})
