import {expect,it} from 'vitest'
import {toolbarPageOffsets} from './ToolbarPages'
it('pages at whole controls instead of cutting a button or wrapping',()=>{
  expect(toolbarPageOffsets([{left:0,width:36},{left:40,width:36},{left:80,width:48},{left:132,width:36}],100)).toEqual([0,80])
  expect(toolbarPageOffsets([{left:0,width:36},{left:40,width:36}],200)).toEqual([0])
  expect(toolbarPageOffsets([{left:0,width:36}],0)).toEqual([0])
})
