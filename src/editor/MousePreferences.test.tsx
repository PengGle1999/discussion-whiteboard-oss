import {createRef} from 'react'
import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {MousePreferences,MouseWheelBehavior,MOUSE_KEY} from './MousePreferences'
afterEach(()=>{cleanup();localStorage.clear()})
it('keeps default wheel behavior and remaps only bare canvas wheel in zoom mode',()=>{
  const root=createRef<HTMLElement>(),handler=vi.fn()
  const {container}=render(<main ref={root}><MouseWheelBehavior root={root}/><MousePreferences/><canvas/><input/></main>)
  const canvas=container.querySelector('canvas')!
  canvas.addEventListener('wheel',handler)
  fireEvent.wheel(canvas,{deltaY:10});expect(handler.mock.calls[0][0].ctrlKey).toBe(false)
  fireEvent.change(screen.getByRole('combobox'),{target:{value:'zoom'}})
  expect(localStorage.getItem(MOUSE_KEY)).toBe('zoom')
  handler.mockClear();fireEvent.wheel(canvas,{deltaY:10})
  expect(handler).toHaveBeenCalledTimes(1);expect(handler.mock.calls[0][0].ctrlKey).toBe(true)
  handler.mockClear();fireEvent.wheel(canvas,{deltaY:10,shiftKey:true})
  expect(handler.mock.calls[0][0].ctrlKey).toBe(false)
  const input=container.querySelector('input')!;input.addEventListener('wheel',handler)
  handler.mockClear();fireEvent.wheel(input,{deltaY:10});expect(handler.mock.calls[0][0].ctrlKey).toBe(false)
})
