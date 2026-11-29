import {createRef} from 'react'
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {HistoryControls} from './HistoryControls'
import {historyStepLabel,type HistoryStep} from './historyPresentation'
afterEach(()=>{cleanup();vi.useRealTimers()})
const step=(id:string,path='text'):HistoryStep=>({entryIds:[id],hasUnknownSource:false,impact:{appState:[],elements:[{id:'x',kind:'updated',fields:[{path,before:{type:'string',value:'old'},after:{type:'string',value:'new'}}]}]}})
function setup(initial:HistoryStep[]){
 let steps=initial,revision=0,listener=()=>{};const root=createRef<HTMLElement>()
 const inspect=vi.fn((direction:string,limit=50)=>({sessionId:'s',revision,steps:direction==='undo'?steps.slice(0,limit):[],truncated:steps.length>limit}))
 const run=vi.fn(()=>{steps=steps.slice(1);revision++;listener()})
 const api={current:{history:{inspect,getCursor:()=>({revision,sessionId:'s',latestSequence:3})},onChange:(fn:()=>void)=>{listener=fn;return()=>{} }}} as any
 render(<main ref={root}><HistoryControls root={root} api={api} en={false} disabled={false} run={run}/></main>)
 return {run,inspect,change:()=>{revision++;listener()}}
}
it('disables exhausted history and describes the next action',async()=>{
 const {run}=setup([step('a')]);const undo=screen.getByRole('button',{name:'復原'})
 await waitFor(()=>expect(undo).toBeEnabled());expect(undo.title).toContain('編輯文字')
 fireEvent.click(undo);await waitFor(()=>expect(undo).toBeDisabled());fireEvent.click(undo);expect(run).toHaveBeenCalledTimes(1)
 expect(screen.getByRole('button',{name:'重做'})).toBeDisabled()
})
it('offers cumulative history and rechecks each step before executing',async()=>{
 const {run}=setup([step('a'),step('b','x'),step('c','fontSize')]);const undo=screen.getByRole('button',{name:'復原'})
 await waitFor(()=>expect(undo).toBeEnabled());fireEvent.keyDown(undo,{key:'ArrowDown',altKey:true})
 fireEvent.click(await screen.findByRole('button',{name:'2. 移動／排列物件'}))
 await waitFor(()=>expect(run).toHaveBeenCalledTimes(2));await waitFor(()=>expect(undo.title).toContain('調整物件格式'))
})
it('rejects a list that changed after it was opened',async()=>{
 const {run,change}=setup([step('a')]);const undo=screen.getByRole('button',{name:'復原'})
 await waitFor(()=>expect(undo).toBeEnabled());fireEvent.keyDown(undo,{key:'ArrowDown',altKey:true});await screen.findByRole('dialog');change()
 fireEvent.click(await screen.findByRole('button',{name:'1. 編輯文字'}));await screen.findByRole('status');expect(run).not.toHaveBeenCalled()
})
it('long press opens the list without executing the release click',async()=>{
 const {run}=setup([step('a')]);const undo=screen.getByRole('button',{name:'復原'})
 await waitFor(()=>expect(undo).toBeEnabled());fireEvent.pointerDown(undo,{button:0})
 await screen.findByRole('dialog',{name:'復原歷程'});fireEvent.pointerUp(undo);fireEvent.click(undo);expect(run).not.toHaveBeenCalled()
})
it('names insertion from undo removal and keeps redo semantics',()=>{
 const value={...step('a'),impact:{elements:[{id:'a',kind:'removed' as const,fields:[]}],appState:[]}}
 expect(historyStepLabel(value,'undo')).toBe('新增物件');expect(historyStepLabel(value,'redo')).toBe('刪除物件')
})
it('stops a multi-step request when native history needs confirmation',async()=>{
 const {run}=setup([step('a'),step('b')]);run.mockImplementation(()=>{})
 const undo=screen.getByRole('button',{name:'復原'})
 await waitFor(()=>expect(undo).toBeEnabled());fireEvent.keyDown(undo,{key:'ArrowDown',altKey:true})
 fireEvent.click(await screen.findByRole('button',{name:'2. 編輯文字'}))
 await screen.findByRole('status',{}, {timeout:2500});expect(run).toHaveBeenCalledTimes(1)
})
