import {expect,it} from 'vitest'
import {mergeToolbarTools,moveToolbarTool,readToolbarLayout,LAYOUT_KEY} from './toolbarGroups'
it('groups tools in target position and appends without duplicates',()=>{
 const first=mergeToolbarTools({tools:['selection','text','freedraw','hand'],groups:[]},'freedraw','text','custom-one')
 expect(first.tools).toEqual(['selection','custom-one','hand'])
 expect(first.groups[0].items).toEqual(['text','freedraw'])
 const next=mergeToolbarTools(first,'hand','custom-one','custom-unused')
 expect(next.groups[0].items).toEqual(['text','freedraw','hand'])
 expect(next.tools).toEqual(['selection','custom-one'])
})
it('reorders within a group and moves members back to Home',()=>{
 const layout=mergeToolbarTools({tools:['selection','text','freedraw'],groups:[]},'freedraw','text','custom-one')
 const sorted=moveToolbarTool(layout,'freedraw','custom-one','text')
 expect(sorted.groups[0].items).toEqual(['freedraw','text'])
 const extracted=moveToolbarTool(sorted,'freedraw',null)
 expect(extracted.tools).toEqual(['selection','custom-one','freedraw'])
 expect(extracted.groups[0].items).toEqual(['text'])
})
it('restores valid layouts and rejects unknown or nested group members',()=>{
 const value={tools:['selection','custom-one'],groups:[{id:'custom-one',items:['text','text','custom-one','invalid','selection']}]}
 const layout=readToolbarLayout({getItem:key=>key===LAYOUT_KEY?JSON.stringify(value):null})
 expect(layout.groups[0].items).toEqual(['text'])
 expect(layout.tools).toEqual(['selection','custom-one'])
})

it('adds to built-in groups through a custom copy and preserves unrelated shortcuts',()=>{
 const next=mergeToolbarTools({tools:['selection','menu-layer','text','fit'],groups:[]},'text','menu-layer','custom-copy')
 expect(next.tools).toEqual(['selection','custom-copy','fit'])
 expect(next.groups[0].items).toEqual(['front','forward','backward','back','text'])
})
it('keeps independent shortcuts when moving one group member and removes empty groups',()=>{
 const start={tools:['selection','text','custom-one'],groups:[{id:'custom-one',items:['text']}] } as any
 const next=moveToolbarTool(start,'text',null,undefined,'custom-one')
 expect(next.tools).toEqual(['selection','text'])
 expect(next.groups).toEqual([])
 const unchanged=mergeToolbarTools(start,'text','selection','custom-two')
 expect(unchanged).toBe(start)
})

it('moving a member between groups preserves an independent Home shortcut',()=>{
 const layout={tools:['selection','text','custom-a','custom-b'],groups:[{id:'custom-a',items:['text','freedraw']},{id:'custom-b',items:['hand']}] } as any
 const moved=moveToolbarTool(layout,'text','custom-b',undefined,'custom-a')
 expect(moved.tools).toContain('text')
 expect(moved.groups[0].items).toEqual(['freedraw'])
 expect(moved.groups[1].items).toEqual(['hand','text'])
 const merged=mergeToolbarTools(layout,'text','custom-b','custom-unused','custom-a')
 expect(merged.tools).toContain('text')
 expect(merged.groups.find(g=>g.id==='custom-a')!.items).toEqual(['freedraw'])
})
