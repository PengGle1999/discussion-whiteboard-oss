import { createRef } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { EditorHelp, readCanvasLanguage } from './EditorHelp'

afterEach(cleanup)
it('defaults to Traditional Chinese and rejects unknown preferences', () => {
  expect(readCanvasLanguage({ getItem: () => null })).toBe('zh-TW')
  expect(readCanvasLanguage({ getItem: () => 'invalid' })).toBe('zh-TW')
  expect(readCanvasLanguage({ getItem: () => 'en' })).toBe('en')
  expect(readCanvasLanguage({ getItem: () => { throw Error('blocked') } })).toBe('zh-TW')
})
it('offers mouse help and an explicit canvas language choice', () => {
  const change = vi.fn()
  render(<EditorHelp language="zh-TW" onLanguage={change} />)
  fireEvent.click(screen.getByRole('button', { name: '操作說明' }))
  fireEvent.click(screen.getByRole('tab', { name: '滑鼠操作' }))
  expect(screen.getByText(/按住滑鼠中鍵拖曳/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '切換語言' }))
  fireEvent.change(screen.getByLabelText('畫布語言'), { target: { value: 'en' } })
  expect(change).toHaveBeenCalledWith('en')
  fireEvent.click(screen.getByRole('button', { name: '關閉說明' }))
  expect(screen.queryByText(/中鍵/)).not.toBeInTheDocument()
})

it('switches mouse and native keyboard panels with accessible tabs without replacing shortcuts', async()=>{
  const root=createRef<HTMLElement>()
  render(<><main ref={root}><h2 id="editor-shapes-title">工具</h2><EditorHelp root={root} language="zh-TW" onLanguage={()=>{}}/></main><div className="HelpDialog"><h2 id="editor-dialog-title">原生說明</h2><div className="Dialog__content"><div className="HelpDialog__header">原生連結</div><h3>鍵盤快速鍵</h3><div className="HelpDialog__islands-container"><p>完整原生快捷鍵</p></div></div></div></>)
  const mouse=await screen.findByRole('tab',{name:'滑鼠操作'})
  expect(screen.getByText(/按住滑鼠中鍵拖曳/)).not.toBeVisible()
  expect(screen.getByText('完整原生快捷鍵')).toBeVisible()
  fireEvent.click(mouse)
  expect(screen.getByText(/按住滑鼠中鍵拖曳/)).toBeVisible()
  expect(screen.getByText('完整原生快捷鍵')).not.toBeVisible()
  expect(screen.getByText('原生連結')).toBeVisible()
  fireEvent.keyDown(mouse,{key:'ArrowLeft'})
  expect(screen.getByRole('tab',{name:'鍵盤操作'})).toHaveFocus()
  expect(screen.getByText('完整原生快捷鍵')).toBeVisible()
  expect(screen.getByText(/按住滑鼠中鍵拖曳/).closest('.Dialog__content')).toContainElement(screen.getByText('完整原生快捷鍵'))
})
it('opens the native help through the explicit action when narrow layout has no help icon', () => {
  const open = vi.fn()
  const root = createRef<HTMLElement>()
  render(<main ref={root}><EditorHelp root={root} onOpenHelp={open} language="zh-TW" onLanguage={()=>{}}/></main>)
  fireEvent.click(screen.getByRole('button', {name:'操作說明'}))
  expect(open).toHaveBeenCalledOnce()
})

it('shows English help including mouse controls',()=>{
 render(<EditorHelp language="en" onLanguage={()=>{}} />)
 fireEvent.click(screen.getByRole('button',{name:'Help'}))
 fireEvent.click(screen.getByRole('tab',{name:'Mouse'}))
 expect(screen.getByRole('heading',{name:'Mouse and canvas controls'})).toBeVisible()
 expect(screen.getByRole('combobox',{name:'Mouse wheel'})).toBeVisible()
 expect(screen.queryByText('滑鼠與白板操作')).not.toBeInTheDocument()
})
