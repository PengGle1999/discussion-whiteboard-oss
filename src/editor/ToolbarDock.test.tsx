import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,expect,it} from 'vitest'
import {ToolbarDock} from './ToolbarDock'
afterEach(()=>{cleanup();localStorage.clear()})
it('keeps tools available through the reveal handle when unpinned',()=>{
  render(<ToolbarDock><button>測試工具</button></ToolbarDock>)
  fireEvent.click(screen.getByRole('button',{name:'取消固定工具列'}))
  fireEvent.mouseLeave(screen.getByTestId('toolbar-dock'))
  expect(screen.getByText('測試工具')).not.toBeVisible()
  fireEvent.mouseEnter(screen.getByTestId('toolbar-dock'))
  expect(screen.getByText('測試工具')).toBeVisible()
  fireEvent.mouseLeave(screen.getByTestId('toolbar-dock'))
  fireEvent.focus(screen.getByRole('button',{name:'展開工具列'}))
  expect(screen.getByText('測試工具')).toBeVisible()
  fireEvent.click(screen.getByRole('button',{name:'固定顯示工具列'}))
  fireEvent.mouseLeave(screen.getByTestId('toolbar-dock'))
  expect(screen.getByText('測試工具')).toBeVisible()
})
it('moves by keyboard, returns to the dock, and persists only preferences',()=>{
  render(<ToolbarDock><button>測試工具</button></ToolbarDock>)
  expect(screen.queryByRole('button',{name:'工具列回到上方'})).not.toBeInTheDocument()
  fireEvent.keyDown(screen.getByRole('button',{name:'拖移工具列；方向鍵移動'}),{key:'ArrowDown'})
  expect(screen.getByRole('button',{name:'工具列回到上方'})).toBeVisible()
  fireEvent.click(screen.getByRole('button',{name:'工具列回到上方'}))
  expect(screen.queryByRole('button',{name:'工具列回到上方'})).not.toBeInTheDocument()
})
