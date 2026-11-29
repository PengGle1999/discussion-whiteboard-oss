import {createRef} from 'react'
import {cleanup,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it} from 'vitest'
import {FontControlLabels} from './FontControlLabels'
afterEach(cleanup)
it('localizes native titles on mount and switches back to English',()=>{
  const root=createRef<HTMLElement>()
  const view=(language:'zh-TW'|'en')=><main ref={root}><FontControlLabels root={root} language={language}/><div className="excalidraw"><button data-testid="font-family-hand-drawn" title="Hand-drawn"/><button data-testid="font-family-normal" title="Normal"/><button data-testid="font-family-code" title="Code"/><button data-testid="font-family-show-fonts" title="Show font picker"/></div></main>
  const {rerender}=render(view('zh-TW'))
  for(const title of ['手寫字體','一般字體','等寬字體','選擇更多字型'])expect(screen.getByTitle(title)).toBeInTheDocument()
  rerender(view('en'))
  expect(screen.getByTitle('Show font picker')).toBeInTheDocument()
  expect(screen.getByTitle('Hand-drawn')).toBeInTheDocument()
})
it('handles controls mounted after selection and does not translate artwork',async()=>{
  const root=createRef<HTMLElement>()
  render(<main ref={root}><FontControlLabels root={root} language="zh-TW"/><div className="excalidraw"><span title="Code">Code</span></div></main>)
  const button=document.createElement('button');button.dataset.testid='font-family-code';button.title='Code'
  root.current!.querySelector('.excalidraw')!.append(button)
  await waitFor(()=>expect(button.title).toBe('等寬字體'))
  expect(screen.getByText('Code')).toHaveAttribute('title','Code')
})
