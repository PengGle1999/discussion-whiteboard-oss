import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { canvasPoint, objectSections } from './workspaceItems'
import { KeyPoints } from './WorkspacePanels'
import { BoardStore } from './board/boardStore'
import { parseBoardAddInput } from './meeting/meetingAddTypes'
import { buildAdditionElements } from './meeting/meetingAddElements'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'

afterEach(cleanup)

it('groups by stable identifiers, filters by viewport and searches all frames and names',()=>{
  const rows = [
    {id:'1',label:'Report',section:'frame:a',name:'Title',visible:true},
    {id:'2',label:'Report',section:'frame:b',name:'Sales',visible:false},
    {id:'3',label:'Report',section:'frame:a',name:'Graph',visible:true},
  ]
  expect(objectSections(rows,'',true)).toEqual([['frame:a',[rows[0],rows[2]]]])
  expect(objectSections(rows,'',false)).toHaveLength(2)
  expect(objectSections(rows,' report ',true)).toHaveLength(2)
  expect(objectSections(rows,'sales',true)).toEqual([['frame:b',[rows[1]]]])
})

it('only indexes explicit note labels with nonempty plain text',()=>{
  expect(canvasPoint('說明【下一步】測試')).toBeNull()
  expect(canvasPoint('【下一步】  ')).toBeNull()
  expect(canvasPoint('[constructor] test')).toBeNull()
  expect(canvasPoint('【新方案】甲')).toEqual({kind:'proposal',text:'甲'})
  expect(canvasPoint('[Question] A?')).toEqual({kind:'question',text:'A?'})
})

it('indexes an addition once, tracks changes by canvas ID and drops it on undo',()=>{
  const request=parseBoardAddInput({meetingId:'meeting',snapshotId:'snapshot',operationId:'op',dependencySetIds:['deps'],
    items:[{key:'point',type:'text',x:0,y:0,text:'【暫定結論】保留原稿'}]})
  const items=buildAdditionElements(request,{now:()=>1000,createId:()=> 'text-id',imageFiles:{}})
  const root={current:document.createElement('main')}
  let elements=items
  const api={current:{getSceneElements:()=>elements,scrollToContent:vi.fn(),updateScene:vi.fn()} as unknown as ExcalidrawImperativeAPI}
  const refresh=()=>act(()=>{root.current.dispatchEvent(new Event('whiteboard-objects-changed'))})
  const add=vi.fn()
  render(<KeyPoints root={root} api={api} visiblePanel disabled={false} cards={[]} add={add} update={vi.fn()} onLocate={()=>{}}/>)
  refresh()
  expect(screen.getAllByText('保留原稿')).toHaveLength(1)
  fireEvent.click(screen.getByText('定位畫布原文'))
  expect(api.current.scrollToContent).toHaveBeenCalledWith(items[0])
  elements=items.map(item=>({...item,text:'[Next step] New',originalText:'[Next step] New'}))
  refresh()
  expect(screen.queryByText('保留原稿')).toBeNull()
  expect(screen.getByText('New')).toBeVisible()
  elements=[]
  refresh()
  expect(screen.queryByText('New')).toBeNull()
  expect(add).not.toHaveBeenCalled()
})

it('edits manual notes in place and restores the original after a failed save',()=>{
  const store=new BoardStore()
  const card=store.createKeyPointCard({kind:'decision',text:'old',sourceIds:['a']})
  const undo=store.editKeyPoint(card.id,'new')
  expect(store.getBoard().elements).toEqual([{...card,text:'new'}])
  undo()
  expect(store.getBoard().elements).toEqual([card])
})
