import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,expect,it} from 'vitest'
import {RibbonIntroduction,RibbonGuide} from './RibbonGuide'
afterEach(()=>{cleanup();localStorage.clear()})
it('dismisses introduction persistently but keeps the guide available for help',()=>{
 const view=render(<RibbonIntroduction/>);
 fireEvent.click(screen.getByRole('button',{name:'知道了'}));expect(screen.queryByRole('region',{name:'功能區初次引導'})).not.toBeInTheDocument();view.unmount()
 render(<><RibbonIntroduction/><RibbonGuide/></>);
 expect(screen.queryByRole('region',{name:'功能區初次引導'})).not.toBeInTheDocument();expect(screen.getByText(/齒輪可自訂/)).toBeVisible()
})
