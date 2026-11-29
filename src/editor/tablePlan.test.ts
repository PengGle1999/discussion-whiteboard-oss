import {expect,it} from 'vitest'
import {buildTable,readTable} from './tablePlan'
it('stores a cell matrix inside one indivisible object',()=>{
 const result=buildTable([],[['A','B'],['C','D']],{x:80,y:60})
 expect(result.elements).toHaveLength(1)
 expect(result.elements[0]).toMatchObject({type:'image',groupIds:[],customData:{whiteboardTable:{version:2,values:[['A','B'],['C','D']]}}})
 expect(readTable(result.elements,result.ids)?.values).toEqual([['A','B'],['C','D']])
})
it('movement and shrinking change the only bounds without creating cell objects',()=>{
 const result=buildTable([],[['A','B'],['C','D']],{x:0,y:0})
 const resized=result.elements.map(e=>({...e,x:100,y:200,width:120,height:48}))
 const table=readTable(resized,result.ids)!
 const edited=buildTable(resized,[['edited','B'],['C','D']],table,table,'new-file')
 expect(edited.elements).toHaveLength(1)
 expect(edited.elements[0]).toMatchObject({id:resized[0].id,x:100,y:200,width:120,height:48,fileId:'new-file',groupIds:[]})
 expect(resized[0].customData?.whiteboardTable.values[0][0]).toBe('A')
})
it('preserves unrelated objects and keeps duplicated tables independent',()=>{
 const a=buildTable([],[['A']],{x:0,y:0}),copy={...a.elements[0],id:'copy',x:400}
 const elements=[...a.elements,copy],plan=readTable(elements,{copy:true})!
 const updated=buildTable(elements,[['Copy edited']],plan,plan)
 expect(updated.elements[0]).toBe(elements[0])
 expect(updated.elements[1].customData?.whiteboardTable.values).toEqual([['Copy edited']])
 expect(readTable(elements,{...a.ids,copy:true})).toBeNull()
})
it('rejects oversized, locked and rotated tables for editing',()=>{
 expect(()=>buildTable([],Array.from({length:20},()=>Array(20).fill('')),{x:0,y:0})).toThrow()
 const a=buildTable([],[['A']],{x:0,y:0})
 expect(readTable(a.elements.map(e=>({...e,locked:true})),a.ids)).toBeNull()
 expect(readTable(a.elements.map(e=>({...e,angle:1})),a.ids)).toBeNull()
})
