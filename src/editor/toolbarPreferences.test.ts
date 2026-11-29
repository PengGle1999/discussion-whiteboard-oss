import { describe, expect, it } from 'vitest'
import { DEFAULT_TOOLS, readToolbar, normalizeTools, moveTool, dropTool } from './toolbarPreferences'
describe('toolbar preferences', () => {
  it('recovers malformed preferences and removes unknown or repeated tools', () => {
    expect(readToolbar({getItem:()=>'{'})).toEqual(DEFAULT_TOOLS)
    expect(normalizeTools(['triangle','triangle','invalid','text'])).toEqual(['selection','triangle','text'])
    expect(normalizeTools([])).toEqual(['selection'])
  })
  it('keeps selection available and reorders only movable tools', () => {
    expect(moveTool(['selection','text','triangle'],'triangle',-1)).toEqual(['selection','triangle','text'])
    expect(moveTool(['selection','text'],'text',-1)).toEqual(['selection','text'])
    expect(moveTool(['selection','text'],'missing',1)).toEqual(['selection','text'])
  })
})

it('preserves command preferences, removes unknown duplicates, and supports dropping before or after favorites',()=>{
 expect(normalizeTools(['fit','align-left','fit','invalid'])).toEqual(['selection','fit','align-left'])
 expect(dropTool(['selection','text'],'fit','text')).toEqual(['selection','fit','text'])
 expect(dropTool(['selection','fit','text'],'fit')).toEqual(['selection','text','fit'])
 expect(dropTool(['selection','text'],'fit','selection')).toEqual(['selection','text'])
})

it('migrates the former grouped drawing favorites without losing added commands',()=>{
 const storage={getItem:(key:string)=>key.endsWith('.v1')?JSON.stringify(['selection','hand','rectangle','ellipse','freedraw','fit']):null}
 expect(readToolbar(storage)).toEqual(['selection','hand','shapes','freedraw','fit'])
 expect(readToolbar({getItem:(key:string)=>key.endsWith('.v2')?'["selection","shapes","triangle"]':null})).toEqual(['selection','shapes','triangle'])
})
