import {act,cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {ToolbarPages} from './ToolbarPages'
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.useRealTimers()})
it('turns pages after one second over boundary tools and cancels when leaving',()=>{
 vi.useFakeTimers()
 vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockReturnValue(100)
 vi.spyOn(HTMLElement.prototype,'offsetWidth','get').mockReturnValue(40)
 vi.spyOn(HTMLElement.prototype,'offsetLeft','get').mockImplementation(function(this:HTMLElement){return Number(this.dataset.offset??0)})
 render(<ToolbarPages dragPaging>{[0,40,80,120,160,200].map(n=><button key={n} data-offset={n} className="toolbar-edit-item">tool{n}</button>)}</ToolbarPages>)
 fireEvent.dragOver(screen.getByRole('button',{name:'tool40'}))
 act(()=>vi.advanceTimersByTime(999));expect(screen.getByText('1/3')).toBeTruthy()
 act(()=>vi.advanceTimersByTime(1));expect(screen.getByText('2/3')).toBeTruthy()
 fireEvent.dragOver(screen.getByRole('button',{name:'tool80'}))
 act(()=>vi.advanceTimersByTime(1000));expect(screen.getByText('1/3')).toBeTruthy()
 fireEvent.dragOver(screen.getByRole('button',{name:'tool40'}))
 fireEvent.dragLeave(screen.getByRole('toolbar'))
 act(()=>vi.advanceTimersByTime(1000));expect(screen.getByText('1/3')).toBeTruthy()
})
