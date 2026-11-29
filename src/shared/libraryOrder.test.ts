import {expect,it} from 'vitest'
import {sortBoards} from './libraryOrder'
const boards=[
 {id:'a',name:'Alpha',createdAt:'2026-01-01',savedAt:'2026-03-01',pinned:false},
 {id:'b',name:'Beta',createdAt:'2026-02-01',savedAt:null,pinned:true},
 {id:'c',name:'Charlie',createdAt:'2026-03-01',savedAt:'2026-02-01',pinned:false},
 {id:'d',name:'Delta',createdAt:'2026-04-01',savedAt:null,pinned:false},
]
it('keeps pins first and unknown save dates last for either direction',()=>{
 expect(sortBoards(boards,'savedAt','desc').map(b=>b.id)).toEqual(['b','a','c','d'])
 expect(sortBoards(boards,'savedAt','asc').map(b=>b.id)).toEqual(['b','c','a','d'])
 expect(boards[0].id).toBe('a')
})
it('sorts title and creation time without losing pinned priority',()=>{
 expect(sortBoards(boards,'name','desc').map(b=>b.id)).toEqual(['b','d','c','a'])
 expect(sortBoards(boards,'createdAt','asc').map(b=>b.id)).toEqual(['b','a','c','d'])
})
