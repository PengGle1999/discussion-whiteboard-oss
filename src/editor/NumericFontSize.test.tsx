import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {NumericFontSize} from '../../vendor/excalidraw/maintenance/NumericFontSize'

afterEach(cleanup)
it('applies each valid numeric input immediately without waiting for blur or Enter',()=>{
  const change=vi.fn()
  render(<NumericFontSize label="字級" value={24} onChange={change}/>)
  const input=screen.getByRole('spinbutton',{name:'字級'})
  fireEvent.change(input,{target:{value:'25'}})
  expect(change).toHaveBeenCalledWith(25)
  fireEvent.blur(input)
  expect(change).toHaveBeenCalledTimes(1)
})
it('keeps invalid intermediate input out of the scene and restores the last applied value on blur',()=>{
  const change=vi.fn()
  render(<NumericFontSize label="字級" value={24} onChange={change}/>)
  const input=screen.getByRole('spinbutton',{name:'字級'})
  fireEvent.change(input,{target:{value:'0'}})
  expect(change).not.toHaveBeenCalled()
  fireEvent.blur(input)
  expect(input).toHaveValue(24)
})
